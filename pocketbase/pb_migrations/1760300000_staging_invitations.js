// Also retire outstanding invitations on the first upgrade of an existing staging database.
migrate((app) => {
  if ($os.getenv('CLOCK') !== '1' || $os.getenv('SIM') === '1') return
  app.runInTransaction((tx) => {
    for (const signup of tx.findAllRecords('signups')) tx.delete(signup)
    for (const link of tx.findAllRecords('join_links')) {
      if (link.getString('revoked_at')) continue
      link.set('revoked_at', new Date().toISOString())
      tx.save(link)
    }
  })
}, () => {})
