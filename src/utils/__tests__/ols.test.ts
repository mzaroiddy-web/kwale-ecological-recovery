import { describe, expect, it } from 'vitest';
import {
  fitOls, predict, predictionInterval, slopePValue, slopeStandardError,
  studentTCdf, studentTQuantile,
} from '../ols';

describe("Student's t", () => {
  // Published two-sided 95% critical values. These are the numbers the
  // prediction intervals stand on, so they are checked against a table rather
  // than against another part of this codebase.
  it.each([
    [1, 12.706],
    [2, 4.303],
    [3, 3.182],
    [4, 2.776],
    [5, 2.571],
    [10, 2.228],
    [20, 2.086],
    [30, 2.042],
    [60, 2.000],
    [120, 1.980],
  ])('matches the table at df=%i', (df, expected) => {
    expect(studentTQuantile(0.975, df)).toBeCloseTo(expected, 2);
  });

  it('approaches the normal quantile as df grows', () => {
    expect(studentTQuantile(0.975, 100000)).toBeCloseTo(1.96, 2);
  });

  it('is symmetric about zero', () => {
    expect(studentTQuantile(0.025, 7)).toBeCloseTo(-studentTQuantile(0.975, 7), 6);
    expect(studentTCdf(0, 5)).toBeCloseTo(0.5, 10);
  });

  it('has a CDF consistent with its quantile', () => {
    for (const df of [3, 8, 25]) {
      for (const p of [0.6, 0.9, 0.975, 0.995]) {
        expect(studentTCdf(studentTQuantile(p, df), df)).toBeCloseTo(p, 6);
      }
    }
  });

  it('is monotone in t', () => {
    let prev = -1;
    for (let t = -4; t <= 4; t += 0.25) {
      const c = studentTCdf(t, 6);
      expect(c).toBeGreaterThanOrEqual(prev);
      prev = c;
    }
  });
});

describe('fitOls', () => {
  it('recovers an exact line', () => {
    const fit = fitOls([[1, 3], [2, 5], [3, 7], [4, 9]])!;
    expect(fit.slope).toBeCloseTo(2, 10);
    expect(fit.intercept).toBeCloseTo(1, 10);
    expect(fit.sigma).toBeCloseTo(0, 10);
    expect(fit.rSquared).toBeCloseTo(1, 10);
    expect(fit.df).toBe(2);
  });

  it('matches a hand-worked least-squares example', () => {
    // x = 1..5, y = 2,4,5,4,5. Worked by hand: mean x = 3, mean y = 4,
    // Sxy = 6, Sxx = 10, so slope = 0.6 and intercept = 4 - 0.6*3 = 2.2.
    // Fitted values 2.8, 3.4, 4.0, 4.6, 5.2 give residuals -0.8, 0.6, 1.0,
    // -0.6, -0.2 and SSE = 2.4.
    const fit = fitOls([[1, 2], [2, 4], [3, 5], [4, 4], [5, 5]])!;
    expect(fit.slope).toBeCloseTo(0.6, 10);
    expect(fit.intercept).toBeCloseTo(2.2, 10);
    expect(fit.n).toBe(5);
    expect(fit.df).toBe(3);
    expect(fit.sigma).toBeCloseTo(Math.sqrt(2.4 / 3), 10);
    // R-squared: Syy = 6, so 1 - 2.4/6 = 0.6.
    expect(fit.rSquared).toBeCloseTo(0.6, 10);
  });

  it('finds a flat trend in flat data', () => {
    const fit = fitOls([[2000, 0.5], [2001, 0.5], [2002, 0.5], [2003, 0.5]])!;
    expect(fit.slope).toBeCloseTo(0, 10);
    expect(slopePValue(fit)).toBeCloseTo(1, 6);
  });

  it('refuses fewer than three points, which leave no residual df', () => {
    expect(fitOls([])).toBeNull();
    expect(fitOls([[1, 1]])).toBeNull();
    // Two points fit perfectly and say nothing about spread.
    expect(fitOls([[1, 1], [2, 2]])).toBeNull();
  });

  it('refuses a single repeated x', () => {
    expect(fitOls([[2000, 1], [2000, 2], [2000, 3]])).toBeNull();
  });

  it('predicts on the fitted line', () => {
    const fit = fitOls([[1, 3], [2, 5], [3, 7]])!;
    expect(predict(fit, 10)).toBeCloseTo(21, 8);
  });
});

describe('predictionInterval', () => {
  it('brackets the fitted value symmetrically', () => {
    const fit = fitOls([[1, 2], [2, 4], [3, 5], [4, 4], [5, 5]])!;
    const pi = predictionInterval(fit, 6);
    expect(pi.lower).toBeLessThan(pi.value);
    expect(pi.upper).toBeGreaterThan(pi.value);
    expect(pi.value - pi.lower).toBeCloseTo(pi.upper - pi.value, 10);
  });

  it('widens with distance from the fitted years', () => {
    const fit = fitOls([[2015, 0.3], [2016, 0.34], [2017, 0.36], [2018, 0.41], [2019, 0.44]])!;
    const near = predictionInterval(fit, 2020);
    const far = predictionInterval(fit, 2035);
    expect(far.upper - far.lower).toBeGreaterThan(near.upper - near.lower);
  });

  it('is wider than a confidence band for the mean', () => {
    // The "1 +" term is the whole point: dropping it gives the mean's band.
    const fit = fitOls([[1, 2], [2, 4], [3, 5], [4, 4], [5, 5]])!;
    const pi = predictionInterval(fit, 6);
    const t = studentTQuantile(0.975, fit.df);
    const seMean = fit.sigma * Math.sqrt(1 / fit.n + (6 - fit.meanX) ** 2 / fit.sxx);
    expect(pi.upper - pi.value).toBeGreaterThan(t * seMean);
  });

  it('collapses to a point when the fit is exact', () => {
    const fit = fitOls([[1, 2], [2, 4], [3, 6], [4, 8]])!;
    const pi = predictionInterval(fit, 9);
    expect(pi.upper - pi.lower).toBeCloseTo(0, 8);
    expect(pi.value).toBeCloseTo(18, 8);
  });

  it('uses the t quantile for the given df, not 1.96', () => {
    // Three points: df = 1, t = 12.706. A normal approximation would be out by
    // a factor of six.
    const fit = fitOls([[1, 1], [2, 3], [3, 2]])!;
    expect(fit.df).toBe(1);
    const pi = predictionInterval(fit, 4);
    const sePred = fit.sigma * Math.sqrt(1 + 1 / 3 + (4 - 2) ** 2 / fit.sxx);
    expect(pi.upper - pi.value).toBeCloseTo(12.706 * sePred, 2);
  });
});

describe('slope inference', () => {
  it('reports a clear trend as distinguishable from flat', () => {
    const points: Array<[number, number]> = [];
    for (let i = 0; i < 12; i++) points.push([2010 + i, 0.3 + i * 0.02]);
    const fit = fitOls(points)!;
    expect(slopePValue(fit)).toBeLessThan(0.001);
    expect(slopeStandardError(fit)).toBeGreaterThanOrEqual(0);
  });

  it('does not claim a trend in noise', () => {
    const fit = fitOls([[2010, 0.5], [2011, 0.46], [2012, 0.52], [2013, 0.48], [2014, 0.51]])!;
    expect(slopePValue(fit)).toBeGreaterThan(0.2);
  });
});
