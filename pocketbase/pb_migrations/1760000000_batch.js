// Station edits write several stops at once (a typed time and the last place's remainder, a remove
// and the place that takes its time): one transactional batch request, so a half-applied edit can
// never move a train nobody picked. Batch requests are off by default.
migrate((app) => {
  const settings = app.settings();
  settings.batch.enabled = true;
  settings.batch.maxRequests = 50;
  settings.batch.timeout = 10;
  app.save(settings);
}, (app) => {
  const settings = app.settings();
  settings.batch.enabled = false;
  app.save(settings);
});
