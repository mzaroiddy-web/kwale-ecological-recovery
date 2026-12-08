/**
 * Report configuration: the thresholds and labels the reports are built from.
 *
 * The recovery classes are a convention of this app, not an established
 * standard. They live here so the report can print the thresholds it used, and
 * so changing them changes the report and its footnote together.
 */

export interface RecoveryClass {
  id: string;
  label: string;
  /** Inclusive lower bound of the baseline ratio; null means open-ended. */
  min: number | null;
  /** Exclusive upper bound; null means open-ended. */
  max: number | null;
}

export const RECOVERY_CLASSES: RecoveryClass[] = [
  { id: 'early', label: 'Early', min: null, max: 0.5 },
  { id: 'partial', label: 'Partial', min: 0.5, max: 0.8 },
  { id: 'near', label: 'Near baseline', min: 0.8, max: 1.0 },
  { id: 'at-or-above', label: 'At or above baseline', min: 1.0, max: null },
];

export const RECOVERY_CLASS_NOTE =
  'Classes are a convention of this app, not an established standard.';

/** Which class a baseline ratio falls in. Null when there is no finite ratio. */
export function recoveryClassFor(ratio: number | null | undefined): RecoveryClass | null {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return null;
  return (
    RECOVERY_CLASSES.find(
      (c) => (c.min === null || ratio >= c.min) && (c.max === null || ratio < c.max),
    ) ?? null
  );
}

/** Human-readable threshold list, printed under the status table. */
export function recoveryClassLegend(): string {
  return RECOVERY_CLASSES.map((c) => {
    if (c.min === null) return `${c.label}: below ${c.max?.toFixed(2)}`;
    if (c.max === null) return `${c.label}: ${c.min.toFixed(2)} and above`;
    return `${c.label}: ${c.min.toFixed(2)} to < ${c.max.toFixed(2)}`;
  }).join(' · ');
}

/** Fewer good-quality years than this and no trend test is reported. */
export const MIN_YEARS_FOR_TREND = 4;

/**
 * The report's structure: eleven numbered sections after the cover.
 *
 * The numbering is part of the document, not a rendering detail, because the
 * written study refers to sections by number. Turning a section off leaves the
 * rest numbered as they are here rather than renumbering, so a reader quoting
 * "section 7" means the same section in two reports built with different
 * options selected.
 */
export const REPORT_SECTIONS = [
  {
    id: 'summary',
    number: 1,
    label: 'Executive summary',
    default: true,
    note: 'Generated from the data by fixed rules; no interpretation beyond what the numbers support.',
  },
  {
    id: 'indicators',
    number: 2,
    label: 'Key indicators',
    default: true,
    note: 'One card per parameter: baseline, latest, forest benchmark, the gap to the active pit and the leading zone.',
  },
  {
    id: 'trajectories',
    number: 3,
    label: 'Trajectories',
    default: true,
    note: 'Cohort and per-zone charts for each parameter.',
  },
  {
    id: 'change',
    number: 4,
    label: 'Change detection',
    default: true,
    note: 'A full map page per interval, plus the per-zone change table.',
  },
  {
    id: 'matrices',
    number: 5,
    label: 'Zone × year matrices and net change',
    default: true,
  },
  {
    id: 'quality',
    number: 6,
    label: 'Accuracy and data quality',
    default: true,
    note: 'Scenes and valid-pixel share per year, and the Sentinel-2 cross-check.',
  },
  {
    id: 'tests',
    number: 7,
    label: 'Statistical tests',
    default: true,
    note: 'The caveat about treating years as replicates is printed under every table.',
  },
  { id: 'rainfall', number: 8, label: 'Rainfall context', default: true },
  {
    id: 'limitations',
    number: 9,
    label: 'Limitations and recommendations',
    default: true,
    note: 'Prefilled and editable.',
  },
  {
    id: 'outlook',
    number: 10,
    label: 'Outlook: trend extrapolation',
    default: false,
    note: 'Off by default. A straight line through past years is not a forecast of recovery.',
  },
  { id: 'conclusion', number: 11, label: 'Conclusion', default: true, note: 'Written by the author.' },
] as const;

export type ReportSectionId = (typeof REPORT_SECTIONS)[number]['id'];

export function reportSection(id: ReportSectionId) {
  return REPORT_SECTIONS.find((s) => s.id === id)!;
}

/** "4 Change detection", as the heading prints it. */
export function sectionHeading(id: ReportSectionId): string {
  const section = reportSection(id);
  return `${section.number} ${section.label}`;
}
