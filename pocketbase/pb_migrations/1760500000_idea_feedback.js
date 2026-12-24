// Only the dedicated public handlers can project feedback. The normal records API and
// realtime subscriptions must never expose voter identities, even to signed-in crew.
migrate((app) => {
  app.save(new Collection({
    type: 'base', name: 'idea_feedback',
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { name: 'topic', type: 'text', required: true, max: 40 },
      { name: 'kind', type: 'select', required: true, values: ['like', 'comment'], maxSelect: 1 },
      { name: 'voter', type: 'text', max: 64 },
      { name: 'member', type: 'bool' },
      { name: 'name', type: 'text', max: 32 },
      { name: 'body', type: 'text', max: 2000 },
      { name: 'created', type: 'autodate', onCreate: true }
    ],
    indexes: [
      "CREATE UNIQUE INDEX idx_idea_vote ON idea_feedback (topic, voter) WHERE kind = 'like'",
      'CREATE INDEX idx_idea_thread ON idea_feedback (topic, kind, created, id)'
    ]
  }))
}, (app) => app.delete(app.findCollectionByNameOrId('idea_feedback')))
