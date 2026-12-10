/**
 * Hash routing, as pure string work.
 *
 * The site is a static page served from a project subpath on GitHub Pages, so
 * the History API is not an option: a reload of /kwale-ecological-recovery/
 * dashboards/ndvi would 404 before the app ever ran. Everything after the #
 * is ours, costs no server config, and survives a refresh and a shared link.
 *
 * Parsing is kept here, away from the DOM, so the node test suite can check
 * the awkward cases -- a trailing slash, an unknown id, mixed case, the empty
 * hash a bare "#" leaves behind -- without a browser.
 */

import { isDashboardId, type DashboardId } from '../content/dashboards';

export type Route =
  | { name: 'home' }
  | { name: 'dashboard'; id: DashboardId };

export const HOME_HASH = '#/';

export function dashboardHash(id: DashboardId): string {
  return `#/dashboards/${id}`;
}

export function parseRoute(hash: string): Route {
  // "#/dashboards/NDVI/" and "dashboards/ndvi" both arrive here, depending on
  // whether the caller read location.hash or wrote the path by hand.
  const path = hash.replace(/^#/, '').replace(/^\/+/, '').replace(/\/+$/, '');
  if (path === '') return { name: 'home' };

  const parts = path.split('/');
  if (parts.length === 2 && parts[0].toLowerCase() === 'dashboards') {
    const id = parts[1].toLowerCase();
    if (isDashboardId(id)) return { name: 'dashboard', id };
  }
  // Anything else is not a route we serve. Home is the honest answer: a
  // mistyped link should land on the map, not on a blank screen.
  return { name: 'home' };
}

export function sameRoute(a: Route, b: Route): boolean {
  if (a.name !== b.name) return false;
  return a.name !== 'dashboard' || b.name !== 'dashboard' || a.id === b.id;
}
