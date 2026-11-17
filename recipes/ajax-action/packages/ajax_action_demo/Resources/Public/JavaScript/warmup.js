/**
 * Module: @acme/ajax-action-demo/warmup.js
 *
 * Each "Warm up" button posts its row's site to the AJAX route `ajax_action_demo_warmup`, shows a spinner
 * while the request runs and reports the result as a notification.
 * Labels come from TYPO3.lang (locallang.xlf, added by the controller), which works in TYPO3 13 and 14.
 */

import '@typo3/backend/element/icon-element.js';
import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import DocumentService from '@typo3/core/document-service.js';
import RegularEvent from '@typo3/core/event/regular-event.js';

class CacheWarmup {
  constructor() {
    DocumentService.ready().then(() => {
      new RegularEvent('click', (event, button) => {
        event.preventDefault();
        this.warmup(button);
      }).delegateTo(document, '.t3js-ajax-action-demo-warmup');
    });
  }

  async warmup(button) {
    const row = button.closest('tr');
    const title = row.querySelector('.col-title').textContent.trim();
    const icon = button.querySelector('.t3js-icon, typo3-backend-icon');
    const spinner = document.createElement('typo3-backend-icon');
    spinner.setAttribute('identifier', 'spinner-circle');
    spinner.setAttribute('size', 'small');

    button.disabled = true;
    icon?.replaceWith(spinner);
    try {
      const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.ajax_action_demo_warmup).post({
        site: row.dataset.site,
      });
      const result = await response.resolve();
      if (result.success) {
        row.querySelector('.col-pages').textContent = String(result.pages);
        Notification.success(
          TYPO3.lang['ajax_action_demo.warmed.title'],
          TYPO3.lang['ajax_action_demo.warmed.message'].replace('%s', title).replace('%d', String(result.pages)),
        );
      } else {
        Notification.warning(
          TYPO3.lang['ajax_action_demo.failed.title'],
          TYPO3.lang['ajax_action_demo.failed.message'].replace('%s', title),
        );
      }
    } catch {
      Notification.error(TYPO3.lang['ajax_action_demo.error.title']);
    } finally {
      spinner.replaceWith(icon ?? '');
      button.disabled = false;
    }
  }
}

export default new CacheWarmup();
