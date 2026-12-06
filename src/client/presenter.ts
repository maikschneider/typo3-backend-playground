/// <reference lib="dom" />
import { resetState } from './mock-layer.ts';

/**
 * The presenter of an exported site (PLAN.md 11.2, 11.8): a badge with "Reset demo" and the guided tour of a
 * scenario. It lives in the top frame in its own shadow root, outside the TYPO3 markup, and drives the backend only
 * through core's API (`TYPO3.ModuleMenu.App.showModule()`) and plain DOM events.
 */

interface Options {
  base: string;
  major: number;
  /** The frame's query as it was loaded: a recorded frame rewrites the URL (`history`) before the presenter starts */
  search?: string;
}

interface SiteConfig {
  badge: string | false;
  scenarios: Record<string, string>;
}

type Action = { click: string } | { fill: string; value: string } | { check: string } | { wait: string };

interface Step {
  title?: string;
  text: string;
  module?: string;
  params?: string;
  actions?: Action[];
  highlight?: string;
}

interface Scenario {
  title: string;
  steps: Step[];
}

interface Tour {
  scenario: string;
  /** 1-based */
  step: number;
}

interface ModuleMenuApp {
  showModule(name: string, params?: string): Promise<void>;
}

const actionTimeout = 10_000;

const styles = `
:host { all: initial; }
* { box-sizing: border-box; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
.bar, .card { position: fixed; z-index: 2147483000; color: #fff; background: #0f2e2c; border-radius: 8px;
  box-shadow: 0 4px 16px rgb(0 0 0 / 35%); }
.bar { left: 12px; bottom: 12px; display: flex; align-items: center; gap: 8px; padding: 4px 6px 4px 12px; }
.card { left: 50%; bottom: 16px; transform: translateX(-50%); width: min(420px, calc(100vw - 32px)); padding: 14px 16px 12px; }
.card h2 { margin: 0 24px 6px 0; font-size: 15px; font-weight: 600; }
.card p { margin: 0 0 12px; white-space: pre-line; }
.card .status { color: #fcd34d; }
.footer { display: flex; align-items: center; gap: 8px; }
.footer .count { margin-right: auto; opacity: .8; }
button { cursor: pointer; color: inherit; background: #1d5c57; border: 0; border-radius: 4px; padding: 4px 10px; }
button:hover:not(:disabled) { background: #26776f; }
button:disabled { cursor: default; opacity: .45; }
button.close { position: absolute; top: 6px; right: 6px; background: transparent; font-size: 18px; line-height: 1; padding: 2px 6px; }
.bar button.close { position: static; }
.highlight { position: fixed; z-index: 2147482999; pointer-events: none; border: 3px solid #2dd4bf; border-radius: 6px;
  box-shadow: 0 0 0 4000px rgb(5 25 25 / 10%); transition: all .15s ease-out; }
[hidden] { display: none !important; }
`;

export async function start(options: Options): Promise<void> {
  if (document.querySelector('tbp-presenter')) return;
  const site = (await (await fetch(`${options.base}_playground/site.json`)).json()) as SiteConfig;
  new Presenter(site, options).init();
}

class Presenter {
  private readonly host = document.createElement('tbp-presenter');
  private readonly root = this.host.attachShadow({ mode: 'open' });
  private readonly site: SiteConfig;
  private readonly options: Options;
  private scenario: Scenario | null = null;
  private tour: Tour | null = null;
  private highlighted: Element | null = null;
  private hidden = false;

  constructor(site: SiteConfig, options: Options) {
    this.site = site;
    this.options = options;
  }

  private get tourKey(): string {
    return `tbp-tour:${this.options.base}:${this.options.major}`;
  }

  private get frameUrl(): string {
    return `${this.options.base}${this.options.major}/typo3/`;
  }

  private element<T extends HTMLElement>(selector: string): T {
    return this.root.querySelector(selector) as T;
  }

  init(): void {
    this.root.innerHTML = `<style>${styles}</style>
<div class="bar" part="bar">
  <span class="badge"></span>
  <button type="button" data-action="reset">Reset demo</button>
  <button type="button" class="close" data-action="dismiss" title="Hide" aria-label="Hide">×</button>
</div>
<section class="card" hidden aria-live="polite">
  <button type="button" class="close" data-action="close" title="End tour" aria-label="End tour">×</button>
  <h2></h2>
  <p class="text"></p>
  <div class="footer">
    <span class="count"></span>
    <button type="button" data-action="prev">Back</button>
    <button type="button" data-action="next">Next</button>
  </div>
</section>
<div class="highlight" hidden></div>`;
    const badge = this.element('.badge');
    badge.textContent = this.site.badge === false ? '' : this.site.badge;
    badge.hidden = this.site.badge === false;
    this.element('.bar').hidden = sessionStorage.getItem(`${this.tourKey}:bar`) === 'hidden';
    this.root.addEventListener('click', (event) => {
      const action = (event.target as HTMLElement).closest('button')?.dataset.action;
      if (action === 'reset') this.reset();
      if (action === 'dismiss') {
        this.element('.bar').hidden = true;
        sessionStorage.setItem(`${this.tourKey}:bar`, 'hidden');
      }
      if (action === 'close') this.endTour();
      if (action === 'next') void this.next();
      if (action === 'prev') this.goTo((this.tour?.step ?? 1) - 1);
    });
    this.listenForKeys(window);
    document.body.append(this.host);
    this.follow();

    const query = new URLSearchParams(this.options.search ?? location.search);
    const requested = query.get('tour');
    const stored = sessionStorage.getItem(this.tourKey);
    const tour: Tour | null = requested
      ? { scenario: requested, step: Math.max(1, Number(query.get('step')) || 1) }
      : stored
        ? (JSON.parse(stored) as Tour)
        : null;
    if (tour) void this.startTour(tour);
  }

