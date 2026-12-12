// Existing routes, including legacy plans without a run home, remain readable.
migrate((app) => {
  const routes = app.findCollectionByNameOrId('itineraries')
  routes.fields.add(new BoolField({ name: 'legs_pending' }))
  app.save(routes)
}, (app) => {
  const routes = app.findCollectionByNameOrId('itineraries')
  routes.fields.removeByName('legs_pending')
  app.save(routes)
})
