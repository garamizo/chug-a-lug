// Conductor-only access controls (spec §2.9–2.10).
const isConductor = (e) => !!e.auth && e.auth.collection().name === 'users' && e.auth.getBool('is_admin') &&
  !require(`${__hooks}/crew.js`).isPutOff(e.auth)

// Role labels for the access log's `from → to` detail (spec 2026-11-19 "Data").
const ROLE_LABELS = { crew: 'Crew', trainspotter: 'Trainspotter', put_off: 'Put off' }

// POST /api/crawl/users/{id}/role, body { name?, role?, muted? }, at least one: the Conductor's person edit.
exports.setRole = function (e) {
  const crew = require(`${__hooks}/crew.js`)
  if (!isConductor(e)) return e.json(403, { message: 'Only the Conductor can do that.' })
  const id = e.request.pathValue('id')
  const body = e.requestInfo().body || {}
  const role = body.role, muted = body.muted
  if (id === e.auth.id) return e.json(400, { message: role === undefined && muted === undefined && body.name !== undefined ? 'Change your own name on Your ticket.' : "You can't change your own role." })
  if (body.name === undefined && role === undefined && muted === undefined) return e.json(400, { message: 'Pick Crew, Trainspotter or Put off.' })
  let n = null
  if (body.name !== undefined) {
    n = require(`${__hooks}/names.js`)(body.name)
    if (!n) return e.json(400, { message: "Enter a name: 2 to 32 letters, numbers, spaces, or . ' -" })
  }
  if (role !== undefined && (typeof role !== 'string' || !Object.prototype.hasOwnProperty.call(ROLE_LABELS, role))) return e.json(400, { message: 'Pick Crew, Trainspotter or Put off.' })
  if (muted !== undefined && typeof muted !== 'boolean') return e.json(400, { message: 'Muted is true or false.' })
  // Refetched inside the transaction: a concurrent sign-in or role change cannot be written back stale.
  let u = null, from = null, refusal = null, to = null, flipped = false, renamed = null
  $app.runInTransaction((tx) => {
    try { u = tx.findRecordById('users', id) } catch (_) { return }
    if (u.getBool('is_admin') && (role !== undefined || muted !== undefined)) { refusal = [400, "The Conductor's role can't be changed."]; return }
    if (n && n.key !== u.getString('name_key')) {
      try { if (tx.findFirstRecordByData('users', 'name_key', n.key).id !== u.id) { refusal = [409, 'That name is taken.']; return } } catch (_) {}
      renamed = u.getString('name')
    }
    if (n) { u.set('name', n.display); u.set('name_key', n.key) }
    from = crew.roleOf(u)
    to = role === undefined ? from : role
    if (to !== from) {
      u.set('role', to)
      if (to === 'put_off') u.refreshTokenKey() // every token dies once saved; realtime auth drops too
    }
    if (muted !== undefined && muted !== u.getBool('muted')) {
      flipped = true
      u.set('muted', muted)
      if (muted) {
        // A JSON field reads null on a row never muted; getString gives its raw text.
        const mutes = JSON.parse(u.getString('mutes') || 'null') || []
        mutes.push({ at: require(`${__hooks}/clock.js`).eventNow(tx), created: new DateTime().string() })
        u.set('mutes', mutes)
      }
    }
    if (to !== from || flipped || n) tx.save(u)
  })
  if (!u) return e.json(404, { message: 'Not found.' })
  if (refusal) return e.json(refusal[0], { message: refusal[1] })
  const who = { actor: e.auth.id, user: u.id, name: u.getString('name'), email: u.email() }
  if (renamed !== null) crew.logEvent($app, { event: 'name_changed', ...who, detail: 'was ' + renamed }, crew.clientInfo(e))
  if (from !== to) {
    const event = to === 'put_off' ? 'put_off' : from === 'put_off' ? 'let_back_on' : 'role_changed'
    crew.logEvent($app, { event, ...who, detail: ROLE_LABELS[from] + ' → ' + ROLE_LABELS[to] }, crew.clientInfo(e))
  }
  if (flipped) crew.logEvent($app, { event: muted ? 'muted' : 'unmuted', ...who, detail: '' }, crew.clientInfo(e))
  return e.json(200, { name: u.getString('name'), role: to, muted: u.getBool('muted') })
}

exports.manifest = function (e) {
  const crew = require(`${__hooks}/crew.js`)
  if (!isConductor(e)) return e.json(403, { message: 'Only the Conductor can do that.' })
  const users = $app.findRecordsByFilter('users', "id != ''", 'name', 0, 0)
  const names = {}
  for (const u of users) names[u.id] = u.getString('name')
  const s = (r, k) => r.getString(k)
  return e.json(200, {
    people: users.map((u) => ({ id: u.id, name: s(u, 'name'), email: u.email(), is_admin: u.getBool('is_admin'), role: crew.roleOf(u), muted: u.getBool('muted'),
      last_seen: s(u, 'last_seen'), created: s(u, 'created') })),
    log: $app.findRecordsByFilter('access_log', "id != ''", '-created', 200, 0).map((r) => ({ id: r.id, created: s(r, 'created'), event: s(r, 'event'),
      method: s(r, 'method'), name: s(r, 'name'), email: s(r, 'email'), user: names[s(r, 'user')] || '', actor: names[s(r, 'actor')] || '',
      ip: s(r, 'ip'), country: s(r, 'country'), city: s(r, 'city'), user_agent: s(r, 'user_agent'), detail: s(r, 'detail') }))
  })
}

// The access log keeps 90 days and at most 10,000 rows (cron crew_access_daily).
exports.daily = function (app) {
  const ago = new Date(Date.now() - 90 * 86400e3).toISOString().replace('T', ' ')
  app.db().newQuery('DELETE FROM access_log WHERE created < {:t}').bind({ t: ago }).execute()
  app.db().newQuery('DELETE FROM access_log WHERE id NOT IN (SELECT id FROM access_log ORDER BY created DESC LIMIT 10000)').execute()
}
