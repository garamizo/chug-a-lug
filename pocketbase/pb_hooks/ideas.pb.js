// The guest voting key goes in the body, never the URL. No cookies are used to identify a member.
routerAdd('POST', '/api/crawl/ideas/{action}', (e) => require(`${__hooks}/ideas.js`).handle(e), $apis.bodyLimit(16384))
