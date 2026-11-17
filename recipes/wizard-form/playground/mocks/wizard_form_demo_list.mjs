// Answers the AJAX route wizard_form_demo_list like EventAjaxController::listAction() will.
export default (_request, state) => ({ delay: 250, body: { events: state.events } });