  /** Keys: → / PageDown next, ← / PageUp back (presentation remotes send these), h hides the overlay. */
  private listenForKeys(target: Window): void {
    target.addEventListener('keydown', (event) => {
      const element = event.target as HTMLElement | null;
      if (
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        element?.closest?.('input, textarea, select, [contenteditable]')
      ) {
        return;
      }
      if (event.key === 'h') this.toggleHidden();
      if (!this.tour || this.host.dataset.status === 'busy') return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') void this.next();
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') this.goTo(this.tour.step - 1);
    });
  }

  /**
   * Keeps the overlay usable and the highlight on its element. A TYPO3 14 modal is a modal `<dialog>` that makes
   * everything outside it inert, so the overlay moves into the open dialog while there is one.
   */
  private follow(): void {
    const frame = moduleFrame();
    if (frame && !frame.dataset.tbpKeys) {
      frame.dataset.tbpKeys = '1';
      frame.addEventListener('load', () => frame.contentWindow && this.listenForKeys(frame.contentWindow));
      if (frame.contentWindow) this.listenForKeys(frame.contentWindow);
    }
    const parent = [...document.querySelectorAll('dialog')].filter((dialog) => dialog.matches(':modal')).at(-1);
    const target = parent ?? document.body;
    if (this.host.parentNode !== target) target.append(this.host);

    const box = this.element('.highlight');
    const rect = this.highlighted?.isConnected ? viewportRect(this.highlighted) : null;
    box.hidden = this.hidden || rect === null || rect.width === 0;
    if (rect && !box.hidden) {
      Object.assign(box.style, {
        left: `${rect.left - 4}px`,
        top: `${rect.top - 4}px`,
        width: `${rect.width + 8}px`,
        height: `${rect.height + 8}px`,
      });
    }
    requestAnimationFrame(() => this.follow());
  }

  private toggleHidden(): void {
    this.hidden = !this.hidden;
    this.element('.bar').style.visibility = this.hidden ? 'hidden' : '';
    this.element('.card').style.visibility = this.hidden ? 'hidden' : '';
  }

  private status(status: 'busy' | 'ready' | 'failed', message = ''): void {
    this.host.dataset.status = status;
    if (this.tour) this.host.dataset.step = String(this.tour.step);
    const steps = this.scenario?.steps.length ?? 0;
    const step = this.scenario?.steps[(this.tour?.step ?? 1) - 1];
    const text = this.element('.text');
    this.element('h2').textContent = step?.title ?? this.scenario?.title ?? '';
    text.textContent = message || step?.text || '';
    text.classList.toggle('status', message !== '');
    this.element('.count').textContent = this.tour ? `${this.tour.step} / ${steps}` : '';
    this.element<HTMLButtonElement>('[data-action=prev]').disabled = status === 'busy' || (this.tour?.step ?? 1) <= 1;
    this.element<HTMLButtonElement>('[data-action=next]').disabled =
      status === 'busy' || (this.tour?.step ?? steps) >= steps;
  }

  /** Reset demo: the start state, and the first step of a running tour (else the current module again). */
  private reset(): void {
    resetState(this.options.base, this.options.major);
    if (!this.tour) {
      location.reload();
      return;
    }
    sessionStorage.setItem(this.tourKey, JSON.stringify({ ...this.tour, step: 1 }));
    location.assign(this.frameUrl);
  }

  /** Back and deep links reload the frame; `startTour()` then replays the steps on a fresh demo state. */
  private goTo(step: number): void {
    if (!this.tour || step < 1) return;
    sessionStorage.setItem(this.tourKey, JSON.stringify({ ...this.tour, step }));
    location.assign(this.frameUrl);
  }

  private endTour(): void {
    sessionStorage.removeItem(this.tourKey);
    this.tour = null;
    this.scenario = null;
    this.highlighted = null;
    delete this.host.dataset.step;
    delete this.host.dataset.status;
    this.element('.card').hidden = true;
  }

