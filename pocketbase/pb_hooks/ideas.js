// The public page has a fixed list of topics, unrelated to any itinerary, stop or private comment.
const topics = [
  'walk', 'dinner', 'bars', 'buffer', 'rating', 'sightseeing', 'budget', 'soft-drinks', 'return-train', 'other',
  'roundhouse', 'whiskey', 'blume', 'orange', 'johnnys', 'open-door', 'barrel', 'irish', 'catrina', 'flapjack',
  'giordanos', 'galaxy', 'vistro', 'davanti', 'kama', 'gaia',
  'tavern-on-broadway', 'french-75', 'ballydoyle', 'jake-s-bagels-deli', 'la-quinta-de-los-reyes-aurora',
  'amore-mio-restaurant-piano-bar', 'alice-s-corner-bolivian-cuisine', 'craft-urban-aurora', 'aurora-regional-fire-museum', 'paramount-theatre',
  'northcott-liquorette', 'quigleys-irish-pub', 'dupage-childrens-museum', 'rosebud-naperville', 'evviva-bar-eatery',
  'nels-old-time-inn', 'urban-wine-kitchen', 'luigi-s-pasta-pizza', 'yerbabuena-mexican-cuisine', 'the-fat-guy-sandwich-shop',
  'raymes-steak-fish-house', 'dans-pizza', 'pierce-tavern', 'another-round-bar-grill', 'cellar-door',
  'ballydoyle-irish-pub-restaurant', 'entourage-downers-grove', 'cadence-kitchen-co', 'sushi-house', 'gia-mia-downers-grove',
  'the-foxtail', 'tivoli', 'whiskey-hill-brewery-kitchen', 'rail-rye-westmont', 'pot-belly-pub',
  'tapatio-mexican-grill', 'taurasi-restaurant', 'j-flemings-absolutely-delicious', 'dolce-restaurant-wine-bar', 'kim-s-uncle-pizza',
  'the-country-house', 'il-mio', 'fuller-house', 'petite-vie', 'hillgrove-tap',
  'palmer-place', 'milk-money-brewing', 'lucca-s-pizzeria-ristorante', 'wooden-paddle', 'fourteensixteen',
  'gp-italiano', 'the-elm', 'la-grange-theatre', 'phil-s-sports-bar-grill', 'sebastian-s-ale-and-whiskey-house',
  'the-little-owl-social-pub', 'pub-78', 'ryan-s-public-house', 'brookfield-breakfast', 'paisans-pizzeria',
  'brookfield-zoo-chicago', 'vinette', 'quincy-street-distillery', 'london-ice-cream-shop', 'la-estancia',
  'empanadus', 'la-barra-riverside', 'the-chew-chew', 'the-garage-smoke-house-bar', 'windsor-tap',
  'george-s-tavern', 'lavergne-s-tavern', 'el-rey-restaurant-bar', 'd-cache-latin-cafe', 'la-malquerida-latin-fusion-berwyn',
  'carbone-pizzeria-americano', 'little-toasted', 'slightly-toasted', 'canal-street-eatery-and-market', 'lou-mitchell-s',
  'sepia', 'greek-islands', 'skydeck-chicago'
]

// Rolling minute budgets per address and across the page. A shared family Wi-Fi can still
// browse after a burst of comments, and rotating the browser key buys no extra requests.
function allow(e, action) {
  const limits = require(`${__hooks}/limits.js`)
  const group = action === 'like' ? 'like' : action === 'comment' || action === 'remove' ? 'comment' : 'read'
  const [local, global] = { read: [90, 600], like: [40, 240], comment: [10, 60] }[group]
  const key = 'ideas:' + group
  const address = key + ':' + e.realIP()
  let ok = false
  e.app.runInTransaction((tx) => {
    if (!limits.availableInTransaction(tx, address, local, 60) || !limits.availableInTransaction(tx, key, global, 60)) return
    limits.consumeInTransaction(tx, address, local, 60)
    limits.consumeInTransaction(tx, key, global, 60)
    ok = true
  })
  return ok
}

