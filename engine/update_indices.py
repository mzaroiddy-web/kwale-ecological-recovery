"""Kwale Ecological Recovery - Earth Engine engine (scheduled run).

Computes yearly dry-season NDVI/SAVI/LST composites from Landsat 5/7/8/9 Collection 2
Level-2, CHIRPS v3 October-March season rainfall anomalies (vs. 1991-2020 climatology), zone
statistics, scene lists and inferred rehabilitation years. Writes
public/data/{stats,scenes,chirps,change_stats,tests,validation,meta}.json, classified vector index
layers to public/data/index_vectors/<INDEX>/<year>.geojson and classified change
layers to public/data/change_vectors/<INDEX>/<from>_<to>.geojson.

Geometries are read from the same public/data/*.geojson the front end uses, so the
two cannot drift apart and no Earth Engine asset or staging bucket is required.

Usage:  python engine/update_indices.py [incremental|full]
Env:    EE_PROJECT (e.g. environmental-audit-499215) - required, no default
Auth:   EE_SERVICE_ACCOUNT_KEY (JSON key, optional) - otherwise Application
        Default Credentials (gcloud login locally, Workload Identity on GitHub).
"""
import datetime
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ee

import stats_tests
import validation

OUT = "public/data"
GEO = OUT                                  # zone/water/study-area GeoJSON live here

START_YEAR, SEASON = 2000, (1, 3)          # Jan-Mar dry season
MAX_SCENE_CLOUD = 60                       # scene-level filter (%); pixels masked via QA_PIXEL
USE_L7 = True                              # Landsat 7 (SLC-off gaps after May 2003)
HARMONISE = True                           # Roy et al. (2016) TM/ETM+ -> OLI coefficients
EDGE_BUFFER_M = -30                        # shrink zones by one pixel to avoid mixed edge pixels
CRS = "EPSG:32637"                         # Landsat grid (UTM 37N, negative northings)
LOW_QUALITY = 0.7                          # valid-pixel fraction below which a year is flagged
# Floor below which a zone-year mean is published as null instead of a number.
#
# This is not a change to the flagging rule above, which stays "flagged, shown
# and never dropped". It is a floor underneath it, for the case where there is no
# value left to flag. Central Dune's 2001 LST was published as 20.12 C -- against
# 30 to 42 C in every other year -- computed from 9 valid pixels out of 1,666,
# a 0.55% share. Those survivors are cloud-edge residue, and cloud tops are cold,
# so the figure is a measurement of cloud. A mean over 0.55% of a zone is not a
# low-quality estimate of that zone; it is not an estimate of that zone at all.
MIN_VALID_FRACTION = 0.05
REHAB_RISE = 0.1                           # NDVI a zone must gain above its minimum to count
REHAB_SUSTAIN = 2                          # ...and hold for this many consecutive years
BASELINE_YEARS = (2000, 2012)              # pre-mining reference window for the baseline ratio

INDICES = ("NDVI", "SAVI", "LST")
VEG_PALETTE = ["8C510A", "D8B365", "F6E8C3", "C7E9C0", "74C476", "238B45", "00441B"]
LST_PALETTE = ["2B83BA", "67A9CF", "ABDDA4", "FEE08B", "FDAE61", "F46D43", "D73027"]
VIS = {
    "NDVI": {"min": -0.1, "max": 0.9, "palette": VEG_PALETTE},
    "SAVI": {"min": -0.1, "max": 1.0, "palette": VEG_PALETTE},
    # 20-50 C spans every value the dry-season thermal composites actually
    # produce, pit and tailings included, so one fixed domain can be used in
    # the app, the report and the forecast without any of them rescaling.
    "LST":  {"min": 20.0, "max": 50.0, "palette": LST_PALETTE},
}

KEEP = ["system:time_start", "LANDSAT_PRODUCT_ID", "DATE_ACQUIRED", "CLOUD_COVER", "SPACECRAFT_ID"]
COLLECTIONS = {
    "LT05": "LANDSAT/LT05/C02/T1_L2",
    "LE07": "LANDSAT/LE07/C02/T1_L2",
    "LC08": "LANDSAT/LC08/C02/T1_L2",
    "LC09": "LANDSAT/LC09/C02/T1_L2",
}

# ---- CHIRPS rainfall configuration ----
# CHIRPS version 3, and only version 3: v2.0 and v3 differ in both the satellite
# retrieval and the station blending, so a series that mixed them would show a
# step change at the join that no weather produced.
#
# The PENTAD collection rather than V3/DAILY_SAT, for one reason: DAILY_SAT
# begins on 1998-01-01, which makes the 1991-2020 climatology impossible, and a
# shorter baseline is not a cosmetic difference -- the 1999-2020 normal for this
# area is 473.8 mm per season against 500.6 mm for 1991-2020, so every anomaly
# would sit about 5.6 percentage points high. PENTAD carries the same v3 data
# back to 1981 and produces *identical* season totals: checked against
# DAILY_SAT for the 2020, 2024 and 2026 seasons, the two agree to 0.0 mm.
#
# Pentads never straddle a month boundary -- each month is split into six, the
# last running from the 26th to the month end -- so an October-to-March window
# is a whole number of pentads and the total is exact, not an approximation.
CHIRPS_COLLECTION = "UCSB-CHC/CHIRPS/V3/PENTAD"
CHIRPS_VERSION = "3.0"
CHIRPS_CITATION = ("Climate Hazards Center Infrared Precipitation with Stations "
                   "version 3, doi:10.15780/G2JQ0P (2025)")
CHIRPS_BAND = "precipitation"              # mm per pentad
CHIRPS_CLIM_YEARS = (1991, 2020)           # 30-year WMO standard normal baseline
CHIRPS_SCALE = 5566                        # native ~0.05 deg CHIRPS grid
# The rain that determines how a Jan-Mar season looks falls in the short rains of
# the preceding October-December and the first months of the year itself, so the
# season total runs from 1 October of year-1 to 31 March of year. The climatology
# is the mean of the same October-March window across CHIRPS_CLIM_YEARS, never a
# calendar-year total, so anomaly and season are measured over the same months.
CHIRPS_SEASON_START = (10, 1)              # 1 October of the preceding year
CHIRPS_SEASON_END = (4, 1)                 # exclusive: through 31 March

# ---- vector index layers (display only; statistics stay at 30 m) ----
ANALYSIS_SCALE = 30                        # native Landsat grid, used inside the zones
CONTEXT_SCALE = 60                         # coarser shading across the rest of the study area
FALLBACK_SCALE = 90                        # retry scale if a year fragments past the getInfo cap
COORD_PRECISION = 5                        # ~1 m
MIN_POLYGON_PIXELS = 2                     # drop single-pixel speckle from the display layer
VECTOR_DIR = "index_vectors"