  /** Replays steps 1…n on a fresh demo state, so step n looks the same however it was reached. */
  private async startTour(tour: Tour): Promise<void> {
    const response = await fetch(`${this.options.base}_playground/scenarios/${encodeURIComponent(tour.scenario)}.json`);
    if (!response.ok) {
      console.error(`tbp tour: no scenario "${tour.scenario}"`);
      sessionStorage.removeItem(this.tourKey);
      return;
    }
    this.scenario = (await response.json()) as Scenario;
    this.tour = { scenario: tour.scenario, step: Math.min(tour.step, this.scenario.steps.length) };
    sessionStorage.setItem(this.tourKey, JSON.stringify(this.tour));
    this.element('.card').hidden = false;
    this.status('busy', this.tour.step > 1 ? `Preparing step ${this.tour.step}…` : 'Loading…');
    resetState(this.options.base, this.options.major);
    for (let index = 0; index < this.tour.step; index++) {
      if (!(await this.run(index))) return;
    }
    this.show();
  }

  private async next(): Promise<void> {
    if (!this.tour || !this.scenario || this.tour.step >= this.scenario.steps.length) return;
    this.highlighted = null;
    this.tour = { ...this.tour, step: this.tour.step + 1 };
    sessionStorage.setItem(this.tourKey, JSON.stringify(this.tour));
    this.status('busy', 'Loading…');
    if (await this.run(this.tour.step - 1)) this.show();
  }

  private show(): void {
    const step = this.scenario?.steps[(this.tour?.step ?? 1) - 1];
    this.highlighted = step?.highlight ? find(step.highlight) : null;
    this.highlighted?.scrollIntoView({ block: 'nearest' });
    this.status('ready');
  }

  /** Runs one step: open its module, then its actions. false = it failed (shown in the card and the console). */
  private async run(index: number): Promise<boolean> {
    const step = this.scenario?.steps[index];
    if (!step) return false;
    try {
      if (step.module) await openModule(step.module, step.params ?? '');
      for (const action of step.actions ?? []) await perform(action);
      // Let transitions (modal fade, carousel slide) settle before the highlight is placed
      await sleep(400);
      return true;
    } catch (error) {
      const message = `Step ${index + 1} failed: ${(error as Error).message}`;
      console.error(`tbp tour: ${message}`);
      this.status('failed', message);
      return false;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function until<T>(probe: () => T | null | undefined | false, what: string, timeout = actionTimeout): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`${what} after ${timeout / 1000} s`);
    await sleep(100);
  }
}

function moduleFrame(): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>('iframe[name="list_frame"]');
}

/** The module iframe first, then the top frame (modals, notifications), like `tbp shot --click`. */
function find(selector: string): Element | null {
  for (const doc of [moduleFrame()?.contentDocument, document]) {
    const element = doc ? [...doc.querySelectorAll(selector)].find(isVisible) : undefined;
    if (element) return element;
  }
  return null;
}

function isVisible(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  return element.getClientRects().length > 0 && view?.getComputedStyle(element).visibility !== 'hidden';
}

/** The element's box in top-frame coordinates (an element in the module iframe is offset by the iframe). */
function viewportRect(element: Element): DOMRect {
  const rect = element.getBoundingClientRect();
  const frame = element.ownerDocument === document ? null : moduleFrame();
  const offset = frame?.getBoundingClientRect();
  return offset ? new DOMRect(rect.left + offset.left, rect.top + offset.top, rect.width, rect.height) : rect;
}

async function openModule(identifier: string, params: string): Promise<void> {
  const app = await until(
    () => (window as unknown as { TYPO3?: { ModuleMenu?: { App?: ModuleMenuApp } } }).TYPO3?.ModuleMenu?.App,
    'The module menu did not start',
  );
  // The frame's own start module may still be loading (the recorded dashboard of a replay export): a navigation
  // started now would be overtaken by it. Wait until a module document stands, then navigate.
  await until(() => {
    const doc = moduleFrame()?.contentDocument;
    return doc?.readyState === 'complete' && doc.querySelector('[data-module-name]') !== null;
  }, 'The start module did not load').catch(() => {});
  const before = moduleFrame()?.contentDocument;
  await app.showModule(identifier, params);
  const expected = new URLSearchParams(params);
  await until(
    () => {
      const frame = moduleFrame();
      const doc = frame?.contentDocument;
      if (!frame || !doc || doc === before || doc.readyState !== 'complete') return false;
      if (!doc.querySelector(`[data-module-name="${identifier}"]`)) return false;
      const actual = new URLSearchParams(frame.contentWindow?.location.search);
      return [...expected].every(([key, value]) => actual.get(key) === value);
    },
    `Module ${identifier} did not load`,
    15_000,
  );
}

async function perform(action: Action): Promise<void> {
  const selector =
    'click' in action ? action.click : 'fill' in action ? action.fill : 'check' in action ? action.check : action.wait;
  const element = await until(() => find(selector), `${selector} is not visible`);
  if ('click' in action) click(element);
  if ('check' in action && !(element as HTMLInputElement).checked) click(element);
  if ('fill' in action) {
    const field = element as HTMLInputElement;
    field.focus();
    field.value = action.value;
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    // Focus left in a field would swallow the tour keys (→, ←, h)
    field.blur();
  }
}

/** A click as a pointer makes it: `detail` 1, because core's tree only selects a node on a single click. */
function click(element: Element): void {
  const view = element.ownerDocument.defaultView;
  element.dispatchEvent(
    new (view?.PointerEvent ?? PointerEvent)('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
      detail: 1,
      view,
    }),
  );
}
