// The guest voting key goes in the body, never the URL. No cookies are used to identify a member.
routerAdd('POST', '/api/crawl/ideas/{action}', (e) => require(`${__hooks}/ideas.js`).handle(e), $apis.bodyLimit(16384))
// Keep the larger multipart budget off the anonymous JSON routes.
routerAdd('POST', '/api/crawl/ideas/photo', (e) => require(`${__hooks}/ideas.js`).handle(e, 'photo'),
  $apis.requireAuth('users'), $apis.bodyLimit(6 * 1024 * 1024))
