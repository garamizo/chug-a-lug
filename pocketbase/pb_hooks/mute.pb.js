// A muted person keeps reading, checking in, acknowledging and deleting their own, but writes
// nothing new (spec 2026-11-29). Top-level consts are not visible inside hook callbacks, so each
// one requires what it needs.

// Requests: the person's session as the request loaded it. Superusers are not users records.
onRecordCreateRequest((e) => {
  if (e.auth && e.auth.collection().name === 'users' && require(`${__hooks}/crew.js`).isMuted(e.auth)) throw new BadRequestError('muted')
  e.next()
}, 'chat_messages', 'media', 'reactions', 'comment_reactions', 'comments', 'votes', 'approval_votes', 'stop_photos', 'itineraries', 'stops')

onRecordUpdateRequest((e) => {
  if (e.auth && e.auth.collection().name === 'users' && require(`${__hooks}/crew.js`).isMuted(e.auth)) throw new BadRequestError('muted')
  e.next()
}, 'reactions', 'comment_reactions', 'comments', 'votes', 'approval_votes', 'itineraries', 'stops')

// Save time: spikes count messages and photos, and a request admitted just before the mute must
// not land after it, so the owner is read again here. A proof is judged by the drink's
// transaction in live.pb.js. Rows with no user (seeds) pass.
onRecordCreate((e) => {
  if (e.record.collection().name === 'media' && e.record.getString('drink_kind')) return e.next()
  const id = e.record.getString('user')
  if (!id) return e.next()
  // The read and the save share one transaction, so a mute cannot commit between them.
  const original = e.app
  try {
    original.runInTransaction((tx) => {
      e.app = tx
      let owner = null
      try { owner = tx.findRecordById('users', id) } catch (_) {}
      if (owner && require(`${__hooks}/crew.js`).isMuted(owner)) throw new BadRequestError('muted')
      e.next()
    })
  } finally { e.app = original }
}, 'chat_messages', 'media')
