/**
 * Module: @acme/event-planner/event-list.js
 *
 * <event-planner-list>: the events of the page selected in the page tree (`id` of the module URL), loaded from the
 * AJAX route `event_planner_list`. It reloads when the wizard created an event (`event-planner:changed`).
 * Renders into the light DOM, so the backend CSS styles it. Labels come from TYPO3.lang (locallang.xlf).
 */

import '@typo3/backend/element/icon-element.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import { html, LitElement, nothing } from 'lit';

export const pageId = () => Number(new URLSearchParams(window.location.search).get('id') ?? 0);

const categories = () => ({
  conference: TYPO3.lang['event_planner.category.conference'],
  workshop: TYPO3.lang['event_planner.category.workshop'],
  meetup: TYPO3.lang['event_planner.category.meetup'],
});

export class EventList extends LitElement {
  static properties = {
    events: { state: true },
    loading: { state: true },
    failed: { state: true },
  };

  constructor() {
    super();
    this.events = [];
    this.loading = false;
    this.failed = false;
    this.reload = () => this.load();
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    document.addEventListener('event-planner:changed', this.reload);
    this.load();
  }

  disconnectedCallback() {
    document.removeEventListener('event-planner:changed', this.reload);
    super.disconnectedCallback();
  }

  async load() {
    if (pageId() === 0) return;
    this.loading = true;
    try {
      const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.event_planner_list)
        .withQueryArguments({ id: pageId() })
        .get();
      this.events = (await response.resolve()).events;
      this.failed = false;
    } catch {
      this.failed = true;
    } finally {
      this.loading = false;
    }
  }

  render() {
    if (pageId() === 0) {
      return this.callout('info', TYPO3.lang['event_planner.noPage.title'], TYPO3.lang['event_planner.noPage.message']);
    }
    if (this.failed) return this.callout('danger', TYPO3.lang['event_planner.loadFailed'], '');
    if (this.loading && this.events.length === 0) {
      return html`<typo3-backend-icon identifier="spinner-circle" size="medium"></typo3-backend-icon>`;
    }
    if (this.events.length === 0) {
      return this.callout('info', TYPO3.lang['event_planner.empty.title'], TYPO3.lang['event_planner.empty.message']);
    }
    const labels = categories();
    return html`
      <div class="table-fit">
        <table class="table table-striped table-hover" id="event-planner-events">
          <thead>
            <tr>
              <th>${TYPO3.lang['event_planner.table.title']}</th>
              <th>${TYPO3.lang['event_planner.table.date']}</th>
              <th>${TYPO3.lang['event_planner.table.category']}</th>
              <th>${TYPO3.lang['event_planner.table.status']}</th>
            </tr>
          </thead>
          <tbody>
            ${this.events.map(
              (event) => html`
                <tr data-event-uid=${event.uid}>
                  <td class="col-title">${event.title}</td>
                  <td class="col-datetime">${event.date}</td>
                  <td>${labels[event.category] ?? event.category}</td>
                  <td>
                    ${
                      event.published
                        ? html`<span class="badge badge-success">${TYPO3.lang['event_planner.status.published']}</span>`
                        : html`<span class="badge badge-default">${TYPO3.lang['event_planner.status.draft']}</span>`
                    }
                  </td>
                </tr>
              `,
            )}
          </tbody>
        </table>
      </div>
    `;
  }

  /** The markup of `<f:be.infobox>` */
  callout(state, title, message) {
    const icon = state === 'info' ? 'actions-info' : 'actions-close';
    return html`
      <div class="callout callout-${state}">
        <div class="callout-icon">
          <span class="icon-emphasized"><typo3-backend-icon identifier=${icon} size="small"></typo3-backend-icon></span>
        </div>
        <div class="callout-content">
          <div class="callout-title">${title}</div>
          ${message === '' ? nothing : html`<div class="callout-body">${message}</div>`}
        </div>
      </div>
    `;
  }
}

customElements.define('event-planner-list', EventList);