def init():
    project = os.environ["EE_PROJECT"]
    key = os.environ.get("EE_SERVICE_ACCOUNT_KEY")
    if key:
        creds = ee.ServiceAccountCredentials(json.loads(key)["client_email"], key_data=key)
    else:
        import google.auth
        creds, _ = google.auth.default(scopes=[
            "https://www.googleapis.com/auth/earthengine",
            "https://www.googleapis.com/auth/cloud-platform",
        ])
    ee.Initialize(creds, project=project)


def below_valid_floor(mean, valid, total):
    """Is this zone-year mean computed from too little of the zone to mean anything?

    True only when a mean exists and the valid share is under MIN_VALID_FRACTION.
    A missing mean is already absent and needs no floor; a zone with no pixels at
    all is a different problem and is not reported as a floor breach.
    """
    if mean is None or not total:
        return False
    return (valid / total) < MIN_VALID_FRACTION


def load_geojson(name):
    with open(os.path.join(GEO, name), encoding="utf-8") as fh:
        return ee.FeatureCollection(json.load(fh))


def cloud_clear_mask(img, radsat_mask=0):
    qa = img.select("QA_PIXEL")
    clear = (qa.bitwiseAnd(1 << 0).eq(0)                 # fill
             .And(qa.bitwiseAnd(1 << 1).eq(0))           # dilated cloud
             .And(qa.bitwiseAnd(1 << 2).eq(0))           # cirrus (OLI only)
             .And(qa.bitwiseAnd(1 << 3).eq(0))           # cloud
             .And(qa.bitwiseAnd(1 << 4).eq(0)))          # cloud shadow
    if radsat_mask:
        clear = clear.And(img.select("QA_RADSAT").bitwiseAnd(radsat_mask).eq(0))
    return clear


def scale_lst(img, st_band, clear_mask):
    """USGS Collection 2 Level-2 surface temperature -> Celsius."""
    lst = img.select(st_band).multiply(0.00341802).add(149.0).subtract(273.15).rename("LST")
    valid_range = lst.gt(10.0).And(lst.lt(65.0))
    return lst.updateMask(clear_mask).updateMask(valid_range)


def prep_tm(img):                                        # Landsat 5/7: red B3, NIR B4, thermal ST_B6
    clear_sr = cloud_clear_mask(img, (1 << 2) | (1 << 3))
    clear_st = cloud_clear_mask(img, 1 << 5)
    sr = img.select(["SR_B3", "SR_B4"]).multiply(0.0000275).add(-0.2).updateMask(clear_sr)
    red, nir = sr.select("SR_B3"), sr.select("SR_B4")
    if HARMONISE:
        red, nir = red.multiply(0.9047).add(0.0061), nir.multiply(0.8462).add(0.0412)
    valid_sr = red.gte(0.0).And(red.lte(1.0)).And(nir.gte(0.0)).And(nir.lte(1.0))
    red, nir = red.updateMask(valid_sr).rename("red"), nir.updateMask(valid_sr).rename("nir")
    lst = scale_lst(img, "ST_B6", clear_st)
    return ee.Image(ee.Image.cat(red, nir, lst).copyProperties(img, KEEP))


def prep_oli(img):                                       # Landsat 8/9: red B4, NIR B5, thermal ST_B10
    clear_sr = cloud_clear_mask(img, (1 << 3) | (1 << 4))
    clear_st = cloud_clear_mask(img)
    sr = img.select(["SR_B4", "SR_B5"]).multiply(0.0000275).add(-0.2).updateMask(clear_sr)
    red, nir = sr.select("SR_B4"), sr.select("SR_B5")
    valid_sr = red.gte(0.0).And(red.lte(1.0)).And(nir.gte(0.0)).And(nir.lte(1.0))
    red, nir = red.updateMask(valid_sr).rename("red"), nir.updateMask(valid_sr).rename("nir")
    lst = scale_lst(img, "ST_B10", clear_st)
    return ee.Image(ee.Image.cat(red, nir, lst).copyProperties(img, KEEP))


def add_indices(img):
    ndvi = img.normalizedDifference(["nir", "red"]).rename("NDVI")
    savi = img.expression(
        "1.5 * (N - R) / (N + R + 0.5)",
        {"N": img.select("nir"), "R": img.select("red")},
    ).rename("SAVI")
    return img.addBands([ndvi, savi])


def build_landsat(region):
    def load(cid, prep):
        return (ee.ImageCollection(cid).filterBounds(region)
                .filter(ee.Filter.calendarRange(SEASON[0], SEASON[1], "month"))
                .filter(ee.Filter.lt("CLOUD_COVER", MAX_SCENE_CLOUD)).map(prep))

    col = (load(COLLECTIONS["LT05"], prep_tm)
           .merge(load(COLLECTIONS["LC08"], prep_oli))
           .merge(load(COLLECTIONS["LC09"], prep_oli)))
    if USE_L7:
        col = col.merge(load(COLLECTIONS["LE07"], prep_tm))
    return col.map(add_indices)


def composite(landsat, land, region, y):
    y = ee.Number(y)
    c = landsat.filter(ee.Filter.calendarRange(y, y, "year"))
    empty = ee.Image.constant([0, 0, 0]).rename(list(INDICES)).updateMask(ee.Image(0))
    img = ee.Image(ee.Algorithms.If(c.size().gt(0), c.select(list(INDICES)).median(), empty))
    return img.toFloat().updateMask(land).clip(region).set({"year": y, "n_scenes": c.size()})


def fetch_year_stats(landsat, land, region, zones, years):
    """One request per year to avoid Earth Engine concurrent aggregation limits."""
    reducer = (ee.Reducer.mean().combine(ee.Reducer.stdDev(), "", True)
               .combine(ee.Reducer.count(), "", True))

    def year_stats(y):
        comp = composite(landsat, land, region, y)
        img = comp.addBands(ee.Image(1).updateMask(land).rename("total").toFloat())
        fc = img.reduceRegions(collection=zones, reducer=reducer, scale=30, crs=CRS)
        return fc.map(lambda f: ee.Feature(None, f.toDictionary())
                      .set({"year": ee.Number(y).toInt(), "n_scenes": comp.get("n_scenes")}))

    feats = []
    for y in years:
        for attempt in (1, 2, 3):
            try:
                feats.extend(year_stats(y).getInfo()["features"])
                break
            except ee.EEException as err:
                if attempt == 3:
                    raise
                wait = 5 * attempt
                print(f"   {y}: {str(err)[:60]} - retrying in {wait}s")
                time.sleep(wait)
        print(f"   {y}: stats fetched")
    return feats


# ---------------------------------------------------------------------------
# CHIRPS annual rainfall & anomaly (%)
# ---------------------------------------------------------------------------

def classify_rainfall_regime(anom_pct):
    """Wet/dry class for a season total, as a percentage anomaly.

    Deliberately named for the observed departure only. Earlier labels named a
    climate driver ("El Nino / pIOD"), which asserted a cause this project never
    tests: a wet season here is evidence of rain, not of a driver, and CHIRPS
    totals cannot attribute one.
    """
    if anom_pct <= -25:
        return "Very Dry"
    if anom_pct <= -15:
        return "Dry"
    if anom_pct <= -5:
        return "Below Normal"
    if anom_pct >= 25:
        return "Very Wet"
    if anom_pct >= 10:
        return "Wet"
    if anom_pct >= 5:
        return "Slightly Wet"
    return "Near Normal"


