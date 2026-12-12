// The current route for server-side decisions, as the web client resolves it: the Conductor's
// selection if it is still locked, else the most recently locked route, else ''.
module.exports.currentItineraryId = function (app) {
  const find = (collection, id) => app.findRecordsByFilter(collection, 'id = {:id}', '', 1, 0, { id })[0]
  const settings = find('crawl_settings', 'crawlsettings')
  const id = settings && settings.getString('current_itinerary')
  const chosen = id && find('itineraries', id)
  if (chosen && chosen.getString('status') === 'locked') return id
  const rows = app.findRecordsByFilter('itineraries', 'status = "locked"', '-locked_at', 1, 0)
  return rows.length ? rows[0].id : ''
}
