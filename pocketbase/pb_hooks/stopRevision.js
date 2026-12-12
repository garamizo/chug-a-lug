// A stop written outside Save on a locked route (a Conductor's late draft action, an admin tool)
// moves the route's revision, so an editor staged from the old stops gets a conflict instead of
// quietly writing them back. Only the fields Save rewrites count; notes and phone do not.
// Superusers are Save and the server's own writes: Save sets the revision itself.
const PLAN_FIELDS = ['order', 'name', 'kind', 'station_id', 'station_name', 'dwell_min', 'walk_min', 'direction']

module.exports.planChanged = function (record) {
  const before = record.original()
  return PLAN_FIELDS.some((f) => String(record.get(f)) !== String(before.get(f)))
}

module.exports.guard = function (e, changed) {
  if (!changed || (e.auth && e.auth.isSuperuser())) return e.next()
  const original = e.app
  try {
    original.runInTransaction((tx) => {
      e.app = tx
      e.next()
      const route = tx.findRecordById('itineraries', e.record.getString('itinerary'))
      if (route.getString('status') !== 'locked') return
      route.set('plan_revision', $security.randomString(32))
      tx.save(route)
    })
  } finally { e.app = original }
}