def chirps_season_bounds(year):
    """The October(year-1)-March(year) window for a given season, as ee.Dates."""
    start = ee.Date.fromYMD(ee.Number(year).subtract(1), CHIRPS_SEASON_START[0],
                            CHIRPS_SEASON_START[1])
    end = ee.Date.fromYMD(ee.Number(year), CHIRPS_SEASON_END[0], CHIRPS_SEASON_END[1])
    return start, end


def chirps_latest_date(collection):
    """The last day the collection actually covers, as an ISO date string.

    A pentad image is stamped with its first day but carries five days of rain,
    so the covered period ends four days after the newest stamp. Getting this
    wrong would publish a season total that silently omits its final days.
    """
    newest = ee.Image(collection.sort("system:time_start", False).first())
    stamp = ee.Date(newest.get("system:time_start"))
    # Pentads are 5 days except the last of a month, which can be 3 to 6; using
    # the pentad's own end avoids assuming a fixed length.
    end = stamp.advance(1, "month").update(day=1).advance(-1, "day")
    covered = ee.Date(ee.Algorithms.If(
        stamp.advance(4, "day").millis().lt(end.millis()),
        stamp.advance(4, "day"), end))
    return covered.format("YYYY-MM-dd").getInfo()


def chirps_complete_seasons(years, latest_covered):
    """Split seasons into those whose 31 March the collection covers, and the rest.

    A season is only publishable once its final day is in the data. Without this
    gate a half-finished season appears as a severe drought simply because
    January to March has not happened yet, which is the most misleading thing
    this series could do.

    Dates are ISO strings, so a lexicographic comparison is a chronological one.
    """
    if not latest_covered:
        return [], list(years)
    complete = [y for y in years if f"{y}-03-31" <= latest_covered]
    return complete, [y for y in years if y not in complete]


def fetch_chirps_series(region, years):
    """CHIRPS season rainfall (mm) and anomaly (%) per season.

    One regional series, never per zone: CHIRPS cells are ~5.5 km across, wider
    than most of the zones, so a per-zone value would be the same number
    relabelled and would imply spatial detail the data does not carry.

    A season is only published once the collection covers its 31 March, so a
    half-finished season cannot appear as a drought. The newest published season
    is still marked preliminary: version 3 is near-real-time, and its values are
    revised as station reports arrive.
    """
    if not years:
        return [], {}

    chirps = ee.ImageCollection(CHIRPS_COLLECTION).filterBounds(region).select(CHIRPS_BAND)
    latest = chirps_latest_date(chirps)
    c_start, c_end = CHIRPS_CLIM_YEARS

    complete, dropped = chirps_complete_seasons(years, latest)
    if dropped:
        print(f"CHIRPS: {CHIRPS_COLLECTION} covers to {latest}; "
              f"seasons {dropped} are incomplete and excluded")
    if not complete:
        return [], {"latestCoveredDate": latest, "excludedSeasons": dropped}

    # Climatology over the SAME October-March window, averaged across the
    # baseline seasons, so the anomaly compares like with like.
    clim_seasons = []
    for cy in range(c_start, c_end + 1):
        start, end = chirps_season_bounds(cy)
        clim_seasons.append(chirps.filterDate(start, end).sum())
    clim_img = ee.ImageCollection(clim_seasons).mean().rename("clim_mm")

    clim_mean = clim_img.reduceRegion(
        reducer=ee.Reducer.mean(), geometry=region, scale=CHIRPS_SCALE, maxPixels=1e9
    ).getInfo().get("clim_mm")

    if not clim_mean:
        return [], {"latestCoveredDate": latest, "excludedSeasons": dropped}

    def year_feature(y):
        y = ee.Number(y)
        start, end = chirps_season_bounds(y)
        yr_col = chirps.filterDate(start, end)
        rain_img = ee.Image(ee.Algorithms.If(
            yr_col.size().gt(0),
            yr_col.sum().rename("rain_mm"),
            ee.Image.constant(0).rename("rain_mm").updateMask(ee.Image(0)),
        ))
        stats = rain_img.reduceRegion(
            reducer=ee.Reducer.mean(), geometry=region, scale=CHIRPS_SCALE, maxPixels=1e9
        )
        return ee.Feature(None, {"year": y.toInt(), "rain_mm": stats.get("rain_mm")})

    fc = ee.FeatureCollection(ee.List(complete).map(year_feature)).getInfo()["features"]
    series = []
    for f in fc:
        p = f["properties"]
        rain_mm = p.get("rain_mm")
        if rain_mm is None:
            continue
        anom_pct = ((rain_mm - clim_mean) / clim_mean) * 100.0
        series.append({
            "year": int(p["year"]),
            "seasonLabel": f"Oct {int(p['year']) - 1} - Mar {int(p['year'])}",
            "rainfallMm": round(rain_mm, 1),
            "climMm": round(clim_mean, 1),
            "anomalyPct": round(anom_pct, 2),
            "regime": classify_rainfall_regime(anom_pct),
            "preliminary": False,
        })
    series.sort(key=lambda r: r["year"])
    if series:
        # Near-real-time: the newest season's value can still be revised.
        series[-1]["preliminary"] = True

    print(f"CHIRPS v{CHIRPS_VERSION}: {len(series)} seasons "
          f"(Oct-Mar baseline {clim_mean:.1f} mm/season, covered to {latest}, "
          f"newest season {series[-1]['year'] if series else '-'} preliminary)")
    return series, {
        "latestCoveredDate": latest,
        "excludedSeasons": dropped,
        "preliminarySeason": series[-1]["year"] if series else None,
    }


# ---------------------------------------------------------------------------
# vector index layers
# ---------------------------------------------------------------------------

def class_breaks(index):
    """Lower edge of each palette class across the index display domain."""
    lo, hi = VIS[index]["min"], VIS[index]["max"]
    n_classes = len(VIS[index]["palette"])
    step = (hi - lo) / n_classes
    return [lo + step * i for i in range(n_classes)]


def classify(img, index):
    """Bin a composite into the palette classes, keeping the composite's mask."""
    classed = ee.Image(0)
    for i, edge in enumerate(class_breaks(index)):
        classed = classed.where(img.gte(edge), i)
    return classed.updateMask(img.mask()).toByte().rename("c")


def round_geometry(geom, nd=COORD_PRECISION):
    t = geom.get("type")
    if t == "Polygon":
        return {"type": t, "coordinates": [[[round(x, nd), round(y, nd)] for x, y in ring]
                                           for ring in geom["coordinates"]]}
    if t == "MultiPolygon":
        return {"type": t, "coordinates": [[[[round(x, nd), round(y, nd)] for x, y in ring]
                                            for ring in poly] for poly in geom["coordinates"]]}
    return geom


