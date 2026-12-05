// The night always ends: an impossible run home records when the last train home reaches the Board at
// station (or, with no service, when the crew reaches the station), so the live day can still close.
// Written only by the planner's recompute; empty on every other leg and on rows from before this.
migrate((app) => {
  const legs = app.findCollectionByNameOrId('legs')
  legs.fields.add(new DateField({ name: 'last_home_at' }))
  app.save(legs)
}, (app) => {
  const legs = app.findCollectionByNameOrId('legs')
  legs.fields.removeByName('last_home_at')
  app.save(legs)
})
