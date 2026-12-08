"""Statistical tests over the zone-year means, written to public/data/tests.json.

Everything here is pure: it takes the stat rows the engine already computed and
returns plain dictionaries. No Earth Engine call, so it can be unit-tested.

A standing caveat applies to every test in this file and is published alongside
the numbers. The replicates are years, and a zone's NDVI in 2021 is not
independent of its NDVI in 2020: vegetation carries over. Temporal
autocorrelation of that kind inflates the apparent sample size, so every p-value
here is optimistic. They are reported because the thesis reports them and they
are useful for ranking zones, not because the significance is exact.
"""
import itertools
import math

CAVEAT = "Years are treated as replicates; temporal autocorrelation inflates significance."

# NDVI and SAVI are two formulas over the same red and NIR bands, so they are
# correlated by construction. Reporting r ~ 0.99 between them as a finding would
# dress an algebraic identity up as a result, so that pair is excluded.
CORRELATION_PAIRS = (
    ("LST", "NDVI"),
    ("LST", "SAVI"),
    ("rainfall", "NDVI"),
    ("rainfall", "SAVI"),
    ("rainfall", "LST"),
)

ALPHA = 0.05


def _scipy():
    from scipy import stats
    return stats


def _clean(p):
    """JSON cannot hold NaN or infinity; those become null."""
    if p is None:
        return None
    if isinstance(p, (int,)) and not isinstance(p, bool):
        return p
    try:
        f = float(p)
    except (TypeError, ValueError):
        return None
    return None if (math.isnan(f) or math.isinf(f)) else f


def _round(p, nd=6):
    v = _clean(p)
    return None if v is None else round(v, nd)


def zone_year_means(rows, index, zone_ids=None):
    """{zone_id: [(year, mean), ...]} for one index, good-quality rows only."""
    out = {}
    for r in rows:
        if r["index"] != index or r["mean"] is None:
            continue
        if zone_ids is not None and r["zoneId"] not in zone_ids:
            continue
        if not r.get("totalPixels"):
            continue
        out.setdefault(r["zoneId"], []).append((r["year"], r["mean"]))
    return {k: sorted(v) for k, v in out.items()}


# ---------------------------------------------------------------------------
# Dunn's post-hoc test and compact letter display
# ---------------------------------------------------------------------------

def dunn_pairwise(groups):
    """Dunn's test after Kruskal-Wallis, Holm-adjusted.

    `groups` is {label: [values]}. Returns {(a, b): p_adjusted}.

    Dunn's compares mean ranks from the *pooled* ranking, which is what makes it
    the right follow-up to Kruskal-Wallis: it reuses the same ranks the H
    statistic was built from, rather than re-ranking each pair. Holm is used
    rather than Bonferroni because it is uniformly more powerful at the same
    family-wise error rate.
    """
    stats = _scipy()
    labels = [k for k in groups if len(groups[k]) > 0]
    if len(labels) < 2:
        return {}

    pooled = [(v, k) for k in labels for v in groups[k]]
    values = [v for v, _ in pooled]
    ranks = stats.rankdata(values)
    n = len(values)

    rank_sum, counts = {k: 0.0 for k in labels}, {k: 0 for k in labels}
    for (_v, k), rank in zip(pooled, ranks):
        rank_sum[k] += rank
        counts[k] += 1
    mean_rank = {k: rank_sum[k] / counts[k] for k in labels}

    # Tie correction to the variance of the rank sums.
    _, tie_counts = _tie_groups(values)
    tie_term = sum(t ** 3 - t for t in tie_counts)
    sigma_base = (n * (n + 1) / 12.0) - (tie_term / (12.0 * (n - 1))) if n > 1 else 0.0

    raw = {}
    for a, b in itertools.combinations(labels, 2):
        if sigma_base <= 0:
            raw[(a, b)] = None
            continue
        se = math.sqrt(sigma_base * (1.0 / counts[a] + 1.0 / counts[b]))
        if se == 0:
            raw[(a, b)] = None
            continue
        z = (mean_rank[a] - mean_rank[b]) / se
        raw[(a, b)] = 2.0 * (1.0 - stats.norm.cdf(abs(z)))

    return _holm(raw)


def _tie_groups(values):
    counts = {}
    for v in values:
        counts[v] = counts.get(v, 0) + 1
    tied = [c for c in counts.values() if c > 1]
    return counts, tied


def _holm(raw):
    """Holm step-down adjustment, preserving monotonicity."""
    usable = [(k, v) for k, v in raw.items() if v is not None]
    if not usable:
        return dict(raw)
    usable.sort(key=lambda kv: kv[1])
    m = len(usable)
    out = dict(raw)
    running = 0.0
    for i, (key, p) in enumerate(usable):
        adj = min(1.0, (m - i) * p)
        running = max(running, adj)
        out[key] = running
    return out


