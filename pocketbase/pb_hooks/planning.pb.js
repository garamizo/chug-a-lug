// Planning collections: defaults on create, lock guard, event log, recompute triggers.
// Superusers (admin UI, server scripts) are not crew: leave created_by/actor as submitted and treat them as admin.
// Note: top-level `const` helpers are not visible from inside hook callbacks in this runtime
// (each onRecord*/routerAdd callback is re-instantiated without the enclosing file scope), so
// the isCrew/isAdmin checks are computed locally inside every hook that needs them.

onRecordCreateRequest((e) => {
  const r = e.record
  const isCrew = !!e.auth && !e.auth.isSuperuser()
  r.set('status', 'draft')
  r.set('plan_revision', '')
  r.set('legs_pending', false)
  r.set('vote_open', false)
  r.set('locked_at', '')
  if (isCrew) r.set('created_by', e.auth.id)
  if (!r.getString('event_date')) r.set('event_date', '2026-12-26')
  if (!r.getString('start_time')) r.set('start_time', '11:00')
  const titles = require(`${__hooks}/routeTitle.js`)
  const name = titles.normalize(r.getString('title'))
  if (!name) throw new BadRequestError('title_invalid')
  r.set('title', name.display)
  r.set('title_key', name.key)
  const app = e.app
  try {
    app.runInTransaction((tx) => {
      e.app = tx
      if (titles.taken(tx, name.key, '')) throw new BadRequestError('title_taken')
      e.next()
    })
  } finally { e.app = app }
}, 'itineraries')

onRecordUpdateRequest((e) => {
  const isAdmin = !!e.auth && (e.auth.isSuperuser() || e.auth.getBool('is_admin'))
  const isCrew = !!e.auth && !e.auth.isSuperuser()
  const body = e.requestInfo().body
  const original = e.record.original()
  // Only the server's transactional publication may supply the revision and note author.
  const publication = e.auth?.isSuperuser() && typeof body.plan_base === 'string'
  const recompute = e.auth?.isSuperuser() && typeof body.legs_base === 'string'
  if (!isAdmin) {
    for (const f of ['status', 'vote_open', 'locked_at']) {
      if (Object.prototype.hasOwnProperty.call(body, f) && String(body[f]) !== String(original.get(f))) {
        throw new ForbiddenError('Only the admin can change ' + f)
      }
    }
    // Once it leaves draft the itinerary is frozen for everyone but the admin, its creator
    // included: the collection updateRule alone still lets the owner edit the schedule.
    if (original.getString('status') !== 'draft') {
      for (const f of ['title', 'event_date', 'start_time', 'start_station', 'start_station_name']) {
        if (Object.prototype.hasOwnProperty.call(body, f) && String(body[f]) !== String(original.get(f))) {
          throw new ForbiddenError('This itinerary is no longer a draft')
        }
      }
    }
  }
  // A route always boards somewhere: its run home needs a station to ride to. Once set, the Board
  // at station can be changed but not emptied, for the admin and the superuser too.
  if (original.getString('start_station') !== '' && e.record.getString('start_station') === '') {
    throw new BadRequestError('start_station_required')
  }
  const titles = require(`${__hooks}/routeTitle.js`)
  // Only a title that is actually changing is validated: a stored legacy title that the rule
  // would refuse today must not block every other update to its route. Otherwise the stored
  // title and key are kept as they are (a forged title_key in the body is discarded).
  const titleChanging = e.record.getString('title') !== original.getString('title')
  let name = null
  let nameChanged = false
  if (titleChanging) {
    name = titles.normalize(e.record.getString('title'))
    if (!name) throw new BadRequestError('title_invalid')
    nameChanged = name.key !== original.getString('title_key')
    e.record.set('title', name.display)
    e.record.set('title_key', name.key)
  } else {
    e.record.set('title_key', original.getString('title_key'))
  }
  const renamed = e.record.getString('title') !== original.getString('title')
  const locking = e.record.getString('status') === 'locked' && original.getString('status') !== 'locked'
  if (locking) e.record.set('locked_at', new Date().toISOString())
  // Back to draft (admin only): the record is no longer locked, so it carries no lock time.
  if (original.getString('status') === 'locked' && e.record.getString('status') === 'draft') e.record.set('locked_at', '')
  const scheduleChanged = e.record.getString('start_time') !== original.getString('start_time') ||
    e.record.getString('event_date') !== original.getString('event_date') ||
    e.record.getString('start_station') !== original.getString('start_station')
  const eventAt = locking ? require(`${__hooks}/clock.js`).eventNow(e.app) : null
  const app = e.app
  try {
    app.runInTransaction((tx) => {
      e.app = tx
      const current = tx.findRecordById('itineraries', e.record.id)
      const revision = current.getString('plan_revision')
      const pending = current.getBool('legs_pending')
      if (!publication) e.record.set('plan_revision', revision)
      e.record.set('legs_pending', pending)
      if (publication || recompute) {
        // A late recompute cannot declare a newer edit ready. Keep the Save identity stable.
        if (current.getString('status') !== 'locked' || revision !== (publication ? body.plan_base : body.legs_base) || (publication && pending))
          throw new BadRequestError('route_stale')
        if (publication && !tx.findRecordById('users', body.plan_actor).getBool('is_admin')) throw new ForbiddenError()
        e.record.set('legs_pending', false)
      } else if ((locking && scheduleChanged) ||
        (original.getString('status') === 'locked' && (scheduleChanged || renamed || e.record.getString('status') !== 'locked'))) {
        e.record.set('plan_revision', $security.randomString(32))
        e.record.set('legs_pending', e.record.getString('status') === 'locked' && (scheduleChanged || pending))
      }
      if (nameChanged && titles.taken(tx, name.key, e.record.id)) throw new BadRequestError('title_taken')
      e.next()
      // The rename and its note land together: a title never changes without its history.
      if (renamed && (isCrew || publication)) {
        const note = new Record(tx.findCollectionByNameOrId('comments'))
        note.set('user', publication ? body.plan_actor : e.auth.id)
        note.set('target_collection', 'itineraries')
        note.set('target_id', e.record.id)
        note.set('kind', 'renamed')
        note.set('meta', { from: original.getString('title'), to: e.record.getString('title') })
        tx.save(note)
      }
    })
  } finally { e.app = app }
  if (locking) {
    const others = $app.findRecordsByFilter('itineraries',
      "status = 'locked' && event_date = {:date} && id != {:id}", '', 0, 0,
      { date: e.record.getString('event_date'), id: e.record.id })
    for (const o of others) { o.set('status', 'archived'); $app.save(o) }
    const log = new Record($app.findCollectionByNameOrId('event_log'))
    log.set('itinerary', e.record.id)
    log.set('kind', 'locked')
    log.set('payload', { archived: others.map((o) => o.id) })
    log.set('actor', isCrew ? e.auth.id : '')
    log.set('at', eventAt)
    $app.save(log)
  }
  if (scheduleChanged || ((renamed || locking) && e.record.getBool('legs_pending'))) require(`${__hooks}/recompute.js`)(e.record.id)
}, 'itineraries')

