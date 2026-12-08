import { STATIC_FILES } from '../config/app';

export interface ChirpsRow {
  /** The season's end year: season 2020 runs Oct 2019 - Mar 2020. */
  year: number;
  /** Season total over October (previous year) to March, not a calendar year. */
  rainfallMm: number;
  /** Mean of the same October-March window across the baseline years. */
  climMm: number;
  anomalyPct: number;
  /**
   * Wet/dry class of the anomaly, from the engine. Named for the observed
   * departure only: CHIRPS totals cannot attribute a season to a climate driver.
   */
  regime: string;
  /** e.g. "Oct 2019 - Mar 2020". Absent in data written before the season change. */
  seasonLabel?: string;
  /**
   * True for the newest season only. CHIRPS version 3 is near-real-time: its
   * most recent values are revised as station reports arrive, so this season's
   * figure may move. Shown, not withheld -- but never without the label.
   */
  preliminary?: boolean;
}

export interface ChirpsData {
  baselineYears: [number, number];
  collection?: string;
  version?: string;
  citation?: string;
  latestCoveredDate?: string | null;
  preliminarySeason?: number | null;
  excludedSeasons?: number[];
  season?: { startMonth: number; endMonth: number; label: string };
  rows: ChirpsRow[];
}

const chirpsCache = new Map<string, Promise<ChirpsData>>();

function assetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/+$/, '');
  const clean = path.replace(/^\/+/, '');
  return `${base}/${clean}`;
}

export function loadChirpsData(path: string = STATIC_FILES.chirps): Promise<ChirpsData> {
  const url = assetUrl(path);
  const hit = chirpsCache.get(url);
  if (hit) return hit;

  const promise = fetch(url)
    .then(async (res) => {
      if (!res.ok) throw new Error(`Failed to load ${path}: HTTP ${res.status}`);
      return (await res.json()) as ChirpsData;
    })
    .catch((err) => {
      chirpsCache.delete(url);
      throw err;
    });

  chirpsCache.set(url, promise);
  return promise;
}

export function clearChirpsCache(): void {
  chirpsCache.clear();
}

export function getChirpsForYear(data: ChirpsData | null, year: number): ChirpsRow | null {
  return data?.rows.find((r) => r.year === year) ?? null;
}