def vectorise(classed, geometry, scale):
    """Classified pixels to polygons, with display-only tidying."""
    vec = classed.reduceToVectors(geometry=geometry, scale=scale, geometryType="polygon",
                                  eightConnected=False, labelProperty="c",
                                  maxPixels=1e9, crs=CRS)
    min_area = MIN_POLYGON_PIXELS * scale * scale
    vec = vec.map(lambda f: f.set("a", f.geometry().area(scale / 4)))
    vec = vec.filter(ee.Filter.gte("a", min_area))
    return vec.map(lambda f: f.simplify(scale / 2))


def vector_features(classed, geometry, scale):
    """Vectorise one extent, falling back to a coarser scale if it fragments too far."""
    attempts = [scale] + [s for s in (FALLBACK_SCALE, FALLBACK_SCALE * 2) if s > scale]
    for i, attempt_scale in enumerate(attempts):
        last = i == len(attempts) - 1
        try:
            gj = vectorise(classed, geometry, attempt_scale).getInfo()
        except ee.EEException as err:
            if "5000 elements" not in str(err):
                raise
            if not last:
                print(f"      fragmented at {attempt_scale} m, retrying at {attempts[i + 1]} m")
                continue
            print(f"      still fragmented at {attempt_scale} m - skipping this layer")
            return [], attempt_scale
        feats = [{"type": "Feature",
                  "properties": {"c": int(f["properties"]["c"]), "r": attempt_scale},
                  "geometry": round_geometry(f["geometry"])}
                 for f in gj["features"] if f.get("geometry")]
        return feats, attempt_scale
    return [], scale


def write_vector_layer(landsat, land, region, context_geom, zones_geom, index, year):
    """One GeoJSON per index-year: coarse study-area context (excluding zones) plus 30 m zone detail."""
    classed = classify(composite(landsat, land, region, year).select(index), index)
    context, context_scale = vector_features(classed, context_geom, CONTEXT_SCALE)
    detail, detail_scale = vector_features(classed, zones_geom, ANALYSIS_SCALE)

    payload = {
        "type": "FeatureCollection",
        "index": index, "year": year,
        "contextScaleM": context_scale, "detailScaleM": detail_scale,
        "features": context + detail,
    }

    path = os.path.join(OUT, VECTOR_DIR, index)
    os.makedirs(path, exist_ok=True)
    target = os.path.join(path, f"{year}.geojson")
    with open(target, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))
    size_kb = os.path.getsize(target) / 1024
    print(f"   {index} {year}: {len(context)} context + {len(detail)} zone polygons, "
          f"{size_kb:.0f} KB")
    return {
        "index": index, "year": year, "polygons": len(context) + len(detail),
        "contextScaleM": context_scale, "detailScaleM": detail_scale,
        "sizeKb": round(size_kb, 1),
    }


# ---------------------------------------------------------------------------
# Sentinel-2: an independent check on the Landsat series
# ---------------------------------------------------------------------------
# Same January-March season, same zones, same reducer, but a different
# instrument at 10 m. Only NDVI and SAVI: Sentinel-2 carries no thermal band,
# so LST has no Sentinel-2 counterpart to compare against.

S2_COLLECTION = "COPERNICUS/S2_SR_HARMONIZED"
S2_SCALE = 10
S2_INDICES = ("NDVI", "SAVI")
S2_MAX_CLOUD = 60                          # scene-level, mirroring MAX_SCENE_CLOUD
# Scene Classification Layer codes to drop: no data, saturated, cloud shadow,
# cloud medium and high probability, thin cirrus, snow. Vegetation, bare soil,
# water and unclassified are kept, exactly as the Landsat QA_PIXEL mask keeps
# everything that is not cloud or fill.
S2_SCL_DROP = (0, 1, 3, 8, 9, 10, 11)


def s2_mask(img):
    scl = img.select("SCL")
    keep = ee.Image(1)
    for code in S2_SCL_DROP:
        keep = keep.And(scl.neq(code))
    sr = img.select(["B4", "B8"]).multiply(0.0001).updateMask(keep)
    red = sr.select("B4").rename("red")
    nir = sr.select("B8").rename("nir")
    valid = red.gte(0.0).And(red.lte(1.0)).And(nir.gte(0.0)).And(nir.lte(1.0))
    red, nir = red.updateMask(valid), nir.updateMask(valid)
    ndvi = nir.subtract(red).divide(nir.add(red)).rename("NDVI")
    savi = (nir.subtract(red).multiply(1.5)
            .divide(nir.add(red).add(0.5)).rename("SAVI"))
    return ee.Image.cat(ndvi, savi).copyProperties(img, ["system:time_start"])


def build_sentinel2(region):
    return (ee.ImageCollection(S2_COLLECTION).filterBounds(region)
            .filter(ee.Filter.calendarRange(SEASON[0], SEASON[1], "month"))
            .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", S2_MAX_CLOUD))
            .map(s2_mask))


def fetch_s2_zone_means(s2, land, region, zones, years):
    """Zone means per year from Sentinel-2, one request per year."""
    out = []
    usable = [y for y in years if y >= validation.S2_START_YEAR]
    if not usable:
        return out

    for y in usable:
        col = s2.filter(ee.Filter.calendarRange(y, y, "year"))
        empty = (ee.Image.constant([0, 0]).rename(list(S2_INDICES))
                 .updateMask(ee.Image(0)))
        img = ee.Image(ee.Algorithms.If(
            col.size().gt(0), col.select(list(S2_INDICES)).median(), empty))
        # Same land mask and the same inward-buffered zones as Landsat, so the
        # comparison is between sensors and not between footprints.
        img = img.toFloat().updateMask(land).clip(region)
        try:
            fc = img.reduceRegions(collection=zones, reducer=ee.Reducer.mean(),
                                   scale=S2_SCALE, crs=CRS).getInfo()
        except ee.EEException as err:
            print(f"   Sentinel-2 {y}: {str(err)[:70]} - skipped")
            continue
        n = 0
        for f in fc["features"]:
            p = f["properties"]
            for index in S2_INDICES:
                value = p.get(index)
                if value is None:
                    continue
                out.append({"zoneId": p["zone_id"], "index": index,
                            "year": y, "mean": round(value, 6)})
                n += 1
        print(f"   Sentinel-2 {y}: {n} zone-index means")
    return out


# ---------------------------------------------------------------------------
# change detection
# ---------------------------------------------------------------------------
# Saved, never computed in the browser. A change layer is a difference between
# two multi-year composites over the whole study area; doing that client-side
# would mean shipping both epochs' rasters and differencing them per view.

CHANGE_EPOCHS = (2000, 2005, 2010, 2015, 2020, 2025)
# Iddy's thesis covers 2013-2026, which no pair of five-yearly epochs spans, so
# it is carried as an explicit extra interval rather than by moving the epochs.
CHANGE_EXTRA_INTERVALS = ((2013, 2026),)
EPOCH_HALF_WIDTH = 1                       # 3-year window centred on the epoch
CHANGE_DIR = "change_vectors"

