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
import './styles/dashboard.css';
import './styles/attached-theme.css';

import { AnalysisPanel } from './components/AnalysisPanel';
import { ControlRail } from './components/ControlRail';
import { createDashboardView } from './components/DashboardView';
import { createForecastPanel } from './components/forecastPanel';
import { Header, OPEN_FORECAST_EVENT } from './components/Header';
import { parseRoute, sameRoute, HOME_HASH, type Route } from './state/router';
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
  const dashboardView = createDashboardView(controller, () => {
    window.location.hash = HOME_HASH;
  });

  root.append(header, rail, mapRegion, analysisPanel, forecastPanel.el, dashboardView.element);

  // Overlays are siblings of the app shell, not children of it. Printing
  // hides .app, and anything inside it goes with it: with the report overlay
  // nested there, "Print" produced a blank page.
  document.body.append(
    ...MethodsDrawer(controller),
    ...createOnboarding(controller).elements,
    createReportBuilder(controller).element,
  );

  let forecastOpen = false;
  let route: Route = { name: 'home' };

  const syncBodyParam = (): void => {
    document.body.dataset.param =
      route.name === 'dashboard'
        ? route.id
        : forecastOpen
          ? 'forecast'
          : controller.state.index.toLowerCase();
  };

  const setForecastOpen = (open: boolean): void => {
    forecastOpen = open;
    // A dashboard owns the page when it is up, so the forecast never shares
    // the screen with one: opening it from a dashboard returns to the map
    // shell first, by way of the hash.
    if (open && route.name === 'dashboard') window.location.hash = HOME_HASH;
    const onDashboard = route.name === 'dashboard';
    rail.classList.toggle('view-hidden', open || onDashboard);
    mapRegion.classList.toggle('view-hidden', open || onDashboard);
    analysisPanel.classList.toggle('view-hidden', open || onDashboard);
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

  // ---- hash routing ------------------------------------------------------
  const applyRoute = (next: Route): void => {
    const changed = !sameRoute(route, next);
    route = next;
    const onDashboard = next.name === 'dashboard';

    if (onDashboard && forecastOpen) setForecastOpen(false);

    rail.classList.toggle('view-hidden', onDashboard || forecastOpen);
    mapRegion.classList.toggle('view-hidden', onDashboard || forecastOpen);
    analysisPanel.classList.toggle('view-hidden', onDashboard || forecastOpen);
    dashboardView.element.classList.toggle('view-hidden', !onDashboard);
    syncBodyParam();

    if (onDashboard) {
      dashboardView.show(next.id);
      if (changed) {
        dashboardView.element
          .querySelector<HTMLButtonElement>('[data-dash="back"]')
          ?.focus();
        window.scrollTo({ top: 0 });
      }
    } else if (changed) {
      // MapLibre sizes itself to a container that was display:none while the
      // dashboard was up, so it comes back as a 0x0 canvas without this.
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent(LAYOUT_CHANGE_EVENT));
        window.dispatchEvent(new Event('resize'));
      });
    }
  };

  window.addEventListener('hashchange', () => applyRoute(parseRoute(window.location.hash)));
  applyRoute(parseRoute(window.location.hash));

  // Escape closes the drawer, info card, or forecast view from anywhere.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (controller.state.methodsOpen) controller.setMethodsOpen(false);
    else if (controller.state.infoCardOpen) controller.closeInfoCard();
    else if (forecastOpen) setForecastOpen(false);
    else if (route.name === 'dashboard') window.location.hash = HOME_HASH;
  });

  void controller.init();
}

mount();
