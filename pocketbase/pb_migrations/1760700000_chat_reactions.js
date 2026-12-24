// Keep one reaction per person and message. Older clients sent a Cheers without an emoji.
migrate((app) => {
  const values = ['cheers', 'heart', 'laugh', 'thumb', 'wow', 'sad', 'party']
  const owner = "@request.auth.id != '' && user = @request.auth.id"
  const update = owner + ' && @request.body.user:isset = false'
  for (const name of ['reactions', 'idea_cheers']) {
    const collection = app.findCollectionByNameOrId(name)
    collection.fields.add(new SelectField({ name: 'emoji', maxSelect: 1, values }))
    if (name === 'reactions') {
      collection.updateRule = update + ' && @request.body.target_kind:isset = false && @request.body.target_id:isset = false' +
        ' && @request.body.itinerary:isset = false && @request.body.at:isset = false'
    }
    app.save(collection)
    app.db().newQuery("UPDATE " + name + " SET emoji = 'cheers' WHERE emoji = ''").execute()
  }
  // Planner discussions are independent of Live's event day and the public ideas page.
  const comments = app.findCollectionByNameOrId('comments')
  app.save(new Collection({
    type: 'base', name: 'comment_reactions',
    listRule: comments.listRule, viewRule: comments.viewRule,
    createRule: "@request.auth.id != '' && @request.body.user = @request.auth.id && message.kind = ''",
    updateRule: update + ' && @request.body.message:isset = false', deleteRule: owner,
    fields: [
      { name: 'message', type: 'relation', collectionId: comments.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: 'user', type: 'relation', collectionId: app.findCollectionByNameOrId('users').id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: 'emoji', type: 'select', maxSelect: 1, values, required: true }
    ],
    indexes: ['CREATE UNIQUE INDEX idx_comment_reaction ON comment_reactions (message, user)']
  }))
}, (app) => {
  app.delete(app.findCollectionByNameOrId('comment_reactions'))
  for (const name of ['reactions', 'idea_cheers']) {
    const collection = app.findCollectionByNameOrId(name)
    if (name === 'reactions') collection.updateRule = null
    collection.fields.removeByName('emoji')
    app.save(collection)
  }
})
