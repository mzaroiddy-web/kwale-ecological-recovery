# Kwale Ecological Recovery

Vegetation recovery at the Base Titanium mineral sands mine, Kwale, Kenya: dry-season
NDVI and SAVI from Landsat, compared between mined/rehabilitated dune blocks and
natural reference forests, 2000 onwards.

**Live site:** https://mzaroiddy-web.github.io/kwale-ecological-recovery/

- Analysis engine: Google Earth Engine, run monthly by GitHub Actions.
- Front end: Vite + TypeScript + MapLibre GL, no UI framework, deployed to GitHub Pages.
- No server and no paid cloud services: the engine commits plain JSON, the site reads it.

---

## Architecture

```
engine/update_indices.py          Earth Engine: composites, zonal stats, scene lists,
   │                              inferred rehab years, classified vector index layers
   │  reads  public/data/*.geojson        (zones, water, study area)
   │  writes public/data/meta.json
   │         public/data/stats.json
   │         public/data/scenes.json
   │         public/data/index_vectors/<INDEX>/<year>.geojson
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
| Provider condition | `assertion.repository == 'mzaroiddy-web/kwale-ecological-recovery'` |
| Impersonation | that repository holds `roles/iam.workloadIdentityUser` on the service account |

No service-account key exists. GitHub mints a short-lived OIDC token, Google exchanges
it for credentials, and only this one repository is allowed to do so. Nothing here
requires billing.

Earth Engine assets live at `projects/environmental-audit-499215/assets/kwale`
(`study_area`, `water`, `zones`). They are used only by `engine/gee_editor.js`, the
Code Editor inspection script. The scheduled engine does not read them: it reads the
same `public/data/*.geojson` the front end uses, so the two cannot drift apart.

### GitHub (`mzaroiddy-web/kwale-ecological-recovery`)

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

Pages is enabled with **GitHub Actions** as the source, so `.github/workflows/pages.yml`
builds and publishes the site. Every push to `main` redeploys, including the monthly
data commit.

Because a project site is served from the `/kwale-ecological-recovery/` subpath,
`vite.config.ts` sets `base: '/kwale-ecological-recovery/'` and every fetch goes through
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
| Quality flag | a zone-year with < 70 % valid pixels is flagged, shown and never dropped |
| Forest ratio | zone mean ÷ mean of the reference forests, same year |
| Baseline ratio | zone mean ÷ that zone's own pre-mining mean (good-quality years 2000–2012, `BASELINE_YEARS`) |
| Trend | Sen's slope from each zone's rehabilitation year onwards |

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

---
## Attributions

- **CARTO Positron** basemap — © CARTO, data © OpenStreetMap contributors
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
