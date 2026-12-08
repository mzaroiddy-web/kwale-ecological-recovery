"""Agreement between Landsat and Sentinel-2, written to public/data/validation.json.

Pure: takes the zone-year means both sensors produced and returns plain
dictionaries. No Earth Engine call, so it can be unit-tested.

What this is and is not. Sentinel-2 is an *independent* measurement of the same
ground over the same season at finer resolution, so agreement between the two is
real evidence that the Landsat series is not an artefact of its own processing
chain. It is not an accuracy assessment: neither sensor is ground truth, and a
confusion matrix against field plots would be a different exercise entirely.
Close agreement means the two instruments see the same thing; it cannot tell you
either of them is right.
"""
import math

# Sentinel-2 surface reflectance starts in 2017, and the first full Jan-Mar
# season with dependable coverage over this area is 2018.
S2_START_YEAR = 2018

NOTE = ("Sentinel-2 is an independent sensor at 10 m over the same January-March "
        "season, not ground truth. Agreement shows the two instruments measure the "
        "same surface; it is not a classification accuracy assessment.")


def _finite(x):
    return x is not None and not (isinstance(x, float) and (math.isnan(x) or math.isinf(x)))


def _round(x, nd=4):
    return round(x, nd) if _finite(x) else None


def pearson(xs, ys):
    """Pearson r without scipy, so this module stays importable on its own."""
    n = len(xs)
    if n < 3:
        return None
    mx, my = sum(xs) / n, sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    if sxx <= 0 or syy <= 0:
        return None
    return sxy / math.sqrt(sxx * syy)


def agreement(pairs):
    """r, RMSE and mean bias over (landsat, sentinel2) pairs.

    Bias is signed Sentinel-2 minus Landsat, so a positive bias means Sentinel-2
    reads higher. RMSE and bias are reported together deliberately: a large RMSE
    with near-zero bias is scatter, while a large RMSE that is mostly bias is a
    systematic offset between the sensors, and the two call for different
    responses.
    """
    usable = [(a, b) for a, b in pairs if _finite(a) and _finite(b)]
    n = len(usable)
    if n == 0:
        return {"n": 0, "r": None, "rmse": None, "meanBias": None,
                "note": "no year where both sensors produced a value"}
    ls = [a for a, _ in usable]
    s2 = [b for _, b in usable]
    diffs = [b - a for a, b in usable]
    rmse = math.sqrt(sum(d * d for d in diffs) / n)
    bias = sum(diffs) / n
    r = pearson(ls, s2)
    return {
        "n": n,
        "r": _round(r),
        "rSquared": _round(r * r) if _finite(r) else None,
        "rmse": _round(rmse, 5),
        "meanBias": _round(bias, 5),
        # Spread of the differences around the bias: RMSE with the offset removed.
        "sdDiff": _round(math.sqrt(max(0.0, sum((d - bias) ** 2 for d in diffs) / n)), 5),
    }


def landsat_series(rows, index, zone_id):
    """{year: mean} from the Landsat stat rows, good-quality years only."""
    return {
        r["year"]: r["mean"]
        for r in rows
        if r["zoneId"] == zone_id and r["index"] == index and _finite(r["mean"])
        and r.get("totalPixels")
    }


def build_validation(rows, s2_rows, indices, zone_ids, low_quality):
    """The whole validation.json payload."""
    s2_lookup = {}
    for r in s2_rows or []:
        s2_lookup[(r["zoneId"], r["index"], r["year"])] = r["mean"]

    per_index = {}
    for index in indices:
        per_zone = {}
        all_pairs = []
        for zid in sorted(zone_ids):
            ls = landsat_series(rows, index, zid)
            pairs, years = [], []
            for year, ls_value in sorted(ls.items()):
                if year < S2_START_YEAR:
                    continue
                s2_value = s2_lookup.get((zid, index, year))
                if not _finite(s2_value):
                    continue
                pairs.append((ls_value, s2_value))
                years.append(year)
            per_zone[zid] = dict(agreement(pairs),
                                 years=[years[0], years[-1]] if years else [])
            all_pairs.extend(pairs)
        per_index[index] = {
            "perZone": per_zone,
            "overall": agreement(all_pairs),
        }

    return {
        "sensor": "COPERNICUS/S2_SR_HARMONIZED",
        "startYear": S2_START_YEAR,
        "biasDirection": "Sentinel-2 minus Landsat: a positive bias means Sentinel-2 reads higher",
        "note": NOTE,
        "indices": [i for i in indices if i in per_index],
        "perIndex": per_index,
        "dataQuality": data_quality(rows, indices, low_quality),
    }


def data_quality(rows, indices, low_quality):
    """Per-year scene count and valid-pixel share, with the low-quality flag.

    The valid-pixel share is what decides whether a zone-year is trusted
    elsewhere in the engine, so it is published per year rather than left
    implicit: a reader can see which years the conclusions rest on thinly.
    """
    by_year = {}
    for r in rows:
        if r["index"] not in indices:
            continue
        y = r["year"]
        slot = by_year.setdefault(y, {"scenes": 0, "valid": 0, "total": 0,
                                      "zoneYears": 0, "lowQualityZones": []})
        slot["scenes"] = max(slot["scenes"], int(r.get("nScenes") or 0))
        valid = int(r.get("validPixels") or 0)
        total = int(r.get("totalPixels") or 0)
        slot["valid"] += valid
        slot["total"] += total
        slot["zoneYears"] += 1
        if total and valid < low_quality * total and r["zoneId"] not in slot["lowQualityZones"]:
            slot["lowQualityZones"].append(r["zoneId"])

    out = []
    for year in sorted(by_year):
        s = by_year[year]
        pct = (100.0 * s["valid"] / s["total"]) if s["total"] else None
        out.append({
            "year": year,
            "scenes": s["scenes"],
            "validPixelPct": _round(pct, 2),
            "lowQuality": bool(pct is not None and pct < low_quality * 100),
            "lowQualityZones": sorted(s["lowQualityZones"]),
        })
    return {
        "lowQualityThreshold": low_quality,
        "note": ("Valid-pixel share is the mean across zones and indices for that year. "
                 "A year below the threshold is flagged, shown and never dropped."),
        "rows": out,
        "coverageCeiling": coverage_ceiling(rows, indices),
    }


def coverage_ceiling(rows, indices):
    """The best valid-pixel share each zone and index ever achieves.

    This separates weather from a hole in the source data, which the per-year
    share alone cannot. A zone whose NDVI reaches 100% in good years but whose
    LST never exceeds about a third is not a cloudy zone: the USGS Collection 2
    Level-2 surface-temperature band simply has no data over most of it, in every
    scene, before any cloud mask is applied. Published so that a persistently low
    thermal share is read as a coverage gap rather than as cloud.
    """
    best = {}
    for r in rows:
        if r["index"] not in indices:
            continue
        total = r.get("totalPixels") or 0
        if not total:
            continue
        frac = (r.get("validPixels") or 0) / total
        key = (r["zoneId"], r["index"])
        if frac > best.get(key, -1):
            best[key] = frac

    out = {}
    for (zid, index), frac in best.items():
        out.setdefault(zid, {})[index] = _round(100.0 * frac, 2)
    for zid, per_index in out.items():
        # Flag an index whose ceiling sits far below the best index for that
        # zone: that difference is structural, not seasonal.
        ceiling = max(per_index.values())
        per_index["structuralGap"] = sorted(
            i for i, v in per_index.items()
            if i != "structuralGap" and ceiling - v > 40.0
        )
    return out
