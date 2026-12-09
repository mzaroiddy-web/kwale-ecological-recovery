/**
 * Welcome window: three short pages explaining what the app is and how to read
 * it, shown on a first visit and reopenable from the header's Guide button.
 *
 * Built once and kept in the DOM, hidden, so reopening it is instant and the
 * maps behind it are never re-created.
 */

import { WELCOME_LABELS, type WelcomePage } from '../content/onboarding';
import { trapFocus, type FocusTrap } from '../ui/focusTrap';
import { el, replace } from '../ui/dom';

export interface WelcomeDialogOptions {
  /**
   * The pages to show, read afresh every time the dialog opens. A getter
   * rather than an array: the copy quotes the delivered year range, and on a
   * first visit the dialog is built before meta.json has arrived.
   */
  pages: () => WelcomePage[];
  /** Called when the visitor chooses to start the guided tour. */
  onTakeTour: () => void;
  /** Called whenever the dialog closes, for any reason. */
  onClose: (reason: 'tour' | 'explore' | 'skip' | 'escape') => void;
  /** Called with the checkbox state when the dialog closes. */
  onDontShowAgain: (checked: boolean) => void;
}

export interface WelcomeDialog {
  element: HTMLElement;
  /** @param trigger element that focus returns to when the dialog closes. */
  open(trigger?: HTMLElement | null): void;
  close(reason?: 'tour' | 'explore' | 'skip' | 'escape'): void;
  readonly isOpen: boolean;
}

export function createWelcomeDialog(options: WelcomeDialogOptions): WelcomeDialog {
  let pages: WelcomePage[] = options.pages();
  let page = 0;
  let open = false;
  let trap: FocusTrap | null = null;

  const title = el('h2', { class: 'onb-title', id: 'welcome-title' });
  const body = el('div', { class: 'onb-body' });

  const counter = el('p', { class: 'sr-only', 'aria-live': 'polite' });
  const dots = el('div', { class: 'onb-dots', 'aria-hidden': 'true' });

  const backButton = el('button', { type: 'button', text: WELCOME_LABELS.back });
  const nextButton = el('button', { type: 'button', class: 'is-active', text: WELCOME_LABELS.next });
  const skipButton = el('button', { type: 'button', class: 'onb-skip', text: WELCOME_LABELS.skip });
  const tourButton = el('button', {
    type: 'button',
    class: 'is-active',
    text: WELCOME_LABELS.takeTour,
  });
  const exploreButton = el('button', { type: 'button', text: WELCOME_LABELS.startExploring });

  const dontShow = el('input', { type: 'checkbox', id: 'onb-dont-show' }) as HTMLInputElement;
  const dontShowLabel = el('label', { class: 'switch', for: 'onb-dont-show' }, [
    dontShow,
    WELCOME_LABELS.dontShow,
  ]);

  const navRight = el('div', { class: 'onb-actions' });

  const dialog = el(
    'div',
    {
      class: 'onb-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'welcome-title',
      tabindex: '-1',
    },
    [
      el('div', { class: 'onb-head' }, [title, skipButton]),
      body,
      counter,
      el('div', { class: 'onb-foot' }, [dots, navRight]),
      el('div', { class: 'onb-foot onb-foot-secondary' }, [dontShowLabel]),
    ],
  );

  const backdrop = el('div', { class: 'onb-backdrop' }, [dialog]);
  backdrop.hidden = true;

  // ---- rendering ---------------------------------------------------------

  function renderPage(): void {
    const total = pages.length;
    const content = pages[page];
    if (!content) return;
    title.textContent = content.title;

    const nodes: Node[] = [];
    for (const paragraph of content.paragraphs ?? []) {
      nodes.push(el('p', { text: paragraph }));
    }
    if (content.bullets?.length) {
      nodes.push(
        el(
          'ul',
          { class: 'onb-list' },
          content.bullets.map((item) => el('li', { text: item })),
        ),
      );
    }
    replace(body, nodes);

    counter.textContent = WELCOME_LABELS.pageLabel(page + 1, total);

    replace(
      dots,
      pages.map((_, i) =>
        el('span', { class: `onb-dot${i === page ? ' is-current' : ''}` }),
      ),
    );

    const last = page === total - 1;
    backButton.disabled = page === 0;
    replace(navRight, last ? [backButton, exploreButton, tourButton] : [backButton, nextButton]);

    // The page changed under the user; put focus somewhere sensible.
    (last ? tourButton : nextButton).focus();
  }

  // ---- open / close ------------------------------------------------------

  function openDialog(trigger?: HTMLElement | null): void {
    if (open) return;
    open = true;
    pages = options.pages();
    page = 0;
    dontShow.checked = false;
    backdrop.hidden = false;
    renderPage();
    trap = trapFocus(dialog, trigger ?? null);
  }

  function closeDialog(reason: 'tour' | 'explore' | 'skip' | 'escape' = 'skip'): void {
    if (!open) return;
    open = false;
    backdrop.hidden = true;
    options.onDontShowAgain(dontShow.checked);
    // Release after hiding so focus lands back on the trigger, not on a
    // control inside a dialog that is on its way out.
    trap?.release();
    trap = null;
    options.onClose(reason);
  }

  // ---- events ------------------------------------------------------------

  backButton.addEventListener('click', () => {
    if (page > 0) {
      page -= 1;
      renderPage();
    }
  });

  nextButton.addEventListener('click', () => {
    if (page < pages.length - 1) {
      page += 1;
      renderPage();
    }
  });

  skipButton.addEventListener('click', () => closeDialog('skip'));
  exploreButton.addEventListener('click', () => closeDialog('explore'));
  tourButton.addEventListener('click', () => {
    closeDialog('tour');
    options.onTakeTour();
  });

  backdrop.addEventListener('mousedown', (event) => {
    // Click outside the panel dismisses, as a modal normally does.
    if (event.target === backdrop) closeDialog('skip');
  });

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeDialog('escape');
      return;
    }
    if (event.key === 'ArrowRight' && page < pages.length - 1) {
      page += 1;
      renderPage();
    } else if (event.key === 'ArrowLeft' && page > 0) {
      page -= 1;
      renderPage();
    }
  });

  return {
    element: backdrop,
    open: openDialog,
    close: closeDialog,
    get isOpen() {
      return open;
    },
  };
}
