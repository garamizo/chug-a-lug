// Existing uploads and derived thumbnails use their collection's view rule.
migrate((app) => {
  for (const name of ['media', 'comments', 'stop_photos', 'places']) {
    const c = app.findCollectionByNameOrId(name)
    const field = c.fields.getByName(name === 'places' ? 'photos' : 'file')
    field.protected = true
    if (name === 'media') field.mimeTypes = app.findCollectionByNameOrId('comments').fields.getByName('file').mimeTypes
    app.save(c)
  }
}, (app) => {
  for (const name of ['media', 'comments', 'stop_photos', 'places']) {
    const c = app.findCollectionByNameOrId(name)
    const field = c.fields.getByName(name === 'places' ? 'photos' : 'file')
    field.protected = false
    if (name === 'media') field.mimeTypes = []
    app.save(c)
  }
})
