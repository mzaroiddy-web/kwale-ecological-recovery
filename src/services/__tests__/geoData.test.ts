/**
 * The zone type in zones.geojson decides whether a zone is measured for
 * recovery, so reading it is not a formality: the reader prefers the file's
 * type over the registry's, and a type it does not recognise silently becomes
 * one it does.
 */
import { describe, expect, it } from 'vitest';
import zonesJson from '../../../public/data/zones.geojson?raw';
import { zoneInfoFromCollection, type ZoneCollection } from '../geoData';
import { ZONES } from '../../config/zones';

const zones = JSON.parse(zonesJson) as ZoneCollection;

describe('zoneInfoFromCollection', () => {
  it('carries every published zone type through unchanged', () => {
    const byId = new Map(zoneInfoFromCollection(zones).map((z) => [z.zoneId, z.type]));
    for (const feature of zones.features) {
      expect(byId.get(feature.properties.zone_id)).toBe(feature.properties.type);
    }
  });

  it('agrees with the registry about the active mine pit and the tailings facility', () => {
    // The regression this pins: collapsing anything non-reference to "mined"
    // made the pit a recovery zone, dragging the mined cohort mean down with
    // ground that has never been rehabilitated.
    const byId = new Map(zoneInfoFromCollection(zones).map((z) => [z.zoneId, z.type]));
    expect(byId.get('mine')).toBe('active_mine');
    expect(byId.get('tsf')).toBe('tsf');
    expect(byId.get('central_dune')).toBe('mined');
    expect(byId.get('gongoni_forest')).toBe('reference');
  });

  it('matches the registry for every zone', () => {
    const byId = new Map(zoneInfoFromCollection(zones).map((z) => [z.zoneId, z.type]));
    for (const zone of ZONES) {
      if (!byId.has(zone.id)) continue;
      expect(byId.get(zone.id)).toBe(zone.type);
    }
  });

  it('falls back to mined for a type the registry does not know', () => {
    const odd = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [] },
          properties: {
            zone_id: 'unknown_block',
            name: 'Unknown',
            type: 'quarry',
            rehab_year: null,
            area_ha: 1,
          },
        },
      ],
    } as unknown as ZoneCollection;
    expect(zoneInfoFromCollection(odd)[0].type).toBe('mined');
  });

  it('skips features with no zone_id', () => {
    const partial = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: null, properties: { name: 'nameless' } },
        ...zones.features,
      ],
    } as unknown as ZoneCollection;
    expect(zoneInfoFromCollection(partial)).toHaveLength(zones.features.length);
  });
});
