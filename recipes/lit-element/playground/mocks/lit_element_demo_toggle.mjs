// Answers the AJAX route lit_element_demo_toggle like ChecklistAjaxController::toggleAction() will.
const items = {
  1: 'Freeze content changes',
  2: 'Run the link checker',
  3: 'Notify the editors',
};

export default (request) => {
  const id = Number(request.body?.id);
  if (!(id in items)) {
    return { status: 404, body: { error: 'unknown item' } };
  }
  return { delay: 300, body: { item: { id, title: items[id], done: request.body?.done === '1' } } };
};