onRecordCreateRequest((e) => {
  const r = e.record
  // A number field that was not submitted reads back as 0, so "absent" is decided from the request
  // body: an explicit dwell_min/order of 0 is a real value and must survive.
  const body = e.requestInfo().body
  const submitted = (f) => Object.prototype.hasOwnProperty.call(body, f) && body[f] !== null && body[f] !== ''
  if (!r.getString('kind')) r.set('kind', 'bar')
  if (!r.getString('photos_status')) r.set('photos_status', 'none')
  if (!submitted('dwell_min')) r.set('dwell_min', 60)
  if (!submitted('order')) {
    const last = $app.findRecordsByFilter('stops', 'itinerary = {:it}', '-order', 1, 0, { it: r.getString('itinerary') })
    r.set('order', last.length ? last[0].getInt('order') + 1 : 1)
  }
  e.next()
}, 'stops')

onRecordAfterCreateSuccess((e) => {
  e.next()
  require(`${__hooks}/recompute.js`)(e.record.getString('itinerary'))
}, 'stops')

onRecordAfterUpdateSuccess((e) => {
  e.next()
  require(`${__hooks}/recompute.js`)(e.record.getString('itinerary'))
}, 'stops')

onRecordAfterDeleteSuccess((e) => {
  e.next()
  require(`${__hooks}/recompute.js`)(e.record.getString('itinerary'))
}, 'stops')

// A stop written outside Save on a locked route moves the route's revision (see stopRevision.js).
onRecordCreateRequest((e) => require(`${__hooks}/stopRevision.js`).guard(e, true), 'stops')
onRecordDeleteRequest((e) => require(`${__hooks}/stopRevision.js`).guard(e, true), 'stops')
onRecordUpdateRequest((e) => {
  const revision = require(`${__hooks}/stopRevision.js`)
  revision.guard(e, revision.planChanged(e.record))
}, 'stops')
