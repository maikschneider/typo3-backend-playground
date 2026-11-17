// Answers the AJAX route ajax_action_demo_warmup like CacheWarmupAjaxController::warmupAction() will.
const warmedUpPages = { main: 128, shop: 342 };

export default (request) => {
  const site = String(request.body?.site ?? '');
  if (!(site in warmedUpPages)) {
    return { delay: 500, body: { success: false, site } };
  }
  return { delay: 500, body: { success: true, site, pages: warmedUpPages[site] } };
};
