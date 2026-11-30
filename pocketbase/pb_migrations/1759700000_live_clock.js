// Staging's live clock: `source` gains 'live', and under CLOCK=1 (not SIM=1) the clock row is written
// here too, because onBootstrap runs before migrations on a fresh database. Self-contained: the logic
// is an inline copy of pb_hooks/stagingClock.js.
migrate((app) => {
  const clock = app.findCollectionByNameOrId('simulation_clock')
  const source = clock.fields.getByName('source')
  source.values = source.values.filter((v) => v !== 'live').concat(['live'])
  app.save(clock)
  if ($os.getenv('CLOCK') !== '1' || $os.getenv('SIM') === '1') return
  let row = null
  try { row = app.findRecordById('simulation_clock', 'simulationclock') } catch (_) {}
  if (row && row.get('source') === 'live') return
  for (const c of app.findAllCollections('auth')) {
    for (const k of ['authToken', 'passwordResetToken', 'emailChangeToken', 'verificationToken', 'fileToken']) c[k].secret = $security.randomString(50)
    app.save(c)
  }
  const iso = new Date().toISOString()
  if (!row) { row = new Record(clock); row.set('id', 'simulationclock') }
  row.set('run_id', 'staging-' + iso.replace(/[-:]/g, '').replace('T', '-').slice(0, 15))
  row.set('source', 'live'); row.set('revision', 1); row.set('rate', 1); row.set('resume_rate', 1)
  row.set('epoch_start', iso); row.set('wall_start', iso); row.set('service_date', iso.slice(0, 10))
  row.set('recording_id', '')
  row.set('window_start', '2020-01-01T00:00:00.000Z'); row.set('window_end', '2100-01-01T00:00:00.000Z')
  app.save(row)
}, (app) => {
  const clock = app.findCollectionByNameOrId('simulation_clock')
  const source = clock.fields.getByName('source')
  source.values = source.values.filter((v) => v !== 'live')
  app.save(clock)
})
