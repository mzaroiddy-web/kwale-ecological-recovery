/**
 * Zone info card. A plain DOM panel over the map so it can be styled with the
 * design tokens, reached by keyboard and read by screen readers.
 *
 * Shows mean ± SD and valid-pixel share for NDVI/SAVI/LST (or study-area
 * CHIRPS rainfall & anomaly when CHIRPS is active), plus the comparison year
 * while compare mode is on.
 */

import { LOW_QUALITY_THRESHOLD, seasonLabel } from '../config/app';
import { ZONE_TYPE_LABEL, isRecoveryZone } from '../config/zones';
import { getChirpsForYear, type ChirpsRow } from '../services/chirps';
import type { IndexName, StatRow } from '../services/IndexService';
import type { AppController } from '../state/controller';
import { isLowQuality, statRow, zoneView, type ZoneView } from '../state/selectors';
import {
  MISSING,
  formatArea,
  formatCount,
  formatFraction,
  formatMeanSd,
  formatYear,
  validFraction,
} from '../utils/format';
import { el, replace, swatch } from '../ui/dom';

export function InfoCard(controller: AppController): HTMLElement {
  const title = el('span', { class: 'info-card-title' });
  const close = el('button', {
    type: 'button',
    class: 'info-close',
    'aria-label': 'Close zone details',
    text: '×',
  });
  close.addEventListener('click', () => controller.closeInfoCard());

  const body = el('div', { class: 'info-body' });

  const card = el(
    'div',
    {
      class: 'info-card',
      role: 'region',
      'aria-label': 'Zone details',
      tabindex: '-1',
    },
    [el('div', { class: 'info-card-head' }, [title, close]), body],
  );
  card.hidden = true;

  card.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      controller.closeInfoCard();
    }
  });

  const sync = () => {
    const state = controller.state;
    const zone = zoneView(state, state.selectedZoneId);
    const open = state.infoCardOpen && zone !== null && zone.drawn;
    card.hidden = !open;
    if (!open || !zone) return;

    replace(title, [swatch(zone.color), zone.name]);

    const rows: Array<[string, Node | string]> = [
      ['Type', ZONE_TYPE_LABEL[zone.type]],
      ['Area', formatArea(zone.areaHa)],
      ['Rehabilitated', rehabText(zone)],
    ];

    const children: Node[] = [];

    if (state.index === 'CHIRPS') {
      const chirpsData = {
        baselineYears: state.chirpsBaselineYears,
        rows: state.chirpsRows,
      };
      const primaryChirps = getChirpsForYear(chirpsData, state.year);
      rows.push([`CHIRPS ${state.year} (study area)`, chirpsNode(primaryChirps, state.chirpsStatus)]);
      if (state.compare) {
        const compareChirps = getChirpsForYear(chirpsData, state.compareYear);
        rows.push([
          `CHIRPS ${state.compareYear} (study area)`,
          chirpsNode(compareChirps, state.chirpsStatus),
        ]);
      }
    } else {
      const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
      const primary = statRow(state.statsRows, zone.id, state.year);
      const compareRow = state.compare
        ? statRow(state.compareStatsRows, zone.id, state.compareYear)
        : null;

      rows.push([
        `${state.index} ${seasonLabel(state.year)}`,
        meanNode(primary, state.statsStatus, state.index),
      ]);
      rows.push(['Valid pixels', validNode(primary)]);

      if (state.compare) {
        rows.push([
          `${state.index} ${seasonLabel(state.compareYear)}`,
          meanNode(compareRow, state.compareStatsStatus, state.index),
        ]);
        rows.push(['Valid pixels', validNode(compareRow)]);
      }

      const pct = Math.round(threshold * 100);
      const lowYears: number[] = [];
      if (isLowQuality(primary, threshold)) lowYears.push(state.year);
      if (state.compare && isLowQuality(compareRow, threshold)) lowYears.push(state.compareYear);

      if (lowYears.length > 0) {
        const prefix =
          state.compare && lowYears.length > 0 ? `${lowYears.join(' & ')} — ` : '';
        children.push(
          el('p', {
            class: 'quality-flag',
            text: `${prefix}Low data quality: under ${pct} % valid pixels`,
          }),
        );
      }
    }

    const list = el('dl', { class: 'info-rows' });
    for (const [term, definition] of rows) {
      list.appendChild(el('dt', { text: term }));
      list.appendChild(el('dd', {}, [definition]));
    }

    replace(body, [list, ...children]);
  };

  controller.store.watch((s) => s.selectedZoneId, sync);
  controller.store.watch((s) => s.infoCardOpen, sync);
  controller.store.watch((s) => s.statsRows, sync);
  controller.store.watch((s) => s.compareStatsRows, sync);
  controller.store.watch((s) => s.statsStatus, sync);
  controller.store.watch((s) => s.compareStatsStatus, sync);
  controller.store.watch((s) => s.chirpsRows, sync);
  controller.store.watch((s) => s.chirpsStatus, sync);
  controller.store.watch((s) => s.meta, sync);
  controller.store.watch((s) => s.index, sync);
  controller.store.watch((s) => s.year, sync);
  controller.store.watch((s) => s.compare, sync);
  controller.store.watch((s) => s.compareYear, sync);
  controller.store.watch((s) => s.zoneFeatures, sync);
  sync();

  return card;
}

function rehabText(zone: ZoneView): string {
  if (!isRecoveryZone(zone.type)) return MISSING;
  if (zone.rehabYearSource === 'recorded' && zone.rehabYear !== null) {
    return formatYear(zone.rehabYear);
  }
  if (zone.rehabYearSource === 'inferred' && zone.rehabYearInferred !== null) {
    return `≈ ${formatYear(zone.rehabYearInferred)} (inferred)`;
  }
  if (zone.rehabYearSource === 'undetected') return 'Not yet detected';
  return MISSING;
}

function meanNode(row: StatRow | null, status: string, index: IndexName): Node {
  if (!row) {
    return document.createTextNode(status === 'loading' ? 'computing…' : MISSING);
  }
  return document.createTextNode(formatMeanSd(row.mean, row.sd, index));
}

function chirpsNode(row: ChirpsRow | null, status: string): Node {
  if (!row) {
    return document.createTextNode(status === 'loading' ? 'loading…' : MISSING);
  }
  const sign = row.anomalyPct > 0 ? '+' : '';
  return document.createTextNode(
    `${row.rainfallMm.toFixed(0)} mm (${sign}${row.anomalyPct.toFixed(1)} %, ${row.regime})`,
  );
}

function validNode(row: StatRow | null): Node {
  if (!row) return document.createTextNode(MISSING);
  const fraction = validFraction(row.validPixels, row.totalPixels);
  return document.createTextNode(
    `${formatFraction(fraction)} (${formatCount(row.validPixels)} of ${formatCount(row.totalPixels)})`,
  );
}
