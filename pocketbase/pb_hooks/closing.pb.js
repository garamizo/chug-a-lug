// A Closing Time snapshot names its own pictures: the seal writes each picture's name into the slides of
// the same create, so the random suffix PocketBase adds to an upload would break every link. The
// server picks unique, safe names (`media_<id>.jpg`, `place_<stopId>.jpg`); keep them as sent.
// Only a superuser creates snapshots (createRule null), and nothing updates one.
onRecordCreateRequest((e) => {
  for (const f of e.record.getUnsavedFiles('images')) {
    if (!/^(media|place)_[a-z0-9]{15}\.(jpg|png|gif|webp|heic|heif)$/.test(f.originalName)) throw new BadRequestError('snapshot_image_name')
    f.name = f.originalName
  }
  e.next()
}, 'closing_snapshots')
