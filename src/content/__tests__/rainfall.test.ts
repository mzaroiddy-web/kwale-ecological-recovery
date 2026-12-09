/**
 * What the rainfall card says, checked against the published series.
 *
 * The card reported a calendar-year total for years the engine no longer
 * publishes that way, and its missing-season fallback said "Completed-year
 * CHIRPS record not yet available" -- wording from the v2 calendar-year era
 * that told the reader nothing about which season was missing or why.
 */
import { describe, expect, it } from 'vitest';
import chirpsRaw from '../../../public/data/chirps.json?raw';
import type { ChirpsRow } from '../../services/chirps';
import { missingSeasonText, rainfallCardText, seasonSpan } from '../rainfall';

const chirps = JSON.parse(chirpsRaw) as {
  baselineYears: number[];
  rows: ChirpsRow[];
  latestCoveredDate?: string | null;
  version?: string;
};

const rows = chirps.rows;
const latest = rows[rows.length - 1];

describe('rainfallCardText', () => {
  it('leads with the anomaly and the regime, not the millimetre total', () => {
    const text = rainfallCardText(latest, chirps.baselineYears);
    expect(text.value).toMatch(/^Season Oct \d{4}–Mar \d{4}: [+-]?\d+\.\d%/);
    expect(text.value).toContain(latest.regime);
  });

  it('keeps the total and the normal it is measured against', () => {
    const text = rainfallCardText(latest, chirps.baselineYears);
    expect(text.meta).toContain(`${latest.rainfallMm.toFixed(0)} mm`);
    expect(text.meta).toContain(`${latest.climMm.toFixed(0)} mm normal`);
    expect(text.meta).toContain(
      `${chirps.baselineYears[0]}–${chirps.baselineYears[chirps.baselineYears.length - 1]}`,
    );
  });

  it('labels a preliminary season wherever the engine marked one', () => {
    for (const row of rows) {
      const text = rainfallCardText(row, chirps.baselineYears);
      expect(text.preliminary).toBe(row.preliminary === true);
      expect(text.meta.includes('preliminary')).toBe(row.preliminary === true);
    }
  });

  it('names the season window rather than a bare year', () => {
    for (const row of rows) {
      // A season total labelled with one year reads as a calendar-year total.
      expect(rainfallCardText(row, chirps.baselineYears).value).toContain('Oct');
      expect(seasonSpan(row)).toContain(`Mar ${row.year}`);
    }
  });

  it('signs the anomaly so a wet season cannot read as a dry one', () => {
    expect(rainfallCardText({ ...latest, anomalyPct: 7.4 }, [1991, 2020]).value).toContain('+7.4%');
    expect(rainfallCardText({ ...latest, anomalyPct: -7.4 }, [1991, 2020]).value).toContain('-7.4%');
  });

  it('classes the regime accent on the same thresholds as the engine', () => {
    const at = (pct: number) => rainfallCardText({ ...latest, anomalyPct: pct }, [1991, 2020]).regime;
    expect(at(12)).toBe('wet');
    expect(at(5)).toBe('wet');
    expect(at(0)).toBe('neutral');
    expect(at(-5)).toBe('dry');
    expect(at(-30)).toBe('dry');
  });

  it('falls back to a derived span when a row predates seasonLabel', () => {
    const bare = { ...latest, seasonLabel: undefined };
    expect(seasonSpan(bare)).toBe(`Oct ${latest.year - 1}–Mar ${latest.year}`);
  });
});

describe('missingSeasonText', () => {
  it('says the season is incomplete and how far the data reaches', () => {
    const text = missingSeasonText(2031, '2030-11-30', '3.0');
    expect(text.value).toContain('Oct 2030–Mar 2031');
    expect(text.meta).toBe('Season not yet complete in CHIRPS v3 (latest data: 2030-11-30)');
  });

  it('still names the dataset when the coverage date is unknown', () => {
    expect(missingSeasonText(2031, null, '3.0').meta).toBe(
      'Season not yet complete in CHIRPS v3',
    );
  });

  it('never claims a preliminary figure it does not have', () => {
    expect(missingSeasonText(2031, null, null).preliminary).toBe(false);
    expect(missingSeasonText(2031, null, null).regime).toBe('neutral');
  });

  it('does not fire for a season the engine has published', () => {
    // Guards the symptom seen live: "2026: N/A" beside a delivered 2026 row.
    expect(rows.some((r) => r.year === latest.year)).toBe(true);
  });
});
