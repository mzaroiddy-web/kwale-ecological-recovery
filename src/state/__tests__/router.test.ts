import { describe, expect, it } from 'vitest';

import { DASHBOARD_IDS } from '../../content/dashboards';
import { dashboardHash, parseRoute, sameRoute, HOME_HASH } from '../router';

describe('parseRoute', () => {
  it('reads an empty hash as home', () => {
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('#')).toEqual({ name: 'home' });
    expect(parseRoute(HOME_HASH)).toEqual({ name: 'home' });
  });

  it('reads every dashboard id the app offers', () => {
    for (const id of DASHBOARD_IDS) {
      expect(parseRoute(dashboardHash(id))).toEqual({ name: 'dashboard', id });
    }
  });

  it('tolerates a trailing slash and odd casing', () => {
    expect(parseRoute('#/dashboards/NDVI/')).toEqual({ name: 'dashboard', id: 'ndvi' });
    expect(parseRoute('dashboards/Chirps')).toEqual({ name: 'dashboard', id: 'chirps' });
  });

  it('sends an unknown dashboard home rather than nowhere', () => {
    expect(parseRoute('#/dashboards/evi')).toEqual({ name: 'home' });
    expect(parseRoute('#/dashboards')).toEqual({ name: 'home' });
    expect(parseRoute('#/dashboards/ndvi/extra')).toEqual({ name: 'home' });
    expect(parseRoute('#/nonsense')).toEqual({ name: 'home' });
  });

  it('round-trips every id through its hash', () => {
    for (const id of DASHBOARD_IDS) {
      const route = parseRoute(dashboardHash(id));
      expect(route.name === 'dashboard' && dashboardHash(route.id)).toBe(dashboardHash(id));
    }
  });
});

describe('sameRoute', () => {
  it('separates home from a dashboard', () => {
    expect(sameRoute({ name: 'home' }, { name: 'home' })).toBe(true);
    expect(sameRoute({ name: 'home' }, { name: 'dashboard', id: 'lst' })).toBe(false);
  });

  it('separates two different dashboards', () => {
    expect(sameRoute({ name: 'dashboard', id: 'lst' }, { name: 'dashboard', id: 'lst' })).toBe(true);
    expect(sameRoute({ name: 'dashboard', id: 'lst' }, { name: 'dashboard', id: 'ndvi' })).toBe(false);
  });
});
