import type { IndexName } from './IndexService';

export interface ForecastPoint {
  year: number;
  value: number;
  lowerCI: number;
  upperCI: number;
}

export interface ForecastResult {
  points: ForecastPoint[];
  annualRate: number;
  parity90: string;
  parity100: string;
}

export interface ForecastParamConfig {
  unit: string;
  decimals: number;
  lowerIsBetter: boolean;
  minVal: number;
  maxVal: number;
  minSlope: number;
  maxSlope: number;
  minSigma: number;
  maxSigma: number;
  defaultSigma: number;
  dampingScale: number;
  defaultBenchmark: number;
}

export const FORECAST_PARAM_CONFIG: Record<IndexName, ForecastParamConfig> = {
  NDVI: {
    unit: '',
    decimals: 3,
    lowerIsBetter: false,
    minVal: 0.05,
    maxVal: 0.95,
    minSlope: -0.025,
    maxSlope: 0.055,
    minSigma: 0.028,
    maxSigma: 0.09,
    defaultSigma: 0.04,
    dampingScale: 0.35,
    defaultBenchmark: 0.833,
  },
  SAVI: {
    unit: '',
    decimals: 3,
    lowerIsBetter: false,
    minVal: 0.05,
    maxVal: 0.9,
    minSlope: -0.025,
    maxSlope: 0.055,
    minSigma: 0.028,
    maxSigma: 0.09,
    defaultSigma: 0.04,
    dampingScale: 0.35,
    defaultBenchmark: 0.539,
  },
  LST: {
    unit: ' °C',
    decimals: 2,
    lowerIsBetter: true,
    minVal: 20.0,
    maxVal: 50.0,
    minSlope: -0.75,
    maxSlope: 0.35,
    minSigma: 0.85,
    maxSigma: 2.4,
    defaultSigma: 1.2,
    dampingScale: 6.0,
    defaultBenchmark: 31.49,
  },
  CHIRPS: {
    unit: '%',
    decimals: 1,
    lowerIsBetter: false,
    minVal: -40,
    maxVal: 45,
    minSlope: -2.5,
    maxSlope: 2.5,
    minSigma: 4.0,
    maxSigma: 14.0,
    defaultSigma: 7.5,
    dampingScale: 20.0,
    defaultBenchmark: 0.0,
  },
};

export function getParamConfig(index: IndexName): ForecastParamConfig {
  return FORECAST_PARAM_CONFIG[index] ?? FORECAST_PARAM_CONFIG.NDVI;
}

export function describeChirpsScenario(pct: number): string {
  if (pct <= -20) return `${pct}% (Severe Drought)`;
  if (pct <= -10) return `${pct}% (Dry / Below Normal)`;
  if (pct >= 20) return `+${pct}% (El Niño / Wet)`;
  if (pct >= 10) return `+${pct}% (Moderately Wet)`;
  return `${pct > 0 ? '+' : ''}${pct}% (Near Normal)`;
}

export function fitLinearSlope(points: [number, number][]): { slope: number; rmse: number } {
  if (points.length < 2) return { slope: 0, rmse: 0.03 };
  const n = points.length;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;

  let sxx = 0;
  let sxy = 0;
  for (const [x, y] of points) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
  }

  const slope = sxx > 0 ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  const sse = points.reduce((s, [x, y]) => s + (y - (intercept + slope * x)) ** 2, 0);
  const rmse = Math.sqrt(sse / Math.max(1, n - 2));
  return { slope, rmse };
}

export function projectZoneSeries(
  histYears: number[],
  histVals: (number | null)[],
  benchmark: number,
  index: IndexName,
  horizonYear: number,
  chirpsDeltaPct: number,
  chirpsBeta: number,
): ForecastResult {
  const cfg = getParamConfig(index);
  const isChirps = index === 'CHIRPS';

  const validPts: [number, number][] = [];
  histYears.forEach((yr, i) => {
    const v = histVals[i];
    if (v !== null && Number.isFinite(v)) validPts.push([yr, v]);
  });

  if (validPts.length === 0) {
    return { points: [], annualRate: 0, parity90: '—', parity100: '—' };
  }

  const [lastYr, lastVal] = validPts[validPts.length - 1];
  const recentFit = fitLinearSlope(validPts.slice(-5));
  const fullFit = fitLinearSlope(validPts);

  let baseSlope = 0.65 * recentFit.slope + 0.35 * fullFit.slope;
  baseSlope = Math.max(cfg.minSlope, Math.min(cfg.maxSlope, baseSlope));

  const climateShift = isChirps ? chirpsDeltaPct * 0.25 : chirpsDeltaPct * chirpsBeta;
  const sigma = Math.max(
    cfg.minSigma,
    Math.min(cfg.maxSigma, recentFit.rmse || cfg.defaultSigma),
  );

  const ceiling = cfg.lowerIsBetter
    ? Math.max(cfg.minVal, benchmark - 0.5)
    : isChirps
      ? Math.max(cfg.minVal, Math.min(cfg.maxVal, chirpsDeltaPct))
      : Math.min(cfg.maxVal, benchmark * 1.03);

  const points: ForecastPoint[] = [];
  let curr = lastVal;

  for (let yr = lastYr + 1; yr <= horizonYear; yr++) {
    const step = yr - lastYr;
    const gap = cfg.lowerIsBetter ? curr - ceiling : ceiling - curr;
    const damping = gap > 0 ? Math.min(1, gap / cfg.dampingScale) : 0.15;

    const stepDelta = isChirps
      ? (ceiling - curr) * 0.35
      : baseSlope * (0.45 + 0.55 * damping) +
        (step === 1 ? climateShift * 0.6 : climateShift * 0.08);

    curr = Math.max(cfg.minVal, Math.min(cfg.maxVal, curr + stepDelta));

    const ciHalf = 1.96 * sigma * Math.sqrt(step * 0.45);
    points.push({
      year: yr,
      value: Number(curr.toFixed(cfg.decimals)),
      lowerCI: Number(Math.max(cfg.minVal - 2, curr - ciHalf).toFixed(cfg.decimals)),
      upperCI: Number(Math.min(cfg.maxVal + 2, curr + ciHalf).toFixed(cfg.decimals)),
    });
  }

  if (isChirps) {
    return {
      points,
      annualRate: baseSlope,
      parity90: 'N/A (Climate)',
      parity100: 'N/A (Climate)',
    };
  }

  const target90 = cfg.lowerIsBetter ? benchmark + 1.5 : benchmark * 0.9;
  const target100 = cfg.lowerIsBetter ? benchmark + 0.3 : benchmark * 0.98;

  const checkParity = (target: number): string => {
    if (cfg.lowerIsBetter ? lastVal <= target : lastVal >= target) {
      return `Achieved (${lastYr})`;
    }
    let simVal = lastVal;
    for (let yr = lastYr + 1; yr <= 2050; yr++) {
      const step = yr - lastYr;
      const gap = cfg.lowerIsBetter ? simVal - ceiling : ceiling - simVal;
      const damping = gap > 0 ? Math.min(1, gap / cfg.dampingScale) : 0.15;
      const stepDelta =
        baseSlope * (0.45 + 0.55 * damping) +
        (step === 1 ? climateShift * 0.6 : climateShift * 0.08);
      simVal += stepDelta;
      if (cfg.lowerIsBetter ? simVal <= target : simVal >= target) return String(yr);
    }
    return '> 2050';
  };

  return {
    points,
    annualRate: baseSlope,
    parity90: checkParity(target90),
    parity100: checkParity(target100),
  };
}