def letter_groups(labels, pairwise, alpha=ALPHA):
    """Compact letter display: zones sharing a letter are not distinguishable.

    Built from the maximal cliques of the "not significantly different" graph,
    which is what makes the display correct. A label can belong to more than one
    clique and must then carry more than one letter: if x differs from z while y
    differs from neither, y has to share a letter with x *and* a letter with z.
    Assigning each zone a single group -- the obvious greedy approach -- silently
    drops one of those relationships and tells the reader y resembles x but not z.

    Worth stating plainly: sharing a letter is a failure to detect a difference,
    not evidence of equality. With a handful of years per zone, that is usually
    the honest reading.
    """
    def differs(a, b):
        p = pairwise.get((a, b), pairwise.get((b, a)))
        return p is not None and p < alpha

    labels = list(labels)
    similar = {a: {b for b in labels if b != a and not differs(a, b)} for a in labels}

    cliques = []
    _bron_kerbosch(set(), set(labels), set(), similar, cliques)
    # Deterministic order: by the position of the earliest member, then by size.
    order = {label: i for i, label in enumerate(labels)}
    cliques.sort(key=lambda c: (min(order[x] for x in c), -len(c),
                                sorted(order[x] for x in c)))

    letters = {label: "" for label in labels}
    for i, clique in enumerate(cliques):
        letter = chr(ord("a") + i)
        for label in clique:
            letters[label] += letter
    return letters


def _bron_kerbosch(r, p, x, graph, out):
    """Maximal cliques of an undirected graph, including isolated vertices."""
    if not p and not x:
        if r:
            out.append(set(r))
        return
    # Pivot on the highest-degree candidate to keep the recursion shallow.
    pivot = max(p | x, key=lambda v: len(graph[v]))
    for v in sorted(p - graph[pivot]):
        _bron_kerbosch(r | {v}, p & graph[v], x & graph[v], graph, out)
        p = p - {v}
        x = x | {v}


# ---------------------------------------------------------------------------
# the tests themselves
# ---------------------------------------------------------------------------

def kruskal_across_zones(groups):
    """Kruskal-Wallis across zones, with epsilon-squared as the effect size."""
    stats = _scipy()
    usable = {k: v for k, v in groups.items() if len(v) >= 2}
    k = len(usable)
    n = sum(len(v) for v in usable.values())
    if k < 2:
        return {"test": "Kruskal-Wallis", "k": k, "n": n, "statistic": None,
                "p": None, "effectSize": None, "effectSizeName": "epsilon-squared",
                "note": "fewer than two zones have enough good-quality years"}

    h, p = stats.kruskal(*usable.values())
    # Epsilon-squared = H / (n - 1): the share of rank variance explained by
    # zone. Defined on the ranks the test actually uses, unlike eta-squared.
    # Its attainable maximum depends on n and k -- with ten years split between
    # two perfectly separated zones it tops out near 0.81, not 1.0 -- so it is
    # for comparing indices and intervals, not for reading against a fixed scale.
    eps = h / (n - 1) if n > 1 else None
    return {
        "test": "Kruskal-Wallis", "k": k, "n": n,
        "statistic": _round(h, 4), "p": _round(p, 8),
        "effectSize": _round(eps, 4), "effectSizeName": "epsilon-squared",
        "significant": bool(_clean(p) is not None and p < ALPHA),
    }


def anova_across_zones(groups):
    """One-way ANOVA with eta-squared, for comparison with the thesis numbers.

    Kept because the thesis reports it, and reported next to Kruskal-Wallis so
    the two can be compared. ANOVA assumes normal residuals and equal variances
    across zones; zone-year index means satisfy neither reliably, which is why
    Kruskal-Wallis is the headline test and this one is the cross-check.
    """
    stats = _scipy()
    usable = {k: v for k, v in groups.items() if len(v) >= 2}
    k = len(usable)
    n = sum(len(v) for v in usable.values())
    if k < 2:
        return {"test": "One-way ANOVA", "k": k, "n": n, "statistic": None,
                "p": None, "effectSize": None, "effectSizeName": "eta-squared",
                "note": "fewer than two zones have enough good-quality years"}

    f, p = stats.f_oneway(*usable.values())
    grand = sum(sum(v) for v in usable.values()) / n
    ss_between = sum(len(v) * (sum(v) / len(v) - grand) ** 2 for v in usable.values())
    ss_total = sum((x - grand) ** 2 for v in usable.values() for x in v)
    eta = ss_between / ss_total if ss_total else None
    return {
        "test": "One-way ANOVA", "k": k, "n": n,
        "statistic": _round(f, 4), "p": _round(p, 8),
        "effectSize": _round(eta, 4), "effectSizeName": "eta-squared",
        "significant": bool(_clean(p) is not None and p < ALPHA),
    }


