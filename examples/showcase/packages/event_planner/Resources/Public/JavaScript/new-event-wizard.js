/**
 * Module: @acme/event-planner/new-event-wizard.js
 *
 * Docheader "New event" opens a three-step wizard (details, options, summary) and creates the event on the selected
 * page through the AJAX route `event_planner_create`. Afterwards it announces `event-planner:changed`, and the list
 * reloads. "Next" unlocks only while the step's fields are valid (the pattern of the wizard-form recipe). Labels come
 * from TYPO3.lang (locallang.xlf, added by the controller), which works in TYPO3 13 and 14.
 */

import { pageId } from '@acme/event-planner/event-list.js';
import { SeverityEnum } from '@typo3/backend/enum/severity.js';
import Modal from '@typo3/backend/modal.js';
import MultiStepWizard from '@typo3/backend/multi-step-wizard.js';
import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import DocumentService from '@typo3/core/document-service.js';
import RegularEvent from '@typo3/core/event/regular-event.js';

const element = (tag, attributes = {}, text = '') => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.textContent = text;
  return node;
};

const field = (label, input, error = '') => {
  const group = element('div', { class: 'form-group' });
  group.append(element('label', { class: 'form-label', for: input.id }, label), input);
  if (error !== '') {
    const message = element('div', { class: 'form-text', id: `${input.id}-error`, hidden: '' }, error);
    input.setAttribute('aria-describedby', message.id);
    group.append(message);
  }
  return group;
};

/**
 * Slide callback: "Next" unlocks only while every field is valid, errors show once a field was changed (core's
 * `.has-error`/`.is-invalid`). `data-ready` tells the tour that the step listens.
 */
const validateStep = (fields) => () => {
  const update = () => {
    let valid = true;
    for (const { input, isValid } of fields) {
      const fieldValid = isValid();
      if ('touched' in input.dataset) {
        input.closest('.form-group').classList.toggle('has-error', !fieldValid);
        input.classList.toggle('is-invalid', !fieldValid);
        input.closest('.form-group').querySelector('.form-text').hidden = fieldValid;
      }
      valid &&= fieldValid;
    }
    if (valid) {
      MultiStepWizard.unlockNextStep();
    } else {
      MultiStepWizard.lockNextStep();
    }
  };
  for (const { input } of fields) {
    input.oninput = input.onchange = () => {
      input.dataset.touched = '';
      update();
    };
    input.dataset.ready = '';
  }
  update();
};

class NewEventWizard {
  constructor() {
    DocumentService.ready().then(() => {
      new RegularEvent('click', (event) => {
        event.preventDefault();
        if (pageId() === 0) {
          Notification.warning(TYPO3.lang['event_planner.noPage.title'], TYPO3.lang['event_planner.noPage.message']);
          return;
        }
        this.open();
      }).delegateTo(document, '.t3js-event-planner-new');
    });
  }

  async open() {
    // Slide content must be DOM nodes: strings are inserted as text.
    const titleInput = element('input', { type: 'text', class: 'form-control', id: 'event-planner-title' });
    const dateInput = element('input', { type: 'date', class: 'form-control', id: 'event-planner-date' });
    const detailsSlide = element('div');
    detailsSlide.append(
      field(TYPO3.lang['event_planner.field.title'], titleInput, TYPO3.lang['event_planner.field.title.error']),
      field(TYPO3.lang['event_planner.field.date'], dateInput, TYPO3.lang['event_planner.field.date.error']),
    );

    const categorySelect = element('select', { class: 'form-select', id: 'event-planner-category' });
    const categories = {
      conference: TYPO3.lang['event_planner.category.conference'],
      workshop: TYPO3.lang['event_planner.category.workshop'],
      meetup: TYPO3.lang['event_planner.category.meetup'],
    };
    for (const [category, label] of Object.entries(categories)) {
      categorySelect.append(element('option', { value: category }, label));
    }
    const publishedInput = element('input', {
      type: 'checkbox',
      class: 'form-check-input',
      role: 'switch',
      id: 'event-planner-published',
    });
    const publishedSwitch = element('div', { class: 'form-check form-switch' });
    publishedSwitch.append(
      publishedInput,
      element(
        'label',
        { class: 'form-check-label', for: 'event-planner-published' },
        TYPO3.lang['event_planner.field.published'],
      ),
    );
    const optionsSlide = element('div');
    optionsSlide.append(field(TYPO3.lang['event_planner.field.category'], categorySelect), publishedSwitch);

    const summarySlide = element('div', { class: 'event-planner-summary' });

    // "Next" starts locked on every slide; the slide callbacks unlock it.
    MultiStepWizard.setup.forceSelection = true;
    MultiStepWizard.addSlide(
      'details',
      TYPO3.lang['event_planner.step.details.title'],
      detailsSlide,
      SeverityEnum.info,
      TYPO3.lang['event_planner.step.details'],
      validateStep([
        { input: titleInput, isValid: () => titleInput.value.trim() !== '' },
        { input: dateInput, isValid: () => /^\d{4}-\d{2}-\d{2}$/.test(dateInput.value) },
      ]),
    );
    MultiStepWizard.addSlide(
      'options',
      TYPO3.lang['event_planner.step.options.title'],
      optionsSlide,
      SeverityEnum.info,
      TYPO3.lang['event_planner.step.options'],
      () => MultiStepWizard.unlockNextStep(),
    );
    MultiStepWizard.addSlide(
      'summary',
      TYPO3.lang['event_planner.step.summary.title'],
      summarySlide,
      SeverityEnum.info,
      TYPO3.lang['event_planner.step.summary'],
      () => {
        const values = {
          title: titleInput.value.trim(),
          date: dateInput.value,
          category: categorySelect.value,
          published: publishedInput.checked,
        };
        MultiStepWizard.set('event', values);
        summarySlide.replaceChildren(
          element('p', { class: 'lead' }, values.title),
          element('p', {}, `${categorySelect.selectedOptions[0]?.textContent ?? ''} · ${values.date}`),
          element(
            'p',
            {},
            values.published
              ? TYPO3.lang['event_planner.summary.published']
              : TYPO3.lang['event_planner.summary.draft'],
          ),
        );
        MultiStepWizard.unlockNextStep();
      },
    );
    await MultiStepWizard.addFinalProcessingSlide((_slide, settings) => this.save(settings.event));
    MultiStepWizard.show();
    // TYPO3 14.3 sets Modal.currentModal one animation frame after the wizard's modal callback reads it (core race,
    // see the wizard recipe). The modal has rendered the slides by the next microtask.
    queueMicrotask(() => {
      Modal.currentModal ??= MultiStepWizard.getComponent().get(0).closest('typo3-backend-modal');
    });
  }

  async save(values) {
    try {
      const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.event_planner_create).post({
        pid: pageId(),
        title: values.title,
        date: values.date,
        category: values.category,
        published: values.published ? '1' : '0',
      });
      const result = await response.resolve();
      Notification.success(
        TYPO3.lang['event_planner.created.title'],
        TYPO3.lang['event_planner.created.message'].replace('%s', result.event.title),
      );
      document.dispatchEvent(new CustomEvent('event-planner:changed'));
    } catch {
      Notification.error(TYPO3.lang['event_planner.failed.title']);
    } finally {
      MultiStepWizard.dismiss();
    }
  }
}

export default new NewEventWizard();
