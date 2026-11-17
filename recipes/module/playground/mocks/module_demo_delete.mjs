// Answers the AJAX route module_demo_delete like ImportAjaxController::deleteAction() will.
export default (request) => ({
  delay: 300,
  body: {
    success: true,
    deleted: String(request.body?.uids ?? '')
      .split(',')
      .filter((uid) => uid !== '')
      .map(Number),
  },
});
