// Answers the AJAX route module_demo_create like ImportAjaxController::createAction() will.
let nextUid = 100;

export default (request) => {
  const title = String(request.body?.title ?? '').trim();
  const source = String(request.body?.source ?? '').trim();
  if (title === '') {
    return { status: 400, body: { success: false, error: 'title is required' } };
  }
  return {
    delay: 300,
    body: { success: true, import: { uid: nextUid++, title, source, status: 'pending', lastRun: '' } },
  };
};
