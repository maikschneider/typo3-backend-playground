// Answers the AJAX route event_planner_list like EventAjaxController::listAction() will: the events of one page.
export default (request, state) => ({
  delay: 250,
  body: { events: state.events.filter((event) => event.pid === Number(request.query.id ?? 0)) },
});
