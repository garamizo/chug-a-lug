// Protected files: a token that outlives a night of scrolling, so photo URLs (and the browser's
// cache of them) stay stable for an hour instead of changing every couple of minutes.
// Batches: Save and recompute replace every leg at once; 50 operations capped a route near 23 stops.
// Uploads: Android cameras can record 3GPP video.
const MIME = 'video/3gpp'
migrate((app) => {
  const settings = app.settings()
  settings.batch.maxRequests = 200
  settings.batch.timeout = 30
  app.save(settings)
  const users = app.findCollectionByNameOrId('users')
  users.fileToken.duration = 3600
  app.save(users)
  for (const name of ['media', 'comments']) {
    const c = app.findCollectionByNameOrId(name)
    const field = c.fields.getByName('file')
    if (!field.mimeTypes.includes(MIME)) field.mimeTypes = [...field.mimeTypes, MIME]
    app.save(c)
  }
}, (app) => {
  const settings = app.settings()
  settings.batch.maxRequests = 50
  settings.batch.timeout = 10
  app.save(settings)
  const users = app.findCollectionByNameOrId('users')
  users.fileToken.duration = 180
  app.save(users)
  for (const name of ['media', 'comments']) {
    const c = app.findCollectionByNameOrId(name)
    const field = c.fields.getByName('file')
    field.mimeTypes = field.mimeTypes.filter((m) => m !== MIME)
    app.save(c)
  }
})
