/**
 * Wires the welcome window and the guided tour to the app.
 *
 * Owns the first-visit decision, the Guide button, and the promise that the
 * maps are re-measured once an overlay closes: Leaflet needs invalidateSize()
 * whenever its container may have changed size or visibility.
 */

import type { IndexName } from '../services/IndexService';
import type { AppController } from '../state/controller';
import type { TabId } from '../state/appState';
import { hasSeenOnboarding, markOnboardingSeen } from '../onboarding/storage';
import { createGuidedTour, type TourSnapshot } from './GuidedTour';
import { THESIS_PERIOD } from '../config/app';
import { welcomePages } from '../content/onboarding';
import { createWelcomeDialog } from './WelcomeDialog';

/** Fired when an overlay closes; MapRegion listens and re-measures. */
export const LAYOUT_CHANGE_EVENT = 'kwale:layout-change';

/** Fired by the header's Guide button. */
export const OPEN_GUIDE_EVENT = 'kwale:open-guide';

export interface Onboarding {
  elements: HTMLElement[];
  /** Open the welcome window (what the Guide button does). */
  open(trigger?: HTMLElement | null): void;
}

export function createOnboarding(controller: AppController): Onboarding {
  const notifyLayoutChange = () => {
    window.dispatchEvent(new CustomEvent(LAYOUT_CHANGE_EVENT));
  };

  const tour = createGuidedTour({
    snapshot: (): TourSnapshot => {
      const state = controller.state;
      return {
        index: state.index,
        year: state.year,
        tab: state.tab,
        compare: state.compare,
        selectedZoneId: state.selectedZoneId,
      };
    },
    restore: (snapshot) => {
      const state = controller.state;
      if (state.index !== snapshot.index) controller.setIndex(snapshot.index as IndexName);
      if (state.year !== snapshot.year) controller.setYear(snapshot.year);
      if (state.tab !== snapshot.tab) controller.setTab(snapshot.tab as TabId);
      if (state.compare !== snapshot.compare) controller.setCompare(snapshot.compare);
      if (state.selectedZoneId !== snapshot.selectedZoneId) {
        controller.selectZone(snapshot.selectedZoneId);
      }
    },
    onEnd: notifyLayoutChange,
  });

  const welcome = createWelcomeDialog({
    pages: () =>
      welcomePages({
        years: controller.state.years,
        baselineYears: controller.state.meta?.baseline?.years ?? null,
        thesisPeriod: THESIS_PERIOD,
      }),
    onTakeTour: () => {
      // Let the dialog finish hiding so the tour measures the real layout.
      requestAnimationFrame(() => tour.start());
    },
    onDontShowAgain: (checked) => {
      if (checked) markOnboardingSeen();
    },
    onClose: (reason) => {
      // Reaching the end counts as having seen it, checkbox or not.
      if (reason === 'explore' || reason === 'tour') markOnboardingSeen();
      notifyLayoutChange();
    },
  });

  window.addEventListener(OPEN_GUIDE_EVENT, (event) => {
    const trigger = (event as CustomEvent<{ trigger?: HTMLElement }>).detail?.trigger ?? null;
    welcome.open(trigger);
  });

  // First visit: show it once the first paint has happened, so the window
  // appears over a drawn map rather than an empty frame.
  if (!hasSeenOnboarding()) {
    requestAnimationFrame(() => welcome.open());
  }

  return {
    elements: [welcome.element, tour.element],
    open: (trigger?: HTMLElement | null) => welcome.open(trigger),
  };
}
