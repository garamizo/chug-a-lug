// Public photos belong only to public comments. No access to private chat files.
migrate((app) => {
  const feedback = app.findCollectionByNameOrId('idea_feedback')
  feedback.fields.add(new FileField({
    name: 'photo', maxSelect: 1, maxSize: 5242880, mimeTypes: ['image/jpeg'], thumbs: ['400x300']
  }))
  app.save(feedback)
  app.save(new Collection({
    type: 'base', name: 'idea_cheers',
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { name: 'message', type: 'relation', collectionId: feedback.id, cascadeDelete: true, required: true, maxSelect: 1 },
      { name: 'voter', type: 'text', required: true, max: 64 }
    ],
    indexes: ['CREATE UNIQUE INDEX idx_idea_cheer ON idea_cheers (message, voter)']
  }))
}, (app) => {
  app.delete(app.findCollectionByNameOrId('idea_cheers'))
  const feedback = app.findCollectionByNameOrId('idea_feedback')
  app.db().newQuery("DELETE FROM idea_feedback WHERE kind='comment' AND body='' AND photo<>''").execute()
  feedback.fields.removeByName('photo')
  app.save(feedback)
})