# (moderate, strong) thresholds. A single cloudy year can move a one-year NDVI
# mean by more than 0.05, which is why an epoch is a 3-year median rather than a
# single year: the thresholds are only meaningful against a composite that has
# had a bad season averaged out of it.
CHANGE_THRESHOLDS = {
    "NDVI": (0.05, 0.15),
    "SAVI": (0.05, 0.15),
    "LST": (1.0, 3.0),                     # degrees Celsius
}
# For vegetation a rise is improvement. For land surface temperature it is the
# opposite: warming is the degradation signal, so the sign is flipped before
# classing and "loss" means warmer.
CHANGE_INVERTED = {"NDVI": False, "SAVI": False, "LST": True}

# Class order is fixed: 0 is the worst, 4 is the best, 2 is stable. The engine
# writes the integer; the palette and labels travel in meta.json so the app and
# the report cannot disagree with the data about what a class means.
CHANGE_CLASSES = (
    (0, "strong_loss", "Strong loss"),
    (1, "loss", "Loss"),
    (2, "stable", "Stable"),
    (3, "gain", "Gain"),
    (4, "strong_gain", "Strong gain"),
)
# Brown-white-green for vegetation; blue-white-red for temperature, with
# warming red. Both are colour-blind safe diverging ramps.
#
# Both arrays are indexed by CLASS CODE, not by the sign of the delta, so entry
# 0 is always "strong loss" and entry 4 always "strong gain". For LST that
# means the red end sits at index 0: loss is warming there, because the sign is
# flipped before classing. Listing the thermal ramp blue-first would paint the
# hottest ground the coolest colour.
CHANGE_PALETTE_VEG = ["8C510A", "D8B365", "F5F5F5", "7FBC41", "276419"]
CHANGE_PALETTE_LST = ["B2182B", "EF8A62", "F5F5F5", "67A9CF", "2166AC"]


def epoch_window(epoch, years):
    """The years averaged into one epoch: 3 centred on it, clipped to what exists.

    Clipping matters at both ends. 2000 is the first year of the record, so its
    window is 2000-2001; the newest epoch loses its forward year until that
    season has closed.
    """
    available = set(years)
    return [y for y in range(epoch - EPOCH_HALF_WIDTH, epoch + EPOCH_HALF_WIDTH + 1)
            if y in available]


def change_intervals(years):
    """Consecutive epoch pairs plus the explicit extras, keeping only usable ones."""
    usable = [e for e in CHANGE_EPOCHS if epoch_window(e, years)]
    intervals = list(zip(usable, usable[1:]))
    for a, b in CHANGE_EXTRA_INTERVALS:
        if epoch_window(a, years) and epoch_window(b, years) and (a, b) not in intervals:
            intervals.append((a, b))
    return intervals


def epoch_composite(landsat, land, region, epoch, years):
    """Median across the annual composites in this epoch's window."""
    window = epoch_window(epoch, years)
    if not window:
        return None, []
    imgs = [composite(landsat, land, region, y).select(list(INDICES)) for y in window]
    return ee.ImageCollection(imgs).median().toFloat(), window


def classify_change(delta, index):
    """Bin a delta image into the five change classes, keeping the delta's mask."""
    moderate, strong = CHANGE_THRESHOLDS[index]
    # After this flip, positive always means "better".
    d = delta.multiply(-1) if CHANGE_INVERTED[index] else delta
    classed = ee.Image(2)                                  # stable
    classed = classed.where(d.lte(-moderate), 1)           # loss
    classed = classed.where(d.lte(-strong), 0)             # strong loss
    classed = classed.where(d.gte(moderate), 3)            # gain
    classed = classed.where(d.gte(strong), 4)              # strong gain
    return classed.updateMask(delta.mask()).toByte().rename("c")


def change_class_of(delta, index):
    """The scalar form of classify_change, for one delta value.

    classify_change does the same thing to an Earth Engine image; both read the
    same thresholds and the same inversion flag. This one exists so the class
    boundaries can be unit-tested without Earth Engine, and so the rule can be
    read in plain Python. A value exactly on a threshold falls into the more
    severe class: |d| == 0.05 is loss or gain, not stable.
    """
    if delta is None:
        return None
    moderate, strong = CHANGE_THRESHOLDS[index]
    d = -delta if CHANGE_INVERTED[index] else delta
    if d <= -strong:
        return 0                                           # strong loss
    if d <= -moderate:
        return 1                                           # loss
    if d >= strong:
        return 4                                           # strong gain
    if d >= moderate:
        return 3                                           # gain
    return 2                                               # stable


def change_palette(index):
    return CHANGE_PALETTE_LST if index == "LST" else CHANGE_PALETTE_VEG


MEAN_DELTA_KEY = "delta_mean"


def read_mean_delta(props):
    """The mean delta out of one reduceRegions feature.

    reduceRegions names every output <band>_<reducer output>, so the mean of the
    band called "delta" is "delta_mean". Renaming the reducer's own output to
    "delta" produced "delta_delta" instead, and reading "delta_mean" then
    silently returned None for every zone and interval: the whole of
    change_stats.json published a null mean delta, and the report's "Mean delta"
    column printed an em dash everywhere.

    So a missing key raises rather than returning None. None is a real answer
    here - a zone with no valid pixels in the interval has no mean - and a bug
    that looks exactly like a real answer is the kind that survives a run.
    """
    if MEAN_DELTA_KEY not in props:
        raise KeyError(
            f"{MEAN_DELTA_KEY} missing from the reduction; got {sorted(props)}. "
            "The reducer output names and this read have drifted apart."
        )
    return props[MEAN_DELTA_KEY]


def change_zone_stats(delta, classed, zones, index, y_from, y_to):
    """Per-zone mean delta and the share of each zone's area in each class."""
    img = delta.rename("delta").addBands(classed)
    reducer = (ee.Reducer.mean()
               .combine(ee.Reducer.frequencyHistogram().setOutputs(["hist"]), "", True))
    fc = img.reduceRegions(collection=zones, reducer=reducer,
                           scale=ANALYSIS_SCALE, crs=CRS)
    out = []
    for f in fc.getInfo()["features"]:
        p = f["properties"]
        hist = p.get("c_hist") or {}
        total = sum(hist.values())
        shares = {}
        for code, key, _label in CHANGE_CLASSES:
            n = hist.get(str(code), 0.0)
            shares[key] = round(100.0 * n / total, 2) if total else None
        mean_delta = read_mean_delta(p)
        out.append({
            "zoneId": p["zone_id"],
            "zoneType": p.get("type"),
            "index": index,
            "from": y_from,
            "to": y_to,
            "meanDelta": round(mean_delta, 6) if mean_delta is not None else None,
            "validPixels": int(total),
            "classPct": shares,
        })
    return out