function summary(app, voter, topic) {
  const rows = arrayOf(new DynamicModel({ topic: '', likes: 0, comments: 0, mine: 0 }))
  app.db().newQuery(`SELECT topic, SUM(kind = 'like') AS likes, SUM(kind = 'comment') AS comments,
    MAX(kind = 'like' AND voter = {:voter}) AS mine FROM idea_feedback
    WHERE {:topic} = '' OR topic = {:topic} GROUP BY topic`)
    .bind({ voter, topic: topic || '' }).all(rows)
  return rows.map(r => ({ topic: r.topic, likes: r.likes, liked: !!r.mine, comments: r.comments }))
}

function thread(app, topic, before) {
  const filter = 'topic = {:topic} && kind = "comment"'
  const params = { topic }
  if (before) {
    const cursor = app.findRecordsByFilter('idea_feedback', filter + ' && id = {:id}', '', 1, 0, { topic, id: before })[0]
    if (!cursor) return null
    params.time = cursor.getString('created')
    params.id = cursor.id
  }
  const older = before ? ' && (created < {:time} || (created = {:time} && id < {:id}))' : ''
  const rows = app.findRecordsByFilter('idea_feedback', filter + older, '-created,-id', 21, 0, params)
  return {
    comments: rows.slice(0, 20).map(r => ({
      id: r.id, name: r.getString('name'), member: r.getBool('member'),
      body: r.getString('body'), created: r.getString('created').replace(' ', 'T')
    })),
    next: rows.length > 20 ? rows[19].id : ''
  }
}

exports.handle = function (e) {
  e.response.header().set('Cache-Control', 'no-store')
  const action = e.request.pathValue('action')
  if (!['read', 'thread', 'comment', 'like', 'remove'].includes(action)) return e.json(404, {})
  if (!allow(e, action)) {
    e.response.header().set('Retry-After', '60')
    return e.json(429, {})
  }
  const data = e.requestInfo().body || {}
  const topic = data.topic
  if (action !== 'read' && !topics.includes(topic)) return e.json(400, {})
  const user = e.auth && e.auth.collection().name === 'users' ? e.auth : null
  if (!user && e.request.header.get('Authorization')) return e.json(401, {})
  if (!user && (typeof data.guest !== 'string' || !/^[a-f0-9-]{36}$/.test(data.guest))) return e.json(400, {})
  const voter = $security.sha256(user ? 'member:' + user.id : 'guest:' + data.guest)
  if (action === 'read') return e.json(200, { totals: summary(e.app, voter) })

  if (action === 'thread') {
    if (data.before && typeof data.before !== 'string') return e.json(400, {})
    const result = thread(e.app, topic, data.before)
    return result ? e.json(200, { ...result, totals: summary(e.app, voter, topic) }) : e.json(400, {})
  }

  const crew = require(`${__hooks}/crew.js`)
  let status = 200
  e.app.runInTransaction((tx) => {
    const author = user ? tx.findRecordById('users', user.id) : null
    if (author && (crew.isPutOff(author) || crew.isMuted(author))) { status = 403; return }
    if (action === 'remove') {
      if (!author || !author.getBool('is_admin')) { status = 403; return }
      if (typeof data.id !== 'string') { status = 400; return }
      const row = tx.findRecordsByFilter('idea_feedback', 'topic = {:topic} && kind = "comment" && id = {:id}', '', 1, 0, { topic, id: data.id })[0]
      if (row) tx.delete(row)
      return
    }
    const row = new Record(tx.findCollectionByNameOrId('idea_feedback'))
    row.set('topic', topic)
    row.set('kind', action)
    if (action === 'like') {
      if (typeof data.liked !== 'boolean') { status = 400; return }
      const existing = tx.findRecordsByFilter('idea_feedback', 'topic = {:topic} && kind = "like" && voter = {:voter}', '', 1, 0, { topic, voter })[0]
      if (existing && !data.liked) tx.delete(existing)
      if (existing || !data.liked) return
      row.set('voter', voter)
    } else {
      const body = typeof data.body === 'string' ? data.body.trim() : ''
      const name = author ? author.getString('name') : typeof data.name === 'string' ? data.name.trim().replace(/\s+/g, ' ') : ''
      if (!body || body.length > 2000 || name.length > 32) { status = 400; return }
      row.set('name', name)
      row.set('member', !!author)
      row.set('body', body)
    }
    tx.save(row)
  })
  if (status !== 200) return e.json(status, {})
  return e.json(200, { totals: summary(e.app, voter, topic), ...(action === 'like' ? {} : thread(e.app, topic)) })
}
