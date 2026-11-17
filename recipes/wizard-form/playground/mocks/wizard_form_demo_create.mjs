// Answers the AJAX route wizard_form_demo_create like EventAjaxController::createAction() will, with the same
// validation. The new event goes into the demo state (playground/state.json), so the list keeps it until the
// server stops or "Reset demo".
const categories = ['conference', 'workshop', 'meetup'];
const titleMaxLength = 100;

const isDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

export default (request, state) => {
  const event = {
    title: String(request.body?.title ?? '').trim(),
    date: String(request.body?.date ?? ''),
    category: String(request.body?.category ?? ''),
    published: request.body?.published === '1',
  };
  const errors = [];
  if (event.title === '' || [...event.title].length > titleMaxLength) errors.push('title');
  if (!isDate(event.date)) errors.push('date');
  if (!categories.includes(event.category)) errors.push('category');
  if (errors.length > 0) {
    return { status: 400, body: { success: false, errors } };
  }
  const created = { uid: state.nextUid++, ...event };
  state.events.push(created);
  return { delay: 400, body: { success: true, event: created } };
};
