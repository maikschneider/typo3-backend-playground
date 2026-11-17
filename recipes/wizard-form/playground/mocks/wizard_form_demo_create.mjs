// Answers the AJAX route wizard_form_demo_create like EventAjaxController::createAction() will, with the same
// validation. The new event goes into the demo state (playground/state.json), so the list keeps it until the
// server stops or "Reset demo".
const categories = ['conference', 'workshop', 'meetup'];
const titleMaxLength = 100;

// Rejects calendar overflows like 2027-02-30 (Date rolls them over) and out-of-range parts (Invalid Date)
const isDate = (value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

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
