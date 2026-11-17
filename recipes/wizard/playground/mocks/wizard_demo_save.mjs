// Answers the AJAX route wizard_demo_save like WizardAjaxController::saveAction() will.
export default (request) => ({
  delay: 300,
  body: {
    success: true,
    title: String(request.body?.title ?? '').trim(),
    notify: request.body?.notify === '1',
  },
});
