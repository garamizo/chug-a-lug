// Bound direct document requests before rendering. Cached navigation skips the server,
// so PocketBase enforces its own budgets on reads and writes as well.
export function ideaTraffic() {
  const recent: { client: string; at: number }[] = [];
  return (client: string, now = Date.now()) => {
    while (recent.length && recent[0].at <= now - 60_000) recent.shift();
    if (recent.length >= 600) return false;
    let count = 0;
    for (const hit of recent) if (hit.client === client && ++count >= 90) return false;
    recent.push({ client, at: now });
    return true;
  };
}
