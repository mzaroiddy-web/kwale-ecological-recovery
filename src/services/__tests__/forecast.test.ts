import { describe, expect, it } from 'vitest';
import {
  FORECAST_DISCLAIMER, MIN_YEARS_FOR_FORECAST, forecastCohort, forecastZone, lowerIsBetter,
} from '../forecast';

/** A clean rising NDVI series from a rehab year. */
function rising(from: number, n: number, start = 0.30, step = 0.02): Array<[number, number]> {
  return Array.from({ length: n }, (_, i) => [from + i, start + i * step] as [number, number]);
}

describe('forecastZone gating', () => {
  it('refuses to project without a rehabilitation year', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: rising(2010, 12),
      rehabYear: null, horizonYear: 2035,
    });
    expect(got.status).toBe('no-rehab-year');
    expect(got.points).toEqual([]);
    expect(got.note).toContain('No rehabilitation year');
  });

  it('reports insufficient data below the minimum years', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: rising(2020, MIN_YEARS_FOR_FORECAST - 1),
      rehabYear: 2020, horizonYear: 2035,
    });
    expect(got.status).toBe('insufficient-data');
    expect(got.note).toContain('Insufficient data');
    expect(got.note).toContain(String(MIN_YEARS_FOR_FORECAST));
    expect(got.points).toEqual([]);
  });

  it('projects at exactly the minimum years', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: rising(2020, MIN_YEARS_FOR_FORECAST),
      rehabYear: 2020, horizonYear: 2035,
    });
    expect(got.status).toBe('ok');
    expect(got.n).toBe(MIN_YEARS_FOR_FORECAST);
  });

  it('counts only years from the rehabilitation year onwards', () => {
    // Ten years of data, but rehabilitation began at the eighth: the years
    // before it describe a zone being stripped, not recovering.
    const obs: Array<[number, number]> = [
      ...rising(2010, 7, 0.5, -0.05),      // decline during mining
      ...rising(2017, 6, 0.2, 0.03),       // recovery
    ];
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: obs, rehabYear: 2017, horizonYear: 2030,
    });
    expect(got.status).toBe('ok');
    expect(got.yearsUsed[0]).toBe(2017);
    expect(got.n).toBe(6);
    // The fitted slope must be the recovery, not the mining.
    expect(got.slope).toBeGreaterThan(0);
  });

  it('carries the disclaimer on every result', () => {
    for (const rehab of [null, 2024, 2015]) {
      const got = forecastZone({
        zoneId: 'z', index: 'NDVI', observations: rising(2015, 10),
        rehabYear: rehab, horizonYear: 2035,
      });
      expect(got.disclaimer).toBe(FORECAST_DISCLAIMER);
    }
  });
});

describe('forecastZone fit and intervals', () => {
  it('recovers a known slope', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: rising(2010, 10, 0.3, 0.02),
      rehabYear: 2010, horizonYear: 2030,
    });
    expect(got.slope).toBeCloseTo(0.02, 10);
    expect(got.rSquared).toBeCloseTo(1, 10);
  });

  it('spans the fitted years and the horizon, flagging which is which', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: rising(2015, 8),
      rehabYear: 2015, horizonYear: 2030,
    });
    expect(got.points[0].year).toBe(2015);
    expect(got.points[got.points.length - 1].year).toBe(2030);
    expect(got.points.filter((p) => !p.extrapolated).map((p) => p.year))
      .toEqual([2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022]);
    expect(got.points.filter((p) => p.extrapolated).every((p) => p.year > 2022)).toBe(true);
  });

  it('applies no clamp, damping or ceiling to the projection', () => {
    // A steep slope run far out must exceed what NDVI can physically reach.
    // Nothing should stop it: the line leaving the plausible range is how a
    // reader learns the extrapolation has run out of validity.
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: rising(2015, 8, 0.4, 0.05),
      rehabYear: 2015, horizonYear: 2060,
    });
    const last = got.points[got.points.length - 1];
    expect(last.value).toBeGreaterThan(1);
  });

  it('widens the interval with distance from the fitted years', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI',
      observations: [[2015, 0.30], [2016, 0.34], [2017, 0.35], [2018, 0.40], [2019, 0.44], [2020, 0.46]],
      rehabYear: 2015, horizonYear: 2040,
    });
    const widths = got.points.map((p) => p.upper - p.lower);
    expect(widths[widths.length - 1]).toBeGreaterThan(widths[0]);
    // Monotone once past the centre of the fitted range.
    for (let i = 6; i < widths.length; i++) {
      expect(widths[i]).toBeGreaterThanOrEqual(widths[i - 1] - 1e-12);
    }
  });

  it('brackets every projected value', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI',
      observations: [[2015, 0.30], [2016, 0.33], [2017, 0.36], [2018, 0.38], [2019, 0.43]],
      rehabYear: 2015, horizonYear: 2035,
    });
    for (const p of got.points) {
      expect(p.lower).toBeLessThanOrEqual(p.value);
      expect(p.upper).toBeGreaterThanOrEqual(p.value);
    }
  });
});

