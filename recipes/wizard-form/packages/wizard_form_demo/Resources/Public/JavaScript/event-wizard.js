/**
 * Module: @acme/wizard-form-demo/event-wizard.js
 *
 * Docheader "New event" opens a three-step wizard: details (title, date), options (category, status) and a summary.
 * Each step validates its fields in the browser and unlocks "Next" only while they are valid. The last step posts
 * to the AJAX route `wizard_form_demo_create`, which validates the same rules again, and the list reloads.
 * Form markup follows `tbp catalog` (components/input/additional-text, components/select/state,
 * components/checkboxes/switch). Labels come from TYPO3.lang (locallang.xlf, added by the controller).
 */

import { categoryLabels, loadEvents } from '@acme/wizard-form-demo/event-list.js';
import { SeverityEnum } from '@typo3/backend/enum/severity.js';
import Modal from '@typo3/backend/modal.js';
import MultiStepWizard from '@typo3/backend/multi-step-wizard.js';
import Notification from '@typo3/backend/notification.js';
import AjaxRequest from '@typo3/core/ajax/ajax-request.js';
import DocumentService from '@typo3/core/document-service.js';
import RegularEvent from '@typo3/core/event/regular-event.js';

const titleMaxLength = 100;

const element = (tag, attributes = {}, text = '') => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  node.textContent = text;
  return node;
};

/** Label, field and an error text that shows while the field is invalid. */
const formGroup = (input, label, error) => {
  const message = element('div', { class: 'form-text', id: `${input.id}-error`, hidden: '' }, error);
  input.setAttribute('aria-describedby', message.id);
  const group = element('div', { class: 'form-group' });
  group.append(element('label', { class: 'form-label', for: input.id }, label), input, message);
  return group;
};

/** Core's invalid state: `.has-error` on the `.form-group`, `.is-invalid` on the field. */
const showValidity = (input, valid) => {
  const group = input.closest('.form-group');
  group.classList.toggle('has-error', !valid);
  input.classList.toggle('is-invalid', !valid);
  input.setAttribute('aria-invalid', String(!valid));
  group.querySelector('.form-text').hidden = valid;
};

/**
 * The slide callback of a step with fields; it runs on every visit of the slide. "Next" is unlocked only while every
 * field is valid. Errors show once a field was changed, so a fresh step isn't red. Handlers are assigned, not added,
 * so revisits don't pile them up. `data-ready` tells tests and tours that the step listens (TYPO3 13 runs the first
 * callback only after the modal faded in).
 */
