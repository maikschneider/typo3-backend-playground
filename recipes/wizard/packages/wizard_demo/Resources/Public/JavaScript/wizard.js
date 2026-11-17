/**
 * Module: @acme/wizard-demo/wizard.js
 *
 * Opens a three-step wizard and saves its result through the AJAX route `wizard_demo_save`.
 * Labels come from TYPO3.lang (locallang.xlf, added by the controller), which works in TYPO3 13 and 14.
 * Keys are written literally, so `tbp port-check` can find a missing one.
 */

import { SeverityEnum } from '@typo3/backend/enum/severity.js';
import Modal from '@typo3/backend/modal.js';
import MultiStepWizard from '@typo3/backend/multi-step-wizard.js';
import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import DocumentService from '@typo3/core/document-service.js';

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
      element('label', { class: 'form-label', for: 'wizard-demo-title' }, TYPO3.lang['wizard_demo.field.title']),
      titleInput,
    );

    const notifyInput = element('input', { type: 'checkbox', class: 'form-check-input', id: 'wizard-demo-notify' });
    const optionsSlide = element('div', { class: 'form-check form-switch' });
    optionsSlide.append(
      notifyInput,
      element(
        'label',
        { class: 'form-check-label', for: 'wizard-demo-notify' },
        TYPO3.lang['wizard_demo.field.notify'],
      ),
    );

    const summarySlide = element('div', { class: 'wizard-demo-summary' });

    // Without this, "Next" stays disabled until a slide calls unlockNextStep().
    MultiStepWizard.setup.forceSelection = false;
    MultiStepWizard.addSlide(
      'name',
      TYPO3.lang['wizard_demo.step.name.title'],
      nameSlide,
      SeverityEnum.info,
      TYPO3.lang['wizard_demo.step.name'],
    );
    MultiStepWizard.addSlide(
      'options',
      TYPO3.lang['wizard_demo.step.options.title'],
      optionsSlide,
      SeverityEnum.info,
      TYPO3.lang['wizard_demo.step.options'],
    );
    MultiStepWizard.addSlide(
      'summary',
      TYPO3.lang['wizard_demo.step.summary.title'],
      summarySlide,
      SeverityEnum.info,
      TYPO3.lang['wizard_demo.step.summary'],
      () => {
        MultiStepWizard.set('title', titleInput.value.trim());
        MultiStepWizard.set('notify', notifyInput.checked);
        summarySlide.replaceChildren(
          element('p', { class: 'lead' }, titleInput.value.trim() || TYPO3.lang['wizard_demo.summary.untitled']),
          element(
            'p',
            {},
            notifyInput.checked
              ? TYPO3.lang['wizard_demo.summary.notify.yes']
              : TYPO3.lang['wizard_demo.summary.notify.no'],
          ),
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
        TYPO3.lang['wizard_demo.saved.title'],
        TYPO3.lang['wizard_demo.saved.message'].replace(
          '%s',
          result.title || TYPO3.lang['wizard_demo.summary.untitled'],
        ),
      );
    } catch {
      Notification.error(TYPO3.lang['wizard_demo.failed.title']);
    } finally {
      MultiStepWizard.dismiss();
    }
  }

  confirmReset() {
    Modal.confirm(
      TYPO3.lang['wizard_demo.reset.title'],
      TYPO3.lang['wizard_demo.reset.message'],
      SeverityEnum.warning,
      [
        {
          text: TYPO3.lang['wizard_demo.reset.cancel'],
          active: true,
          btnClass: 'btn-default',
          trigger: () => Modal.dismiss(),
        },
        {
          text: TYPO3.lang['wizard_demo.reset.confirm'],
          btnClass: 'btn-warning',
          trigger: () => {
            Modal.dismiss();
            Notification.info(TYPO3.lang['wizard_demo.reset.done']);
          },
        },
      ],
    );
  }
}

export default new CampaignWizard();