describe('parity against both references', () => {
  const obs = rising(2010, 10, 0.30, 0.02);     // 0.30 to 0.48

  it('reports against the zone baseline and the forest benchmark separately', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: obs, rehabYear: 2010,
      horizonYear: 2040, baseline: 0.50, forestBenchmark: 0.75,
    });
    expect(got.parity.baseline).toHaveLength(2);
    expect(got.parity.forest).toHaveLength(2);
    // The baseline is the nearer target, so it is reached first.
    const baseline100 = got.parity.baseline!.find((p) => p.target === 1)!;
    const forest100 = got.parity.forest!.find((p) => p.target === 1)!;
    expect(baseline100.year).not.toBeNull();
    expect(forest100.year).toBeGreaterThan(baseline100.year!);
  });

  it('says "not reached" rather than inventing a year past the horizon', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: obs, rehabYear: 2010,
      horizonYear: 2025, forestBenchmark: 5.0,       // unreachable
    });
    const p100 = got.parity.forest!.find((p) => p.target === 1)!;
    expect(p100.year).toBeNull();
    expect(p100.label).toContain('Not reached by 2025');
  });

  it('reports a target already met as reached, not as a future year', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: obs, rehabYear: 2010,
      horizonYear: 2040, baseline: 0.20,            // already exceeded
    });
    const p100 = got.parity.baseline!.find((p) => p.target === 1)!;
    expect(p100.alreadyReached).toBe(true);
    expect(p100.label).toContain('Reached 2019');
  });

  it('never reaches a target when the trend runs the wrong way', () => {
    const declining = rising(2010, 10, 0.50, -0.02);
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: declining, rehabYear: 2010,
      horizonYear: 2060, forestBenchmark: 0.75,
    });
    expect(got.slope).toBeLessThan(0);
    for (const p of got.parity.forest!) expect(p.year).toBeNull();
  });

  it('omits a reference that is not supplied', () => {
    const got = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: obs, rehabYear: 2010, horizonYear: 2040,
    });
    expect(got.parity.baseline).toBeNull();
    expect(got.parity.forest).toBeNull();
  });

  it('uses a ratio for vegetation and gap closure for temperature', () => {
    const veg = forecastZone({
      zoneId: 'z', index: 'NDVI', observations: obs, rehabYear: 2010,
      horizonYear: 2040, forestBenchmark: 0.80,
    });
    expect(veg.parity.forest![0].basis).toBe('ratio');
    // 90% of 0.80.
    expect(veg.parity.forest![0].targetValue).toBeCloseTo(0.72, 10);

    // Cooling from 40 degC towards a 30 degC benchmark. 90% of a temperature is
    // meaningless, so the target is 90% of the way from the start to the
    // benchmark: 40 + 0.9 * (30 - 40) = 31.
    const lst = forecastZone({
      zoneId: 'z', index: 'LST', observations: rising(2010, 8, 40, -0.5),
      rehabYear: 2010, horizonYear: 2060, forestBenchmark: 30,
    });
    expect(lst.parity.forest![0].basis).toBe('gap-closure');
    expect(lst.parity.forest![0].targetValue).toBeCloseTo(31, 10);
  });

  it('treats falling LST as improvement', () => {
    expect(lowerIsBetter('LST')).toBe(true);
    expect(lowerIsBetter('NDVI')).toBe(false);
    const cooling = forecastZone({
      zoneId: 'z', index: 'LST', observations: rising(2010, 10, 40, -0.4),
      rehabYear: 2010, horizonYear: 2060, forestBenchmark: 30,
    });
    // A cooling zone must be able to reach a cooler benchmark.
    expect(cooling.parity.forest!.find((p) => p.target === 1)!.year).not.toBeNull();
  });
});

describe('forecastCohort', () => {
  it('averages members per year before fitting', () => {
    const got = forecastCohort(
      [
        { zoneId: 'a', observations: rising(2010, 10, 0.20, 0.02), rehabYear: 2010 },
        { zoneId: 'b', observations: rising(2010, 10, 0.40, 0.02), rehabYear: 2012 },
      ],
      'NDVI', 2030, null, null,
    );
    expect(got.status).toBe('ok');
    // Both members rise at 0.02, so their mean does too.
    expect(got.slope).toBeCloseTo(0.02, 8);
    // The cohort starts recovering when its earliest member does.
    expect(got.yearsUsed[0]).toBe(2010);
  });

  it('takes the earliest member rehabilitation year', () => {
    const got = forecastCohort(
      [
        { zoneId: 'a', observations: rising(2015, 10), rehabYear: 2018 },
        { zoneId: 'b', observations: rising(2015, 10), rehabYear: 2015 },
      ],
      'NDVI', 2030,
    );
    expect(got.yearsUsed[0]).toBe(2015);
  });

  it('reports no rehab year when no member has one', () => {
    const got = forecastCohort(
      [{ zoneId: 'a', observations: rising(2015, 10), rehabYear: null }],
      'NDVI', 2030,
    );
    expect(got.status).toBe('no-rehab-year');
  });
});
