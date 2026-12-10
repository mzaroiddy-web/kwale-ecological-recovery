# Kwale Ecological Recovery

Vegetation recovery at the Base Titanium mineral sands mine, Kwale, Kenya: dry-season
NDVI, SAVI and land surface temperature from Landsat, compared between
mined/rehabilitated dune blocks and natural reference forests, with the active mine pit
and the tailings facility carried as contrasts, 2000 onwards. CHIRPS season rainfall is
published alongside as regional context.

**Live site:** https://mzaroiddy-web.github.io/kwale-ecological-recovery_monitoring_tool/

- Analysis engine: Google Earth Engine, run monthly by GitHub Actions.
- Front end: Vite + TypeScript + MapLibre GL, no UI framework, deployed to GitHub Pages.
- No server and no paid cloud services: the engine commits plain JSON, the site reads it.
  Earth Engine runs under its free research tier, GitHub Actions and Pages under the
  free tier for a public repository, and there is no Cloud Storage bucket, no database
  and no API key anywhere in the build. Nothing the project needs is behind billing.

---

## Architecture

```
engine/update_indices.py          Earth Engine: composites, zonal stats, scene lists,
   │                              inferred rehab years, classified vector index layers,
   │                              epoch change detection
   │  engine/stats_tests.py       Kruskal-Wallis + Dunn, ANOVA + Tukey, correlations
   │  engine/validation.py        Sentinel-2 cross-check, per-year data quality
   │  reads  public/data/*.geojson        (zones, water, study area)
   │  writes public/data/meta.json
   │         public/data/stats.json
   │         public/data/scenes.json
   │         public/data/chirps.json
   │         public/data/change_stats.json
   │         public/data/tests.json
   │         public/data/validation.json
   │         public/data/index_vectors/<INDEX>/<year>.geojson
   │         public/data/change_vectors/<INDEX>/<from>_<to>.geojson
   ▼
.github/workflows/update-indices.yml      monthly cron + manual dispatch
   │  auth: Workload Identity Federation (no service-account key in the repo)
   │  commits any change under public/data
   ▼
.github/workflows/pages.yml               builds the Vite site, deploys to Pages
   │  also triggered by workflow_run of "Update Kwale indices", because a push made with
   │  GITHUB_TOKEN does not fire push workflows
   ▼
src/  StaticIndexService reads those JSON files; one store drives map, figures, tables
```

### Data files

| File | What it carries |
| --- | --- |
| `meta.json` | the study design, palettes, class breaks, baseline window, inferred rehabilitation years, and `meta.change` — the single authority on change class codes, labels, thresholds, inversion and palettes |
| `stats.json` | zonal mean, SD and valid-pixel count per zone, year and parameter |
| `scenes.json` | the Landsat scenes behind each year's composite |
| `chirps.json` | October–March season rainfall and its anomaly against the 1991–2020 climatology, one regional series |
| `change_stats.json` | per-zone mean delta and the share of each change class, per interval |
| `tests.json` | Kruskal–Wallis with Dunn's post-hoc comparisons, one-way ANOVA with Tukey HSD, and the rainfall correlations |
| `validation.json` | the Landsat-against-Sentinel-2 agreement, scenes and valid-pixel share per year, and the coverage ceiling per zone |
| `index_vectors/<INDEX>/<year>.geojson` | the classified composite, for display |
| `change_vectors/<INDEX>/<from>_<to>.geojson` | the classified change surface for one interval |

Nothing restates what `meta.json` publishes. The app reads its class codes, labels and
palettes from there, so a legend cannot claim a boundary the published layer does not
use.

The front end never calls Earth Engine. It reads committed files, so the site is
static, free to host, and still correct if Earth Engine is unreachable.

### Why vector index layers rather than raster tiles

`Export.map.toCloudStorage` needs a Cloud Storage bucket, which needs an open billing
account. This project deliberately has none, so the index is served as **classified
vector polygons** instead: each composite is binned into the seven palette classes and
vectorised.