def write_change_layer(landsat, land, region, context_geom, zones_geom, zones,
                       index, y_from, y_to, years):
    """One GeoJSON per index-interval, vectorised exactly like the index layers."""
    early, win_from = epoch_composite(landsat, land, region, y_from, years)
    late, win_to = epoch_composite(landsat, land, region, y_to, years)
    if early is None or late is None:
        print(f"   {index} {y_from}->{y_to}: no imagery in one epoch - skipped")
        return None

    # Water is already masked: `land` paints the water bodies out of every
    # annual composite, so the difference inherits that mask.
    delta = late.select(index).subtract(early.select(index)).rename("delta")
    classed = classify_change(delta, index)

    context, context_scale = vector_features(classed, context_geom, CONTEXT_SCALE)
    detail, detail_scale = vector_features(classed, zones_geom, ANALYSIS_SCALE)

    payload = {
        "type": "FeatureCollection",
        "index": index, "from": y_from, "to": y_to,
        "epochWindows": {str(y_from): win_from, str(y_to): win_to},
        "contextScaleM": context_scale, "detailScaleM": detail_scale,
        "features": context + detail,
    }
    path = os.path.join(OUT, CHANGE_DIR, index)
    os.makedirs(path, exist_ok=True)
    target = os.path.join(path, f"{y_from}_{y_to}.geojson")
    with open(target, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))
    size_kb = os.path.getsize(target) / 1024

    stats = change_zone_stats(delta, classed, zones, index, y_from, y_to)
    print(f"   {index} {y_from}->{y_to}: {len(context)} context + {len(detail)} zone "
          f"polygons, {size_kb:.0f} KB")
    return {
        "index": index, "from": y_from, "to": y_to,
        "polygons": len(context) + len(detail),
        "contextScaleM": context_scale, "detailScaleM": detail_scale,
        "sizeKb": round(size_kb, 1),
        "epochWindows": {str(y_from): win_from, str(y_to): win_to},
        "stats": stats,
    }


def existing_change_layers():
    """Index-intervals already on disk, so an incremental run keeps the rest."""
    found = {}
    base = os.path.join(OUT, CHANGE_DIR)
    if not os.path.isdir(base):
        return found
    for index in sorted(os.listdir(base)):
        if index not in INDICES:
            continue
        folder = os.path.join(base, index)
        if not os.path.isdir(folder):
            continue
        for name in sorted(os.listdir(folder)):
            if name.endswith(".geojson"):
                found[f"{index}:{name[:-len('.geojson')]}"] = True
    return found


def change_targets(mode, years, end_year):
    """Which index-intervals this run must rebuild.

    A monthly run only touches intervals whose epochs actually moved. Only the
    newest season's data is new, so an interval needs rebuilding when that year
    falls inside either epoch's window -- or when its file is missing, which also
    backfills a layer that an earlier run skipped.
    """
    on_disk = existing_change_layers()
    targets = []
    for y_from, y_to in change_intervals(years):
        windows = set(epoch_window(y_from, years)) | set(epoch_window(y_to, years))
        for index in INDICES:
            key = f"{index}:{y_from}_{y_to}"
            if mode == "full" or end_year in windows or key not in on_disk:
                targets.append((index, y_from, y_to))
    return targets


def good_series(rows, zone_id, index):
    """Year/value pairs for one zone and index, good-quality observations only."""
    return sorted(
        (r["year"], r["mean"]) for r in rows
        if r["zoneId"] == zone_id and r["index"] == index and r["mean"] is not None
        and r["totalPixels"] > 0 and r["validPixels"] >= LOW_QUALITY * r["totalPixels"]
    )


def detect_rehab_year(rows, zone_id):
    """First year after the NDVI minimum from which recovery is sustained."""
    series = good_series(rows, zone_id, "NDVI")
    if len(series) < REHAB_SUSTAIN + 1:
        return None

    by_year = dict(series)
    min_year, min_value = min(series, key=lambda t: t[1])
    threshold = min_value + REHAB_RISE

    for year in range(min_year + 1, max(by_year) + 1):
        window = [year + k for k in range(REHAB_SUSTAIN)]
        values = [by_year.get(y) for y in window]
        if all(v is not None and v >= threshold for v in values):
            return year
    return None


def baseline_means(rows, zone_ids):
    """Each zone's own pre-mining mean, per index, over good-quality years."""
    lo, hi = BASELINE_YEARS
    out = {}
    for zid in zone_ids:
        per_index = {}
        for index in INDICES:
            values = [v for y, v in good_series(rows, zid, index) if lo <= y <= hi]
            if values:
                per_index[index] = round(sum(values) / len(values), 6)
        if per_index:
            out[zid] = per_index
    return out


def existing_layers():
    """Every active index-year already on disk, so an incremental run does not drop the rest."""
    found = {}
    base = os.path.join(OUT, VECTOR_DIR)
    if not os.path.isdir(base):
        return found
    for index in sorted(os.listdir(base)):
        if index not in INDICES:
            continue
        folder = os.path.join(base, index)
        if not os.path.isdir(folder):
            continue
        for name in sorted(os.listdir(folder)):
            if not name.endswith(".geojson"):
                continue
            year = name[:-len(".geojson")]
            if year.isdigit():
                found[f"{index}:{int(year)}"] = os.path.getsize(os.path.join(folder, name))
    return found


def load_existing_meta_layers():
    meta_path = os.path.join(OUT, "meta.json")
    if not os.path.isfile(meta_path):
        return {}
    try:
        with open(meta_path, encoding="utf-8") as fh:
            return json.load(fh).get("vectors", {}).get("layers", {})
    except (OSError, json.JSONDecodeError):
        return {}


