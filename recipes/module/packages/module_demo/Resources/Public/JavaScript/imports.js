/**
 * Module: @acme/module-demo/imports.js
 *
 * Docheader "New import" opens a form in a modal and creates the import through the AJAX route
 * `module_demo_create`. Row and docheader delete actions confirm in a modal and call `module_demo_delete`.
 * Labels come from TYPO3.lang (locallang.xlf, added by the controller), which works in TYPO3 13 and 14.
 */

import { SeverityEnum } from '@typo3/backend/enum/severity.js';
import Modal from '@typo3/backend/modal.js';
import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import DocumentService from '@typo3/core/document-service.js';
import RegularEvent from '@typo3/core/event/regular-event.js';

const badgeClasses = { ok: 'badge-success', warning: 'badge-warning', error: 'badge-danger', pending: 'badge-default' };

const statusLabels = () => ({
  ok: TYPO3.lang['module_demo.status.ok'],
  warning: TYPO3.lang['module_demo.status.warning'],
  error: TYPO3.lang['module_demo.status.error'],
  pending: TYPO3.lang['module_demo.status.pending'],
});

const element = (tag, attributes = {}, text = '') => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.textContent = text;
  return node;
};

class Imports {
  constructor() {
    DocumentService.ready().then(() => {
      new RegularEvent('click', (event) => {
        event.preventDefault();
        this.openCreateModal();
      }).delegateTo(document, '.t3js-module-demo-new');
      new RegularEvent('click', (event, target) => {
        event.preventDefault();
        this.confirmDelete([target.closest('tr')]);
      }).delegateTo(document, '.t3js-module-demo-delete');
      new RegularEvent('click', (event) => {
        event.preventDefault();
        const failed = [...document.querySelectorAll('#module-demo-imports tr[data-import-status="error"]')];
        if (failed.length === 0) {
          Notification.info(TYPO3.lang['module_demo.deleted.none']);
          return;
        }
        this.confirmDelete(failed);
      }).delegateTo(document, '.t3js-module-demo-delete-failed');
    });
  }

  openCreateModal() {
    // Modal content must be DOM nodes (or a lit template); a string is shown as text.
    const titleInput = element('input', { type: 'text', class: 'form-control', id: 'module-demo-title', required: '' });
    const sourceInput = element('input', { type: 'text', class: 'form-control', id: 'module-demo-source' });
    const form = element('form');
    for (const [input, label] of [
      [titleInput, TYPO3.lang['module_demo.new.field.title']],
      [sourceInput, TYPO3.lang['module_demo.new.field.source']],
    ]) {
      const group = element('div', { class: 'form-group' });
      group.append(element('label', { class: 'form-label', for: input.id }, label), input);
      form.append(group);
    }

    const create = async (modal) => {
      const title = titleInput.value.trim();
      if (title === '') {
        titleInput.classList.add('is-invalid');
        titleInput.focus();
        return;
      }
      try {
        const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.module_demo_create).post({
          title,
          source: sourceInput.value.trim(),
        });
        const result = await response.resolve();
        this.addRow(result.import);
        Notification.success(
          TYPO3.lang['module_demo.created.title'],
          TYPO3.lang['module_demo.created.message'].replace('%s', result.import.title),
        );
        modal.hideModal();
      } catch {
        Notification.error(TYPO3.lang['module_demo.error.title']);
      }
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      create(modal);
    });

    const modal = Modal.advanced({
      title: TYPO3.lang['module_demo.new.title'],
      content: form,
      severity: SeverityEnum.notice,
      buttons: [
        {
          text: TYPO3.lang['module_demo.new.cancel'],
          name: 'cancel',
          btnClass: 'btn-default',
          trigger: (_event, current) => current.hideModal(),
        },
        {
          text: TYPO3.lang['module_demo.new.create'],
          name: 'create',
          active: true,
          btnClass: 'btn-primary',
          trigger: (_event, current) => create(current),
        },
      ],
    });
  }

  confirmDelete(rows) {
    const titles = rows.map((row) => `"${row.querySelector('.col-title').textContent.trim()}"`).join(', ');
    Modal.confirm(
      TYPO3.lang['module_demo.delete.title'],
      TYPO3.lang['module_demo.delete.message'].replace('%s', titles),
      SeverityEnum.warning,
      [
        {
          text: TYPO3.lang['module_demo.delete.cancel'],
          name: 'cancel',
          active: true,
          btnClass: 'btn-default',
          trigger: (_event, modal) => modal.hideModal(),
        },
        {
          text: TYPO3.lang['module_demo.delete.confirm'],
          name: 'delete',
          btnClass: 'btn-warning',
          trigger: async (_event, modal) => {
            modal.hideModal();
            try {
              const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.module_demo_delete).post({
                uids: rows.map((row) => row.dataset.importId).join(','),
              });
              const result = await response.resolve();
              for (const row of rows) {
                if (result.deleted.includes(Number(row.dataset.importId))) row.remove();
              }
              Notification.success(TYPO3.lang['module_demo.deleted.title'], titles);
            } catch {
              Notification.error(TYPO3.lang['module_demo.error.title']);
            }
          },
        },
      ],
    );
  }

  addRow(item) {
    const body = document.querySelector('#module-demo-imports tbody');
    if (body === null) return;
    // Same markup as the table row in Templates/Imports/Index.html
    const row = element('tr', { 'data-import-id': String(item.uid), 'data-import-status': item.status });
    const status = element('td');
    status.append(element('span', { class: `badge ${badgeClasses[item.status]}` }, statusLabels()[item.status]));
    const actions = body.querySelector('tr .col-control')?.cloneNode(true) ?? element('td');
    row.append(
      element('td', { class: 'col-title' }, item.title),
      element('td', { class: 'col-nowrap' }, item.source),
      status,
      element('td', { class: 'col-datetime' }, item.lastRun),
      actions,
    );
    body.append(row);
  }
}

export default new Imports();
