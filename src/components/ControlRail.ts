/**
 * Left control rail: index, map mode and period, year, CHIRPS climate
 * context, compare, zones.
 */

import type { AppController } from '../state/controller';
import { el } from '../ui/dom';
import { ChirpsContextCard } from './ChirpsContextCard';
import { CompareControl } from './CompareControl';
import { IndexToggle } from './IndexToggle';
import { MapViewControl } from './MapViewControl';
import { YearSelector } from './YearSelector';
import { ZoneList } from './ZoneList';

export function ControlRail(controller: AppController): HTMLElement {
  return el(
    'aside',
    { class: 'control-rail', 'aria-label': 'Analysis controls' },
    [
      IndexToggle(controller),
      MapViewControl(controller),
      YearSelector(controller),
      ChirpsContextCard(controller),
      CompareControl(controller),
      ZoneList(controller),
    ],
  );
}