- Drawn without outlines, they read like a raster.
- They are `interactive: false`, so clicks fall through to the zone polygons and the
  zone info card keeps working over the shading.
- ~1.0 MB raw, ~124 KB gzipped per index-year.
- Statistics are always reduced from the 30 m raster, never from these polygons.

Zone interiors are cut at the native **30 m**; the surrounding study area at 60 m
(90 m where a cloudy year fragments past Earth Engine's 5,000-element `getInfo` cap).
Polygons smaller than two pixels are dropped and the rest simplified at half the cut
scale. Those are display choices only and change no statistic.

If a bucket becomes available later, the raster path is still in the code
(`meta.tiles`, `ApiIndexService.getTiles`) and can be re-enabled without touching the
front end.

---

## What the app shows

**Map.** An `Index | Change` switch. In Index mode the classified composite for one
year, with a continuous legend. In Change mode a classified change surface for one
published interval, with five labelled classes on a diverging ramp: brown–white–green
for NDVI and SAVI, red–white–blue for LST, warming in red. Both modes share one
MapLibre layer, so the opacity slider and the zone outlines behave identically.

Each end of a change interval is the **median of the three years centred on the epoch**,
so a single cloudy season cannot move it. Change and Compare are mutually exclusive: a
change layer already compares two epochs, so the second map would have nothing to show.

**Analysis panel.** Four tabs — Trends, Patterns, Recovery, Data.

- *Patterns* carries the three comparisons the report leads with: a cohort chart of the
  rehabilitated dunes against the reference forests and the active pit, a zone × year
  matrix on the map's own colour ramp, and net change per zone.
- A **period filter** (default the full record, with a `2013–2026 (thesis period)`
  preset) sets the outer window for every chart. The enlarged chart's brush is a zoom
  inside it, so *Reset zoom* returns to the period rather than to all years.

**Report builder.** One A4 portrait document, maps included, in eleven numbered
sections: executive summary, key indicators, trajectories, change detection, zone × year
matrices, accuracy and data quality, statistical tests, rainfall context, limitations and
recommendations, outlook (off by default), conclusion — plus a methods appendix.

- The cover's fields (title, prepared by, institution, date, period) and the editable
  text of sections 9 and 11 are remembered per browser in `localStorage`.
- Every footer carries a real page number and the data version. Pagination is explicit
  in the DOM, because no browser engine exposes a page counter to CSS `content` in a way
  that works everywhere; a map page carries its number inside the SVG credit panel.
- Section 10 extrapolates each block's fitted trend with 95 % prediction intervals, and
  says in its first line that it is arithmetic, not a projection of recovery.
- *Download data (.zip)* exports the CSVs behind the printed tables, including all five
  change classes.

**Contrast zones.** The active mine pit and the tailings storage facility are measured
and charted but excluded from every recovery measure: neither is land under
rehabilitation, and counting either would drag the cohort mean down with ground that was
never rehabilitated.

---

## Cloud setup

### Google Cloud (project `environmental-audit-499215`)

| Item | Value |
| --- | --- |
| Earth Engine API | enabled (noncommercial registration) |
| Service account | `kwale-engine@environmental-audit-499215.iam.gserviceaccount.com` |
| Project roles | `roles/earthengine.writer`, `roles/serviceusage.serviceUsageConsumer` |
| Extra APIs enabled | `iam.googleapis.com`, `sts.googleapis.com`, `iamcredentials.googleapis.com` |
| Workload Identity pool | `github` (global) |
| OIDC provider | `kwale-repo`, issuer `https://token.actions.githubusercontent.com` |
| Provider condition | `assertion.repository == 'kwale-ecological-recovery_monitoring_tool'` |
| Impersonation | that repository holds `roles/iam.workloadIdentityUser` on the service account |

No service-account key exists. GitHub mints a short-lived OIDC token, Google exchanges
it for credentials, and only this one repository is allowed to do so. Nothing here
requires billing.

Earth Engine assets live at `projects/environmental-audit-499215/assets/kwale`
(`study_area`, `water`, `zones`). They are used only by `engine/gee_editor.js`, the
Code Editor inspection script. The scheduled engine does not read them: it reads the
same `public/data/*.geojson` the front end uses, so the two cannot drift apart.

### GitHub (`mzaroiddy-web/kwale-ecological-recovery_monitoring_tool`)

Repository variables (Settings → Secrets and variables → Actions → Variables).
No secrets are needed:

| Variable | Value |
| --- | --- |
| `EE_PROJECT` | `environmental-audit-499215` |
| `WIF_PROVIDER` | `projects/435714610100/locations/global/workloadIdentityPools/github/providers/kwale-repo` |
| `SERVICE_ACCOUNT` | `kwale-engine@environmental-audit-499215.iam.gserviceaccount.com` |

`EE_PROJECT` is the only place the project id is configured; neither the engine nor the
workflow has a fallback.

### GitHub Pages

Enable Pages once in **Settings → Pages** by selecting **GitHub Actions** as the source.
Then `.github/workflows/pages.yml` builds and publishes the site on every push to `main`,
including the monthly data commit. The deploy workflow cannot create the Pages site
without repository-admin permission.

Because a project site is served from the `/kwale-ecological-recovery_monitoring_tool/` subpath,
`vite.config.ts` sets `base: '/kwale-ecological-recovery_monitoring_tool/'` and every fetch goes through
`import.meta.env.BASE_URL`. If the repository is ever renamed again, that `base` must be
renamed with it; change it to `/` only if the site moves to its own domain.

---

## Running it

### Locally

```bash
npm install
npm run dev                 # http://localhost:5173, reads public/data/*.json
npm run build               # type-check + production build
npm test                    # Vitest suite
```

The engine has its own suite, which needs no Earth Engine credentials: the change
classing, epoch windows, statistical tests and the Sentinel-2 cross-check are all pure
functions over fixtures.

```bash
python -m pip install pytest scipy
python -m pytest engine/tests -q
```

The engine needs Python 3.11+ and Application Default Credentials with the Earth
Engine scope:

```bash
python -m pip install earthengine-api google-auth
gcloud auth application-default login --scopes=https://www.googleapis.com/auth/earthengine,https://www.googleapis.com/auth/cloud-platform

EE_PROJECT=environmental-audit-499215 python engine/update_indices.py incremental   # latest season only
EE_PROJECT=environmental-audit-499215 python engine/update_indices.py full          # every year
```

`incremental` writes statistics for every year but index layers only for the newest
season — that is what the monthly cron runs. `full` rewrites every year's layers and
is what you want after changing the zones, the palette or the class breaks.

On Windows, `gcloud`, `gh` and `earthengine` are often not on PATH. They install to:

```
%LOCALAPPDATA%\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd
C:\Program Files\GitHub CLI\gh.exe
%LOCALAPPDATA%\Python\pythoncore-3.14-64\Scripts\earthengine.exe
```

### In CI

Actions tab → **Update Kwale indices** → *Run workflow*, choosing `incremental` or `full`.
Or, with the GitHub CLI:

```bash
gh workflow run update-indices.yml -f mode=full      # or -f mode=incremental
gh run watch <run-id>
```

The cron is `0 3 1 * *` (03:00 UTC on the 1st). The Jan–Mar season only closes in
April, so the first run that adds a new year is the one on 1 May.

### Regenerating the report figure

```bash
python -m pip install matplotlib
python engine/plot_stats.py NDVI docs/figures/ndvi_by_zone.png
```

### Switching the data source

`VITE_DATA_SOURCE` in `.env`, or the default in `src/config/app.ts`:

| Value | Reads |
| --- | --- |
| `static` (default) | `public/data/*.json` from the engine — what the deployed site uses |
| `mock` | deterministic synthetic data, for UI work with no network |
| `api` | a live backend implementing `docs/api-contract.md` |

---

## Replacing or adding zones

The engine and the front end read the **same** `public/data/zones.geojson`, so they
cannot drift apart.

1. Replace `public/data/zones.geojson`. Each feature needs `zone_id`, `name`,
   `type` (`mined` or `reference`), `rehab_year` (may be `null`) and `area_ha`,
   in WGS84.
2. For each new `zone_id`, add an entry to `ZONES` in
   [src/config/zones.ts](src/config/zones.ts) with `available: true` and a colour.
   A zone in the GeoJSON but not the registry is ignored; a zone in the registry but
   not the GeoJSON is listed as "boundary pending" and never drawn or charted.
3. Re-run the engine in `full` mode so every year's statistics and index layers are
   rebuilt against the new boundaries.

Keep `zone_id` values stable: they key the statistics, the figures and the CSV export.

Current zones (all eight delivered):

| `zone_id` | Name | Type | Area | Colour |
| --- | --- | --- | --- | --- |
| `central_dune` | Central Dune | mined | 171.9 ha | vermillion `#D55E00` |
| `south_dune` | South Dune | mined | 339.9 ha | orange `#E69F00` |
| `bumamani` | Bumamani | mined | 36.6 ha | reddish purple `#CC79A7` |
| `north_dune` | North Dune | mined | 49.9 ha | yellow `#F0E442` |
| `mine` | Active mine pit (MINE) | active_mine | 96.7 ha | black `#000000` |
| `tsf` | Tailings storage facility | tsf | 224.3 ha | grey `#6E6E6E` |
| `gongoni_forest` | Gongoni Forest Reserve | reference | 771.5 ha | bluish green `#009E73` |
| `buda_forest` | Buda (Mafisini) Forest | reference | 745.7 ha | blue `#0072B2` |

### Zone types

`mined` blocks are the subject of the study: only they carry recovery ratios, an
inferred rehabilitation year and membership of the mined-cohort mean.

`active_mine` and `tsf` are **contrasts**. They are analysed and charted like any other
zone, but are deliberately excluded from every recovery measure: an active pit has not
begun recovering, and a tailings facility is engineered infrastructure rather than
rehabilitated land. Counting either as a mined block would drag the cohort mean down and
invent a rehabilitation year for ground that was never rehabilitated.

The `mine` zone is both polygons labelled MINE in the Base Titanium study area, so it is
a MultiPolygon. The eastern of the two lies wholly inside South Dune, and has been
subtracted from it: South Dune therefore has an interior ring and drops from 386.4 ha to
339.9 ha, so no pixel is counted in two zones.

---

## Method

Unchanged from the original specification; do not alter without a deliberate decision,
because every figure depends on it.

| Step | Choice |
| --- | --- |
| Sensors | Landsat 5 TM, 7 ETM+, 8 OLI, 9 OLI-2, Collection 2 Level-2 surface reflectance |
| Season | January–March (dry season), complete seasons only |
| Scene filter | `CLOUD_COVER < 60 %` |
| Pixel mask | `QA_PIXEL` cloud, cloud shadow, dilated cloud, cirrus; `QA_RADSAT` saturation |
| Harmonisation | Roy et al. (2016) TM/ETM+ → OLI coefficients |
| Composite | per-pixel median of per-scene index values |
| Water | `water.geojson` masked out, so it never enters a statistic |
| Zone geometry | 30 m inward buffer, to drop mixed edge pixels |
| Reduction | mean, standard deviation and valid-pixel count at 30 m, EPSG:32637 |
| Indices | NDVI = (NIR − Red)/(NIR + Red); SAVI = 1.5·(NIR − Red)/(NIR + Red + 0.5) |
| LST | Collection 2 Level-2 `ST_B*` surface temperature, scaled to °C |
| Quality flag | a zone-year with < 70 % valid pixels is flagged, shown and never dropped |
| Forest ratio | zone mean ÷ mean of the reference forests, same year |
| Baseline ratio | zone mean ÷ that zone's own pre-mining mean (good-quality years 2000–2012, `BASELINE_YEARS`) |
| Trend | Sen's slope from each zone's rehabilitation year onwards, with the Mann-Kendall test; reported only with four or more good-quality years |
| Withheld means | below 5 % valid pixels the mean is withheld entirely: at that point it describes cloud edges rather than the zone |
| Change epochs | 2000, 2005, 2010, 2015, 2020, 2025, each the median of the three years centred on it, plus the extra 2013 → 2026 interval |
| Change classes | five, worst to best, at ±0.05 / ±0.15 for NDVI and SAVI and ±1.0 / ±3.0 °C for LST; a value exactly on a boundary falls into the more severe class |
| Change inversion | LST only: warming is the degradation signal, so its sign is flipped before classing |
| Tests | Kruskal–Wallis with ε² and Dunn's test (Holm-adjusted, compact letter display); one-way ANOVA with η² and Tukey HSD reported alongside because the written study uses them |
| Correlations | Spearman and Pearson on the study-area mean per year against season rainfall |
| Cross-sensor check | `COPERNICUS/S2_SR_HARMONIZED` from 2018: n, r, RMSE and mean bias (S2 − Landsat) per parameter and zone |
| Cohort means | unweighted across zones: each block is one rehabilitation outcome and counts once, so South Dune's nine-fold area does not become the figure for four blocks |
| Rainfall | CHIRPS v3, October (previous year) – March season total and its anomaly against 1991–2020; one regional series, never per zone, because the ~5 km grid is coarser than every zone |

### Two recovery measures

The reference forests are gazetted closed-canopy forest; the dune blocks never were.
Over 2000–2012 the blocks averaged NDVI 0.44–0.59 against the forests' 0.75, so a
forest ratio of 1.0 is not an attainable target and that measure alone understates
rehabilitation. The app therefore shows both:

- **Fig. 2, forest ratio** — zone ÷ reference forests, the same year. The strict
  measure: how close is this land to natural forest?
- **Fig. 3, baseline ratio** — zone ÷ its own pre-mining mean. The fair measure:
  has this land returned to what it was before it was mined?

The pre-mining window is `BASELINE_YEARS` in `engine/update_indices.py`, published as
`meta.baseline.years` and shown in the Methods drawer. Only good-quality years inside
it contribute.

For LST neither ratio is meaningful — a quotient of Celsius values depends on the
scale's arbitrary zero — so the report uses **gap closure** instead: the share of the
pre-mining-to-forest temperature gap that has been closed.

### Rehabilitation years

`zones.geojson` records no `rehab_year`, so the engine infers one and publishes it as
`meta.rehabYearInferred`:

> the first year after a zone's NDVI minimum whose value stays at least
> `REHAB_RISE` (0.1) above that minimum for `REHAB_SUSTAIN` (2) consecutive
> good-quality years.

Requiring the gain to persist stops a single wet season, or a cloud artefact, from
being read as the start of rehabilitation. A zone with no such year gets `null` and is
shown as **"rehab: not yet detected"** — the honest answer for a block still being
stripped or only just past its trough, rather than a fabricated date.

The UI labels an inference "rehab ≈ YEAR (inferred)" and the slope table marks it `≈`,
so it can never be mistaken for a record. Documented dates from Base Titanium take
precedence automatically: put them in `rehab_year`.

### Checking the rendered page

```bash
npm run build && npm run preview     # in one terminal
npm run verify:ui                    # in another
```

`scripts/verify-ui.mjs` drives a real browser and asserts the things the unit
suite structurally cannot: that the legend covers neither the scale bar nor the
attribution in any state, that the light basemap requests OpenFreeMap tiles and
no Esri ones, that the attribution control is not empty, and that the period
presets, the subtitle and the Fig. 1 caption all show the range in `meta.json`.
Every one of those has been false here at some point with the unit suite green.

### Dashboards

Each parameter has a page of its own at `#/dashboards/<id>`, for
`ndvi`, `savi`, `lst`, `chirps` and `change`. They are hash routes because the site is
served from a project subpath on GitHub Pages, where a real path would 404 on reload;
the hash costs no server config and survives a refresh, a bookmark and a shared link.

A dashboard owns no arithmetic. Every figure comes from `src/content/dashboards.ts`,
which is pure and unit-tested against the published `public/data` files, and every chart
is one the map page already draws — so a dashboard cannot quietly tell a different story
from the tab it was opened from.

Two of them are worth singling out:

- **Change detection** is the one that is not a restatement of the Patterns tab. That tab
  shows one epoch interval at a time, chosen by the map; here the six intervals are a
  toggle and the KPIs, the chart and the written reading are all rebuilt under each one.
- **CHIRPS** is here rather than on the map's parameter toggle. It is a single
  study-area rainfall series with no per-zone geometry and no map surface, so selecting
  it forced the legend, the zone list and the compare control to special-case an index
  that could not be drawn. None of its tiles carry a good/bad colour either: a wet season
  is not a success and a dry one is not a failure.

Where a window opens before mining cleared the dunes — which the full record does, since
it starts in 2000 and mining began in 2013 — the change tiles are shown without a verdict
and the reading says why. The arithmetic is the same either way; what would be wrong is
colouring the pit being dug as a failure of the rehabilitation.

### The map's legend

The legend, the "Show index layer" switch and the opacity slider live in a panel that
slides out from the left edge of the map. It is collapsed by default to a `Legend` tab;
click the tab or press <kbd>L</kbd> to open it, and the choice is remembered per browser
(`localStorage`, guarded — a private window simply forgets it). On a narrow screen it
becomes a bottom sheet.

Collapsed, it occupies only the tab, and the dock is height-capped clear of the scale bar
and the attribution control so neither can ever be covered. That is a property worth
stating because it used to be false: the old fixed box took a 300 × 140 bite out of every
view and overlapped the credit line.

---
## Attributions

- **OpenFreeMap "positron"** basemap — OpenFreeMap © OpenMapTiles, data from OpenStreetMap.
  A vector style (`https://tiles.openfreemap.org/styles/positron`), fetched at runtime and
  merged beneath the app's own layers; no API key, and none is possible on a static site.
- **Esri World Imagery** — © Esri (Maxar, Earthstar Geographics, and the GIS User Community)
- **Landsat data: USGS, processed in Google Earth Engine**
- Fonts: IBM Plex Sans / IBM Plex Mono (Google Fonts)

---

## Known limitations

- No Cloud Storage bucket, so no raster index tiles (see above). Everything the project
  uses stays inside free quota.
- `rehab_year` is undocumented for every zone; the inference is provisional, and
  zones still being mined report "not yet detected" rather than a date.
- The SAVI display domain (−0.1 to 1.0) is wider than the observed range
  (0.11 to 0.55), so SAVI uses only the lower half of the colour ramp.
- 2000, 2008 and 2012 rest on a single usable scene each.
- The mining lease area still needs its source confirmed.
- The statistical tests treat years as replicates. Consecutive years of the same zone
  are not independent, so the p-values are optimistic. The caveat is printed under every
  table that reports them, in the app and in the report.
- Land surface temperature for Central Dune and North Dune is measured over well under
  half of each zone in every year: the Collection 2 Level-2 thermal band has no data
  over the rest, before any cloud mask is applied. `validation.json` flags this as a
  structural gap, and those two thermal series describe part of the zone, not all of it.
- No thematic classification accuracy assessment. That needs reference points collected
  independently of the imagery, and none have been supplied; the Sentinel-2 comparison
  is a cross-sensor agreement check between two continuous measurements, which is a
  different thing. Deferred to Phase 2.
- Section 10 of the report extrapolates a straight line. It contains no growth model,
  no saturation ceiling and no rainfall response, so it will eventually predict values
  vegetation cannot reach. It is off by default.
