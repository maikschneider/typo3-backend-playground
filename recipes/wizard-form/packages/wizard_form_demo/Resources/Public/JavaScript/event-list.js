/**
 * Module: @acme/wizard-form-demo/event-list.js
 *
 * Fills the events table from the AJAX route `wizard_form_demo_list`. The wizard calls loadEvents() again after it
 * created an event. Labels come from TYPO3.lang (locallang.xlf, added by the controller), which works in TYPO3 13
 * and 14. Keys are written literally, so `tbp port-check` can find a missing one.
 */

import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import DocumentService from '@typo3/core/document-service.js';

export const categoryLabels = () => ({
  conference: TYPO3.lang['wizard_form_demo.category.conference'],
  workshop: TYPO3.lang['wizard_form_demo.category.workshop'],
  meetup: TYPO3.lang['wizard_form_demo.category.meetup'],
});

const cell = (...children) => {
  const td = document.createElement('td');
  td.append(...children);
  return td;
};

const badge = (published) => {
  const span = document.createElement('span');
  span.className = published ? 'badge badge-success' : 'badge badge-default';
  span.textContent = published
    ? TYPO3.lang['wizard_form_demo.status.published']
    : TYPO3.lang['wizard_form_demo.status.draft'];
  return span;
};

const row = (event, categories) => {
  const tr = document.createElement('tr');
  tr.dataset.eventUid = String(event.uid);
  tr.append(
    cell(event.title),
    cell(event.date),
    cell(categories[event.category] ?? event.category),
    cell(badge(event.published)),
  );
  return tr;
};

let latestRequest = 0;

export async function loadEvents() {
  // Only the newest answer is rendered, when a reload overtakes the first load.
  const request = ++latestRequest;
  try {
    const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.wizard_form_demo_list).get();
    const { events } = await response.resolve();
    if (request !== latestRequest) return;
    const categories = categoryLabels();
    document
      .querySelector('#wizard-form-demo-events tbody')
      .replaceChildren(...events.map((event) => row(event, categories)));
  } catch {
    Notification.error(TYPO3.lang['wizard_form_demo.loadFailed']);
  }
}

DocumentService.ready().then(loadEvents);
