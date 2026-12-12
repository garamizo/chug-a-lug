migrate((app) => {
  const routes = app.findCollectionByNameOrId('itineraries')
  routes.fields.add(new TextField({ name: 'plan_revision', max: 64 }))
  app.save(routes)
}, (app) => {
  const routes = app.findCollectionByNameOrId('itineraries')
  routes.fields.removeByName('plan_revision')
  app.save(routes)
})
