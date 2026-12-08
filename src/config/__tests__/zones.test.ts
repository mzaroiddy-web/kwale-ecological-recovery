/**
 * The zone boundaries are the foundation of every statistic: a pixel counted in
 * two zones would be averaged into two different means, so the engine's zonal
 * reduction would double-count it. These tests read the real
 * public/data/zones.geojson rather than a fixture, so a bad boundary edit fails
 * here instead of silently skewing the published figures.
 */
import { describe, expect, it } from 'vitest';
// Imported rather than read from disk: the project carries no Node type
// definitions, and resolveJsonModule gives the real published file either way.
import zonesJson from '../../../public/data/zones.geojson?raw';
import { ZONES, contrastZoneIds, isRecoveryZone, minedZoneIds, referenceZoneIds } from '../zones';

type Ring = number[][];
interface ZoneFeature {
  properties: { zone_id: string; name: string; type: string; area_ha: number };
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: Ring[] | Ring[][] };
}

const geojson = JSON.parse(zonesJson) as { features: ZoneFeature[] };

/**
 * Every ring, holes included. Holes are essential here, not noise: subtracting
 * the mine pit from South Dune left a hole in it, and the even-odd rule below
 * relies on that ring to report a point in the pit as outside South Dune.
 */
function allRings(f: ZoneFeature): Ring[] {
  return f.geometry.type === 'Polygon'
    ? (f.geometry.coordinates as Ring[])
    : (f.geometry.coordinates as Ring[][]).flat();
}

function bbox(rings: Ring[]): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return [minX, minY, maxX, maxY];
}

/**
 * Ray casting under the even-odd rule across all of a zone's rings, so a point
 * inside a hole crosses an even number of boundaries and counts as outside.
 */
function pointInZone(x: number, y: number, rings: Ring[]): boolean {
  let inside = false;
  for (const ring of rings) {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    if (hit) inside = !inside;
  }
  return inside;
}