def main(mode):
    init()

    zones_raw = load_geojson("zones.geojson")
    zones = zones_raw.map(lambda f: f.buffer(EDGE_BUFFER_M))
    water = load_geojson("water.geojson")
    region = load_geojson("study_area.geojson").geometry()
    zones_geom = zones_raw.geometry()
    context_geom = region.difference(zones_geom, 1)
    land = ee.Image(1).paint(water, 0).selfMask()          # water bodies masked
    landsat = build_landsat(region)

    today = datetime.date.today()
    end_year = today.year if today.month > SEASON[1] else today.year - 1   # completed seasons only
    years = list(range(START_YEAR, end_year + 1))

    # ---- zone statistics ----
    print(f"zone statistics: {len(years)} years x {zones_raw.size().getInfo()} zones")
    feats = fetch_year_stats(landsat, land, region, zones, years)
    rows = []
    withheld = []
    for f in feats:
        p = f["properties"]
        for idx in INDICES:
            valid = int(p.get(f"{idx}_count") or 0)
            total = int(p.get("total_count") or 0)
            mean = p.get(f"{idx}_mean")
            sd = p.get(f"{idx}_stdDev")
            fraction = (valid / total) if total else 0.0
            below_floor = below_valid_floor(mean, valid, total)
            if below_floor:
                withheld.append({
                    "zoneId": p["zone_id"], "index": idx, "year": int(p["year"]),
                    "validPixels": valid, "totalPixels": total,
                    "validFraction": round(fraction, 5),
                    "discardedMean": round(mean, 4),
                })
                mean, sd = None, None
            rows.append({
                "zoneId": p["zone_id"], "zoneType": p.get("type"), "year": int(p["year"]),
                "index": idx, "mean": mean, "sd": sd,
                "validPixels": valid,
                "totalPixels": total,
                "nScenes": int(p.get("n_scenes") or 0),
                # Recorded per row so the app can say why a value is absent
                # rather than rendering an unexplained gap.
                "belowValidFloor": below_floor,
            })
    if withheld:
        print(f"withheld {len(withheld)} zone-year means below "
              f"{MIN_VALID_FRACTION:.0%} valid pixels:")
        for w in withheld:
            print(f"   {w['index']:<5} {w['zoneId']:<16} {w['year']}  "
                  f"{w['validFraction']:.2%} valid  (discarded mean {w['discardedMean']})")
    rows.sort(key=lambda r: (r["zoneId"], r["index"], r["year"]))

    # ---- CHIRPS season rainfall & anomalies ----
    # The Oct-Mar season closes on 31 March, the same date that closes the Jan-Mar
    # Landsat season, so every year already in `years` has a complete rain season.
    # (The old calendar-year total needed December, hence the extra exclusion.)
    chirps_series, chirps_coverage = fetch_chirps_series(region, years)

    # ---- scenes used ----
    sc = ee.FeatureCollection(
        landsat.filter(ee.Filter.calendarRange(START_YEAR, end_year, "year")).map(
            lambda img: ee.Feature(None, {
                "year": ee.Date(img.get("system:time_start")).get("year"),
                "id": img.get("LANDSAT_PRODUCT_ID"), "date": img.get("DATE_ACQUIRED"),
                "cloudPct": img.get("CLOUD_COVER"), "sensor": img.get("SPACECRAFT_ID"),
            }))
    ).getInfo()["features"]
    scenes = {}
    for f in sc:
        p = f["properties"]
        scenes.setdefault(str(int(p["year"])), []).append(
            {k: p[k] for k in ("id", "date", "cloudPct", "sensor")})
    for v in scenes.values():
        v.sort(key=lambda s: s["date"])

    # ---- rehabilitation start inferred from the imagery ----
    mined_ids = sorted({r["zoneId"] for r in rows if r["zoneType"] == "mined"})
    inferred = {zid: detect_rehab_year(rows, zid) for zid in mined_ids}
    baseline = baseline_means(rows, mined_ids)

    # ---- vector index layers (incremental also backfills any missing index-year) ----
    on_disk = existing_layers()
    existing_meta_layers = load_existing_meta_layers()
    if mode == "full":
        targets = [(idx, y) for y in years for idx in INDICES]
    else:
        targets = [
            (idx, y)
            for y in years
            for idx in INDICES
            if y == end_year or f"{idx}:{y}" not in on_disk
        ]

    print(f"vector index layers ({mode}): {len(targets)} layers")
    layers = []
    for idx, y in targets:
        layers.append(write_vector_layer(landsat, land, region, context_geom, zones_geom, idx, y))

    # ---- change detection ----
    ch_targets = change_targets(mode, years, end_year)
    print(f"change layers ({mode}): {len(ch_targets)} layers")
    change_layers = []
    for index, y_from, y_to in ch_targets:
        got = write_change_layer(landsat, land, region, context_geom, zones_geom,
                                 zones, index, y_from, y_to, years)
        if got:
            change_layers.append(got)

    # change_stats.json is merged, not replaced: an incremental run rebuilds only
    # the intervals whose epochs moved, and the rest must survive untouched.
    change_stats_path = os.path.join(OUT, "change_stats.json")
    previous_change_rows = []
    if os.path.isfile(change_stats_path):
        try:
            with open(change_stats_path, encoding="utf-8") as fh:
                previous_change_rows = json.load(fh).get("rows", [])
        except (OSError, json.JSONDecodeError):
            previous_change_rows = []
    rebuilt = {(l["index"], l["from"], l["to"]) for l in change_layers}
    change_rows = [r for r in previous_change_rows
                   if (r.get("index"), r.get("from"), r.get("to")) not in rebuilt]
    for layer in change_layers:
        change_rows.extend(layer["stats"])
    change_rows.sort(key=lambda r: (r["index"], r["from"], r["to"], r["zoneId"]))

    on_disk_change = sorted(existing_change_layers())

    # ---- Sentinel-2 cross-check ----
    print(f"Sentinel-2 cross-check from {validation.S2_START_YEAR}")
    s2 = build_sentinel2(region)
    s2_rows = fetch_s2_zone_means(s2, land, region, zones, years)
    validation_payload = validation.build_validation(
        rows, s2_rows, S2_INDICES, sorted({r["zoneId"] for r in rows}), LOW_QUALITY)
    for index in S2_INDICES:
        ov = validation_payload["perIndex"][index]["overall"]
        print(f"   {index}: n={ov['n']} r={ov['r']} RMSE={ov['rmse']} bias={ov['meanBias']}")

    # ---- statistical tests ----
    # Every analysed zone is compared, contrasts included: whether the active pit
    # differs from the rehabilitated blocks is one of the questions worth asking.
    # The recovery measures still use mined zones only.
    tested_zone_ids = sorted({r["zoneId"] for r in rows})
    tests_payload = stats_tests.build_tests(rows, chirps_series, INDICES, tested_zone_ids)
    kw_line = ", ".join(
        f"{idx} H={tests_payload['perIndex'][idx]['kruskalWallis']['statistic']}"
        f" p={tests_payload['perIndex'][idx]['kruskalWallis']['p']}"
        for idx in INDICES if idx in tests_payload["perIndex"])
    print(f"statistical tests: {kw_line}")

    available = sorted(existing_layers())
    available_set = set(available)
    merged_layers = {k: v for k, v in existing_meta_layers.items() if k in available_set}
    for layer in layers:
        merged_layers[f'{layer["index"]}:{layer["year"]}'] = {
            k: layer[k] for k in ("polygons", "contextScaleM", "detailScaleM", "sizeKb")
        }

    lo_hi = {k: [v["min"], v["max"]] for k, v in VIS.items()}
    palettes = {k: ["#" + c for c in v["palette"]] for k, v in VIS.items()}
    classes = {}
    for idx in VIS:
        breaks = class_breaks(idx)
        pal = VIS[idx]["palette"]
        classes[idx] = [
            {
                "c": i,
                "min": round(edge, 4),
                "max": round(breaks[i + 1], 4) if i + 1 < len(pal) else lo_hi[idx][1],
                "color": "#" + pal[i],
            }
            for i, edge in enumerate(breaks)
        ]

    meta = {
        "years": years,
        "indices": list(INDICES),
        "season": {"startMonth": SEASON[0], "endMonth": SEASON[1]},
        "cloudRule": (f"Scenes < {MAX_SCENE_CLOUD}% cloud; QA_PIXEL fill, cloud, cloud shadow, "
                      "dilated cloud and cirrus masked; saturated Red/NIR/thermal pixels removed"),
        "composite": "median of per-scene indices",
        "harmonisedToOLI": HARMONISE,
        "edgeBufferM": EDGE_BUFFER_M,
        "lowQualityThreshold": LOW_QUALITY,
        "minValidFraction": MIN_VALID_FRACTION,
        "minValidFractionNote": (
            f"A zone-year whose valid-pixel share falls below {MIN_VALID_FRACTION:.0%} is "
            "published with a null mean rather than a number. Between that floor and "
            f"{LOW_QUALITY:.0%} the value is flagged, shown and never dropped. The floor "
            "exists because a mean over a fraction of a per cent of a zone measures the "
            "surviving pixels -- typically cloud edge, which is cold -- and not the zone."),
        "withheldBelowFloor": withheld,
        "collection": [COLLECTIONS[k] for k in ("LT05", "LE07", "LC08", "LC09") if k != "LE07" or USE_L7],
        "palette": ["#" + c for c in VEG_PALETTE],
        "palettes": palettes,
        "domain": lo_hi,
        "chirps": {
            "collection": CHIRPS_COLLECTION,
            "version": CHIRPS_VERSION,
            "citation": CHIRPS_CITATION,
            "band": CHIRPS_BAND,
            "baselineYears": list(CHIRPS_CLIM_YEARS),
            "scaleM": CHIRPS_SCALE,
            "file": "data/chirps.json",
            "latestCoveredDate": chirps_coverage.get("latestCoveredDate"),
            "preliminarySeason": chirps_coverage.get("preliminarySeason"),
            "excludedSeasons": chirps_coverage.get("excludedSeasons", []),
            "versionNote": ("Version 3 throughout. v2.0 and v3 differ in both the satellite "
                            "retrieval and the station blending, so the series is never "
                            "mixed across versions. Version 3 is near-real-time and its "
                            "most recent season is revised as station reports arrive, so "
                            "that season is published marked preliminary."),
            "season": {
                "startMonth": CHIRPS_SEASON_START[0], "endMonth": CHIRPS_SEASON_END[0] - 1,
                "label": "October (previous year) - March",
                "note": ("Season total from 1 October of the preceding year through 31 March, "
                         "against the mean of the same window over "
                         f"{CHIRPS_CLIM_YEARS[0]}-{CHIRPS_CLIM_YEARS[1]}. One regional series: "
                         "CHIRPS cells are wider than most zones, so a per-zone value would "
                         "carry no extra information."),
            },
        },
        "vectors": {
            "urlTemplate": f"data/{VECTOR_DIR}/{{index}}/{{year}}.geojson",
            "classes": classes,
            "analysisScaleM": ANALYSIS_SCALE,
            "contextScaleM": CONTEXT_SCALE,
            "available": available,
            "layers": merged_layers,
            "minPolygonPixels": MIN_POLYGON_PIXELS,
            "note": ("Classified vector polygons, not raster tiles: statistics are computed at "
                     f"{ANALYSIS_SCALE} m, zone detail is cut at {ANALYSIS_SCALE} m and the "
                     f"surrounding study area at {CONTEXT_SCALE} m for file size."),
        },
        "change": {
            "urlTemplate": f"data/{CHANGE_DIR}/{{index}}/{{from}}_{{to}}.geojson",
            "epochs": list(CHANGE_EPOCHS),
            "epochHalfWidth": EPOCH_HALF_WIDTH,
            "epochWindows": {str(e): epoch_window(e, years) for e in CHANGE_EPOCHS},
            "intervals": [{"from": a, "to": b} for a, b in change_intervals(years)],
            "extraIntervals": [{"from": a, "to": b} for a, b in CHANGE_EXTRA_INTERVALS],
            "available": on_disk_change,
            "thresholds": {k: {"moderate": v[0], "strong": v[1]}
                           for k, v in CHANGE_THRESHOLDS.items()},
            "inverted": dict(CHANGE_INVERTED),
            "classes": [
                {"c": code, "key": key, "label": label}
                for code, key, label in CHANGE_CLASSES
            ],
            "palettes": {
                idx: ["#" + c for c in change_palette(idx)] for idx in INDICES
            },
            "statsFile": "data/change_stats.json",
            "note": ("Each epoch is the median of the dry-season composites of the three "
                     "years centred on it, clipped to the years on record. Classes are "
                     "cut at the moderate and strong thresholds above; for LST the sign "
                     "is flipped first, so warming is reported as loss."),
        },
        "validation": {
            "file": "data/validation.json",
            "sensor": S2_COLLECTION,
            "startYear": validation.S2_START_YEAR,
            "indices": list(S2_INDICES),
            "scaleM": S2_SCALE,
            "note": validation.NOTE,
        },
        "tests": {
            "file": "data/tests.json",
            "caveat": stats_tests.CAVEAT,
            "alpha": stats_tests.ALPHA,
        },
        "rehabYearInferred": inferred,
        "rehabRule": (f"First year after a zone's NDVI minimum whose value stays at least "
                      f"{REHAB_RISE} above that minimum for {REHAB_SUSTAIN} consecutive "
                      "good-quality years; null when no such year exists yet"),
        "baseline": {
            "years": list(BASELINE_YEARS),
            "note": ("Each mined zone's own pre-mining mean over good-quality years in this "
                     "window. The dune blocks were never closed-canopy forest, so a ratio "
                     "against the reference forests understates recovery; the baseline ratio "
                     "measures a zone against what it was before it was mined."),
            "means": baseline,
        },
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    }

    os.makedirs(OUT, exist_ok=True)
    for name, obj in (
        ("stats", {"rows": rows}),
        ("scenes", scenes),
        ("chirps", {
            "collection": CHIRPS_COLLECTION,
            "version": CHIRPS_VERSION,
            "citation": CHIRPS_CITATION,
            "baselineYears": list(CHIRPS_CLIM_YEARS),
            "season": {"startMonth": CHIRPS_SEASON_START[0],
                       "endMonth": CHIRPS_SEASON_END[0] - 1,
                       "label": "October (previous year) - March"},
            "latestCoveredDate": chirps_coverage.get("latestCoveredDate"),
            "preliminarySeason": chirps_coverage.get("preliminarySeason"),
            "excludedSeasons": chirps_coverage.get("excludedSeasons", []),
            "rows": chirps_series,
        }),
        ("tests", tests_payload),
        ("validation", validation_payload),
        ("change_stats", {
            "classes": [{"c": c, "key": k, "label": l} for c, k, l in CHANGE_CLASSES],
            "thresholds": {k: {"moderate": v[0], "strong": v[1]}
                           for k, v in CHANGE_THRESHOLDS.items()},
            "rows": change_rows,
        }),
        ("meta", meta),
    ):
        with open(f"{OUT}/{name}.json", "w", encoding="utf-8") as fh:
            json.dump(obj, fh, indent=1)

    print(f"{len(rows)} stat rows, {len(chirps_series)} CHIRPS seasons, "
          f"{sum(len(v) for v in scenes.values())} scenes, "
          f"{len(layers)} index layers, {len(change_layers)} change layers "
          f"({len(change_rows)} change stat rows) written; "
          f"inferred rehab years: {inferred}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "incremental")
