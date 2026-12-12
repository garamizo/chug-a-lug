import { mkdtemp, readdir, readFile, copyFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

// Count the fixture migrations too. Adding a new migration must not move any rollback boundary.
async function through(directory: string, first: string) {
  return String((await readdir(directory)).filter(name => name.endsWith('.js') && name >= first).length);
}

it('backfills historical timestamps and tied action order before accepting new writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-migration-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) {
      await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    }
    // Insert old-schema records between the existing clock migration and task 7's upgrades.
    await writeFile(join(migrations, '1758805000_legacy_fixture.js'), `migrate(app => {
      const u = new Record(app.findCollectionByNameOrId('users'));
      u.set('name', 'Legacy'); u.set('name_key', 'legacy'); u.setPassword('legacy-password-only'); app.save(u);
      const it = new Record(app.findCollectionByNameOrId('itineraries'));
      it.set('title', 'Legacy'); it.set('status', 'draft'); it.set('event_date', '2026-12-26');
      it.set('start_time', '11:00'); it.set('created_by', u.id); app.save(it);
      const stop = new Record(app.findCollectionByNameOrId('stops'));
      stop.set('itinerary', it.id); stop.set('name', 'Legacy'); stop.set('station_id', 'CUS'); app.save(stop);
      for (const id of ['bbbbbbbbbbbbbbb', 'aaaaaaaaaaaaaaa']) {
        const r = new Record(app.findCollectionByNameOrId('checkins'));
        r.set('id', id); r.set('user', u.id); r.set('stop', stop.id); r.set('kind', 'at_stop');
        r.set('at', '2026-12-26T18:00:00Z'); app.save(r);
      }
      const drink = new Record(app.findCollectionByNameOrId('drink_entries'));
      drink.set('id', 'ccccccccccccccc'); drink.set('user', u.id); drink.set('stop', stop.id);
      drink.set('kind', 'beer'); drink.set('at', '2026-12-26T18:00:00Z'); app.save(drink);
      app.db().newQuery("UPDATE checkins SET created = '2026-09-01 12:00:00.000Z'").execute();
      app.db().newQuery("UPDATE drink_entries SET created = '2026-09-01 12:00:00.000Z'").execute();
      const b = new Record(app.findCollectionByNameOrId('broadcasts'));
      b.set('id', 'ddddddddddddddd'); b.set('itinerary', it.id); b.set('kind', 'message');
      b.set('body', 'Legacy'); b.set('created_by', u.id); app.save(b);
    }, app => {})`);
    await writeFile(join(migrations, '1758830000_verify_upgrade.js'), `migrate(app => {
      for (const [collection, id, order] of [['checkins', 'aaaaaaaaaaaaaaa', 1], ['checkins', 'bbbbbbbbbbbbbbb', 2], ['drink_entries', 'ccccccccccccccc', 3]]) {
        if (app.findRecordById(collection, id).getInt('action_order') !== order) throw new Error('backfill order');
      }
      if (app.findRecordById('action_sequence', 'eventactions001').getInt('value') !== 3) throw new Error('counter backfill');
      const b = app.findRecordById('broadcasts', 'ddddddddddddddd');
      if (b.getString('at') !== b.getString('created')) throw new Error('broadcast backfill');
    }, app => {})`);
    const output = execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000 });
    expect(output).toContain('1758830000_verify_upgrade');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('the route-titles backfill trims a legacy title, so it does not look renamed on the next unrelated update', async () => {
  // Every create/update since planning.pb.js's title hook shipped trims on the way in, so an
  // untrimmed title can only exist in data written before that hook — i.e. before the
  // 1758890000_route_titles.js migration ran. Reproduce that by inserting one directly, ahead of
  // it, the same way the migration test above reproduces pre-upgrade rows.
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-titles-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) {
      await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    }
    await writeFile(join(migrations, '1758885000_legacy_title_fixture.js'), `migrate(app => {
      const u = new Record(app.findCollectionByNameOrId('users'));
      u.set('name', 'Legacy Titler'); u.set('name_key', 'legacy titler'); u.setPassword('legacy-password-only'); app.save(u);
      const it = new Record(app.findCollectionByNameOrId('itineraries'));
      it.set('title', '  Loop  '); it.set('status', 'draft'); it.set('event_date', '2026-12-26');
      it.set('start_time', '11:00'); it.set('created_by', u.id); app.save(it);
    }, app => {})`);
    await writeFile(join(migrations, '1758890500_verify_title_trim.js'), `migrate(app => {
      const rows = app.findRecordsByFilter('itineraries', "title_key = 'loop'", '', 1, 0);
      if (rows.length !== 1) throw new Error('legacy row not found by its recomputed key');
      const it = rows[0];
      if (it.getString('title') !== 'Loop') throw new Error('legacy title not trimmed: ' + JSON.stringify(it.getString('title')));
      if (it.getString('title_key') !== 'loop') throw new Error('title_key not recomputed from the trimmed title');
    }, app => {})`);
    const output = execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000 });
    expect(output).toContain('1758890500_verify_title_trim');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('crew access keeps routes for the Conductor and wipes every other user and their traces', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-crew-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1758895000_crew_fixture.js'), `migrate(app => {
      const mk = (name, admin) => { const u = new Record(app.findCollectionByNameOrId('users'));
        u.set('name', name); u.set('name_key', name.toLowerCase()); u.set('is_admin', admin); u.setPassword('legacy-password-only'); app.save(u); return u };
      const boss = mk('Conductor', true), rider = mk('Rider', false);
      const it = new Record(app.findCollectionByNameOrId('itineraries'));
      it.set('id', 'routeroute00001'); it.set('title', 'Keep me'); it.set('status', 'draft'); it.set('event_date', '2026-12-26');
      it.set('start_time', '11:00'); it.set('created_by', rider.id); app.save(it);
      const stop = new Record(app.findCollectionByNameOrId('stops'));
      stop.set('id', 'stopstopstop001'); stop.set('itinerary', it.id); stop.set('name', 'Keep'); stop.set('station_id', 'CUS'); app.save(stop);
      const c = new Record(app.findCollectionByNameOrId('comments'));
      c.set('user', rider.id); c.set('target_collection', 'itineraries'); c.set('target_id', it.id); c.set('body', 'bye'); app.save(c);
      const d = new Record(app.findCollectionByNameOrId('drink_entries'));
      d.set('user', rider.id); d.set('stop', stop.id); d.set('kind', 'beer'); d.set('at', '2026-12-26T18:00:00Z'); app.save(d);
      const b = new Record(app.findCollectionByNameOrId('broadcasts'));
      b.set('itinerary', it.id); b.set('kind', 'message'); b.set('body', 'secret plan'); b.set('created_by', boss.id); app.save(b);
      const log = new Record(app.findCollectionByNameOrId('event_log'));
      log.set('itinerary', it.id); log.set('kind', 'bulletin'); log.set('payload', { body: 'secret plan' }); log.set('at', '2026-12-26T18:00:00Z'); app.save(log);
      const ack = new Record(app.findCollectionByNameOrId('broadcast_acks'));
      ack.set('broadcast', b.id); ack.set('user', rider.id); app.save(ack);
      const ci = new Record(app.findCollectionByNameOrId('checkins'));
      ci.set('user', rider.id); ci.set('stop', stop.id); ci.set('kind', 'at_stop'); ci.set('at', '2026-12-26T18:00:00Z'); app.save(ci);
      const msg = new Record(app.findCollectionByNameOrId('chat_messages'));
      msg.set('itinerary', it.id); msg.set('user', rider.id); msg.set('body', 'see you there'); app.save(msg);
      const re = new Record(app.findCollectionByNameOrId('reactions'));
      re.set('user', boss.id); re.set('target_kind', 'message'); re.set('target_id', msg.id); re.set('itinerary', it.id); app.save(re);
      const m = new Record(app.findCollectionByNameOrId('media'));
      m.set('user', rider.id); m.set('kind', 'image'); m.set('stop', stop.id);
      m.set('file', $filesystem.fileFromBytes([137, 80, 78, 71, 13, 10, 26, 10], 'freightfixture.png')); app.save(m);
      if (!m.getString('file')) throw new Error('media file not stored');
      // The precondition the wipe is judged against: every seeded collection holds a row.
      for (const name of ['comments', 'drink_entries', 'broadcasts', 'event_log', 'checkins', 'chat_messages', 'reactions', 'media', 'broadcast_acks']) {
        if (app.countRecords(name) === 0) throw new Error(name + ' not seeded');
      }
    }, app => {})`);
    await writeFile(join(migrations, '1758905000_verify_crew.js'), `migrate(app => {
      const users = app.findAllRecords('users');
      if (users.length !== 1) throw new Error('users left: ' + users.length);
      const c = users[0];
      if (c.email() !== 'conductor@test.invalid' || !c.getBool('is_admin') || !c.verified()) throw new Error('conductor fields');
      if (c.getString('name') !== 'Conductor') throw new Error('conductor name: ' + c.getString('name'));
      if (app.findRecordById('itineraries', 'routeroute00001').getString('created_by') !== c.id) throw new Error('route owner');
      app.findRecordById('stops', 'stopstopstop001');
      app.findRecordById('crawl_settings', 'crawlsettings');
      for (const name of ['comments', 'drink_entries', 'broadcasts', 'event_log', 'votes', 'checkins', 'chat_messages', 'reactions', 'media', 'broadcast_acks', 'approval_votes']) {
        if (app.countRecords(name) !== 0) throw new Error(name + ' not wiped');
      }
      const s = app.settings();
      if (s.trustedProxy.headers.join() !== 'CF-Connecting-IP') throw new Error('trusted proxy');
      if (!s.rateLimits.rules.some(r => r.label === 'users:requestOTP')) throw new Error('rate limits');
      const u = app.findCollectionByNameOrId('users');
      if (!u.otp.enabled || !u.fields.getByName('email').required) throw new Error('users options');
      if (u.authToken.duration !== 7776000) throw new Error('token duration: ' + u.authToken.duration);
      if (u.authAlert.enabled) throw new Error('new-login alert emails are on');
      for (const f of ['email', 'is_admin', 'blocked', 'approved_by', 'name_key', 'verified', 'password', 'last_seen']) {
        if (u.updateRule.indexOf('@request.body.' + f + ':isset = false') < 0) throw new Error('updateRule leaves ' + f + ' open');
      }
      if (u.updateRule.indexOf('id = @request.auth.id') !== 0) throw new Error('updateRule owner: ' + u.updateRule);
      const resends = app.findCollectionByNameOrId('boarding_requests').fields.getByName('resends');
      if (!resends || !resends.hidden) throw new Error('boarding_requests.resends');
      app.findCollectionByNameOrId('access_log');
    }, app => {})`);
    const output = execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(output).toContain('1758905000_verify_crew');
    // Freight files go with their rows: nothing of the fixture's upload is left in storage.
    const files = (await readdir(join(dir, 'data', 'storage'), { recursive: true }).catch(() => [] as string[])).map(String);
    expect(files.filter((f) => f.includes('freightfixture'))).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('crew access reuses an account that already has the Conductor email, but kills its sessions and activity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-crew-reuse-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1758895000_reuse_fixture.js'), `migrate(app => {
      const u = new Record(app.findCollectionByNameOrId('users'));
      u.set('id', 'legacyconductr1'); u.set('name', 'Gui'); u.set('name_key', 'gui'); u.setEmail('conductor@test.invalid');
      u.setPassword('legacy-password-only'); u.set('tokenKey', 'legacy-token-key-legacy-token-key'); app.save(u);
      const it = new Record(app.findCollectionByNameOrId('itineraries'));
      it.set('title', 'Mine'); it.set('status', 'draft'); it.set('event_date', '2026-12-26'); it.set('start_time', '11:00'); it.set('created_by', u.id); app.save(it);
      const stop = new Record(app.findCollectionByNameOrId('stops'));
      stop.set('itinerary', it.id); stop.set('name', 'S'); stop.set('station_id', 'CUS'); app.save(stop);
      const d = new Record(app.findCollectionByNameOrId('drink_entries'));
      d.set('user', u.id); d.set('stop', stop.id); d.set('kind', 'beer'); d.set('at', '2026-12-26T18:00:00Z'); app.save(d);
    }, app => {})`);
    await writeFile(join(migrations, '1758905000_verify_reuse.js'), `migrate(app => {
      const c = app.findRecordById('users', 'legacyconductr1');
      if (!c.getBool('is_admin') || !c.verified()) throw new Error('not promoted');
      if (c.getString('name') !== 'Gui' || c.getString('name_key') !== 'gui') throw new Error('reused account renamed: ' + c.getString('name'));
      if (c.tokenKey() === 'legacy-token-key-legacy-token-key') throw new Error('legacy sessions survive');
      if (app.countRecords('drink_entries') !== 0) throw new Error('conductor activity survived');
    }, app => {})`);
    const output = execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(output).toContain('1758905000_verify_reuse');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('crew access can be rolled back and applied again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-crew-redo-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    // `migrate down` asks for confirmation on stdin (and prompts on stderr); answer it quietly.
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    run('up');
    const down = run('down', await through(migrations, '1758900000'));
    expect(down).toContain('Reverted 1759600000_mute');
    expect(down).toContain('Reverted 1759100001_retire_boarding');
    expect(down).toContain('Reverted 1759100000_join_link');
    expect(down).toContain('Reverted 1759000000_password_sign_in');
    expect(down).toContain('Reverted 1758900000_crew_access');
    expect(run('up')).toContain('1758900000_crew_access');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('password sign-in applies its settings, rolls back keeping history, and applies again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-password-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    // Runs after the migration under test: checks the up state and leaves one history row behind.
    await writeFile(join(migrations, '1759000001_check_up.js'), `migrate(app => {
      const u = app.findCollectionByNameOrId('users');
      if (!u.passwordAuth.enabled || JSON.stringify(u.passwordAuth.identityFields) !== '["email"]') throw new Error('password auth');
      const f = u.fields.getByName('password');
      if (f.min !== 8 || f.max !== 64) throw new Error('password limits ' + f.min + '/' + f.max);
      if (u.resetPasswordTemplate.body.indexOf('{APP_URL}/reset-password#{TOKEN}') < 0) throw new Error('reset link');
      if (u.passwordResetToken.duration !== 1800) throw new Error('reset duration');
      const h = app.findCollectionByNameOrId('boarding_requests').fields.getByName('password_hash');
      if (!h || !h.hidden) throw new Error('password_hash');
      const labels = app.settings().rateLimits.rules.map((r) => r.label + '=' + r.maxRequests + '/' + r.duration);
      for (const want of ['users:authWithPassword=20/600', 'users:requestPasswordReset=5/600', 'users:confirmPasswordReset=10/600'])
        if (labels.indexOf(want) < 0) throw new Error('rule ' + want);
      const r = new Record(app.findCollectionByNameOrId('access_log'));
      r.set('event', 'password_set'); r.set('method', 'password'); app.save(r);
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1759000001_check_up');
    const down = run('down', await through(migrations, '1759000000'));
    expect(down).toContain('Reverted 1759600000_mute');
    expect(down).toContain('Reverted 1759000000_password_sign_in');
    // An older, unapplied file runs first on the next `up`, so it sees the rolled-back state.
    await writeFile(join(migrations, '1758999999_check_down.js'), `migrate(app => {
      const u = app.findCollectionByNameOrId('users');
      if (u.passwordAuth.enabled) throw new Error('password auth still on');
      if (u.resetPasswordTemplate.body.indexOf('/reset-password#') >= 0) throw new Error('template kept');
      if (app.findCollectionByNameOrId('boarding_requests').fields.getByName('password_hash')) throw new Error('password_hash kept');
      if (app.settings().rateLimits.rules.some((r) => r.label === 'users:authWithPassword')) throw new Error('rule kept');
      if (app.findRecordsByFilter('access_log', "method = 'password'", '', 0, 0).length !== 1) throw new Error('history lost');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1758999999_check_down');
    expect(again).toContain('1759000000_password_sign_in');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('crew access refuses to run without CONDUCTOR_EMAIL', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-crew-noenv-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    const env = { ...process.env }; delete env.CONDUCTOR_EMAIL;
    expect(() => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, env, stdio: 'pipe' })).toThrow(/CONDUCTOR_EMAIL/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('join link adds its collections and rolls back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-joinlink-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    // Sorts after 1759100000_join_link.js, so it runs after the migration under test.
    await writeFile(join(migrations, '1759100000_zcheck_up.js'), `migrate(app => {
      const links = app.findCollectionByNameOrId('join_links');
      const hash = links.fields.getByName('token_hash');
      if (!hash || !hash.hidden || !hash.required) throw new Error('token_hash');
      for (const f of ['seats', 'seats_left', 'expires_at', 'revoked_at', 'created', 'updated']) if (!links.fields.getByName(f)) throw new Error('join_links.' + f);
      const su = app.findCollectionByNameOrId('signups');
      for (const f of ['email', 'name', 'name_key', 'password_hash', 'code_hash', 'secret_hash']) {
        if (!su.fields.getByName(f)) throw new Error('signups.' + f);
      }
      for (const f of ['password_hash', 'code_hash', 'secret_hash']) if (!su.fields.getByName(f).hidden) throw new Error(f + ' not hidden');
      for (const f of ['link', 'user', 'expires_at', 'created', 'updated']) if (!su.fields.getByName(f)) throw new Error('signups.' + f);
      for (const c of [links, su]) if (c.listRule !== null || c.viewRule !== null || c.createRule !== null || c.updateRule !== null || c.deleteRule !== null) throw new Error('rule open on ' + c.name);
      for (const v of ['link_created', 'link_revoked', 'joined']) {
        const r = new Record(app.findCollectionByNameOrId('access_log'));
        r.set('event', v); app.save(r);
      }
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1759100000_zcheck_up');
    const down = run('down', await through(migrations, '1759100000'));
    expect(down).toContain('Reverted 1759600000_mute');
    expect(down).toContain('Reverted 1759100001_retire_boarding');
    expect(down).toContain('Reverted 1759100000_zcheck_up');
    expect(down).toContain('Reverted 1759100000_join_link');
    await writeFile(join(migrations, '1759099999_check_down.js'), `migrate(app => {
      for (const n of ['join_links', 'signups']) { let found = true; try { app.findCollectionByNameOrId(n) } catch (_) { found = false } if (found) throw new Error(n + ' kept') }
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759099999_check_down');
    expect(again).toContain('1759100000_join_link');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('retire boarding leaves a superuser-only users update rule closed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-retire-null-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1759100000_znull_rule.js'), `migrate(app => {
      const users = app.findCollectionByNameOrId('users');
      users.updateRule = null;
      app.save(users);
    }, app => {})`);
    // '' would let anyone edit any user; null keeps updates superuser-only.
    await writeFile(join(migrations, '1759100001_zcheck_null_rule.js'), `migrate(app => {
      const rule = app.findCollectionByNameOrId('users').updateRule;
      if (rule !== null && rule !== undefined) throw new Error('updateRule opened: ' + JSON.stringify(rule));
    }, app => {})`);
    const out = execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'), '--migrationsDir', migrations, '--hooksDir', hooks],
      { encoding: 'utf8', timeout: 15000, stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(out).toContain('1759100001_zcheck_null_rule');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('retire boarding drops the queue and survives a log row pointing at a request', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-retire-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    // Sorts between 1759100000_join_link.js and 1759100001_retire_boarding.js: the schema retire meets in production.
    await writeFile(join(migrations, '1759100000_zretire_fixture.js'), `migrate(app => {
      const users = app.findCollectionByNameOrId('users');
      users.oauth2.providers = [{ name: 'google', clientId: 'fixture-id', clientSecret: 'fixture-secret' }];
      users.oauth2.enabled = true;
      app.save(users);
      if (!users.otp.enabled) throw new Error('fixture expects OTP on');
      const u = new Record(users);
      u.set('name', 'Boarded'); u.set('name_key', 'boarded'); u.setEmail('boarded@test.invalid'); u.setPassword('legacy-password-only'); app.save(u);
      const ext = new Record(app.findCollectionByNameOrId('_externalAuths'));
      ext.set('collectionRef', users.id); ext.set('recordRef', u.id); ext.set('provider', 'google'); ext.set('providerId', 'fixture-sub'); app.save(ext);
      const r = new Record(app.findCollectionByNameOrId('boarding_requests'));
      r.set('name', 'Boarded'); r.set('name_key', 'boarded'); r.set('email', 'boarded@test.invalid'); r.set('method', 'email'); r.set('status', 'aboard'); app.save(r);
      const log = new Record(app.findCollectionByNameOrId('access_log'));
      log.set('id', 'retirefixture01'); log.set('event', 'let_aboard'); log.set('request', r.id); log.set('user', u.id); app.save(log);
    }, app => {})`);
    await writeFile(join(migrations, '1759100001_zcheck_retire.js'), `migrate(app => {
      let found = true; try { app.findCollectionByNameOrId('boarding_requests') } catch (_) { found = false }
      if (found) throw new Error('boarding_requests kept');
      const log = app.findCollectionByNameOrId('access_log');
      if (log.fields.getByName('request')) throw new Error('access_log.request kept');
      if (app.findRecordById('access_log', 'retirefixture01').getString('event') !== 'let_aboard') throw new Error('history lost');
      const u = app.findCollectionByNameOrId('users');
      if (u.otp.enabled) throw new Error('otp on');
      if (u.oauth2.enabled || u.oauth2.providers.length !== 0) throw new Error('oauth2 on');
      if (u.fields.getByName('approved_by')) throw new Error('approved_by kept');
      if (u.updateRule.indexOf('approved_by') >= 0) throw new Error('updateRule mentions approved_by: ' + u.updateRule);
      for (const f of ['email', 'is_admin', 'blocked', 'name_key', 'verified', 'password', 'last_seen']) {
        if (u.updateRule.indexOf('@request.body.' + f + ':isset = false') < 0) throw new Error('updateRule leaves ' + f + ' open');
      }
      if (app.findRecordsByFilter('_externalAuths', "collectionRef = {:c}", '', 0, 0, { c: u.id }).length) throw new Error('external auths kept');
      const labels = app.settings().rateLimits.rules.map((r) => r.label);
      for (const l of ['users:requestOTP', 'users:authWithOTP', 'users:authWithOAuth2']) if (labels.indexOf(l) >= 0) throw new Error('rule kept ' + l);
      if (labels.indexOf('users:authWithPassword') < 0) throw new Error('password rule lost');
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1759100001_zcheck_retire');
    const down = run('down', await through(migrations, '1759100001'));
    expect(down).toContain('Reverted 1759600000_mute');
    expect(down).toContain('Reverted 1759100001_zcheck_retire');
    expect(down).toContain('Reverted 1759100001_retire_boarding');
    // Unapplied and older than retire, so the next `up` runs it first, on the rolled-back schema.
    await writeFile(join(migrations, '1759100000_zzcheck_down.js'), `migrate(app => {
      const requests = app.findCollectionByNameOrId('boarding_requests');
      for (const f of ['name', 'email', 'method', 'status', 'decoy', 'password_hash', 'decided_by', 'user', 'notified_at']) if (!requests.fields.getByName(f)) throw new Error('boarding_requests.' + f);
      const rel = app.findCollectionByNameOrId('access_log').fields.getByName('request');
      if (!rel || rel.collectionId !== requests.id) throw new Error('access_log.request');
      const u = app.findCollectionByNameOrId('users');
      if (!u.otp.enabled) throw new Error('otp off');
      if (!u.fields.getByName('approved_by')) throw new Error('approved_by');
      if (u.updateRule.indexOf('@request.body.approved_by:isset = false') < 0) throw new Error('updateRule: ' + u.updateRule);
      const labels = app.settings().rateLimits.rules.map((r) => r.label);
      for (const l of ['users:requestOTP', 'users:authWithOTP', 'users:authWithOAuth2']) if (labels.indexOf(l) < 0) throw new Error('rule missing ' + l);
      if (app.findRecordById('access_log', 'retirefixture01').getString('request') !== '') throw new Error('request link came back');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759100000_zzcheck_down');
    expect(again).toContain('1759100001_retire_boarding');
    expect(again).toContain('1759100001_zcheck_retire');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('the run-home migration backfills Aurora where there was no Board at station and lets a leg end there', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-runhome-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) {
      await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    }
    await writeFile(join(migrations, '1759199000_run_home_fixture.js'), `migrate(app => {
      const u = new Record(app.findCollectionByNameOrId('users'));
      u.set('name', 'Home Runner'); u.set('name_key', 'home runner'); u.set('email', 'home@test.invalid'); u.setPassword('legacy-password-only'); app.save(u);
      for (const [id, title, station] of [['homeemptyroute1', 'Empty', ''], ['homenaperroute1', 'Naper', 'NAPERVILLE']]) {
        const it = new Record(app.findCollectionByNameOrId('itineraries'));
        it.set('id', id); it.set('title', title); it.set('title_key', title.toLowerCase()); it.set('status', 'draft');
        it.set('event_date', '2026-12-26'); it.set('start_time', '11:00'); it.set('created_by', u.id);
        it.set('start_station', station); it.set('start_station_name', station ? 'Naperville' : '');
        app.save(it);
      }
    }, app => {})`);
    await writeFile(join(migrations, '1759200500_verify_run_home.js'), `migrate(app => {
      const empty = app.findRecordById('itineraries', 'homeemptyroute1');
      if (empty.getString('start_station') !== 'AURORA' || empty.getString('start_station_name') !== 'Aurora') throw new Error('Aurora backfill');
      const naper = app.findRecordById('itineraries', 'homenaperroute1');
      if (naper.getString('start_station') !== 'NAPERVILLE') throw new Error('Naperville kept');
      const stop = new Record(app.findCollectionByNameOrId('stops'));
      stop.set('itinerary', 'homeemptyroute1'); stop.set('name', 'Last'); stop.set('station_id', 'CUS'); app.save(stop);
      const leg = new Record(app.findCollectionByNameOrId('legs'));
      leg.set('itinerary', 'homeemptyroute1'); leg.set('from_stop', stop.id); leg.set('to_stop', ''); leg.set('kind', 'impossible');
      leg.set('reason', 'after_midnight'); app.save(leg);
      if (app.findRecordById('legs', leg.id).getString('reason') !== 'after_midnight') throw new Error('reason not stored');
    }, app => {})`);
    const output = execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000 });
    expect(output).toContain('1759200500_verify_run_home');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('photo Tab pairs a drink with its photo and rolls back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-phototab-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    // Sorts after 1759300000_photo_tab.js, so it runs after the migration under test.
    await writeFile(join(migrations, '1759300000_zcheck_up.js'), `migrate(app => {
      const media = app.findCollectionByNameOrId('media');
      const kind = media.fields.getByName('drink_kind');
      if (!kind || kind.type() !== 'select' || kind.required || kind.maxSelect !== 1) throw new Error('media.drink_kind');
      if (JSON.stringify(kind.values) !== JSON.stringify(['beer', 'cocktail', 'shot', 'water', 'food'])) throw new Error('drink_kind values ' + JSON.stringify(kind.values));
      const drinks = app.findCollectionByNameOrId('drink_entries');
      const rel = drinks.fields.getByName('media');
      if (!rel || rel.type() !== 'relation' || rel.collectionId !== media.id || rel.maxSelect !== 1 || rel.required || !rel.cascadeDelete) throw new Error('drink_entries.media');
      if (!drinks.indexes.some((i) => i.includes('UNIQUE') && i.includes('idx_drinks_media'))) throw new Error('unique index');
      // Only the media hook (and superusers) write drinks: a crew create is refused before any hook.
      if (drinks.createRule !== null) throw new Error('drink_entries.createRule ' + JSON.stringify(drinks.createRule));
      // Two drinks cannot share a photo; any number of legacy drinks have none. Seeded on the first
      // run only: the second \`up\` runs this again over the rolled-back rows.
      let seeded = true; try { app.findRecordById('drink_entries', 'legacydrink0001') } catch (_) { seeded = false }
      if (seeded) return;
      const u = new Record(app.findCollectionByNameOrId('users'));
      u.set('name', 'Proof'); u.set('name_key', 'proof'); u.set('email', 'proof@test.invalid'); u.setPassword('legacy-password-only'); app.save(u);
      const it = new Record(app.findCollectionByNameOrId('itineraries'));
      it.set('title', 'Proof'); it.set('title_key', 'proof'); it.set('status', 'draft'); it.set('event_date', '2026-12-26');
      it.set('start_time', '11:00'); it.set('created_by', u.id); app.save(it);
      const stop = new Record(app.findCollectionByNameOrId('stops'));
      stop.set('itinerary', it.id); stop.set('name', 'Proof'); stop.set('station_id', 'CUS'); app.save(stop);
      const m = new Record(media);
      m.set('id', 'proofmedia00001'); m.set('user', u.id); m.set('kind', 'image'); m.set('drink_kind', 'beer');
      m.set('file', 'proof_abc123.jpg'); app.saveNoValidate(m);
      let order = 1000;
      const drink = (id, photo) => {
        const d = new Record(drinks);
        d.set('id', id); d.set('user', u.id); d.set('stop', stop.id); d.set('kind', 'beer');
        d.set('at', '2026-12-26T18:00:00Z'); d.set('media', photo); d.set('action_order', ++order); app.save(d);
      };
      drink('legacydrink0001', ''); drink('legacydrink0002', ''); drink('proofmedia00001', 'proofmedia00001');
      let shared = true; try { drink('proofdrink00002', 'proofmedia00001') } catch (_) { shared = false }
      if (shared) throw new Error('two drinks share a photo');
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1759300000_zcheck_up');
    const down = run('down', await through(migrations, '1759300000'));
    expect(down).toContain('Reverted 1759600000_mute');
    expect(down).toContain('Reverted 1759300000_zcheck_up');
    expect(down).toContain('Reverted 1759300000_photo_tab');
    // Unapplied and older than photo_tab, so the next `up` runs it first, on the rolled-back schema.
    await writeFile(join(migrations, '1759299999_check_down.js'), `migrate(app => {
      if (app.findCollectionByNameOrId('media').fields.getByName('drink_kind')) throw new Error('drink_kind kept');
      const drinks = app.findCollectionByNameOrId('drink_entries');
      if (drinks.fields.getByName('media')) throw new Error('drink_entries.media kept');
      if (drinks.indexes.some((i) => i.includes('idx_drinks_media'))) throw new Error('index kept');
      // The rule reads back as a Go *string: compare its text.
      if (String(drinks.createRule) !== "@request.auth.id != '' && @request.body.user = @request.auth.id") throw new Error('createRule ' + JSON.stringify(drinks.createRule));
      if (!app.findRecordById('drink_entries', 'proofmedia00001')) throw new Error('drink lost');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759299999_check_down');
    expect(again).toContain('1759300000_photo_tab');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('Cheers gain event time, backfilled from created, and roll back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-reactiontime-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    // A Cheers from before the migration, seeded just ahead of it on the first run.
    await writeFile(join(migrations, '1759399999_seed_cheers.js'), `migrate(app => {
      const u = new Record(app.findCollectionByNameOrId('users'));
      u.set('name', 'Cheers'); u.set('name_key', 'cheers'); u.set('email', 'cheers@test.invalid'); u.setPassword('legacy-password-only'); app.save(u);
      const it = new Record(app.findCollectionByNameOrId('itineraries'));
      it.set('title', 'Cheers'); it.set('title_key', 'cheers'); it.set('status', 'draft'); it.set('event_date', '2026-12-26');
      it.set('start_time', '11:00'); it.set('created_by', u.id); app.save(it);
      const r = new Record(app.findCollectionByNameOrId('reactions'));
      r.set('id', 'oldcheers000001'); r.set('user', u.id); r.set('target_kind', 'message'); r.set('target_id', 'abcdefghijklmno'); r.set('itinerary', it.id);
      app.save(r);
    }, app => {})`);
    await writeFile(join(migrations, '1759400000_zcheck_up.js'), `migrate(app => {
      const at = app.findCollectionByNameOrId('reactions').fields.getByName('at');
      if (!at || at.type() !== 'date' || at.required) throw new Error('reactions.at');
      const r = app.findRecordById('reactions', 'oldcheers000001');
      if (!r.getString('at') || r.getString('at') !== r.getString('created')) throw new Error('backfill ' + r.getString('at') + ' vs ' + r.getString('created'));
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1759400000_zcheck_up');
    const down = run('down', await through(migrations, '1759400000'));
    expect(down).toContain('Reverted 1759600000_mute');
    expect(down).toContain('Reverted 1759400000_zcheck_up');
    expect(down).toContain('Reverted 1759400000_reaction_time');
    await writeFile(join(migrations, '1759399999_zcheck_down.js'), `migrate(app => {
      if (app.findCollectionByNameOrId('reactions').fields.getByName('at')) throw new Error('reactions.at kept');
      if (!app.findRecordById('reactions', 'oldcheers000001')) throw new Error('Cheers lost');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759399999_zcheck_down');
    expect(again).toContain('1759400000_reaction_time');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// Users as they were before roles: one aboard, one put off. Sorts after 1759400000_reaction_time.js
// and before 1759500000_crew_roles.js, so the migration under test meets them.
const ROLES_FIXTURE = `migrate(app => {
  for (const [name, blocked] of [['Aboard', false], ['Gone', true]]) {
    const u = new Record(app.findCollectionByNameOrId('users'));
    u.set('name', name); u.set('name_key', name.toLowerCase()); u.setEmail(name.toLowerCase() + '@test.invalid');
    u.setPassword('legacy-password-only'); u.set('blocked', blocked); app.save(u);
  }
}, app => {})`;
const ROLES_UP_CHECK = `migrate(app => {
  const u = app.findCollectionByNameOrId('users');
  const role = u.fields.getByName('role');
  if (!role || role.type() !== 'select' || role.maxSelect !== 1 || role.required) throw new Error('users.role');
  if (JSON.stringify(role.values) !== '["crew","trainspotter","put_off"]') throw new Error('role values ' + JSON.stringify(role.values));
  if (u.fields.getByName('blocked')) throw new Error('blocked kept');
  if (app.findFirstRecordByData('users', 'name_key', 'aboard').getString('role') !== 'crew') throw new Error('Aboard not crew');
  if (app.findFirstRecordByData('users', 'name_key', 'gone').getString('role') !== 'put_off') throw new Error('Gone not put off');
  if (u.updateRule.indexOf('@request.body.role:isset = false') < 0) throw new Error('updateRule leaves role open: ' + u.updateRule);
  if (u.updateRule.indexOf('blocked') >= 0) throw new Error('updateRule mentions blocked: ' + u.updateRule);
  for (const f of ['email', 'is_admin', 'name_key', 'verified', 'password', 'last_seen']) {
    if (u.updateRule.indexOf('@request.body.' + f + ':isset = false') < 0) throw new Error('updateRule leaves ' + f + ' open');
  }
  if (u.updateRule.indexOf('id = @request.auth.id') !== 0) throw new Error('updateRule owner: ' + u.updateRule);
  if (app.findCollectionByNameOrId('access_log').fields.getByName('event').values.indexOf('role_changed') < 0) throw new Error('role_changed missing');
}, app => {})`;

it('crew roles turn blocked into a role and close it to self-updates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-roles-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1759400000_zroles_fixture.js'), ROLES_FIXTURE);
    await writeFile(join(migrations, '1759500000_zcheck_roles.js'), ROLES_UP_CHECK);
    const out = execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'), '--migrationsDir', migrations, '--hooksDir', hooks],
      { encoding: 'utf8', timeout: 15000, stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(out).toContain('1759500000_crew_roles');
    expect(out).toContain('1759500000_zcheck_roles');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('crew roles roll back to blocked and apply again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-roles-down-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) if (name <= '1759500000_crew_roles.js') await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1759400000_zroles_fixture.js'), ROLES_FIXTURE);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1759500000_crew_roles');
    const down = run('down', '1');
    expect(down).toContain('Reverted 1759500000_crew_roles');
    expect(down).not.toContain('Reverted 1759400000');
    // Unapplied and older than crew_roles, so the next `up` runs it first, on the rolled-back schema.
    await writeFile(join(migrations, '1759450000_zcheck_roles_down.js'), `migrate(app => {
      const u = app.findCollectionByNameOrId('users');
      const blocked = u.fields.getByName('blocked');
      if (!blocked || blocked.type() !== 'bool') throw new Error('blocked not restored');
      if (u.fields.getByName('role')) throw new Error('role kept');
      if (app.findFirstRecordByData('users', 'name_key', 'aboard').getBool('blocked')) throw new Error('Aboard blocked');
      if (!app.findFirstRecordByData('users', 'name_key', 'gone').getBool('blocked')) throw new Error('Gone not blocked');
      if (u.updateRule.indexOf('@request.body.blocked:isset = false') < 0) throw new Error('updateRule: ' + u.updateRule);
      if (u.updateRule.indexOf('role') >= 0) throw new Error('updateRule mentions role: ' + u.updateRule);
    }, app => {})`);
    await writeFile(join(migrations, '1759500001_zcheck_roles_again.js'), ROLES_UP_CHECK);
    const again = run('up');
    expect(again).toContain('1759450000_zcheck_roles_down');
    expect(again).toContain('1759500000_crew_roles');
    expect(again).toContain('1759500001_zcheck_roles_again');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// One Conductor (spec 2026-11-19 "Server"): every start outside a rehearsal clears is_admin on
// everyone but the CONDUCTOR_EMAIL account. The fixtures sort after 1759500000_crew_roles, so the
// migration's own copy of the reconcile has already run and only startup can demote `extra`.
const pocketbase = (dir: string, migrations: string, hooks: string, env: Record<string, string>) =>
  execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'), '--migrationsDir', migrations, '--hooksDir', hooks],
    { encoding: 'utf8', timeout: 15000, stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid', ...env } });

it('startup leaves one Conductor outside rehearsals', async () => {
  const cases = [
    { label: 'a Conductor in need of repair', sim: '0', conductor: `c.setVerified(false); c.set('is_admin', false);` },
    { label: 'an already valid Conductor', sim: '0', conductor: '' },
    { label: 'a Conductor left a Trainspotter', sim: '0', conductor: `c.set('role', 'trainspotter');` },
    { label: 'a muted Conductor', sim: '0', conductor: `c.set('muted', true); c.set('mutes', [{ at: '2026-12-26T18:00:00.000Z', created: '2026-12-26 18:00:00.000Z' }]);` },
    { label: 'a rehearsal', sim: '1', conductor: '' }
  ];
  for (const { label, sim, conductor } of cases) {
    const dir = await mkdtemp(join(tmpdir(), 'chugalug-one-conductor-'));
    try {
      const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
      await mkdir(migrations); await mkdir(hooks);
      for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
      await writeFile(join(migrations, '1759600000_zextra_admin.js'), `migrate(app => {
        const u = new Record(app.findCollectionByNameOrId('users'));
        u.set('name', 'Extra'); u.set('name_key', 'extra'); u.setEmail('extra@test.invalid'); u.setVerified(true);
        u.setPassword('legacy-password-only'); u.set('is_admin', true); u.set('role', 'crew'); app.save(u);
        const c = app.findAuthRecordByEmail('users', 'conductor@test.invalid');
        ${conductor}
        app.save(c);
      }, app => {})`);
      expect(pocketbase(dir, migrations, hooks, { SIM: '0' }), label).toContain('1759600000_zextra_admin');
      pocketbase(dir, migrations, resolve('../pocketbase/pb_hooks'), { SIM: sim });   // onBootstrap: ensureConductor
      await writeFile(join(migrations, '1759600001_zcheck_one_conductor.js'), `migrate(app => {
        const extra = app.findAuthRecordByEmail('users', 'extra@test.invalid');
        const c = app.findAuthRecordByEmail('users', 'conductor@test.invalid');
        if (!c.getBool('is_admin') || !c.verified() || c.getString('role') !== 'crew') throw new Error('Conductor not repaired');
        if (c.getBool('muted')) throw new Error('the Conductor is still muted');
        const logged = app.findRecordsByFilter('access_log', "event = 'role_changed' && user = {:id}", '', 0, 0, { id: extra.id });
        if (${sim === '1'}) {
          if (!extra.getBool('is_admin')) throw new Error('a rehearsal demoted extra');
          if (logged.length) throw new Error('a rehearsal logged a demotion');
        } else {
          if (extra.getBool('is_admin')) throw new Error('extra is still an admin');
          if (app.findRecordsByFilter('users', 'is_admin = true', '', 0, 0).length !== 1) throw new Error('more than one admin');
          if (logged.length !== 1 || logged[0].getString('detail') !== 'Conductor → Crew') throw new Error('demotion not logged');
          if (app.findRecordsByFilter('access_log', "event = 'role_changed' && user = {:id}", '', 0, 0, { id: c.id }).length) throw new Error('the Conductor was logged');
        }
      }, app => {})`);
      expect(pocketbase(dir, migrations, hooks, { SIM: '0' }), label).toContain('1759600001_zcheck_one_conductor');
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}, 60000);

it('the upgrade start reconciles from the previous schema', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-upgrade-conductor-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) {
      if (name !== '1759500000_crew_roles.js') await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    }
    // The schema before roles: `blocked`, no `role`.
    await writeFile(join(migrations, '1759400001_zextra_admin.js'), `migrate(app => {
      const u = new Record(app.findCollectionByNameOrId('users'));
      u.set('name', 'Extra'); u.set('name_key', 'extra'); u.setEmail('extra@test.invalid'); u.setVerified(true);
      u.setPassword('legacy-password-only'); u.set('is_admin', true); u.set('blocked', false); app.save(u);
    }, app => {})`);
    expect(pocketbase(dir, migrations, hooks, { SIM: '0' })).toContain('1759400001_zextra_admin');
    await copyFile('../pocketbase/pb_migrations/1759500000_crew_roles.js', join(migrations, '1759500000_crew_roles.js'));
    await writeFile(join(migrations, '1759500001_zcheck_upgrade.js'), `migrate(app => {
      const admins = app.findRecordsByFilter('users', 'is_admin = true', '', 0, 0);
      if (admins.length !== 1 || admins[0].email() !== 'conductor@test.invalid') throw new Error('admins: ' + admins.map(a => a.email()).join());
    }, app => {})`);
    // onBootstrap runs first, finds no role field and skips: the migration's own reconcile must do it.
    const out = pocketbase(dir, migrations, resolve('../pocketbase/pb_hooks'), { SIM: '0' });
    expect(out).toContain('1759500000_crew_roles');
    expect(out).toContain('1759500001_zcheck_upgrade');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// The upgrade start does the whole Conductor path itself (find or mint, repair, then demote the rest):
// onBootstrap skipped it, so a CONDUCTOR_EMAIL changed in the same deploy would otherwise demote
// everyone and leave no Conductor until the next restart.
it('the upgrade start moves, mints or repairs the Conductor before demoting', async () => {
  const cases = [
    { label: 'an ordinary user named', email: 'ord@test.invalid', sim: '0', check: `
      if (c.getString('name') !== 'Ord') throw new Error('Ord renamed: ' + c.getString('name'));` },
    { label: 'no account named', email: 'fresh@test.invalid', sim: '0', check: `
      if (c.getString('name') !== 'Conductor 2') throw new Error('minted as ' + c.getString('name'));` },
    { label: 'a put-off account named', email: 'gone@test.invalid', sim: '0', check: '' },
    { label: 'a rehearsal', email: 'ord@test.invalid', sim: '1', check: '' },
    { label: 'no CONDUCTOR_EMAIL', email: '', sim: '0', check: '' }
  ];
  for (const { label, email, sim, check } of cases) {
    const dir = await mkdtemp(join(tmpdir(), 'chugalug-upgrade-move-'));
    try {
      const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
      await mkdir(migrations); await mkdir(hooks);
      for (const name of await readdir('../pocketbase/pb_migrations')) {
        if (name !== '1759500000_crew_roles.js') await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
      }
      // The schema before roles: the old Conductor, a second admin, an ordinary rider and a blocked one.
      await writeFile(join(migrations, '1759400001_zupgrade_people.js'), `migrate(app => {
        for (const [name, admin, blocked] of [['Extra', true, false], ['Ord', false, false], ['Gone', false, true]]) {
          const u = new Record(app.findCollectionByNameOrId('users'));
          u.set('name', name); u.set('name_key', name.toLowerCase()); u.setEmail(name.toLowerCase() + '@test.invalid');
          u.setPassword('legacy-password-only'); u.set('is_admin', admin); u.set('blocked', blocked); app.save(u);
        }
      }, app => {})`);
      expect(pocketbase(dir, migrations, hooks, { SIM: '0' }), label).toContain('1759400001_zupgrade_people');
      await copyFile('../pocketbase/pb_migrations/1759500000_crew_roles.js', join(migrations, '1759500000_crew_roles.js'));
      await writeFile(join(migrations, '1759500001_zcheck_upgrade_move.js'), `migrate(app => {
        const admins = app.findRecordsByFilter('users', 'is_admin = true', 'email', 0, 0).map(a => a.email()).join();
        if (${sim === '1' || !email}) {
          if (admins !== 'conductor@test.invalid,extra@test.invalid') throw new Error('demoted: ' + admins);
        } else {
          if (admins !== ${JSON.stringify(email)}) throw new Error('admins: ' + admins);
          const c = app.findAuthRecordByEmail('users', ${JSON.stringify(email)});
          if (c.getString('role') !== 'crew' || !c.verified()) throw new Error('Conductor role ' + c.getString('role') + ' verified ' + c.verified());
          ${check}
        }
      }, app => {})`);
      // onBootstrap runs first, finds no role field and skips: the migration's own copy must do it all.
      const out = pocketbase(dir, migrations, resolve('../pocketbase/pb_hooks'), { SIM: sim, CONDUCTOR_EMAIL: email });
      expect(out, label).toContain('1759500000_crew_roles');
      expect(out, label).toContain('1759500001_zcheck_upgrade_move');
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}, 90000);

// A users.updateRule the migration cannot recognise must stop the upgrade, not leave `role` writable.
it('crew roles refuse to run over an updateRule they do not recognise', async () => {
  for (const direction of ['up', 'down'] as const) {
    const dir = await mkdtemp(join(tmpdir(), 'chugalug-roles-rule-'));
    try {
      const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
      await mkdir(migrations); await mkdir(hooks);
      for (const name of await readdir('../pocketbase/pb_migrations')) if (name <= '1759500000_crew_roles.js') await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
      const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
        '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
      if (direction === 'up') {
        // Sorts before crew_roles: an operator's hand-edited rule without the blocked clause.
        await writeFile(join(migrations, '1759400001_zrule_edited.js'), `migrate(app => {
          const u = app.findCollectionByNameOrId('users'); u.updateRule = 'id = @request.auth.id && @request.body.is_admin:isset = false'; app.save(u);
        }, app => {})`);
        expect(() => run('up'), direction).toThrow(/lacks @request\.body\.blocked:isset = false/);
      } else {
        expect(run('up')).toContain('1759500000_crew_roles');
        // Applied after crew_roles: edit the rule, then roll both back (the edit's down is a no-op).
        await writeFile(join(migrations, '1759500001_zrule_edited.js'), `migrate(app => {
          const u = app.findCollectionByNameOrId('users'); u.updateRule = 'id = @request.auth.id'; app.save(u);
        }, app => {})`);
        expect(run('up')).toContain('1759500001_zrule_edited');
        expect(() => run('down', '2'), direction).toThrow(/lacks @request\.body\.role:isset = false/);
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}, 60000);

it('mute adds users.muted and users.mutes, closes them to self-updates, and rolls back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-mute-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1759600001_zcheck_mute.js'), `migrate(app => {
      const u = app.findCollectionByNameOrId('users');
      if (u.fields.getByName('muted').type() !== 'bool') throw new Error('users.muted');
      if (u.fields.getByName('mutes').type() !== 'json') throw new Error('users.mutes');
      for (const f of ['muted', 'mutes']) if (u.updateRule.indexOf('@request.body.' + f + ':isset = false') < 0) throw new Error('updateRule leaves ' + f + ' open: ' + u.updateRule);
      const values = app.findCollectionByNameOrId('access_log').fields.getByName('event').values;
      for (const v of ['muted', 'unmuted']) if (values.indexOf(v) < 0) throw new Error(v + ' missing');
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    const up = run('up');
    expect(up).toContain('1759600000_mute');
    expect(up).toContain('1759600001_zcheck_mute');
    const down = run('down', await through(migrations, '1759600000'));
    expect(down).toContain('Reverted 1759600000_mute');
    expect(down).not.toContain('Reverted 1759500000');
    // Unapplied and older than mute, so the next `up` runs it first, on the rolled-back schema.
    await writeFile(join(migrations, '1759599999_zcheck_mute_down.js'), `migrate(app => {
      const u = app.findCollectionByNameOrId('users');
      if (u.fields.getByName('muted') || u.fields.getByName('mutes')) throw new Error('mute fields kept');
      if (u.updateRule.indexOf('muted') >= 0 || u.updateRule.indexOf('mutes') >= 0) throw new Error('updateRule mentions mute: ' + u.updateRule);
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759599999_zcheck_mute_down');
    expect(again).toContain('1759600000_mute');
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);

it('the hooks bootstrap writes the live clock row and rotates auth secrets on a database migrated with CLOCK=0, and a restart keeps both', async () => {
  // A production snapshot is migrated without CLOCK, so only onBootstrap (ensureLiveClock) can seed staging.
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-liveclock-'));
  try {
    const migrations = join(dir, 'migrations'), out = join(dir, 'row.json');
    await mkdir(migrations);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    const dump = (name: string, check: string) => writeFile(join(migrations, name), `migrate(app => {
      ${check}
      let r = null
      try { r = app.findRecordById('simulation_clock', 'simulationclock') } catch (_) {}
      const secrets = app.findAllCollections('auth').map(c => c.name + ':' + c.authToken.secret + ':' + c.passwordResetToken.secret + ':' + c.fileToken.secret).sort()
      $os.writeFile('${out}', JSON.stringify({ row: r ? { run_id: r.get('run_id'), source: r.get('source'), revision: r.get('revision') } : null, secrets }), 0o644)
    }, app => {})`);
    const bin = resolve('../pocketbase/pocketbase'), data = join(dir, 'data');
    const base = { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid', SIM: '0' };
    const migrate = (name: string, env: Record<string, string | undefined>) => execFileSync(bin, ['migrate', 'up', '--dir', data,
      '--migrationsDir', migrations, '--hooksDir', join(dir, 'nohooks')], { encoding: 'utf8', timeout: 20000, stdio: 'pipe', env: { ...base, ...env } });
    const state = async () => JSON.parse(await readFile(out, 'utf8'));
    await dump('1759700001_zcheck_before.js', '');
    migrate('', { CLOCK: '0' });
    const copied = await state();
    expect(copied.row).toBeNull();
    expect(copied.secrets.map((s: string) => s.split(':')[0])).toEqual(['_superusers', 'users']);
    const upsert = (clock: string | undefined) => execFileSync(bin, ['superuser', 'upsert', 'clock@test.invalid', 'a-test-password-1', '--dir', data,
      '--migrationsDir', migrations, '--hooksDir', resolve('../pocketbase/pb_hooks')], { encoding: 'utf8', timeout: 20000, stdio: 'pipe', env: { ...base, CLOCK: clock } });
    // Production (CLOCK unset) starts with the same hooks and changes neither.
    upsert(undefined);
    await dump('1759700002_zcheck_prod.js', '');
    migrate('', { CLOCK: '0' });
    expect(await state()).toEqual(copied);
    upsert('1');
    await dump('1759700003_zcheck_after1.js', '');
    migrate('', { CLOCK: '0' });
    const first = await state();
    expect(first.row).toMatchObject({ source: 'live', revision: 1 });
    expect(first.row.run_id).toMatch(/^staging-\d{8}-\d{6}$/);
    // Every secret of every auth collection is new: no token staging issues verifies on production.
    for (const [i, line] of first.secrets.entries()) {
      const [, ...now] = line.split(':'), [, ...was] = copied.secrets[i].split(':');
      now.forEach((secret: string, k: number) => expect(secret).not.toBe(was[k]));
    }
    upsert('1');
    await dump('1759700004_zcheck_after2.js', '');
    migrate('', { CLOCK: '0' });
    expect(await state()).toEqual(first);
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);

it('the live clock migration rotates auth secrets under CLOCK=1 when it seeds the run (an older snapshot migrated on staging)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-liveclock-mig-'));
  try {
    const migrations = join(dir, 'migrations'), out = join(dir, 'secrets.json');
    await mkdir(migrations);
    const names = (await readdir('../pocketbase/pb_migrations')).filter((n) => n < '1759700000');
    for (const name of names) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    const dump = (name: string) => writeFile(join(migrations, name), `migrate(app => {
      $os.writeFile('${out}', JSON.stringify(app.findAllCollections('auth').map(c => c.name + ':' + c.authToken.secret).sort()), 0o644)
    }, app => {})`);
    const migrate = (clock: string) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', 'up', '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', join(dir, 'nohooks')], { encoding: 'utf8', timeout: 20000, stdio: 'pipe',
      env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid', SIM: '0', CLOCK: clock } });
    await dump('1759699999_zcheck_before.js');
    migrate('0');
    const before: string[] = JSON.parse(await readFile(out, 'utf8'));
    await copyFile('../pocketbase/pb_migrations/1759700000_live_clock.js', join(migrations, '1759700000_live_clock.js'));
    await dump('1759700001_zcheck_after.js');
    migrate('1');
    const after: string[] = JSON.parse(await readFile(out, 'utf8'));
    expect(after.map((s) => s.split(':')[0])).toEqual(['_superusers', 'users']);
    after.forEach((s, i) => expect(s).not.toBe(before[i]));
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);

it('last home adds an optional legs.last_home_at and rolls back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-lasthome-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1759800001_zcheck_last_home.js'), `migrate(app => {
      const f = app.findCollectionByNameOrId('legs').fields.getByName('last_home_at');
      if (!f || f.type() !== 'date') throw new Error('legs.last_home_at');
      if (f.required) throw new Error('legs.last_home_at is required');
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    const up = run('up');
    expect(up).toContain('1759800000_last_home');
    expect(up).toContain('1759800001_zcheck_last_home');
    const down = run('down', await through(migrations, '1759800000'));
    expect(down).toContain('Reverted 1759800000_last_home');
    expect(down).not.toContain('Reverted 1759700000');
    await writeFile(join(migrations, '1759799999_zcheck_last_home_down.js'), `migrate(app => {
      if (app.findCollectionByNameOrId('legs').fields.getByName('last_home_at')) throw new Error('last_home_at kept');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759799999_zcheck_last_home_down');
    expect(again).toContain('1759800000_last_home');
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);

it('closing snapshots add a server-written collection readable by riders, and roll back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-closing-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1759900001_zcheck_closing.js'), `migrate(app => {
      const c = app.findCollectionByNameOrId('closing_snapshots');
      const rule = '@request.auth.collectionName = "users" && @request.auth.role != "put_off"';
      if (String(c.listRule) !== rule || String(c.viewRule) !== rule) throw new Error('read rules ' + c.listRule + ' / ' + c.viewRule);
      if (c.createRule !== null || c.updateRule !== null || c.deleteRule !== null) throw new Error('write rule open');
      const rel = c.fields.getByName('itinerary');
      if (!rel.required || !rel.cascadeDelete) throw new Error('itinerary relation');
      const images = c.fields.getByName('images');
      if (!images.protected || images.maxSelect !== 200 || images.maxSize !== 5242880) throw new Error('images field');
      for (const f of ['event_date', 'run_id', 'closed_at', 'slides', 'sealed_late']) if (!c.fields.getByName(f)) throw new Error('closing_snapshots.' + f);
      if (!c.indexes.some((i) => i.includes('UNIQUE') && i.includes('(itinerary, event_date, run_id)'))) throw new Error('unique index');
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    const up = run('up');
    expect(up).toContain('1759900000_closing_snapshots');
    expect(up).toContain('1759900001_zcheck_closing');
    const down = run('down', await through(migrations, '1759900000'));
    expect(down).toContain('Reverted 1759900000_closing_snapshots');
    expect(down).not.toContain('Reverted 1759800000');
    await writeFile(join(migrations, '1759899999_zcheck_closing_down.js'), `migrate(app => {
      let found = true; try { app.findCollectionByNameOrId('closing_snapshots') } catch (_) { found = false }
      if (found) throw new Error('closing_snapshots kept');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759899999_zcheck_closing_down');
    expect(again).toContain('1759900000_closing_snapshots');
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);

it('batch turns on transactional batch requests and rolls back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-batch-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1760000001_zcheck_batch.js'), `migrate(app => {
      const b = app.settings().batch;
      if (!b.enabled || b.maxRequests !== 50 || b.timeout !== 10) throw new Error('batch ' + JSON.stringify(b));
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1760000001_zcheck_batch');
    const down = run('down', await through(migrations, '1760000000'));
    expect(down).toContain('Reverted 1760000000_batch');
    expect(down).not.toContain('Reverted 1759900000');
    // Unapplied and older than batch, so the next `up` runs it first, on the rolled-back settings.
    await writeFile(join(migrations, '1759999999_zcheck_batch_down.js'), `migrate(app => {
      if (app.settings().batch.enabled) throw new Error('batch still on');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1759999999_zcheck_batch_down');
    expect(again).toContain('1760000000_batch');
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);

it('audit follow-up lengthens file tokens, raises the batch limit, widens uploads and rolls back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chugalug-followup-'));
  try {
    const migrations = join(dir, 'migrations'), hooks = join(dir, 'hooks');
    await mkdir(migrations); await mkdir(hooks);
    for (const name of await readdir('../pocketbase/pb_migrations')) await copyFile(`../pocketbase/pb_migrations/${name}`, join(migrations, name));
    await writeFile(join(migrations, '1760400001_zcheck_followup.js'), `migrate(app => {
      const b = app.settings().batch;
      if (b.maxRequests !== 200 || b.timeout !== 30) throw new Error('batch ' + JSON.stringify(b));
      if (app.findCollectionByNameOrId('users').fileToken.duration !== 3600) throw new Error('file token');
      for (const name of ['media', 'comments']) {
        if (!app.findCollectionByNameOrId(name).fields.getByName('file').mimeTypes.includes('video/3gpp')) throw new Error(name);
      }
    }, app => {})`);
    const run = (...args: string[]) => execFileSync(resolve('../pocketbase/pocketbase'), ['migrate', ...args, '--dir', join(dir, 'data'),
      '--migrationsDir', migrations, '--hooksDir', hooks], { encoding: 'utf8', timeout: 15000, input: 'y\n', stdio: 'pipe', env: { ...process.env, CONDUCTOR_EMAIL: 'conductor@test.invalid' } });
    expect(run('up')).toContain('1760400001_zcheck_followup');
    const down = run('down', await through(migrations, '1760400000'));
    expect(down).toContain('Reverted 1760400000_audit_followup');
    await writeFile(join(migrations, '1760399999_zcheck_followup_down.js'), `migrate(app => {
      const b = app.settings().batch;
      if (b.maxRequests !== 50 || b.timeout !== 10) throw new Error('batch ' + JSON.stringify(b));
      if (app.findCollectionByNameOrId('users').fileToken.duration === 3600) throw new Error('file token');
      if (app.findCollectionByNameOrId('comments').fields.getByName('file').mimeTypes.includes('video/3gpp')) throw new Error('mime');
    }, app => {})`);
    const again = run('up');
    expect(again).toContain('1760399999_zcheck_followup_down');
    expect(again).toContain('1760400000_audit_followup');
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 60000);
