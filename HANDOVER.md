# Handover — Kwale Ecological Recovery

**Repository:** https://github.com/mzaroiddy-web/kwale-ecological-recovery_monitoring_tool
**Live site:** https://mzaroiddy-web.github.io/kwale-ecological-recovery_monitoring_tool/
**Google Cloud project:** `environmental-audit-499215`

Everything the project needs is in this repository and in that one Cloud project.
There is no server to keep running, no database, no paid service, and no secret
stored anywhere. If you do nothing at all, the site keeps serving the data that is
already committed.

---

## What runs, and when

| | |
| --- | --- |
| `Update Kwale indices` | 03:00 UTC on the 1st of each month, plus manual runs. Talks to Earth Engine, recomputes the statistics, and commits any change under `public/data`. |
| `Deploy site` | On every push to `main`, and after `Update Kwale indices` finishes successfully. Builds the site and publishes it to GitHub Pages. |

The second trigger is not redundant. The data refresh pushes using `GITHUB_TOKEN`,
and a push made with that token does **not** fire push workflows — so without the
`workflow_run` trigger the site would keep showing the previous month's figures.

`main` is the only branch that matters. It is the default branch, the branch Pages
builds, and the branch the data refresh commits to.

---

## Settings that must stay as they are

**Settings → Pages → Source** must be **GitHub Actions**. If Pages has not been
enabled for this repository yet, select **GitHub Actions** there to enable it; the
deploy workflow cannot create the Pages site without repository-admin permission.
If the source is switched to "Deploy from a branch", the workflow's output is ignored
and the site goes stale or disappears.

**Settings → Secrets and variables → Actions → Variables** must contain these three.
They are variables, not secrets — their values are not sensitive:

| Variable | Value |
| --- | --- |
| `EE_PROJECT` | `environmental-audit-499215` |
| `WIF_PROVIDER` | `projects/435714610100/locations/global/workloadIdentityPools/github/providers/kwale-repo` |
| `SERVICE_ACCOUNT` | `kwale-engine@environmental-audit-499215.iam.gserviceaccount.com` |

`EE_PROJECT` is the only place the project id is configured. There is no fallback in
the code, so a missing or misspelled value fails the run rather than running against
the wrong project.

---

## How the workflow reaches Google without a key

No service-account key file exists, and none should ever be created. Instead:

1. GitHub mints a short-lived OIDC token that states which repository is running.
2. Google's Workload Identity Federation provider `kwale-repo` checks that claim
   against its attribute condition, which names this repository exactly.
3. If it matches, Google issues short-lived credentials for the `kwale-engine`
   service account.

**This is the one thing a repository rename breaks.** The provider's condition and
the service account's `principalSet` binding both contain the repository's full
name. If the repository is renamed again, update both in Cloud Console
(IAM & Admin → Workload Identity Federation → pool `github` → provider `kwale-repo`,
and the IAM policy on the `kwale-engine` service account) or the next data refresh
fails at the authentication step with a permission error.

---

## Running the data refresh by hand

Actions tab → **Update Kwale indices** → *Run workflow*, then choose:

- **`incremental`** — recomputes statistics for every year but index layers only for
  the newest season. This is what the monthly cron runs; it takes a few minutes.
- **`full`** — rewrites every year's layers. Use this after changing the zones, the
  palette or the class breaks. It is much slower.

Or from a terminal with the GitHub CLI:

```bash
gh workflow run update-indices.yml -f mode=incremental
gh run watch
```

A successful run either commits new data and triggers a redeploy, or reports
"No change in the derived data; nothing to commit." Both are normal outcomes.

The cron is `0 3 1 * *`. The January–March season only closes in April, so the first
run that can add a new year is the one on 1 May.

---

## Checking the site is healthy

1. Open https://mzaroiddy-web.github.io/kwale-ecological-recovery_monitoring_tool/
2. The map should draw, and the **"Last updated"** date in the header should match
   `generatedAt` in `public/data/meta.json`.
3. If the page loads but the map is blank, the data files are not being found —
   almost always a base-path problem. See the next section.

---

## The base path, and why it is fragile

GitHub Pages serves this as a *project* site, under the `/kwale-ecological-recovery_monitoring_tool/`
subpath rather than at the domain root. So `vite.config.ts` sets:

```ts
base: '/kwale-ecological-recovery_monitoring_tool/'
```

Every data fetch in the app builds its URL from `import.meta.env.BASE_URL`, which
Vite fills in from that setting. Nothing fetches an absolute `/data/...` path.

Two consequences worth remembering:

- **If the repository is renamed, `base` must be renamed to match**, or every data
  file 404s and the map comes up empty.
- Change `base` to `'/'` only if the site moves to its own domain.

---

## Local development

```bash
npm install
npm run dev     # http://localhost:5173
npm run build   # type-checks, then builds into dist/
npm test        # Vitest, 255 tests
```

The engine needs Python 3.11+ and Application Default Credentials with the Earth
Engine scope:

```bash
python -m pip install earthengine-api google-auth
gcloud auth application-default login \
  --scopes=https://www.googleapis.com/auth/earthengine,https://www.googleapis.com/auth/cloud-platform

EE_PROJECT=environmental-audit-499215 python engine/update_indices.py incremental
```

---

## What must never be committed

`.gitignore` already blocks all of this, but it is worth knowing why:

- `.env` files — the repository has only `.env.example`, which holds a localhost URL
  and no secrets.
- Service-account JSON keys, `.pem`/`.key` files, any credential file. The whole
  authentication design exists so that no key is needed; committing one to a public
  repository would hand over Earth Engine access to anyone who found it.
- Database dumps and unrelated local projects.

The repository is public. Treat anything committed to it as published permanently,
because GitHub retains unreachable commits and forks keep their own copies — deleting
a secret in a later commit does not unpublish it. If a credential is ever committed,
revoke it in Cloud Console first and treat the cleanup as secondary.

---

## Known limitations, carried over

- No Cloud Storage bucket, so no raster index tiles. Everything stays inside free
  quota; the index is served as classified vector polygons instead.
- `rehab_year` is undocumented for every zone, so the engine infers it and the app
  labels every inference `≈ (inferred)`. Documented dates from Base Titanium take
  precedence automatically — put them in `zones.geojson`.
- 2000, 2008 and 2012 each rest on a single usable Landsat scene.
- The mining lease boundary still needs its source confirmed.

`README.md` has the full architecture, the method table and the zone registry.
