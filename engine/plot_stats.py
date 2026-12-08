"""Chart the zonal index means from public/data/stats.json.

A reporting helper, not part of the scheduled engine: it reads the committed
statistics and writes a PNG, so a figure can be regenerated without touching
Earth Engine.

Usage:  python engine/plot_stats.py [NDVI|SAVI] [out.png]
"""
import json
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt       # noqa: E402

# Okabe-Ito, matching src/config/zones.ts
ZONE_COLOR = {
    "central_dune": "#D55E00",
    "south_dune": "#E69F00",
    "bumamani": "#CC79A7",
    "north_dune": "#F0E442",
    "mine": "#000000",
    "tsf": "#6E6E6E",
    "gongoni_forest": "#009E73",
    "buda_forest": "#0072B2",
}
ZONE_LABEL = {
    "central_dune": "Central Dune",
    "south_dune": "South Dune",
    "bumamani": "Bumamani",
    "north_dune": "North Dune",
    "mine": "Active mine pit (MINE)",
    "tsf": "Tailings storage facility",
    "gongoni_forest": "Gongoni Forest Reserve",
    "buda_forest": "Buda (Mafisini) Forest",
}


def main(index="NDVI", out="docs/figures/ndvi_by_zone.png"):
    rows = json.load(open("public/data/stats.json", encoding="utf-8"))["rows"]
    meta = json.load(open("public/data/meta.json", encoding="utf-8"))
    low = meta.get("lowQualityThreshold", 0.7)

    rows = [r for r in rows if r["index"] == index]
    years = sorted({r["year"] for r in rows})
    zones = sorted({r["zoneId"] for r in rows},
                   key=lambda z: (0 if _is_ref(rows, z) else 1, z))

    fig, ax = plt.subplots(figsize=(10, 5.4), dpi=160)
    ax.set_facecolor("#FAFAF7")
    fig.patch.set_facecolor("#FFFFFF")

    for zid in zones:
        series = {r["year"]: r for r in rows if r["zoneId"] == zid}
        xs = [y for y in years if series.get(y) and series[y]["mean"] is not None]
        ys = [series[y]["mean"] for y in xs]
        ref = _is_ref(rows, zid)
        color = ZONE_COLOR.get(zid, "#5F5F5A")
        # Okabe-Ito yellow is invisible as a thin line on white: give light
        # colours a dark halo rather than swapping the colour-blind-safe palette.
        if _is_light(color):
            ax.plot(xs, ys, linewidth=(2.0 if ref else 1.6) + 1.6, color="#1A1A1A",
                    linestyle="-" if ref else "--", zorder=(3 if ref else 2) - 0.5,
                    solid_capstyle="round")
        ax.plot(xs, ys, marker="o", markersize=3.2, linewidth=2.0 if ref else 1.6,
                linestyle="-" if ref else "--",
                color=color,
                markeredgecolor="#1A1A1A" if _is_light(color) else color,
                markeredgewidth=0.6,
                label=f"{ZONE_LABEL.get(zid, zid)}{' (reference)' if ref else ''}",
                zorder=3 if ref else 2)

        # ring the years whose valid-pixel share fell below the threshold
        flagged = [(y, series[y]["mean"]) for y in xs
                   if series[y]["totalPixels"]
                   and series[y]["validPixels"] < low * series[y]["totalPixels"]]
        if flagged:
            ax.scatter([f[0] for f in flagged], [f[1] for f in flagged],
                       s=58, facecolors="none", edgecolors="#8A5A00",
                       linewidths=1.0, zorder=4)

    # A zone with no detected recovery has no line to draw.
    for zid, year in (meta.get("rehabYearInferred") or {}).items():
        if year is None:
            continue
        ax.axvline(year, color=ZONE_COLOR.get(zid, "#5F5F5A"), alpha=0.25,
                   linewidth=1.0, linestyle=":", zorder=1)

    ax.set_xlabel("Year")
    ax.set_ylabel(f"Mean {index} (dry season, Jan–Mar)")
    ax.set_title(f"Mean {index} per zone, Kwale dune rehabilitation, "
                 f"{years[0]}–{years[-1]}", fontsize=12, loc="left")
    ax.grid(True, color="#D9D9D4", linewidth=0.6)
    ax.set_axisbelow(True)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    ax.legend(fontsize=8, frameon=False, ncol=2, loc="lower left")
    ax.annotate("rings: < %d%% valid pixels   dotted: inferred rehabilitation year"
                % round(low * 100),
                xy=(0.0, -0.16), xycoords="axes fraction", fontsize=8, color="#5F5F5A")

    fig.tight_layout()
    import os
    os.makedirs(os.path.dirname(out), exist_ok=True)
    fig.savefig(out, bbox_inches="tight")
    print(f"wrote {out}")


def _is_light(hex_color, threshold=0.55):
    """WCAG relative luminance, matching src/utils/color.ts."""
    v = hex_color.lstrip("#")
    def ch(pair):
        c = int(pair, 16) / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(v[0:2]) + 0.7152 * ch(v[2:4]) + 0.0722 * ch(v[4:6]) > threshold


def _is_ref(rows, zid):
    return any(r["zoneId"] == zid and r.get("zoneType") == "reference" for r in rows)


if __name__ == "__main__":
    main(*(sys.argv[1:] or ["NDVI"]))
