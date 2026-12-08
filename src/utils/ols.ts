/**
 * Ordinary least squares with genuine prediction intervals.
 *
 * Separate from the forecast module so the statistics can be tested on their
 * own, against values from a table rather than against themselves.
 *
 * The t distribution is implemented here rather than approximated by the normal.
 * That matters at the sample sizes this project has: a zone with five
 * good-quality years since rehabilitation gives 3 degrees of freedom, where the
 * 97.5th percentile of t is 3.182, not 1.96. Using 1.96 there would report an
 * interval 38% narrower than it is.
 */

export interface OlsFit {
  slope: number;
  intercept: number;
  /** Number of observations. */
  n: number;
  /** Residual degrees of freedom, n - 2. */
  df: number;
  /** Residual standard error. */
  sigma: number;
  /** Sum of squared deviations of x about its mean. */
  sxx: number;
  meanX: number;
  rSquared: number;
}

/** Least-squares line through the points, or null if it is not determined. */
export function fitOls(points: Array<[number, number]>): OlsFit | null {
  const n = points.length;
  // Three points is the minimum that leaves any residual degrees of freedom; with
  // two, sigma is undefined and an interval cannot be formed.
  if (n < 3) return null;

  const meanX = points.reduce((s, p) => s + p[0], 0) / n;
  const meanY = points.reduce((s, p) => s + p[1], 0) / n;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const [x, y] of points) {
    sxx += (x - meanX) ** 2;
    sxy += (x - meanX) * (y - meanY);
    syy += (y - meanY) ** 2;
  }
  if (sxx <= 0) return null;                  // every x identical: no slope exists

  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const sse = points.reduce((s, [x, y]) => s + (y - (intercept + slope * x)) ** 2, 0);
  const df = n - 2;
  const sigma = Math.sqrt(sse / df);
  const rSquared = syy > 0 ? 1 - sse / syy : 0;

  return { slope, intercept, n, df, sigma, sxx, meanX, rSquared };
}

export function predict(fit: OlsFit, x: number): number {
  return fit.intercept + fit.slope * x;
}

export interface Interval {
  value: number;
  lower: number;
  upper: number;
}

/**
 * Prediction interval for a single future observation at x.
 *
 * A *prediction* interval, not a confidence interval for the mean: the extra
 * `1 +` under the root is the variance of one new observation about the fitted
 * line. A confidence band would be far narrower and would answer a question
 * nobody is asking here, namely where the average of infinitely many future
 * seasons lies. The band widens with distance from the centre of the fitted
 * years, which is the honest behaviour for an extrapolation.
 */
export function predictionInterval(fit: OlsFit, x: number, alpha = 0.05): Interval {
  const value = predict(fit, x);
  const sePred = fit.sigma * Math.sqrt(1 + 1 / fit.n + (x - fit.meanX) ** 2 / fit.sxx);
  const t = studentTQuantile(1 - alpha / 2, fit.df);
  return { value, lower: value - t * sePred, upper: value + t * sePred };
}

/** Standard error of the slope, for reporting whether a trend is distinguishable from flat. */
export function slopeStandardError(fit: OlsFit): number {
  return fit.sigma / Math.sqrt(fit.sxx);
}

/** Two-sided p-value for the slope being zero. */
export function slopePValue(fit: OlsFit): number {
  const se = slopeStandardError(fit);
  if (se === 0) return 1;
  const t = Math.abs(fit.slope / se);
  return 2 * (1 - studentTCdf(t, fit.df));
}

// ---------------------------------------------------------------------------
// Student's t distribution
// ---------------------------------------------------------------------------

function logGamma(z: number): number {
  // Lanczos approximation.
  const g = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012,
    9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zz = z - 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < g.length; i++) x += g[i] / (zz + i + 1);
  const t = zz + g.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Regularised incomplete beta function, by the continued fraction (Lentz). */
function incompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const lbeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lbeta);

  // The fraction converges quickly only for x < (a+1)/(a+b+2); otherwise use
  // the symmetry I(a,b,x) = 1 - I(b,a,1-x).
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - incompleteBeta(b, a, 1 - x);
  }

  const tiny = 1e-30;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    // even step
    let num = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + num * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + num / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    // odd step
    num = (-((a + m) * (a + b + m)) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + num * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + num / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(1 - del) < 1e-12) break;
  }
  return (front * h) / a;
}

/** P(T <= t) for Student's t with `df` degrees of freedom. */
export function studentTCdf(t: number, df: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0;
  if (df <= 0) return NaN;
  const x = df / (df + t * t);
  const p = 0.5 * incompleteBeta(df / 2, 0.5, x);
  return t > 0 ? 1 - p : p;
}

/** Inverse CDF of Student's t, by bisection on the CDF. */
export function studentTQuantile(p: number, df: number): number {
  if (df <= 0 || !Number.isFinite(p)) return NaN;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;

  // Bisection is slower than a series expansion but cannot diverge, and this is
  // called a handful of times per render.
  let lo = -1e3;
  let hi = 1e3;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (studentTCdf(mid, df) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-10) break;
  }
  return (lo + hi) / 2;
}