describe('zones.geojson', () => {
  it('declares every registry zone, and nothing else', () => {
    const inFile = geojson.features.map((f) => f.properties.zone_id).sort();
    const inRegistry = ZONES.filter((z) => z.available).map((z) => z.id).sort();
    expect(inFile).toEqual(inRegistry);
  });

  it('agrees with the registry on each zone type and name', () => {
    for (const f of geojson.features) {
      const cfg = ZONES.find((z) => z.id === f.properties.zone_id);
      expect(cfg, `no registry entry for ${f.properties.zone_id}`).toBeDefined();
      expect(cfg!.type).toBe(f.properties.type);
      expect(cfg!.name).toBe(f.properties.name);
    }
  });

  it('carries the active mine pit as two parts and the tailings facility as a zone', () => {
    const mine = geojson.features.find((f) => f.properties.zone_id === 'mine');
    expect(mine, 'mine zone missing').toBeDefined();
    expect(mine!.properties.type).toBe('active_mine');
    // Both polygons labelled MINE in the Base Titanium study area, and they
    // do not touch, so the zone has to be a MultiPolygon.
    expect(mine!.geometry.type).toBe('MultiPolygon');
    expect((mine!.geometry.coordinates as Ring[][]).length).toBe(2);

    const tsf = geojson.features.find((f) => f.properties.zone_id === 'tsf');
    expect(tsf!.properties.type).toBe('tsf');
  });

  it('no longer carries the retired south_dune_west id', () => {
    const ids = geojson.features.map((f) => f.properties.zone_id);
    expect(ids).not.toContain('south_dune_west');
  });

  it('puts no sampled ground point inside two zones at once', () => {
    // This is the double-counting guard. Vertices are a poor probe: after the
    // pit was subtracted from South Dune the two share a ring exactly, and a
    // point lying on a boundary makes ray casting indeterminate. Sampling a
    // grid across the study area instead tests the thing that actually matters
    // -- whether a patch of ground belongs to two zones -- and grid points
    // effectively never land on an edge.
    const zones = geojson.features.map((f) => ({
      id: f.properties.zone_id,
      rings: allRings(f),
    }));

    const [minX, minY, maxX, maxY] = bbox(zones.flatMap((z) => z.rings));
    // Coarse on purpose: this pass is the broad sweep, and the test below
    // resamples the only places two zones can actually meet at pixel scale.
    const STEPS = 220;
    const dx = (maxX - minX) / STEPS;
    const dy = (maxY - minY) / STEPS;

    const clashes: string[] = [];
    let covered = 0;
    for (let i = 0; i <= STEPS; i++) {
      for (let j = 0; j <= STEPS; j++) {
        const x = minX + i * dx;
        const y = minY + j * dy;
        const hits = zones.filter((z) => pointInZone(x, y, z.rings)).map((z) => z.id);
        if (hits.length > 1) {
          clashes.push(`(${x.toFixed(6)}, ${y.toFixed(6)}) is in ${hits.join(' and ')}`);
        }
        if (hits.length === 1) covered++;
      }
    }

    expect(clashes.slice(0, 10)).toEqual([]);
    // Guard against the sampler silently testing nothing at all.
    expect(covered).toBeGreaterThan(500);
  });

  /**
   * The broad sweep above steps about 120 m, which is four Landsat pixels. It
   * would catch a zone drawn over another but could step straight over a
   * 30 m sliver of double-counted ground along a shared boundary -- which is
   * exactly where such a sliver would be, since the mine pit was subtracted
   * from South Dune and the two now share a ring.
   *
   * So resample at the pixel scale, but only where it can matter: the
   * intersection of two zones' bounding boxes. Everywhere else the bounding
   * boxes are disjoint and no point can be in both.
   */
  it('puts no pixel-scale point inside two zones, where two zones can meet', () => {
    // 30 m in degrees, which is what the engine's zonal reduction works at.
    // Latitude is about -4.4 here, so a degree of longitude is within half a
    // percent of a degree of latitude; one step for both is close enough, and
    // erring small only samples more finely.
    const STEP = 30 / 111_320;

    const zones = geojson.features.map((f) => {
      const rings = allRings(f);
      return { id: f.properties.zone_id, rings, box: bbox(rings) };
    });

    const clashes: string[] = [];
    let pairsTested = 0;
    let probed = 0;

    for (let a = 0; a < zones.length; a++) {
      for (let b = a + 1; b < zones.length; b++) {
        const [aMinX, aMinY, aMaxX, aMaxY] = zones[a].box;
        const [bMinX, bMinY, bMaxX, bMaxY] = zones[b].box;
        const minX = Math.max(aMinX, bMinX);
        const minY = Math.max(aMinY, bMinY);
        const maxX = Math.min(aMaxX, bMaxX);
        const maxY = Math.min(aMaxY, bMaxY);
        if (minX > maxX || minY > maxY) continue;
        pairsTested++;

        // Offset by half a step so the grid cannot land on a shared vertex,
        // where ray casting is indeterminate.
        for (let x = minX + STEP / 2; x <= maxX; x += STEP) {
          for (let y = minY + STEP / 2; y <= maxY; y += STEP) {
            probed++;
            if (
              pointInZone(x, y, zones[a].rings)
              && pointInZone(x, y, zones[b].rings)
            ) {
              clashes.push(
                `(${x.toFixed(6)}, ${y.toFixed(6)}) is in both `
                + `${zones[a].id} and ${zones[b].id}`,
              );
            }
          }
        }
      }
    }

    expect(clashes.slice(0, 10)).toEqual([]);
    // Guard against the sampler testing nothing: the pit sits inside South
    // Dune, so at least one pair must have overlapping bounding boxes.
    expect(pairsTested).toBeGreaterThan(0);
    expect(probed).toBeGreaterThan(1000);
  });

  it('places the zone centroids in distinct zones', () => {
    // A cheap guard against one zone wholly containing another, which the
    // vertex test alone would miss if the inner zone had no vertex in range.
    const zones = geojson.features.map((f) => ({ id: f.properties.zone_id, rings: allRings(f) }));
    for (const a of zones) {
      const [minX, minY, maxX, maxY] = bbox(a.rings);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const hits = zones.filter((z) => pointInZone(cx, cy, z.rings)).map((z) => z.id);
      // The bbox centre of a concave zone can fall outside it, so only assert
      // that it never lands inside two zones at once.
      expect(hits.length, `bbox centre of ${a.id} is inside ${hits.join(' and ')}`)
        .toBeLessThanOrEqual(1);
    }
  });

  it('reports an area for every zone that matches the registry nominal area', () => {
    for (const f of geojson.features) {
      const cfg = ZONES.find((z) => z.id === f.properties.zone_id)!;
      expect(f.properties.area_ha).toBeGreaterThan(0);
      expect(f.properties.area_ha).toBeCloseTo(cfg.nominalAreaHa!, 1);
    }
  });
});

describe('zone type helpers', () => {
  it('treats only mined blocks as recovery zones', () => {
    expect(isRecoveryZone('mined')).toBe(true);
    expect(isRecoveryZone('reference')).toBe(false);
    expect(isRecoveryZone('active_mine')).toBe(false);
    expect(isRecoveryZone('tsf')).toBe(false);
  });

  it('keeps the active pit and the tailings facility out of the mined cohort', () => {
    const mined = minedZoneIds();
    expect(mined).not.toContain('mine');
    expect(mined).not.toContain('tsf');
    expect(mined).toEqual(['central_dune', 'south_dune', 'bumamani', 'north_dune']);
  });

  it('lists the contrast zones separately from the reference forests', () => {
    expect(contrastZoneIds().sort()).toEqual(['mine', 'tsf']);
    expect(referenceZoneIds().sort()).toEqual(['buda_forest', 'gongoni_forest']);
  });
});
