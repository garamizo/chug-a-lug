// A Closing Time snapshot names its own pictures: the seal writes each picture's name into the slides of
// the same create, so the random suffix PocketBase adds to an upload would break every link. The
// server picks unique, safe names (`media_<id>.jpg`, `place_<stopId>.jpg`); keep them as sent.
// Only a superuser creates snapshots (createRule null), and nothing updates one.
onRecordCreateRequest((e) => {
  for (const f of e.record.getUnsavedFiles('images')) {
    if (!/^(media|place)_[a-z0-9]{15}\.(jpg|png|gif|webp|heic|heif)$/.test(f.originalName)) throw new BadRequestError('snapshot_image_name')
    f.name = f.originalName
  }
  // Direct edits can bypass the web queue while the seal copies images. Check its
  // starting revision under the same write transaction as the snapshot.
  const base = e.requestInfo().body.plan_base
  if (typeof base !== 'string') return e.next()
  const app = e.app
  try {
    app.runInTransaction((tx) => {
      e.app = tx
      const route = tx.findRecordById('itineraries', e.record.getString('itinerary'))
      if (route.getBool('legs_pending') || route.getString('plan_revision') !== base)
        throw new ApiError(409, 'route_stale')
      e.next()
    })
  } finally { e.app = app }
}, 'closing_snapshots')
