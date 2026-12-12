# Chug-a-Lug security and correctness audit

**December 12, 2026** · Snapshot `1c0088fb32f1c3622f0e4233836603c370feb640` · Branch `audit/repo-review`

*Revised the same day after an independent check of every finding against the source. The ratings, impacts and Where lists below include those corrections. [Verification of this report](#verification-of-this-report) lists what changed.*

## Remediation on the audit branch

The findings, counts, dependency inventory and test failures below describe the **original snapshot**.
This section tracks the changes in the worktree. Deployment and live verification remain separate.

| Area | Changes |
| --- | --- |
| O1 | Development uses loopback PocketBase on 18089, separate credentials and data under `~/.chug-a-lug-dev`, and no automatic Closing Time watcher. |
| P1–P2, L4 | Save holds the itinerary queue, validates the edit and publishes a single PocketBase batch. A revision check inside that transaction rejects a stale tab. Repeating the same edit against its original revision recovers a lost reply. Unchanged stops use no batch slots. Recompute publishes complete leg sets and Live checks consistency before updating the mirror. |
| P3–P5 | Draft inserts renumber all stops. Planning, Live and Closing Time agree on tied orders. Venue reads belong to the selected station. A pending addition applies to the latest staged plan and holds Save until it finishes. |
| L1–L3, L5 | Timetable downloads are validated before replacing the cache. Failed lookups show an interruption and the saved departure when available. Transient settings failures preserve the route selection. Chicago service minutes follow local time through DST changes. |
| A1–A4 | Tabs reconcile cookie changes and reject stale refreshes. Profile writes and Bulletin acknowledgements stay with their initiating session. Signup tolerates blocked storage. The unread badge ignores late responses after cleanup. |
| S1–S4 | A migration protects originals and thumbnails for crew, comments, stop photos and venue photos. The signed-in layout renews file tokens. PocketBase is pinned to 0.40.6. Backup manifests report the running version when available. New staging imports retire copied invitations and clear pending signups. Compose passes each service an explicit set of variables. |
| S5 | The web stack uses SvelteKit 3.5.2, adapter-node 6.0.7, Vite 8.4.2, Vitest 5.1.2 and the SvelteKit PWA plugin 2.0.6. The `protobufjs-cli` dependency has a scoped `glob` override. Recheck it when updating the GTFS bindings. |
| O2–O5 | Staging requires successful health responses, stops before rollback and preserves local usage counts. Budget writes are atomic and corrupt counters suspend paid calls. Manual and automatic text searches share a monthly limit of 1,000 per stack. Rehearsal uses the data-home recording directory. The operator guide covers role transfer and credential rotation. |

**Route replacement.** The separate replacement issue recorded in `DEBTS.md` also has a fix. When the crew’s current stop is removed, preview and Save use the first new stop between its surviving neighbors. With no replacement they use the next surviving stop, or the final stop if none survives ahead.

**Rollout.** Use Node 22.18 or newer in the 22.x line. Deploy the PocketBase migrations and web build together. Reload open tabs. Old direct file links will require a fresh signed-in session. Reissue staging invitations after the first upgrade. Back up first and rehearse on disposable data. A complete Save, including old and new legs, runs as one PocketBase batch. The follow-up raises the batch limit from 50 to 200 operations, so a Save fails as a unit only at roughly 65 stops. Keep provider-side quotas across stacks because the local Google counters are separate.

### Follow-up review

A second review of the remediation, by Claude and Codex, found gaps that the original fixes left open. Each fix below has its own test.

| Finding | Follow-up change |
| --- | --- |
| P2 | The route editor reads past the service worker's record cache, and checks that its stops and legs belong to the revision it loaded. A stop write outside Save on a locked route now advances that revision. |
| P1, L4 | The batch limit rises to 200 operations, so Save and recompute no longer fail near 23 stops. |
| L4 | Direct stop or schedule edits on a locked route mark its legs pending. Live keeps the last complete route, the editor waits for a consistent read and Closing Time defers sealing until the matching recompute commits. Older routes without a return leg remain readable. |
| A1, A2 | Saving a record for the current token defers to the shared cookie, so the SDK's automatic save after a profile update cannot restore a signed-out session. Pages remount and an unsent Bulletin is dropped when the signed-in account changes, and a comment upload stays with the account that started it. |
| S1 | The photo viewer stores file identities and builds each URL from the current token. Galleries are keyed by file name. File tokens last one hour. Download Original follows renewals while the displayed photo or video keeps its URL until loading fails. Closing Time mints a token for each picture it copies. Crew chat and planner comments also accept 3GPP video. Tab proofs stay images. |
| L1 | Before replacing the cache, the timetable must include BNSF service between distinct stations on at least one real date after cancellations. BNSF stop times and station references must be usable. |
| L2 | Train lookups bypass the service worker cache. When there is no train left to catch, the Departure Board says so instead of “No train left today” or a perpetual lookup. |
| P4, P5 | Search results show only while they match the query in the box. If the station list cannot be loaded, the new stop waits for a retry, no other stop can be added, and Save stays disabled. The stop is no longer appended after the return stops. |
| Save retry | A retry recognises an already-published edit before checking the simulation clock. If the Bulletin wording changed, the editor says it went out as first written. |
| O1, O3, O4 | `npm run preview` has the same local-only guard as `npm run dev` and uses its port, where the local PocketBase sends recomputes. A staging rollback keeps the Places calls made by the failed run, including on a first refresh. Capture, indexing and rehearsal read the data home from the checkout's `.env` in the same way. |

Verification on the follow-up included 1,285 passing unit tests and zero Svelte errors or warnings.
All 256 browser tests then present and 5 clock tests passed. After the final batch and snapshot changes,
all 6 focused browser tests passed, including a new editor recovery case. All 12 simulation tests
and 4 production offline tests passed. The offline test holds the browser's view at a pending revision
before disconnecting and reloading. PocketBase passed 242 normal, 9 simulation and 3 clock checks.
All 25 Python tests and 19 Compose checks passed.

### Verification after fixes

Checks ran in this worktree with Node 22.23.2, local Chromium, disposable PocketBase 0.40.6, fixture feeds and temporary storage. The browser tests cover invalid walking times, rollback on a late Bulletin failure, a lost Save response, stale edits across tabs, session changes during refresh, and blocked signup storage.

| Check | Result |
| --- | --- |
| Unit tests and Svelte diagnostics | 1,261 tests passed across 120 files. Svelte reported zero errors and zero warnings. |
| Browser tests | The full run passed all 247 tests then present. After follow-up changes, all 81 focused browser tests (including three new cases) and all 5 clock tests passed. |
| Rehearsal and offline builds | 12 simulation tests and 4 production offline tests passed, including the guide, offline route and service worker updates across three deployments. |
| PocketBase hooks and migrations | 235 tests passed in normal mode, 9 in simulation and 3 in clock mode. The normal pass skips mode-specific tests. |
| Operations | 22 Python tests and 19 Compose checks passed. The staging and backup exercises used disposable data. |
| Dependencies | `npm audit` and `npm audit --omit=dev` each reported zero known vulnerabilities on December 12, 2026. |

SvelteKit emits deprecation notices for aliases and older navigation calls. The PWA plugin adds a glob for prerendered HTML, which is empty for this single-page app. The build allows that warning and the offline tests exercise the generated worker. No production or staging service, paid API, physical phone or live train feed was used for verification.

## Original decision summary

**Separate development from production first.** The documented `just web` command points both the dev browser and the dev server at production, with the admin credentials in `.env` (O1). **Then fix the route-save path before relying on it during the crawl.** A failed edit can leave a half-applied route live. A draft ordering bug can prevent the night from sealing. A second tab can silently roll back a train change. The most important privacy issue is that links to private crew uploads can keep working outside the app.

| When | Work to prioritize | Findings |
| --- | --- | --- |
| Before the next deployment | Isolate development from production, patch PocketBase, require authorization for private files, make logout consistent across tabs | O1, S2, S1, A1 |
| Before editing the event route | Make Save atomic, detect stale editors and normalize stop order. Address the known replacement gap in DEBTS.md | P1–P3 |
| Before the final rehearsal | Preserve good timetables, distinguish failed train lookups from end of service, keep the selected route and protect the offline copy | L1–L4 |
| Before another staging refresh | Retire copied signup state, stop before rollback, preserve usage counts and verify health | S3, O2–O3 |

**24 findings** across five areas, with 5 high, 10 medium and 9 low priorities. These counts exclude the three existing debts and the test-suite observations. Dependency alerts are grouped by risk.

Priorities reflect impact on a private family app with one operator and a time-sensitive event. **High** means a material risk to privacy, data integrity or the day’s operation. **Medium** covers a narrower failure or a control that needs strengthening. **Low** covers limited edge cases or documentation. Package scanner ratings are listed separately.

### What was checked

A repository-wide review covered the SvelteKit client and API, PocketBase hooks and schema, GTFS planning and cache paths, offline state, account lifecycle, simulation, deployment, backups, and tests. Three independent reviewers covered planning, browser state and operations. The lead reviewed the evidence, checked dependency advisories and ran the suites and targeted reproductions. Source references use paths relative to this snapshot. A shortened filename beside a full path is in the same directory.

Browser checks used local Chromium and disposable PocketBase. Fixture checks used mocked external responses, synthetic records and temporary directories. Static traces identify the behavior in code without claiming it has occurred in production. The audit did not contact production or staging, read their databases or logs, send real mail, call paid APIs or inspect deployed settings. No physical phone or live train-feed acceptance test was performed. This review did not change application behavior.

### Verification

| Repository check | Result |
| --- | --- |
| `npm test` | 1,241 passed across 118 files. The first sandboxed run was blocked from binding loopback. The full rerun passed. |
| `npm run check` | 0 errors, 0 warnings |
| `npm run test:e2e` | 240 passed. See the background errors under regression coverage. |
| `npm run test:clock` | 5 passed |
| `bash scripts/test-hooks.sh` | 234 normal, 9 simulation and 3 clock tests passed. The 9 simulation cases skipped in normal mode ran in their own pass. |
| Python unittest discovery in `scripts/` | 13 passed |
| `bash scripts/check-compose.sh` | 16 checks passed with throwaway configuration |
| `npm run test:sim` | 12 passed |
| `npm run test:sim:offline` | **1 passed, 3 failed** in the original run. See the follow-up below. |

Tests ran on Node 22.23.2 and PocketBase 0.40.4. Six additional browser scenarios and seven unit scenarios reproduced the behaviors described below. Mocked Python checks also confirmed the staging issues, verified five backup-directory guards, and showed that seven snapshots survived a subsequent corrupt backup. These audit checks were temporary and separate from the repository suite. Their assertions described the observed bugs so a passing reproduction confirms the defect. The report gives each scenario and the behavior to require after remediation.

No tracked symlinks, runtime directories, private environment files or secret directories were found at the checked paths. A limited pattern scan for common key formats returned no matching files. This does not cover arbitrary secrets, Git history or deployed environments. The repository hook path is configured. The security review was defensive and did not test public infrastructure.

### Offline-build failures and follow-up

The extra production-build simulation suite failed three of four checks. The standard browser suite does not register the production service worker. I used the same pair of locally built bundles to investigate. The original tests and the application were left unchanged.

| Scenario | Evidence and recommendation |
| --- | --- |
| Guide | `web/tests/sim/guide.spec.ts:22–24` expects 11 screenshots. The current manifest has 14. An audit copy that used the current count decoded all 14 offline. Compare the manifest with the available assets and keep the decode check. |
| Offline startup | `web/tests/sim/offline.spec.ts:6,18–19,24` checks text for synchronization. Online, the component displays a time and puts synchronization in `data-status`. With no sample it omits the time element entirely (`web/src/lib/components/SimulationStatus.svelte:11–20`). A temporary check using the current markup verified that the saved route opened offline, no fabricated clock or train banner appeared, reconnection worked and the excluded APIs stayed out of the cache. The explicit clock-unavailable notice promised in `docs/OPERATIONS.md:415–418` is still missing from the header. Restore an accessible notice and update both assertions. |
| Version switch | The first waiting-worker test passed. The three-deploy test timed out on the second handoff after a held chat send (`web/tests/sim/update.spec.ts:117–124`). The first trace showed the Crew navigation begin about three seconds after the click, with no completed navigation by the five-second assertion. The watcher allows three seconds for activation (`web/src/lib/update.ts:168–178`). The unchanged three-deploy test passed on retry. Treat this as a timing-sensitive test failure with an unresolved cause. No lost message was established. Track worker activation and navigation completion separately and verify each held message after switching. |

### Verification of this report

Four read-only reviewers checked every finding against the source at this snapshot, which is unchanged at `0b1725b`. The lead checked the key claims again directly. The reviewers read code, ran pure-logic scratch scripts (L5's daylight-saving values, P3's order sequence and O1's environment precedence) and reran `npm audit`, which returned the same 22 and 4 entries. They ran no servers or suites, so the browser reproductions and run timings above were not repeated. Every finding describes real behavior and every citation matches the code, apart from small line offsets now corrected.

| Correction | Findings |
| --- | --- |
| Lowered from High to Medium | P2 (one Conductor), S1 (needs a leaked full URL) |
| Lowered from Medium to Low | P5, S4, A2, O2, O3 |
| Impact restated | P1 (a half-applied route rather than lost history), L3 (watcher harm), S3 (staging holds production data) |
| Wider than first stated | O1 (always under `just web`), S2 (last GitHub release), A4 (every off-day cold open) |
| Evidence, trigger or mitigation added | P1, P3, P4, P5, L1, L2, L3, L4, S1, A1, O4 |

## Route editing and data integrity

### P1 · High · A failed Save can leave a half-applied route live

**Browser and fixture checks.** On a locked route with three stops, remove the middle venue and add a distant search result at the final station. A synthetic search result produced a 135-minute walk. PocketBase rejected the create with HTTP 400, the Save request returned HTTP 500 and the persisted route contained only the two surviving stops. The server accepts finite walking minutes, but PocketBase limits them to 120. A name search biases the location without enforcing a maximum distance. The server has already issued deletes and updates when the create fails. Identical retries cannot repair a permanently invalid row.

**Impact.** The stop that disappears is the one the Conductor chose to remove. Its drinks and linked proof photos cascade through the schema and delete hook on a successful Save as well. What the failure adds is a half-applied route. The stop hooks recompute legs after each delete and update (`pocketbase/pb_hooks/planning.pb.js:132–145`), so the crew sees the partial route with no Bulletin while the UI reports failure. The browser test checked the lost stop and used no real photos.

**Likeliest trigger.** P4 produces exactly this input. A Union Station venue saved under La Grange is about 20 km away, roughly 250 walking minutes. `readStops` also skips the schema's other limits: name up to 120 characters, station name 80, address 200, phone 40, website 300, dwell up to 600 minutes, and integer-only fields.

**Where.** `web/src/routes/(app)/plan/[id]/add/+page.svelte:89–96`, `web/src/lib/geo.ts:11–14`, `web/src/lib/server/places/google.ts:37–46`, `web/src/lib/server/plan.ts:29–45`, `web/src/routes/api/plan/commit/+server.ts:170–205`, `pocketbase/pb_migrations/1758400000_planning.js:56–57`, `1758700000_live.js:56`, `pocketbase/pb_hooks/live.pb.js:102–119`.

**Fix and acceptance check.** Validate all persisted fields against the schema before the first write. Publish the route in a PocketBase transaction with a recoverable, idempotent commit identity. Keep the shared planner and clock ordering rules. Reject a 121-minute walk and an overlong address without changing any title, stop, drink, proof, leg or Bulletin. Inject a late write failure to verify rollback beyond input validation.

### P2 · Medium · A stale editor can silently revert another tab’s train

**Browser check.** Two Conductor tabs opened the same locked plan with a 135-minute station stay. The first saved a 15-minute stay. The second changed only the title, then saved. The stored stay went back to 135 minutes. A reader of the new title can miss the changed departure. There is one Conductor (`pocketbase/pb_hooks/crew.js:78–80`), so this needs the same person with two tabs or devices, or a long-open editor.

**Where.** `web/src/routes/(app)/plan/[id]/edit/+page.svelte:118–129,354–355` preserves staged state during reload. `web/src/lib/live/staged.ts:130–134` sends every stop. `web/src/routes/api/plan/commit/+server.ts:118–129,190` compares membership and rewrites fields. The clock revision in `web/src/lib/server/sim/service.ts:69–81` covers time, not the underlying plan.

**Fix and acceptance check.** Include a saved route revision in the staged snapshot. Compare and advance it in the same transaction as P1. Reject conflicting edits with a reload path. Recognize a retry of an already committed operation so lost responses still recover. Exercise two tabs with unchanged stop IDs, including a title-only second edit.

### P3 · High · Removing then appending a draft stop can break Closing Time

**Browser and fixture checks.** Removing the first of three stops left orders 2 and 3. Appending another saved 2, 3, 3. The planner uses the last row in order, while the closing lookup uses the first maximum. A separate fixture with a tied final order produced a valid train home, yet the closing check returned no closing instant even the following day. Normalizing the order restored the correct instant. Live can end early and the reel may never seal. A middle insert also duplicates (2, 2, 3), which is harmless for Closing Time.

**Existing mitigation.** Any draft move renumbers the stops (`web/src/lib/dwell.ts:139`), and so does any locked-route Save (`web/src/lib/live/staged.ts:43,48`). Locking does not (`web/src/lib/components/ApprovalPanel.svelte:44`). Until the fix lands, moving any stop once before locking clears the duplicates.

**Where.** `web/src/lib/dwell.ts:126–132`, `web/src/lib/planActions.ts:65–79`, `web/src/routes/(app)/plan/[id]/add/+page.svelte:113–136`, `web/src/lib/metra/plan.ts:233,259–263,322–323`, `web/src/lib/live/current.ts:24–47`, `web/src/lib/live/closingTime.ts:17–20`.

**Fix and acceptance check.** Assign consecutive orders to the whole resulting sequence in the draft batch. Use one deterministic tie policy for existing rows. Verify remove → append → lock → Live → seal with a real run home, including removal of multiple earlier stops.

### P4 · Medium · A late venue list can belong to the wrong station

**Browser check.** Delay Union Station’s nearby results. Change to La Grange, wait for its results, then release Union’s response. Union venues appear beneath the La Grange heading. Selecting one uses the current station with the old venue coordinates. On a locked route that walk can exceed 120 minutes and trigger P1.

**Where and fix.** `web/src/routes/(app)/plan/[id]/add/+page.svelte:68–96,184–201`. Invalidate both search and nearby requests whenever the station changes. Apply an answer only to the selection and query that initiated it. Reverse response order in a browser test and check the saved station and walk.

### P5 · Low · A pending staged addition can discard newer edits

**Static trace.** The editor consumes the parked venue and captures the plan before awaiting the station list. On return, it assigns a plan based on that earlier copy. Changes made during the wait can disappear, or Save can proceed without the pending venue. A failed lookup silently appends the venue at the end rather than at its insertion point. The window is one `/api/metra/stations` fetch. Switching routes during it can also write route A's plan into route B's editor, which the commit's stale check then refuses with a 409.

**Where and fix.** `web/src/routes/(app)/plan/[id]/edit/+page.svelte:296–313,326–345,428–456`. Guard the lookup by route identity, apply it to the latest plan, wait before Save, and keep failed additions available for retry. Test a delayed station list with an intervening pick and Save.

## Trains, Live and offline behavior

### L1 · Medium · A bad timetable download can survive a restart

**Fixture check.** Start with a good v1 timetable, return malformed ZIP bytes with HTTP 200 for v2, then restore valid bytes while leaving the published marker at v2. The running loader retained v1 in memory. After restart the loader failed before retrying the ZIP download. The cache was written before validation, and the matching marker sent the cold loader directly to the corrupt file. This can take planning and departure lookups offline together. Separately, `buildSchedule` (`web/src/lib/metra/gtfs.ts:62–74`) does not throw on a ZIP that opens but lacks the expected files, so a warm loader can also replace v1 with an empty schedule.

**Where.** `web/src/lib/server/metra/static.ts:51–65`, `web/src/lib/server/metra/index.ts:8–12`. The network-exception case in `web/tests/unit/static.test.ts:64–87` leaves the old file intact.

**Fix and acceptance check.** Parse and validate the schedule before publication, including its content, for example a nonzero trip count. Atomically publish a complete version, preserve the previous good version and treat an invalid matching cache as a miss. Repeat the sequence above with both a cold and a warm loader.

### L2 · High · A failed lookup looks like the last train has gone

**Browser check.** During the event with a valid saved route, the next-train service returned 503. The Departure Board displayed “No train left today. Ask the Conductor.” A failed fetch and a successful empty timetable both produce the same empty array. Separately, when the next leg changes within the same route, the old results can remain visible until the new lookup settles. Offline, Workbox's NetworkFirst rule for `/api/metra/` (`web/vite.config.ts:23–25`) keys on the full URL including `after=`, so it rarely finds a cached answer and a tunnel ends in the same message.

**Where.** `web/src/lib/live/feed.ts:8–11,22–23`, `day.svelte.ts:441–466`, `present.ts:21–23`, `web/src/lib/components/DepartureBoard.svelte:76–78`. The existing tunnel test stubs successful train responses throughout the outage (`web/tests/e2e/offline.spec.ts:20–24`).

**Fix and acceptance check.** Key results to the date and station pair. Distinguish loading, unavailable, and successful empty responses. On interruption show the saved departure with an explicit timetable label when available. Test an aborted fetch, a 503, an empty 200, and a delayed change of destination.

### L3 · Medium · A transient settings failure can switch routes

**Fixture check.** With route A selected and B locked more recently, the client and server both returned A. When just the settings read returned 503, both returned B. The client can overwrite A’s cached plan with B and the closing watcher can evaluate the wrong night. The route selected by the Conductor has not changed. The watcher harm is small: `precheck` (`web/src/lib/server/closing/seal.ts:56–74`) returns not-yet unless B's own closing time has passed, so A's seal usually slips one 30-second tick. The finding needs a second, more recently locked route. Production was not checked for one.

**Where.** `web/src/lib/live/route.ts:9–21`, `web/src/lib/server/currentRoute.ts:7–14`, `web/src/lib/live/day.svelte.ts:341–356`, `web/src/lib/server/closing/watcher.ts:25–29`. `pocketbase/pb_hooks/current.js:4–7` also swallows every error.

**Fix and acceptance check.** Only fall back on verified absence or an unusable selection, in all three resolvers, which CLAUDE.md requires to agree. Propagate transient failures to the existing mirror path and skip the watcher tick. Retain tests for genuinely archived or missing choices, and cover independent 429 and 503 responses.

### L4 · Medium · Recomputing legs can replace a good offline plan with a partial one

**Fixture plus static trace.** With a two-stop plan and no legs, the position helper reported the crawl over one minute after start. Recompute deletes old legs individually, then creates replacements individually. Its queue serializes recomputations but readers fetch stops and legs independently. The client saves any successful pair of reads, even during an incomplete rewrite. A later refresh can correct this, unless the phone has lost signal. The timing of a real interruption was not measured. If a create fails partway through, the partial leg set also stays in the database until the next recompute.

**Where.** `web/src/lib/server/recompute.ts:57–71`, `web/src/lib/live/day.svelte.ts:299–310,341–347,500–507`, `web/src/lib/offline.ts:64–78`, `web/src/lib/live/current.ts:44–47,57–66,88–100`.

**Fix and acceptance check.** Publish a complete route revision atomically. Keep the last consistent local revision until the new one is complete. Pause leg replacement, open Live, take the browser offline and verify the earlier complete plan survives. Preserve valid legacy routes without a closing leg.

### L5 · Low · Daylight saving shifts the timetable search window

**Fixture check.** Converting Chicago noon to UTC and back to service minutes gave 660 on March 8 and 780 on November 1, 2026. December 26 returned the expected 720. Elapsed time since midnight differs from the schedule’s local clock on transition days. The fall lookup can lose its hour of delayed-train lookback.

**Where and fix.** `web/src/lib/time.ts:39–45`, `web/src/routes/api/metra/next/+server.ts:39–47`. Compute local calendar-day distance and time of day, preserving after-midnight values above 1440. Add transition-day round trips and retain the repeated-hour policy.

## Privacy and security

### S1 · Medium · Crew uploads are accessible by link

**Evidence.** The file fields for chat and Tab media and for comment attachments omit file protection. The UI uses ordinary full-size and thumbnail URLs. In contrast, the sealed reel explicitly protects its copies. [PocketBase’s file model](https://pocketbase.io/docs/files-handling/#protected-files) allows anyone who knows an unprotected file’s full URL to read it. Random filenames reduce guessability. A forwarded or retained link can outlive crew membership. This is a configuration finding. There is no evidence here that anyone outside the crew saw a file.

**Where.** `pocketbase/pb_migrations/1758700000_live.js:65–80`, `1758860001_comment_media.js:5–8`, `1759900000_closing_snapshots.js:23`, `web/src/lib/components/CrewChat.svelte:40,128`, `Comments.svelte:66,92`, `FreightStrip.svelte:9–11`, `StopSheet.svelte:27–28`. Stop photos (`1758400000_planning.js:78`) and Google place photos (`1758500000_places.js:35`) are unprotected as well. The server already passes a file token in `web/src/lib/server/closing/seal.ts:164–171`.

**Fix and acceptance check.** Add a forward migration for existing private file fields. Use short-lived tokens for originals and thumbnails, renewing them for long-open galleries. Include `stop_photos.file` and `places.photos` in the policy decision. Verify authorized viewing, signed-out denial with a known synthetic URL, revocation, thumbnail refresh, and the reel. Add allowed media types to the live upload field as already done for comments.

### S2 · High · The PocketBase pin predates recommended security updates

**Evidence.** Both the image build and developer download pin 0.40.4, also the version used in this audit. [PocketBase 0.40.5](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.5) recommends upgrading for Go HTTP security fixes that include a possible denial of service. [0.40.6](https://github.com/pocketbase/pocketbase/releases/tag/v0.40.6) adds a thumbnail pixel cap and another Go security update. The app generates thumbnails from uploads. This is an update priority based on vendor guidance. The running image and its exposure were outside the audit. The 0.40.6 notes also say it is likely the last release published on GitHub, with later updates coming from another host. `pocketbase/Dockerfile` and `scripts/pb-download.sh` download binaries and checksums from GitHub releases, so an upgrade past 0.40.6 needs a new source and verification step.

**Where.** `pocketbase/Dockerfile:2–12`, `scripts/pb-download.sh:3`, `scripts/backup.py:81`.

**Fix and acceptance check.** Test a supported patched release covering both sets of fixes, at least 0.40.6, in a disposable environment. Keep download verification. Synchronize the pins and record the actual backup source version. Run migrations from both a fresh database and synthetic old schema, check auth, thumbnails, backups and restoration before rollout.

### S3 · Medium · A staging refresh copies outstanding invitations

**Evidence.** Restoration extracts the whole database. The staging clock initialization rotates PocketBase token secrets, but invitation and signup records use separate stored hashes. The same signup handlers and mail service are present in staging. A link active at snapshot time can remain active there even after production revokes it. This matters when staging is reachable and the invitation has remaining seats. It does not issue production sessions, but a staging account can read the full copy of production data: chat, photos, people and email addresses. SMTP is configured on staging (`compose.staging.yml:25–30`, `pocketbase/pb_hooks/config.pb.js:14–19`), so verification codes are delivered.

**Where.** `scripts/staging_from_prod.py:38–50`, `pocketbase/pb_hooks/stagingClock.js:10–25`, `links.js:9–19`, `join.js:51–62,149–163`, `join.pb.js:3–6`, `compose.staging.yml:21–31`, `docs/OPERATIONS.md:476–485`.

**Fix and acceptance check.** On a new import, retire copied invitations and clear signup state before staging serves requests, or disable signup on staging. Test that a copied active invitation is unusable and that ordinary staging restarts preserve intentionally issued staging state.

### S4 · Low · Production services receive the entire environment file

**Evidence.** Both production app containers import the whole root environment file, including values intended for the tunnel or staging if configured as documented. This increases the impact of a single service failure or accidental environment dump. The staging configuration already demonstrates a narrower pattern. No secret values were inspected for this finding. This is defense in depth on a single host.

**Where.** `compose.yml:7,34`, `compose.staging.yml:8–13,20–31,54–67`, `scripts/check-compose.sh:5–22`.

**Fix and acceptance check.** List required variables for each service explicitly. Keep the tunnel token with cloudflared and staging credentials out of production services. Extend the existing Compose checks with sentinel values that assert absence from every unrelated service.

### S5 · Medium · Web dependency advisories need targeted updates

The full lockfile audit flagged **22 package entries** (1 critical, 4 high, 15 moderate, 2 low). The production dependency query flagged **4 entries** (1 high and 3 moderate). These counts include transitive effects and overlap. They do not measure reachable application defects.

| Group | Assessment and next check |
| --- | --- |
| SvelteKit server build | `@sveltejs/adapter-node` 5.5.7 has a [server crash advisory](https://github.com/advisories/GHSA-rqw3-x7hx-mm3p) fixed in 5.5.8 on that line. Update the adapter and compatible Kit release, then build and run the offline tests. The generated server ships even though both build packages are development dependencies (`web/Dockerfile:10–21`). |
| SvelteKit 2.70.3 | The app does not enable [server router resolution](https://github.com/advisories/GHSA-rqp5-r3wg-vg35) or [experimental remote functions](https://github.com/advisories/GHSA-3r8g-jcqq-3p5j) in `web/svelte.config.js:5–7`. Those advisories have specific prerequisites. Review remaining Kit advisories against a compatible upgrade. |
| Critical package | `cross-spawn` 7.0.6 comes through Workbox → glob → foreground-child. The [critical advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) concerns Windows batch spawning. The server image uses Linux. Update the build chain, including Vite 8.3.0, without treating this as a critical Linux production incident. |
| Production dependency tree | `gtfs-realtime-bindings` → `protobufjs-cli` brings in glob and JSDoc → `markdown-it` 14.3.2. The latter has [high-severity parsing issues](https://github.com/advisories/GHSA-gfr2-rv44-r23c) fixed in 14.3.3. The application uses the GTFS decoder in `web/src/lib/server/metra/realtime.ts:4–6`. I found no app path rendering crew Markdown with JSDoc. Update the transitive packages and rerun decoder tests. |

The direct-dependency check found 16 packages behind the registry’s latest releases. Thirteen had a newer version inside the declared range. Candidates include Kit 2.70.4, adapter-node 5.5.8, Vite 8.4.2, Vitest 5.1.2 and PocketBase JS 0.28.2. Test these as a compatible set. Some advisories have fixes only on another major line.

The remaining full-tree entries include test, mail, build and serialization tooling. Run both audits again after updating. Avoid blindly accepting npm’s suggested GTFS downgrade to 0.0.6. Exact flagged packages and advisory links are in the appendix.

## Account changes and browser state

### A1 · Medium · A second tab can restore a signed-out session

**Browser check.** In a shared browser context, delay the second tab’s session check. Log out of the first tab and confirm its cookie is gone. Complete the delayed check, then reopen the first tab. The saved identity returns. The cookie store reads shared cookies at initialization, but later responses compare only the token in that tab’s memory. This is particularly relevant on shared devices. Any other `authStore.save` in the stale tab, such as a rename (`web/src/routes/(app)/account/+page.svelte:9`), also re-persists the session without any delay. Logout is client-only, so the token stays valid on the server until it expires.

**Where.** `web/src/lib/pb.ts:13–35,109–135`, `web/src/routes/(app)/+layout.svelte:34–42`. The existing test at `web/tests/unit/refreshSession.test.ts:71–89` changes one in-memory store.

**Fix and acceptance check.** Propagate session changes across tabs, recheck the current shared session before persisting a pending result and reconcile on page restore. Cover both logout and a switch to a second user, with and without a delayed response. Neither tab should restore the previous identity.

### A2 · Low · Live acknowledgements and late profile edits can follow the wrong user

**Static trace.** The Live singleton scopes activity to route and day. Teardown stops timers but retains acknowledgement lists and pending actions. On a same-document switch to another account, an earlier “Got it” can suppress that person’s Bulletin while reload is pending or fails. Independently, two rename controls pair a completed update’s old profile with whichever token is current at return time. This can show the wrong identity or controls. Server authorization still uses the token. Both need a same-document account switch during an in-flight request or a failed read, so the effect is on screen and temporary.

**Where.** `web/src/lib/live/day.svelte.ts:232–249,268–280,365–379,541–549`, `web/src/routes/(app)/+layout.svelte:19–32`, `web/src/routes/(app)/account/+page.svelte:9`, `web/src/lib/components/PersonWindow.svelte:48–51`.

**Fix and acceptance check.** Clear account-specific state on logout and bind outstanding writes to the initiating session. Load B after A acknowledged a Bulletin and leave B’s read pending. Complete a delayed rename for A and verify B still sees B’s name and pending Bulletin.

### A3 · Low · Blocked browser storage can strand a signup

**Static trace.** The join page evaluates the browser’s storage getter before its helper can catch errors, including before it processes and removes the invite fragment. A browser that throws when reading the getter can stop the page in its initial state.

**Where and fix.** `web/src/routes/join/+page.svelte:25–28,41–43,102–106`, `web/src/lib/signup.ts:11–21`. Reuse `safeSession` in `web/src/lib/landing.ts:42–47`, keep an in-memory fallback, and test a throwing getter as well as throwing methods.

### A4 · Low · An unread alert can return on an off-day

**Static trace.** The top-level alert poll clears its timer and badge when the route turns out to be for another day. A preceding fetch can still assign its result after that cleanup. No new off-day poll is scheduled to correct the dot. `offDay` starts false because no route is known at mount, so the first fetch begins before the route resolves. Every cold open on an off-day where alerts answer after the route hits this race.

**Where and fix.** `web/src/routes/+layout.svelte:28–42`. Discard stale results on cleanup. Resolve an in-flight alert after discovering the off-day and assert the badge stays clear.

## Operations and recovery

### O1 · High · The documented development setup can connect to production

**Static trace.** The development database defaults to separate storage but binds the same host port 8090 as production. If production occupies that port, local PocketBase cannot start there. The documented web command can still reach production, and the environment file can supply working admin credentials. The web watcher asks to seal an eligible route every 30 seconds even without a browser edit. There is no claim this has occurred.

**Stronger than the port conflict.** `justfile:1` sets `dotenv-load`, so `just web` exports the root `.env`, including the production `PUBLIC_PB_URL`, into the process environment. Vite lets the process environment override every `.env` file, `.env.local` included (`web/node_modules/vite/dist/node/chunks/node.js:5730`). The override described in `docs/OPERATIONS.md:32–34` therefore never applies under `just web`. The browser and the server both point at production whatever holds port 8090. The watcher starts on the first page request and then ticks every 30 seconds.

**Where.** `justfile:1,10–14`, `.env.example:3–8`, `scripts/pb-dev.sh:13–15`, `compose.yml:26`, `docs/OPERATIONS.md:26–35`, `web/src/lib/server/env.ts:10–12`, `web/src/lib/pb.ts:39`, `web/src/hooks.server.ts:8–9`, `web/src/lib/server/closing/watcher.ts:25–29`.

**Fix and acceptance check.** Stop `just web` from exporting production values. Give development its own port, data root, credentials and internal secret. Set both PocketBase URLs explicitly and refuse live and staging destinations before startup. Disable automatic sealing in development unless explicitly enabled. Test configuration resolution with production-like sentinel values, without connecting to any real stack.

### O2 · Low · Staging can accept a broken refresh or roll it back in the wrong order

**Fixture check.** A mocked 404 for each health endpoint was accepted as healthy. A failed refresh with mocked Compose calls showed the old files already restored when the second stop was requested. A partially running container could still be using the new files when they are removed. A false success also discards the previous directories, although a separate backup may still exist. Each staging data folder is bind-mounted separately (`compose.staging.yml:39,69–71`), so a running container keeps the old, removed folder and does not touch the restored one. The wrong order is mostly cosmetic. The accepted 404 is the material part.

**Where.** `scripts/staging_from_prod.py:57–85,103–119`. Tests in `scripts/test_staging_from_prod.py:100–134` check final contents and call order separately.

**Fix and acceptance check.** Require expected success responses, stop both services before changing any mounted files on rollback, preserve both copies if stopping fails, and verify health again after restoring. Record directory contents at each mocked Compose call. Cover both 404 and partial startup.

### O3 · Low · The Places budget can lose usage and skips text searches

**Fixture and static checks.** Staging replaces its counters with the snapshot’s when it swaps `places/`. A synthetic count of 90 became 4. A truncated counter file was read as a new month and allowed another call after exhausting a one-call limit. Text search from the picker and automatic venue matching use no local counter. Production and staging share a key. External console quotas may cap usage independently and were not inspected. No actual charge is inferred. A truncated counter needs a crash during the non-atomic write (`cache.ts:10`).

**Where.** `scripts/staging_from_prod.py:14,44–50,71–76`, `compose.staging.yml:62`, `web/src/lib/server/places/budget.ts:5,20–28`, `cache.ts:4–10`, `attach.ts:143`, `web/src/routes/api/places/search/+server.ts:18`.

**Fix and acceptance check.** Preserve counters outside the refreshed directories. Store them transactionally or atomically replace validated files. Distinguish first use from corrupt state, suspend paid calls on corruption, and bound both search paths. Cover a second staging refresh, a truncated file, month rollover and simultaneous calls.

### O4 · Medium · The rehearsal launcher looks in the old recording location

**Static trace.** Capture and indexing use the external data home. Named sources in the launcher still resolve inside checkout-relative `data/recordings`. The fixture path is separate, so a green simulation suite can miss a failure with a real recording. The existing test explicitly creates the obsolete directory. The launcher's usage text still says "an ID under data/recordings" (`web/src/lib/labels.ts:509`).

**Where.** `web/scripts/record.mjs:32`, `web/scripts/index-recording.mjs:14`, `web/scripts/sim.mjs:14,65`, `web/src/lib/server/sim/source.ts:25–28`, `web/tests/unit/simSource.test.ts:21–28`.

**Fix and acceptance check.** Pass the recording root from the shared data-home resolver. Keep test fixtures in the checkout. Exercise capture layout and replay lookup with separate temporary roots. Keep the existing path and symlink checks. Never work around this with a checkout symlink.

### O5 · Low · The operator guide gives stale recovery instructions

**Static trace.** `docs/OPERATIONS.md:165–175,378–384` refers to a retired blocking field, suggests adding another persistent Conductor, and tells the operator to restart PocketBase for a Metra credential change. Roles replaced the old field, startup reconciles one Conductor outside rehearsal, and the web server loads the Metra token.

**Where and fix.** Align the runbook with `pocketbase/pb_migrations/1759500000_crew_roles.js:13–23`, `pocketbase/pb_hooks/crew.js:107–116`, `web/src/lib/server/env.ts:17` and `web/src/lib/server/metra/index.ts:12`. Use the Manifest for role changes, document Conductor transfer, and recreate the web service when rotating the Metra token.

## Existing debt and regression coverage

The counts in this report exclude the three documented issues in [DEBTS.md](DEBTS.md).

- **Resolve before changing the active stop on event day.** `web/src/lib/live/cohesion.ts:27–39,49–62` maps a removed current stop to a later survivor. That can classify the replacement’s outbound leg as history and allow an impossible connection. Decide how to anchor the crew after a swap and cover it in the same Save tests as P1 and P2.
- The pre-deploy parked snapshot can describe a false Hold. The documented one-hour migration window has passed.
- The old “move this stop” hint is a lower-priority copy change.

### What the existing checks do well

The access, password, join, edge, role and migration tests exercise server-side decisions with disposable identities. The code checks the Conductor on commit with a fresh session, verifies join capacity transactionally and rotates the user token key on removal. See `web/src/routes/api/plan/commit/+server.ts:61–63`, `pocketbase/pb_hooks/join.js:142–181` and `pocketbase/pb_hooks/access.js:35–38`. Compose checks pin simulation flags off in production and isolate staging ports. The backup script validates ZIP integrity and publishes a completed snapshot before pruning.

### Changes that would prevent several findings together

1. **Make a route revision the unit of publication.** The editor, commit handler, recompute queue and offline copy currently make different assumptions about when a change is complete. Keep `computeLegs` authoritative. Test rollback, idempotent retry, concurrent saves and offline reads against the same route fixture. Avoid holding a clock mutex across a hook queue wait.
2. **Give asynchronous results an owner.** The client already discards many obsolete reads. Extend that pattern to account, route, station and train-pair changes. Tests should invert response order and let a request fail after an identity switch.
3. **Separate deploy and development configuration.** Test the resolved targets and credentials with fake values. Make dependency and Compose checks repeatable. Track versions or image digests for the mutable `cloudflare/cloudflared:latest`, `node:22-alpine` and `alpine:3.22` tags with a regular update process.
4. **Watch background failures in passing suites.** The ordinary suite logged one missing leg during deletion and two rejected leg creations near route cleanup in `web/tests/e2e/twoSidedLine.spec.ts`. Each following case clears routes (`web/tests/e2e/helpers.ts:91–100`) while recompute is queued. The timing is consistent with fixture teardown. It does not establish a separate production defect. Wait for outstanding writes and flag unexpected server errors so unrelated failures remain visible.

## Appendix · npm audit inventory

Versions are from `web/package-lock.json`. “Prod” means npm included the package in the query with `--omit=dev`. A package name in the last column identifies an inherited finding. Linked IDs lead to the corresponding GitHub advisories.

| Package | Flagged version(s) | npm rating | Prod | Advisory or dependency |
| --- | --- | --- | --- | --- |
| `cross-spawn` | 7.0.6 | critical | No | [ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) |
| `@sveltejs/kit` | 2.70.3 | high | No | [pfhg-q3qv-9q6r](https://github.com/advisories/GHSA-pfhg-q3qv-9q6r), [27mw-82g8-phjj](https://github.com/advisories/GHSA-27mw-82g8-phjj), [mw6w-2fmv-pvw3](https://github.com/advisories/GHSA-mw6w-2fmv-pvw3), [3r8g-jcqq-3p5j](https://github.com/advisories/GHSA-3r8g-jcqq-3p5j), [6cf5-gc4q-fm3x](https://github.com/advisories/GHSA-6cf5-gc4q-fm3x), [rqp5-r3wg-vg35](https://github.com/advisories/GHSA-rqp5-r3wg-vg35), `cookie` |
| `markdown-it` | 14.3.2 | high | Yes | [vfgh-jcmw-g37q](https://github.com/advisories/GHSA-vfgh-jcmw-g37q), [gfr2-rv44-r23c](https://github.com/advisories/GHSA-gfr2-rv44-r23c) |
| `source-map-js` | 1.2.1 | high | No | [68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) |
| `vite` | 8.3.0 | high | No | [698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv), [r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw), [587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm), [9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw), [rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22), [vfpm-58rq-9qcg](https://github.com/advisories/GHSA-vfpm-58rq-9qcg) |
| `@sveltejs/adapter-node` | 5.5.7 | moderate | No | [rqw3-x7hx-mm3p](https://github.com/advisories/GHSA-rqw3-x7hx-mm3p) |
| `@vite-pwa/sveltekit` | 1.1.0 | moderate | No | `vite-plugin-pwa` |
| `@vitest/mocker` | 5.0.1 | moderate | No | [qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8), [xp26-3454-mjgp](https://github.com/advisories/GHSA-xp26-3454-mjgp) |
| `fast-uri` | 3.1.8 | moderate | No | [w74x-v6f9-j3xg](https://github.com/advisories/GHSA-w74x-v6f9-j3xg), [xhq7-xmqj-769h](https://github.com/advisories/GHSA-xhq7-xmqj-769h), [wjr9-j795-jxcr](https://github.com/advisories/GHSA-wjr9-j795-jxcr), [333x-w4r6-6crp](https://github.com/advisories/GHSA-333x-w4r6-6crp) |
| `glob` | 11.1.0, 8.1.0 | moderate | Yes | [3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g), `minimatch` |
| `gtfs-realtime-bindings` | 1.1.1 | moderate | Yes | `protobufjs-cli` |
| `mailparser` | 3.9.34 | moderate | No | `nodemailer` |
| `minimatch` | 10.2.6 | moderate | No | [g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) |
| `nodemailer` | 10.0.14 | moderate | No | [8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8), [m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w), [85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h) |
| `protobufjs-cli` | 1.3.3 | moderate | Yes | `glob` |
| `smtp-server` | 3.19.17 | moderate | No | `nodemailer` |
| `terser` | 5.51.2 | moderate | No | [6jpm-p5cq-9q44](https://github.com/advisories/GHSA-6jpm-p5cq-9q44) |
| `vite-plugin-pwa` | 1.3.0 | moderate | No | `workbox-build` |
| `vitest` | 5.0.1 | moderate | No | `@vitest/mocker` |
| `workbox-build` | 7.4.1 | moderate | No | `glob` |
| `cookie` | 0.6.0 | low | No | [pxg6-pf52-xh8x](https://github.com/advisories/GHSA-pxg6-pf52-xh8x) |
| `serialize-javascript` | 7.1.1 | low | No | [gfhx-hw2g-v5hg](https://github.com/advisories/GHSA-gfhx-hw2g-v5hg), [m5mm-p8h7-m29v](https://github.com/advisories/GHSA-m5mm-p8h7-m29v) |
