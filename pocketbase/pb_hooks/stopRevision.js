// A stop written outside Save on a locked route (a Conductor's late draft action, an admin tool)
// moves the route's revision, so an editor staged from the old stops gets a conflict instead of
// quietly writing them back. Only the fields Save rewrites count; notes and phone do not.
// Only Save publishes its matching legs. Other admin writes, even batches, need a recompute.
const PLAN_FIELDS = ['order', 'name', 'kind', 'station_id', 'station_name', 'dwell_min', 'walk_min', 'direction']

module.exports.planChanged = function (record) {
  const before = record.original()
  return PLAN_FIELDS.some((f) => String(record.get(f)) !== String(before.get(f)))
}

module.exports.guard = function (e, changed) {
  if (!changed) return e.next()
  const publication = e.auth?.isSuperuser() && e.requestInfo().context === 'batch' && e.requestInfo().headers['x_plan_revision']
  const original = e.app
  try {
    original.runInTransaction((tx) => {
      e.app = tx
      e.next()
      const route = tx.findRecordById('itineraries', e.record.getString('itinerary'))
      if (route.getString('status') !== 'locked') return
      if (publication && publication === route.getString('plan_revision')) return
      route.set('plan_revision', $security.randomString(32))
      route.set('legs_pending', true)
      tx.save(route)
    })
  } finally { e.app = original }
}