const validateStep = (fields) => () => {
  const update = () => {
    let valid = true;
    for (const { input, isValid } of fields) {
      const fieldValid = isValid();
      if ('touched' in input.dataset) showValidity(input, fieldValid);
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

class EventWizard {
  constructor() {
    DocumentService.ready().then(() => {
      new RegularEvent('click', (event) => {
        event.preventDefault();
        this.open();
      }).delegateTo(document, '.t3js-wizard-form-demo-new');
    });
  }

  async open() {
    const categories = categoryLabels();

    // Slide content must be DOM nodes: strings are inserted as text.
    const titleInput = element('input', {
      type: 'text',
      class: 'form-control',
      id: 'wizard-form-demo-title',
      maxlength: String(titleMaxLength),
      required: '',
    });
    // A native date input: its value is Y-m-d in every browser locale, on TYPO3 13 and 14.
    const dateInput = element('input', {
      type: 'date',
      class: 'form-control',
      id: 'wizard-form-demo-date',
      required: '',
    });
    const detailsSlide = element('div');
    detailsSlide.append(
      formGroup(
        titleInput,
        TYPO3.lang['wizard_form_demo.field.title'],
        TYPO3.lang['wizard_form_demo.field.title.error'],
      ),
      formGroup(dateInput, TYPO3.lang['wizard_form_demo.field.date'], TYPO3.lang['wizard_form_demo.field.date.error']),
    );

    const categorySelect = element('select', { class: 'form-select', id: 'wizard-form-demo-category', required: '' });
    categorySelect.append(element('option', { value: '' }, TYPO3.lang['wizard_form_demo.field.category.choose']));
    for (const [category, label] of Object.entries(categories)) {
      categorySelect.append(element('option', { value: category }, label));
    }
    const publishedInput = element('input', {
      type: 'checkbox',
      class: 'form-check-input',
      role: 'switch',
      id: 'wizard-form-demo-published',
    });
    const publishedSwitch = element('div', { class: 'form-check form-switch' });
    publishedSwitch.append(
      publishedInput,
      element(
        'label',
        { class: 'form-check-label', for: 'wizard-form-demo-published' },
        TYPO3.lang['wizard_form_demo.field.published'],
      ),
    );
    const optionsSlide = element('div');
    optionsSlide.append(
      formGroup(
        categorySelect,
        TYPO3.lang['wizard_form_demo.field.category'],
        TYPO3.lang['wizard_form_demo.field.category.error'],
      ),
      publishedSwitch,
    );

    const summarySlide = element('div', { class: 'wizard-form-demo-summary' });

    // "Next" starts locked on every slide; the slide callbacks unlock it. setup is reset only on dismiss.
    MultiStepWizard.setup.forceSelection = true;
    MultiStepWizard.addSlide(
      'details',
      TYPO3.lang['wizard_form_demo.step.details.title'],
      detailsSlide,
      SeverityEnum.info,
      TYPO3.lang['wizard_form_demo.step.details'],
      validateStep([
        {
          input: titleInput,
          isValid: () => titleInput.value.trim() !== '' && titleInput.value.trim().length <= titleMaxLength,
        },
        { input: dateInput, isValid: () => /^\d{4}-\d{2}-\d{2}$/.test(dateInput.value) },
      ]),
    );
    MultiStepWizard.addSlide(
      'options',
      TYPO3.lang['wizard_form_demo.step.options.title'],
      optionsSlide,
      SeverityEnum.info,
      TYPO3.lang['wizard_form_demo.step.options'],
      validateStep([{ input: categorySelect, isValid: () => Object.hasOwn(categories, categorySelect.value) }]),
    );
    MultiStepWizard.addSlide(
      'summary',
      TYPO3.lang['wizard_form_demo.step.summary.title'],
      summarySlide,
      SeverityEnum.info,
      TYPO3.lang['wizard_form_demo.step.summary'],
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
          element('p', {}, `${categories[values.category]} · ${values.date}`),
          element(
            'p',
            {},
            values.published
              ? TYPO3.lang['wizard_form_demo.summary.published']
              : TYPO3.lang['wizard_form_demo.summary.draft'],
          ),
        );
        MultiStepWizard.unlockNextStep();
      },
    );
    await MultiStepWizard.addFinalProcessingSlide((_slide, settings) => this.save(settings.event));
    MultiStepWizard.show();
    // TYPO3 14.3 sets Modal.currentModal one animation frame after the wizard's modal callback reads it, which
    // then throws and skips the first slide's setup (core race). The modal has rendered the slides by the
    // next microtask, before that callback continues.
    queueMicrotask(() => {
      Modal.currentModal ??= MultiStepWizard.getComponent().get(0).closest('typo3-backend-modal');
    });
  }

  async save(values) {
    try {
      const response = await new AjaxRequest(TYPO3.settings.ajaxUrls.wizard_form_demo_create).post({
        title: values.title,
        date: values.date,
        category: values.category,
        published: values.published ? '1' : '0',
      });
      const result = await response.resolve();
      Notification.success(
        TYPO3.lang['wizard_form_demo.created.title'],
        TYPO3.lang['wizard_form_demo.created.message'].replace('%s', result.event.title),
      );
      loadEvents();
    } catch (error) {
      // A 400 lists the fields the server rejected.
      const fields = error?.response?.status === 400 ? ((await error.resolve()).errors ?? []) : [];
      const labels = {
        title: TYPO3.lang['wizard_form_demo.field.title'],
        date: TYPO3.lang['wizard_form_demo.field.date'],
        category: TYPO3.lang['wizard_form_demo.field.category'],
      };
      Notification.error(
        TYPO3.lang['wizard_form_demo.failed.title'],
        fields.length > 0
          ? TYPO3.lang['wizard_form_demo.failed.invalid'].replace('%s', fields.map((field) => labels[field]).join(', '))
          : '',
      );
    } finally {
      MultiStepWizard.dismiss();
    }
  }
}

export default new EventWizard();
