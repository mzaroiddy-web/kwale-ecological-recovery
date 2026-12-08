/**
 * Zone list: swatch, name, type tag, area, rehabilitation year.
 *
 * Zones whose boundary has not been delivered are listed as "boundary pending",
 * greyed out and not clickable; they are never drawn on the map or charted.
 * Clicking an available zone fits the map to it and highlights it everywhere.
 */

import { ZONE_TYPE_LABEL, isRecoveryZone } from '../config/zones';
import type { AppController } from '../state/controller';
import { zoneViews, type ZoneView } from '../state/selectors';
import { MISSING, formatArea, formatYear } from '../utils/format';
import { el, replace, swatch } from '../ui/dom';

export function ZoneList(controller: AppController): HTMLElement {
  const list = el('ul', { class: 'zone-list', 'aria-label': 'Analysis zones' });

  const clearButton = el('button', {
    type: 'button',
    text: 'Clear selection',
    'aria-label': 'Clear zone selection and show the whole study area',
  });
  clearButton.addEventListener('click', () => controller.selectZone(null));

  const note = el('p', { class: 'hint' });

  const render = () => {
    const state = controller.state;
    const views = zoneViews(state);
    replace(
      list,
      views.map((zone) => zoneItem(zone, state.selectedZoneId === zone.id, controller)),
    );
    clearButton.disabled = state.selectedZoneId === null;

    // Recomputed on every render: counting once at construction time reported
    // every zone as pending, because the GeoJSON had not loaded yet.
    const pending = views.filter((z) => z.pending).length;
    note.textContent =
      pending === 0
        ? `All ${views.length} zone boundaries are available.`
        : `${pending} of ${views.length} zone boundaries are still pending and are not drawn or charted.`;
  };

  controller.store.watch((s) => s.zoneFeatures, render);
  controller.store.watch((s) => s.selectedZoneId, render);
  controller.store.watch((s) => s.meta, render);
  render();

  return el('div', { class: 'rail-block', 'data-tour': 'zones' }, [
    el('span', { class: 'label', text: 'Zones' }),
    list,
    note,
    clearButton,
  ]);
}

function zoneItem(zone: ZoneView, selected: boolean, controller: AppController): HTMLElement {
  const button = el('button', {
    type: 'button',
    class: 'zone-button',
    'aria-current': selected ? 'true' : null,
    disabled: zone.pending || null,
    'aria-label': ariaLabel(zone),
  });

  const details = el('div', { class: 'zone-detail' }, [
    el('div', { class: 'zone-name', text: zone.name }),
    el('div', { class: 'zone-sub' }, [
      zone.pending
        ? el('span', { class: 'pending-note', text: 'boundary pending' })
        : el('span', { text: formatArea(zone.areaHa) }),
      el('span', { text: rehabLabel(zone), title: rehabTitle(zone) }),
    ]),
  ]);

  button.append(
    swatch(zone.color, 'zone-swatch'),
    details,
    el('span', { class: 'zone-type', text: ZONE_TYPE_LABEL[zone.type] }),
  );

  if (!zone.pending) {
    button.addEventListener('click', () => {
      const alreadySelected = controller.state.selectedZoneId === zone.id;
      controller.selectZone(alreadySelected ? null : zone.id);
    });
  }

  return el(
    'li',
    { class: `zone-item${zone.pending ? ' is-pending' : ''}` },
    [button],
  );
}

/**
 * Only mined blocks have a rehabilitation year. Reference forests were never
 * mined, the active pit has not been rehabilitated and the tailings facility is
 * engineered infrastructure, so all three show an em dash. Mined zones show the
 * recorded year, or the engine's inference as "rehab ~ YEAR (inferred)", so a
 * reader can never mistake an inference for a record.
 */
function rehabLabel(zone: ZoneView): string {
  if (!isRecoveryZone(zone.type)) return `rehab ${MISSING}`;
  if (zone.rehabYearSource === 'recorded' && zone.rehabYear !== null) {
    return `rehab ${formatYear(zone.rehabYear)}`;
  }
  if (zone.rehabYearSource === 'inferred' && zone.rehabYearInferred !== null) {
    return `rehab ≈ ${formatYear(zone.rehabYearInferred)} (inferred)`;
  }
  if (zone.rehabYearSource === 'undetected') return 'rehab: not yet detected';
  return `rehab ${MISSING}`;
}

function rehabTitle(zone: ZoneView): string {
  if (zone.type === 'reference') return 'Natural reference forest: never mined or rehabilitated';
  if (zone.type === 'active_mine') {
    return 'Active mine pit: still being worked, so there is no rehabilitation year to '
      + 'record or infer. Shown as a contrast, not measured for recovery.';
  }
  if (zone.type === 'tsf') {
    return 'Tailings storage facility: engineered infrastructure rather than rehabilitated '
      + 'land. Shown as a contrast, not measured for recovery.';
  }
  if (zone.rehabYearSource === 'recorded') return 'Rehabilitation year recorded in zones.geojson';
  if (zone.rehabYearSource === 'inferred') {
    return 'Inferred from the imagery: the first year after this zone’s NDVI minimum from '
      + 'which it stayed at least 0.1 above that minimum for two years. Not a record.';
  }
  if (zone.rehabYearSource === 'undetected') {
    return 'The engine found no sustained recovery yet: this zone has not held 0.1 above its '
      + 'NDVI minimum for two consecutive years.';
  }
  return 'No rehabilitation year recorded or inferred';
}

function ariaLabel(zone: ZoneView): string {
  const parts = [zone.name, ZONE_TYPE_LABEL[zone.type]];
  if (zone.pending) {
    parts.push('boundary pending, not available');
  } else {
    parts.push(formatArea(zone.areaHa));
    if (zone.type === 'reference') {
      parts.push('natural reference forest');
    } else if (zone.type === 'active_mine') {
      parts.push('active mine pit, shown as a contrast');
    } else if (zone.type === 'tsf') {
      parts.push('tailings storage facility, shown as a contrast');
    } else if (zone.rehabYearSource === 'recorded' && zone.rehabYear !== null) {
      parts.push(`rehabilitated ${zone.rehabYear}`);
    } else if (zone.rehabYearSource === 'inferred' && zone.rehabYearInferred !== null) {
      parts.push(`rehabilitation inferred around ${zone.rehabYearInferred}`);
    } else if (zone.rehabYearSource === 'undetected') {
      parts.push('rehabilitation not yet detected');
    } else {
      parts.push('rehabilitation year not recorded');
    }
  }
  return parts.join(', ');
}
