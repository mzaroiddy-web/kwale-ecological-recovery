/**
 * Application entry point: build the shell, wire it to one controller, load.
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/maplibre.css';
import './styles/onboarding.css';
import './styles/report.css';
import './styles/forecast.css';

import { AnalysisPanel } from './components/AnalysisPanel';
import { ControlRail } from './components/ControlRail';
import { createForecastPanel } from './components/forecastPanel';
import { Header, OPEN_FORECAST_EVENT } from './components/Header';
import { MapRegion } from './components/MapRegion';
import { MethodsDrawer } from './components/MethodsDrawer';
import { createOnboarding, LAYOUT_CHANGE_EVENT } from './components/Onboarding';
import { createReportBuilder } from './components/ReportBuilder';
import { createIndexService } from './services';
import { AppController } from './state/controller';

function mount(): void {
  const root = document.getElementById('app');
  if (!root) throw new Error('#app container is missing from index.html');

  const controller = new AppController(createIndexService());

  const header = Header(controller);
  const rail = ControlRail(controller);
  const mapRegion = MapRegion(controller);
  const analysisPanel = AnalysisPanel(controller);
  const forecastPanel = createForecastPanel(controller);

  root.append(header, rail, mapRegion, analysisPanel, forecastPanel.el);

  // Overlays are siblings of the app shell, not children of it. Printing
  // hides .app, and anything inside it goes with it: with the report overlay
  // nested there, "Print" produced a blank page.
  document.body.append(
    ...MethodsDrawer(controller),
    ...createOnboarding(controller).elements,
    createReportBuilder(controller).element,
  );

  let forecastOpen = false;

  const syncBodyParam = (): void => {
    document.body.dataset.param = forecastOpen
      ? 'forecast'
      : controller.state.index.toLowerCase();
  };

  const setForecastOpen = (open: boolean): void => {
    forecastOpen = open;
    rail.classList.toggle('view-hidden', open);
    mapRegion.classList.toggle('view-hidden', open);
    analysisPanel.classList.toggle('view-hidden', open);
    forecastPanel.el.classList.toggle('view-hidden', !open);
    syncBodyParam();

    const btn = header.querySelector<HTMLButtonElement>('[data-tour="forecast"]');
    if (btn) btn.setAttribute('aria-pressed', String(open));

    if (open) {
      forecastPanel.render();
      forecastPanel.el.querySelector<HTMLButtonElement>('[data-fc="back"]')?.focus();
    } else {
      // Send focus back to the control that opened the view, or it lands on
      // <body> and the next Tab starts from the top of the page again.
      btn?.focus();
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent(LAYOUT_CHANGE_EVENT));
        window.dispatchEvent(new Event('resize'));
      });
    }
  };

  forecastPanel.el
    .querySelector<HTMLButtonElement>('[data-fc="back"]')
    ?.addEventListener('click', () => setForecastOpen(false));

  controller.store.watch((s) => s.index, syncBodyParam);
  syncBodyParam();

  window.addEventListener(OPEN_FORECAST_EVENT, () => {
    setForecastOpen(!forecastOpen);
  });

  // Escape closes the drawer, info card, or forecast view from anywhere.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (controller.state.methodsOpen) controller.setMethodsOpen(false);
    else if (controller.state.infoCardOpen) controller.closeInfoCard();
    else if (forecastOpen) setForecastOpen(false);
  });

  void controller.init();
}

mount();