def tukey_pairwise(groups):
    """Tukey HSD pairwise p-values, for comparison with Dunn's."""
    stats = _scipy()
    usable = {k: v for k, v in groups.items() if len(v) >= 2}
    labels = list(usable)
    if len(labels) < 2:
        return {}
    try:
        res = stats.tukey_hsd(*usable.values())
    except Exception:                                  # scipy too old, or degenerate input
        return {}
    out = {}
    for i, a in enumerate(labels):
        for j, b in enumerate(labels):
            if i < j:
                out[(a, b)] = _round(float(res.pvalue[i][j]), 8)
    return out


def correlation(pairs_xy, method):
    """Spearman or Pearson over paired values, with n and the coefficient."""
    stats = _scipy()
    xs = [x for x, y in pairs_xy if x is not None and y is not None]
    ys = [y for x, y in pairs_xy if x is not None and y is not None]
    n = len(xs)
    if n < 3:
        return {"method": method, "n": n, "r": None, "p": None,
                "note": "fewer than three paired observations"}
    fn = stats.spearmanr if method == "spearman" else stats.pearsonr
    res = fn(xs, ys)
    r, p = float(res[0]), float(res[1])
    return {
        "method": method, "n": n,
        "r": _round(r, 4), "p": _round(p, 8),
        # r is its own effect size; r-squared is given because it is what gets
        # quoted as "variance explained".
        "rSquared": _round(r * r, 4),
        "significant": bool(_clean(p) is not None and p < ALPHA),
    }


def build_tests(rows, chirps_rows, indices, zone_ids):
    """The whole tests.json payload."""
    per_index = {}
    for index in indices:
        groups_by_zone = zone_year_means(rows, index, zone_ids)
        groups = {z: [v for _y, v in series] for z, series in groups_by_zone.items()
                  if len(series) >= 2}
        labels = sorted(groups)

        kw = kruskal_across_zones(groups)
        dunn = dunn_pairwise(groups)
        letters = letter_groups(labels, dunn) if kw.get("significant") else {
            # Without an overall difference there is nothing to separate, so no
            # letters are published rather than letters that imply a post-hoc
            # finding the omnibus test did not support.
            z: "" for z in labels
        }
        per_index[index] = {
            "zones": labels,
            "yearsPerZone": {z: len(groups[z]) for z in labels},
            "kruskalWallis": kw,
            "dunn": {
                "adjustment": "Holm",
                "pairs": [{"a": a, "b": b, "p": _round(p, 8)} for (a, b), p in sorted(dunn.items())],
                "letters": letters,
                "note": ("Zones sharing a letter were not distinguishable at "
                         f"alpha = {ALPHA}. Sharing a letter is a failure to detect a "
                         "difference, not evidence that two zones are the same."),
            },
            "anova": anova_across_zones(groups),
            "tukeyHsd": {
                "pairs": [{"a": a, "b": b, "p": p} for (a, b), p in sorted(tukey_pairwise(groups).items())],
                "note": ("Reported for comparison with the thesis's parametric numbers. "
                         "ANOVA and Tukey assume normal residuals and equal variances "
                         "across zones, which zone-year means do not reliably satisfy."),
            },
        }

    # ---- correlations, over the regional yearly means ----
    rainfall = {r["year"]: r["rainfallMm"] for r in (chirps_rows or [])}
    index_year_mean = {}
    for index in indices:
        by_year = {}
        for z, series in zone_year_means(rows, index, zone_ids).items():
            for y, v in series:
                by_year.setdefault(y, []).append(v)
        index_year_mean[index] = {y: sum(v) / len(v) for y, v in by_year.items()}

    correlations = []
    for a, b in CORRELATION_PAIRS:
        left = rainfall if a == "rainfall" else index_year_mean.get(a, {})
        right = rainfall if b == "rainfall" else index_year_mean.get(b, {})
        if not left or not right:
            continue
        years = sorted(set(left) & set(right))
        paired = [(left[y], right[y]) for y in years]
        correlations.append({
            "x": a, "y": b,
            "years": [years[0], years[-1]] if years else [],
            "spearman": correlation(paired, "spearman"),
            "pearson": correlation(paired, "pearson"),
        })

    return {
        "caveat": CAVEAT,
        "alpha": ALPHA,
        "zonesTested": sorted(zone_ids),
        "scope": ("Zones are compared on their yearly zonal means. Correlations use the "
                  "study-area mean per year, and rainfall is the October-March season total."),
        "excluded": {
            "pairs": [["NDVI", "SAVI"]],
            "reason": ("NDVI and SAVI are two formulas over the same red and NIR bands, so "
                       "they are correlated by construction. Their correlation is an "
                       "algebraic consequence, not a finding."),
        },
        "perIndex": per_index,
        "correlations": correlations,
    }
