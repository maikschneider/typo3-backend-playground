/**
 * Module: @acme/lit-element-demo/checklist.js
 *
 * <lit-element-demo-checklist items="[…]">: a lit web component that renders a checklist with core's
 * <typo3-backend-progress-bar> (Bootstrap's .progress has no styles in TYPO3 14).
 * Ticking an item updates it at once and posts it to the AJAX route `lit_element_demo_toggle`; the response
 * replaces the item. A failed request restores the item and shows an error notification.
 * The element renders into the light DOM, so the backend CSS styles it. Labels come from TYPO3.lang
 * (locallang.xlf, added by the controller), which works in TYPO3 13 and 14.
 */

import '@typo3/backend/element/icon-element.js';
import '@typo3/backend/element/progress-bar-element.js';
import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import { html, LitElement, nothing } from 'lit';
import { live } from 'lit/directives/live.js';

export class Checklist extends LitElement {
  static properties = {
    items: { type: Array },
    hideDone: { type: Boolean, attribute: 'hide-done' },
    pending: { state: true },
  };

  constructor() {
    super();
    this.items = [];
    this.hideDone = false;
    this.pending = new Set();
  }

  createRenderRoot() {
    return this;
  }

  render() {
    const done = this.items.filter((item) => item.done).length;
    const visible = this.hideDone ? this.items.filter((item) => !item.done) : this.items;
    return html`
      <typo3-backend-progress-bar
        class="d-block mb-3"
        value=${done}
        max=${this.items.length}
        label=${`${TYPO3.lang['lit_element_demo.progress']}: ${done} / ${this.items.length}`}
      ></typo3-backend-progress-bar>
      <div class="form-check form-switch mb-3">
        <input
          class="form-check-input"
          type="checkbox"
          role="switch"
          id="lit-element-demo-hide-done"
          .checked=${this.hideDone}
          @change=${(event) => {
            this.hideDone = event.target.checked;
          }}
        />
        <label class="form-check-label" for="lit-element-demo-hide-done">${TYPO3.lang['lit_element_demo.hideDone']}</label>
      </div>
      ${
        visible.length === 0
          ? html`<p class="text-success">${TYPO3.lang['lit_element_demo.allDone']}</p>`
          : html`<ul class="list-group">
              ${visible.map((item) => this.renderItem(item))}
            </ul>`
      }
    `;
  }

  renderItem(item) {
    const id = `lit-element-demo-item-${item.id}`;
    return html`
      <li class="list-group-item d-flex align-items-center gap-2" data-item=${item.id}>
        <div class="form-check mb-0">
          <input
            class="form-check-input"
            type="checkbox"
            id=${id}
            .checked=${live(item.done)}
            ?disabled=${this.pending.has(item.id)}
            @change=${(event) => this.toggle(item, event.target.checked)}
          />
          <label class="form-check-label" for=${id}>${item.title}</label>
        </div>
        ${this.pending.has(item.id) ? html`<typo3-backend-icon identifier="spinner-circle" size="small"></typo3-backend-icon>` : nothing}
      </li>
    `;
  }

  async toggle(item, done) {
    this.pending = new Set(this.pending).add(item.id);
    this.replace({ ...item, done });
    // Only the request that completes the list announces it, also when several requests overlap
    const completes = this.items.every((candidate) => candidate.done);
    try {
      const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.lit_element_demo_toggle).post({
        id: item.id,
        done: done ? 1 : 0,
      });
      const result = await response.resolve();
      this.replace(result.item);
      if (completes && this.items.every((candidate) => candidate.done)) {
        Notification.success(
          TYPO3.lang['lit_element_demo.complete.title'],
          TYPO3.lang['lit_element_demo.complete.message'],
        );
      }
    } catch {
      this.replace(item);
      Notification.error(TYPO3.lang['lit_element_demo.error.title'], item.title);
    } finally {
      const pending = new Set(this.pending);
      pending.delete(item.id);
      this.pending = pending;
    }
  }

  replace(item) {
    this.items = this.items.map((candidate) => (candidate.id === item.id ? item : candidate));
  }
}

customElements.define('lit-element-demo-checklist', Checklist);
