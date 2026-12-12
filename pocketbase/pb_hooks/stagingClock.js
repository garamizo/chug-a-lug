// Staging (CLOCK=1, not SIM=1): the clock row is the run identity. Written when missing or not live.
// The migration 1759700000_live_clock.js carries an inline copy (migrations run with an empty hooks directory).
module.exports.ensureLiveClock = function (app, now) {
  if ($os.getenv('CLOCK') !== '1' || $os.getenv('SIM') === '1') return
  let clock
  try { clock = app.findCollectionByNameOrId('simulation_clock') } catch (_) { return }
  if (!clock.fields.getByName('source').values.includes('live')) return
  let row = null
  try { row = app.findRecordById('simulation_clock', 'simulationclock') } catch (_) {}
  if (row && row.get('source') === 'live') return
  // Only on a new import. Staging links issued during this run survive normal restarts.
  app.runInTransaction((tx) => {
    for (const signup of tx.findAllRecords('signups')) tx.delete(signup)
    for (const link of tx.findAllRecords('join_links')) {
      if (link.getString('revoked_at')) continue
      link.set('revoked_at', new Date().toISOString())
      tx.save(link)
    }
  })
  // A new run means a fresh copy (often of production): new token secrets, so no token staging
  // issues is accepted by production. Restarts return above and keep everyone signed in.
  for (const c of app.findAllCollections('auth')) {
    for (const k of ['authToken', 'passwordResetToken', 'emailChangeToken', 'verificationToken', 'fileToken']) c[k].secret = $security.randomString(50)
    app.save(c)
  }
  const at = now || new Date(), iso = at.toISOString()
  const stamp = iso.replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  if (!row) { row = new Record(clock); row.set('id', 'simulationclock') }
  row.set('run_id', 'staging-' + stamp)
  row.set('source', 'live'); row.set('revision', 1); row.set('rate', 1); row.set('resume_rate', 1)
  row.set('epoch_start', iso); row.set('wall_start', iso); row.set('service_date', iso.slice(0, 10))
  row.set('recording_id', '')
  row.set('window_start', '2020-01-01T00:00:00.000Z'); row.set('window_end', '2100-01-01T00:00:00.000Z')
  app.save(row)
}
