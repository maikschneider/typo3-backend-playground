/**
 * Module: @acme/wizard-demo/wizard.js
 *
 * Opens a three-step wizard and saves its result through the AJAX route `wizard_demo_save`.
 * Labels come from TYPO3.lang (locallang.xlf, added by the controller), which works in TYPO3 13 and 14.
 */

import { SeverityEnum } from '@typo3/backend/enum/severity.js';
import Modal from '@typo3/backend/modal.js';
import MultiStepWizard from '@typo3/backend/multi-step-wizard.js';
import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import DocumentService from '@typo3/core/document-service.js';

const label = (key) => TYPO3.lang[`wizard_demo.${key}`] ?? key;

const element = (tag, attributes = {}, text = '') => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.textContent = text;
  return node;
};

class CampaignWizard {
  constructor() {
    DocumentService.ready().then(() => {
      document.getElementById('open-wizard')?.addEventListener('click', () => this.open());
      document.getElementById('reset-settings')?.addEventListener('click', () => this.confirmReset());
    });
  }

  async open() {
    // Slide content must be DOM nodes: strings are inserted as text on the first slide.
    const titleInput = element('input', { type: 'text', class: 'form-control', id: 'wizard-demo-title' });
    const nameSlide = element('div', { class: 'form-group' });
    nameSlide.append(
      element('label', { class: 'form-label', for: 'wizard-demo-title' }, label('field.title')),
      titleInput,
    );

    const notifyInput = element('input', { type: 'checkbox', class: 'form-check-input', id: 'wizard-demo-notify' });
    const optionsSlide = element('div', { class: 'form-check form-switch' });
    optionsSlide.append(
      notifyInput,
      element('label', { class: 'form-check-label', for: 'wizard-demo-notify' }, label('field.notify')),
    );

    const summarySlide = element('div', { class: 'wizard-demo-summary' });

    // Without this, "Next" stays disabled until a slide calls unlockNextStep().
    MultiStepWizard.setup.forceSelection = false;
    MultiStepWizard.addSlide('name', label('step.name.title'), nameSlide, SeverityEnum.info, label('step.name'));
    MultiStepWizard.addSlide(
      'options',
      label('step.options.title'),
      optionsSlide,
      SeverityEnum.info,
      label('step.options'),
    );
    MultiStepWizard.addSlide(
      'summary',
      label('step.summary.title'),
      summarySlide,
      SeverityEnum.info,
      label('step.summary'),
      () => {
        MultiStepWizard.set('title', titleInput.value.trim());
        MultiStepWizard.set('notify', notifyInput.checked);
        summarySlide.replaceChildren(
          element('p', { class: 'lead' }, titleInput.value.trim() || label('summary.untitled')),
          element('p', {}, notifyInput.checked ? label('summary.notify.yes') : label('summary.notify.no')),
        );
      },
    );
    await MultiStepWizard.addFinalProcessingSlide((_slide, settings) => this.save(settings));
    MultiStepWizard.show();
    // TYPO3 14.3 sets Modal.currentModal one animation frame after the wizard's modal callback reads it, which
    // then throws and skips the first slide's setup (core race). The modal has rendered the slides by the
    // next microtask, before that callback continues.
    queueMicrotask(() => {
      Modal.currentModal ??= MultiStepWizard.getComponent().get(0).closest('typo3-backend-modal');
    });
  }

  async save(settings) {
    try {
      const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.wizard_demo_save).post({
        title: settings.title,
        notify: settings.notify ? '1' : '0',
      });
      const result = await response.resolve();
      Notification.success(
        label('saved.title'),
        label('saved.message').replace('%s', result.title || label('summary.untitled')),
      );
    } catch {
      Notification.error(label('failed.title'));
    } finally {
      MultiStepWizard.dismiss();
    }
  }

  confirmReset() {
    Modal.confirm(label('reset.title'), label('reset.message'), SeverityEnum.warning, [
      { text: label('reset.cancel'), active: true, btnClass: 'btn-default', trigger: () => Modal.dismiss() },
      {
        text: label('reset.confirm'),
        btnClass: 'btn-warning',
        trigger: () => {
          Modal.dismiss();
          Notification.info(label('reset.done'));
        },
      },
    ]);
  }
}

export default new CampaignWizard();
