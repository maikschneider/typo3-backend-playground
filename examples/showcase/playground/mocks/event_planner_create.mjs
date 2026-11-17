// Answers the AJAX route event_planner_create like EventAjaxController::createAction() will. The new event goes
// into the demo state (playground/state.json), so the list shows it until "Reset demo".
export default (request, state) => {
  const pid = Number(request.body?.pid ?? 0);
  const title = String(request.body?.title ?? '').trim();
  if (pid === 0 || title === '') {
    return { status: 400, body: { success: false, error: 'pid and title are required' } };
  }
  const event = {
    uid: state.nextUid++,
    pid,
    title,
    date: String(request.body?.date ?? ''),
    category: String(request.body?.category ?? 'meetup'),
    published: request.body?.published === '1',
  };
  state.events.push(event);
  return { delay: 400, body: { success: true, event } };
};
