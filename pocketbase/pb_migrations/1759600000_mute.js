// Mute (spec 2026-11-29-mute-design.md, "Data"): users.muted is the flag, users.mutes the history
// (array of { at: event time, created: wall time }). Only the server writes them. Self-contained,
// like every migration here (their tests run with an empty hooks directory).
migrate((app) => {
  const users = app.findCollectionByNameOrId('users')
  users.fields.add(new BoolField({ name: 'muted' }))
  users.fields.add(new JSONField({ name: 'mutes', maxSize: 1000000 }))
  // A null rule (superusers only) stays null: rewriting it as '' would let anyone edit any user.
  // A rule that already names either field is not ours to extend: refuse rather than guess.
  if (users.updateRule) {
    if (/muted|mutes/.test(users.updateRule)) throw new Error('mute: users.updateRule already mentions muted/mutes: ' + users.updateRule)
    users.updateRule += ' && @request.body.muted:isset = false && @request.body.mutes:isset = false'
  }
  app.save(users)

  const log = app.findCollectionByNameOrId('access_log')
  const event = log.fields.getByName('event')
  event.values = event.values.filter((v) => v !== 'muted' && v !== 'unmuted').concat(['muted', 'unmuted'])
  app.save(log)
}, (app) => {
  const users = app.findCollectionByNameOrId('users')
  const tail = ' && @request.body.muted:isset = false && @request.body.mutes:isset = false'
  if (users.updateRule) {
    if (!users.updateRule.endsWith(tail)) throw new Error('mute: users.updateRule lacks the muted/mutes clauses: ' + users.updateRule)
    users.updateRule = users.updateRule.slice(0, -tail.length)
  }
  users.fields.removeByName('muted')
  users.fields.removeByName('mutes')
  app.save(users)
  // access_log keeps muted/unmuted, as crew_roles keeps role_changed: dropping a value would orphan history.
})
