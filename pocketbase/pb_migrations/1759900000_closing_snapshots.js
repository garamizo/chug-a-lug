// Closing Time, sealed: the SvelteKit server saves each night's reel once, as slides and a copy of every
// picture they show, and every phone plays that record from then on. One per route, event date and
// simulation run (empty outside one). Only the server writes; anyone signed in and not put off reads,
// and the pictures are protected, so they load only with a file token.
migrate((app) => {
  const itineraries = app.findCollectionByNameOrId('itineraries')
  const R = '@request.auth.collectionName = "users" && @request.auth.role != "put_off"'
  const snapshots = new Collection({
    type: 'base',
    name: 'closing_snapshots',
    listRule: R,
    viewRule: R,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { name: 'itinerary', type: 'relation', collectionId: itineraries.id, maxSelect: 1, required: true, cascadeDelete: true },
      { name: 'event_date', type: 'text', required: true, pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      { name: 'run_id', type: 'text', max: 100 },
      { name: 'closed_at', type: 'date', required: true },
      { name: 'slides', type: 'json', maxSize: 2000000 },
      {
        name: 'images', type: 'file', maxSelect: 200, maxSize: 5242880, protected: true,
        mimeTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif']
      },
      { name: 'sealed_late', type: 'bool' },
      { name: 'created', type: 'autodate', onCreate: true },
      { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true }
    ],
    indexes: ['CREATE UNIQUE INDEX idx_closing_snapshots_night ON closing_snapshots (itinerary, event_date, run_id)']
  })
  app.save(snapshots)
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId('closing_snapshots')) } catch (_) {}
})
