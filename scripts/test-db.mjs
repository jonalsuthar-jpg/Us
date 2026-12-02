#!/usr/bin/env node
/**
 * Applies supabase/migrations to an in-process Postgres (PGlite) with a
 * minimal Supabase shim (auth schema, roles, auth.uid()) and asserts the
 * security model: pairing rules, RLS isolation, private tables, receipt and
 * call state machines.
 *
 *   npm run test:db
 */
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const db = new PGlite();

const SHIM = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create schema extensions;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    raw_user_meta_data jsonb default '{}'::jsonb,
    created_at timestamptz default now(),
    last_sign_in_at timestamptz
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema public, auth, extensions to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

await db.exec(SHIM);

async function seedFounders() {
  const { rows } = await db.query(`insert into auth.users (email, raw_user_meta_data) values
    ('jonalsuthar@gmail.com', '{"display_name":"Jonal"}'), ('parulsutradhar11@gmail.com', '{"display_name":"Parul"}')
    returning id`);
  await db.query(`insert into public.couples (user_a_id, user_b_id) values ($1, $2)`, [rows[0].id, rows[1].id]);
  await db.query(`insert into public.messages (couple_id, sender_id, body) select id, user_a_id, 'before admin' from public.couples`);
}

const migrations = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const file of migrations) {
  let sql = readFileSync(join(root, 'supabase/migrations', file), 'utf8');
  // PGlite ships gen_random_uuid() in core; pgcrypto isn't needed here.
  sql = sql.replace(/create extension if not exists pgcrypto[^;]*;/i, '');
  // The founding couple already exists when the admin migration arrives.
  if (file === '20261028000000_admin.sql') await seedFounders();
  try {
    await db.exec(sql);
  } catch (e) {
    console.error(`✗ migration ${file} failed:\n  ${e.message}`);
    process.exit(1);
  }
  console.log(`✓ applied ${file}`);
}

// -- helpers ---------------------------------------------------------------

async function as(userId, fn) {
  await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub', '${userId ?? ''}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
async function rejects(promise, pattern, label) {
  try {
    await promise;
  } catch (e) {
    if (pattern && !pattern.test(e.message)) throw new Error(`${label}: wrong error "${e.message}"`);
    return;
  }
  throw new Error(`${label}: expected an error`);
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

// -- fixtures -----------------------------------------------------------------

const [alice, bob, carol, dave] = (
  await q(`insert into auth.users (email, raw_user_meta_data) values
    ('alice@example.com', '{"display_name":"Alice"}'),
    ('bob@example.com', '{}'),
    ('carol@example.com', '{"display_name":"Carol"}'),
    ('dave@example.com', '{"display_name":"Dave"}')
    returning id`)
).map((r) => r.id);

// Sign-ups now wait for approval; the fixtures are approved with everything.
await q(`update public.user_access set status = 'approved', features = (select array_agg(key) from public.features)
         where user_id = any ($1)`, [[alice, bob, carol, dave]]);

console.log('\nSecurity model');

let couple;

await test('profiles are created on signup (display name falls back to email)', async () => {
  const rows = await q(`select display_name from public.profiles where id = any ($1)`, [[alice, bob, carol, dave]]);
  assert.deepEqual(rows.map((r) => r.display_name).sort(), ['Alice', 'Carol', 'Dave', 'bob']);
});

await test('invite: create, idempotent while open, format', async () => {
  const a = await as(alice, () => one(`select * from public.create_invite()`));
  const b = await as(alice, () => one(`select * from public.create_invite()`));
  assert.match(a.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(a.code, b.code);
});

await test('invite: cannot redeem your own; garbage codes rejected', async () => {
  const { code } = await as(alice, () => one(`select code from public.invites`));
  await rejects(as(alice, () => q(`select public.redeem_invite($1)`, [code])), /invite_own/, 'own');
  await rejects(as(bob, () => q(`select public.redeem_invite('NOPE')`)), /invite_invalid/, 'short');
  await rejects(as(bob, () => q(`select public.redeem_invite('AAAA-AAAA')`)), /invite_invalid/, 'unknown');
});

await test('invite: other users cannot see or enumerate invites', async () => {
  const rows = await as(bob, () => q(`select * from public.invites`));
  assert.equal(rows.length, 0);
});

await test('pairing: partner redeems (lower-case, no dash) → couple with A = creator', async () => {
  const { code } = await as(alice, () => one(`select code from public.invites`));
  couple = await as(bob, () => one(`select * from public.redeem_invite($1)`, [code.replace('-', '').toLowerCase()]));
  assert.equal(couple.user_a_id, alice);
  assert.equal(couple.user_b_id, bob);
});

await test('pairing: an invite cannot be reused, paired users cannot pair again', async () => {
  const { code } = await one(`select code from public.invites where redeemed_by is not null`);
  await rejects(as(carol, () => q(`select public.redeem_invite($1)`, [code])), /invite_used/, 'reuse');
  await rejects(as(alice, () => q(`select public.create_invite()`)), /already_paired/, 'paired create');
  const { code: carolCode } = await as(carol, () => one(`select code from public.create_invite()`));
  await rejects(as(bob, () => q(`select public.redeem_invite($1)`, [carolCode])), /already_paired/, 'paired redeem');
});

await test('pairing: couples are immutable to clients', async () => {
  await rejects(as(alice, () => q(`delete from public.couples`)), /permission denied/, 'delete');
  await rejects(as(alice, () => q(`update public.couples set user_b_id = $1`, [carol])), /permission denied/, 'update');
  await rejects(
    as(carol, () => q(`insert into public.couples (user_a_id, user_b_id) values ($1, $2)`, [carol, dave])),
    /permission denied/,
    'insert',
  );
});

await test('profiles: visible to self + partner only; editable by self only', async () => {
  const seen = await as(alice, () => q(`select id from public.profiles`));
  assert.deepEqual(new Set(seen.map((r) => r.id)), new Set([alice, bob]));
  const outsider = await as(carol, () => q(`select id from public.profiles`));
  assert.deepEqual(outsider.map((r) => r.id), [carol]);

  const touched = await as(alice, () => q(`update public.profiles set display_name = 'Hacked' where id = $1 returning id`, [bob]));
  assert.equal(touched.length, 0);
  await as(alice, () => q(`update public.profiles set display_name = 'Al' where id = $1`, [alice]));
  await rejects(as(alice, () => q(`update public.profiles set id = gen_random_uuid() where id = $1`, [alice])), /permission denied/, 'id');
});

let msgId;
await test('messages: send as self, readable by the couple only', async () => {
  msgId = (await as(alice, () => one(
    `insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'hi bob') returning id`,
    [couple.id, alice],
  ))).id;
  assert.equal((await as(bob, () => q(`select * from public.messages`))).length, 1);
  assert.equal((await as(carol, () => q(`select * from public.messages`))).length, 0);
  assert.equal((await as(null, () => q(`select * from public.messages`))).length, 0);
});

await test('messages: cannot spoof sender, couple, status or call log entries', async () => {
  await rejects(as(alice, () => q(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'x')`, [couple.id, bob])), /row-level security/, 'spoof sender');
  await rejects(as(carol, () => q(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'x')`, [couple.id, carol])), /row-level security/, 'foreign couple');
  await rejects(as(alice, () => q(`insert into public.messages (couple_id, sender_id, body, status) values ($1, $2, 'x', 'read')`, [couple.id, alice])), /row-level security/, 'pre-read');
  await rejects(as(alice, () => q(`update public.messages set body = 'edited'`)), /permission denied/, 'edit');
  await rejects(as(alice, () => q(`delete from public.messages`)), /permission denied/, 'delete');
});

await test('receipts: only the recipient advances status, forward only', async () => {
  assert.equal((await as(alice, () => one(`select public.ack_messages('read') as n`))).n, 0, 'sender cannot ack own');
  await rejects(as(carol, () => q(`select public.ack_messages('read')`)), /not_paired/, 'unpaired');
  assert.equal((await as(bob, () => one(`select public.ack_messages('delivered', array[$1]::uuid[]) as n`, [msgId]))).n, 1);
  let m = await one(`select status, delivered_at, read_at from public.messages where id = $1`, [msgId]);
  assert.equal(m.status, 'delivered');
  assert.ok(m.delivered_at && !m.read_at);
  assert.equal((await as(bob, () => one(`select public.ack_messages('read') as n`))).n, 1);
  assert.equal((await as(bob, () => one(`select public.ack_messages('delivered') as n`))).n, 0, 'no regression');
  m = await one(`select status, read_at from public.messages where id = $1`, [msgId]);
  assert.equal(m.status, 'read');
  assert.ok(m.read_at);
});

let callId;
await test('calls: caller can only ring their partner', async () => {
  await rejects(as(alice, () => q(`insert into public.calls (couple_id, caller_id, callee_id) values ($1, $2, $3)`, [couple.id, alice, carol])), /row-level security/, 'ring stranger');
  await rejects(as(alice, () => q(`insert into public.calls (couple_id, caller_id, callee_id, status) values ($1, $2, $3, 'active')`, [couple.id, alice, bob])), /row-level security/, 'pre-active');
  callId = (await as(alice, () => one(`insert into public.calls (couple_id, caller_id, callee_id, media) values ($1, $2, $3, 'video') returning id`, [couple.id, alice, bob]))).id;
  assert.equal((await as(carol, () => q(`select * from public.calls`))).length, 0);
});

await test('calls: only callee answers; outsiders cannot touch; end logs to thread', async () => {
  await rejects(as(carol, () => q(`select public.set_call_status($1, 'ended')`, [callId])), /call_not_found/, 'outsider');
  assert.equal((await as(alice, () => one(`select (public.set_call_status($1, 'active')).status`, [callId]))).status, 'ringing');
  assert.equal((await as(bob, () => one(`select (public.set_call_status($1, 'active')).status`, [callId]))).status, 'active');
  assert.equal((await as(alice, () => one(`select (public.set_call_status($1, 'ended')).status`, [callId]))).status, 'ended');
  assert.equal((await as(bob, () => one(`select (public.set_call_status($1, 'active')).status`, [callId]))).status, 'ended', 'terminal');
  const log = await as(bob, () => q(`select kind, sender_id from public.messages where call_id = $1`, [callId]));
  assert.deepEqual(log, [{ kind: 'call', sender_id: alice }]);
});

await test('calls: cancelled/unanswered → missed, logged once', async () => {
  const id = (await as(bob, () => one(`insert into public.calls (couple_id, caller_id, callee_id, media) values ($1, $2, $3, 'audio') returning id`, [couple.id, bob, alice]))).id;
  assert.equal((await as(bob, () => one(`select (public.set_call_status($1, 'ended')).status`, [id]))).status, 'missed');
  assert.equal((await as(alice, () => one(`select (public.set_call_status($1, 'missed')).status`, [id]))).status, 'missed');
  const log = await q(`select count(*)::int as n from public.messages where call_id = $1`, [id]);
  assert.equal(log[0].n, 1);
});

await test('calls: answering is first come, one device only', async () => {
  const id = (await as(alice, () => one(`insert into public.calls (couple_id, caller_id, callee_id, media) values ($1, $2, $3, 'audio') returning id`, [couple.id, alice, bob]))).id;
  await rejects(as(alice, () => q(`select public.answer_call($1, 'x')`, [id])), /call_not_found/, 'caller answers');
  await rejects(as(carol, () => q(`select public.answer_call($1, 'x')`, [id])), /call_not_found/, 'outsider');
  const first = await as(bob, () => one(`select (public.answer_call($1, 'phone')).*`, [id]));
  assert.equal(first.status, 'active');
  assert.equal(first.answered_device, 'phone');
  assert.equal((await as(bob, () => one(`select (public.answer_call($1, 'phone')).status`, [id]))).status, 'active', 'same device again');
  await rejects(as(bob, () => q(`select public.answer_call($1, 'laptop')`, [id])), /call_already_answered/, 'second device');
  await as(bob, () => q(`select public.set_call_status($1, 'ended')`, [id]));
  await rejects(as(bob, () => q(`select public.answer_call($1, 'phone')`, [id])), /call_already_answered/, 'after it ended');
});

await test('calls: listen and watch together ring and log like any call', async () => {
  for (const media of ['listen', 'watch']) {
    const id = (await as(alice, () => one(`insert into public.calls (couple_id, caller_id, callee_id, media) values ($1, $2, $3, $4) returning id`, [couple.id, alice, bob, media]))).id;
    assert.equal((await as(bob, () => one(`select (public.set_call_status($1, 'active')).status`, [id]))).status, 'active');
    assert.equal((await as(bob, () => one(`select (public.set_call_status($1, 'ended')).status`, [id]))).status, 'ended');
    assert.equal((await as(bob, () => one(`select c.media from public.calls c where c.id = $1`, [id]))).media, media);
    assert.equal((await q(`select count(*)::int as n from public.messages where call_id = $1`, [id]))[0].n, 1);
  }
});

await test('shared phase tables: couple-scoped', async () => {
  await as(bob, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at) values ($1, $2, 'Dinner', now())`, [couple.id, bob]));
  assert.equal((await as(alice, () => q(`select * from public.calendar_events`))).length, 1);
  assert.equal((await as(carol, () => q(`select * from public.calendar_events`))).length, 0);
  await rejects(as(carol, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at) values ($1, $2, 'x', now())`, [couple.id, carol])), /row-level security/, 'foreign');
});

console.log('\nPhase 4 · Plan');

await test('calendar: create only as yourself; end cannot precede start', async () => {
  await rejects(
    as(alice, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at) values ($1, $2, 'x', now())`, [couple.id, bob])),
    /row-level security/,
    'spoof creator',
  );
  await rejects(
    as(alice, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at, ends_at) values ($1, $2, 'x', now(), now() - interval '1 hour')`, [couple.id, alice])),
    /ends_after_start/,
    'ends before start',
  );
  // Partner can edit a shared event.
  const edited = await as(alice, () => q(`update public.calendar_events set title = 'Dinner at 8' returning id`));
  assert.equal(edited.length, 1);
});

await test('decisions: weighted pick within a category, recorded, couple-scoped', async () => {
  await as(alice, () => q(
    `insert into public.decision_options (couple_id, category, label, weight) values
       ($1, 'dinner', 'Ramen', 9), ($1, 'dinner', 'Tacos', 1), ($1, 'film', 'Paddington', 1)`,
    [couple.id],
  ));
  const counts = { Ramen: 0, Tacos: 0 };
  for (let i = 0; i < 300; i++) {
    await q(`update public.decision_options set last_picked_at = null`);
    const p = await as(bob, () => one(`select * from public.pick_decision('dinner')`));
    counts[p.label]++;
  }
  assert.equal(counts.Ramen + counts.Tacos, 300, 'only the requested category');
  assert.ok(counts.Ramen > 220, `weight 9:1 should dominate (got ${counts.Ramen}:${counts.Tacos})`);
  const ramen = await one(`select times_picked from public.decision_options where label = 'Ramen'`);
  assert.equal(ramen.times_picked, counts.Ramen);
  // Whichever option won the final pick carries its timestamp.
  assert.equal((await one(`select count(*)::int as n from public.decision_options where category = 'dinner' and last_picked_at is not null`)).n, 1);
  await rejects(as(alice, () => q(`select public.pick_decision('nothing here')`)), /no_options/, 'empty');
  await rejects(as(carol, () => q(`select public.pick_decision('dinner')`)), /not_paired/, 'outsider');
});

await test('decisions: a recent pick is deprioritised', async () => {
  // Equal weights; Ramen was just picked, Tacos never → Tacos should win ~5:1.
  await q(`update public.decision_options set weight = 1`);
  const counts = { Ramen: 0, Tacos: 0 };
  for (let i = 0; i < 300; i++) {
    await q(`update public.decision_options set last_picked_at = case when label = 'Ramen' then now() else null end`);
    counts[(await as(alice, () => one(`select (public.pick_decision('dinner')).label`))).label]++;
  }
  assert.ok(counts.Tacos > 200, `recent pick should be rarer (got Ramen ${counts.Ramen} : Tacos ${counts.Tacos})`);
});

await test('labour: log for either of you, never for an outsider', async () => {
  await as(bob, () => q(`insert into public.labor_entries (couple_id, done_by, task, effort) values ($1, $2, 'Laundry', 2)`, [couple.id, alice]));
  await rejects(
    as(bob, () => q(`insert into public.labor_entries (couple_id, done_by, task) values ($1, $2, 'x')`, [couple.id, carol])),
    /row-level security/,
    'outsider',
  );
  await rejects(
    as(bob, () => q(`update public.labor_entries set done_by = $1`, [carol])),
    /row-level security/,
    'reassign to outsider',
  );
});

await test('costs: paid by a member, valid currency, settlements recorded', async () => {
  await as(alice, () => q(`insert into public.expenses (couple_id, paid_by, description, amount_cents, currency) values ($1, $2, 'Groceries', 4200, 'EUR')`, [couple.id, alice]));
  await as(bob, () => q(`insert into public.expenses (couple_id, paid_by, description, amount_cents, currency, split_a_pct, is_settlement) values ($1, $2, 'Settle up', 2100, 'EUR', 100, true)`, [couple.id, bob]));
  await rejects(
    as(alice, () => q(`insert into public.expenses (couple_id, paid_by, description, amount_cents) values ($1, $2, 'x', 100)`, [couple.id, carol])),
    /row-level security/,
    'outsider payer',
  );
  await rejects(
    as(alice, () => q(`insert into public.expenses (couple_id, paid_by, description, amount_cents, currency) values ($1, $2, 'x', 100, 'eur')`, [couple.id, alice])),
    /currency_format/,
    'currency',
  );
  assert.equal((await as(carol, () => q(`select * from public.expenses`))).length, 0);
});

await test('plan refresh: categories, exact shares, event kinds, thanks', async () => {
  await as(alice, () => q(`insert into public.expenses (couple_id, paid_by, description, amount_cents, category, a_share_cents) values ($1, $2, 'Taxi', 1240, 'travel', 400)`, [couple.id, alice]));
  await rejects(
    as(alice, () => q(`insert into public.expenses (couple_id, paid_by, description, amount_cents, category) values ($1, $2, 'x', 100, 'yachts')`, [couple.id, alice])),
    /category_known/,
    'unknown category',
  );
  await rejects(
    as(alice, () => q(`insert into public.expenses (couple_id, paid_by, description, amount_cents, a_share_cents) values ($1, $2, 'x', 100, 101)`, [couple.id, alice])),
    /a_share_within/,
    'share above amount',
  );
  await as(alice, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at, kind) values ($1, $2, 'Goa', now(), 'trip')`, [couple.id, alice]));
  await rejects(
    as(alice, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at, kind) values ($1, $2, 'x', now(), 'party')`, [couple.id, alice])),
    /kind_known/,
    'unknown kind',
  );
  const thanked = await as(alice, () => q(`update public.labor_entries set thanked_at = now() returning id`));
  assert.ok(thanked.length > 0, 'partner can say thanks');
});

console.log('\nPhase 5 · Memory');

// A second couple, so cross-couple isolation is tested against real rows.
const otherCouple = await (async () => {
  const { code } = await as(carol, () => one(`select code from public.create_invite()`));
  return as(dave, () => one(`select * from public.redeem_invite($1)`, [code]));
})();

let memoryId;
await test('memories: shared with the couple, created as yourself, photos in the couple folder', async () => {
  memoryId = (await as(alice, () => one(
    `insert into public.memories (couple_id, created_by, title, happened_on, kind, photo_path)
     values ($1::uuid, $2, 'Lisbon', '2025-06-01', 'trip', $1::text || '/lisbon.jpg') returning id`,
    [couple.id, alice],
  ))).id;
  assert.equal((await as(bob, () => q(`select * from public.memories`))).length, 1);
  assert.equal((await as(carol, () => q(`select * from public.memories`))).length, 0);
  await rejects(
    as(bob, () => q(`insert into public.memories (couple_id, created_by, title, happened_on) values ($1, $2, 'x', current_date)`, [couple.id, alice])),
    /row-level security/,
    'spoof creator',
  );
  await rejects(
    as(alice, () => q(`insert into public.memories (couple_id, created_by, title, happened_on, photo_path) values ($1, $2, 'x', current_date, $3)`, [couple.id, alice, `${otherCouple.id}/steal.jpg`])),
    /photo_in_couple_folder/,
    'foreign folder',
  );
});

await test('memory ratings: private to each of us, only on our own memories', async () => {
  await as(alice, () => q(`insert into public.memory_ratings (memory_id, owner_id, rating, note) values ($1, $2, 5, 'best week')`, [memoryId, alice]));
  await as(bob, () => q(`insert into public.memory_ratings (memory_id, owner_id, rating, note) values ($1, $2, 3, 'too hot')`, [memoryId, bob]));
  const aliceSees = await as(alice, () => q(`select owner_id, note from public.memory_ratings`));
  assert.deepEqual(aliceSees, [{ owner_id: alice, note: 'best week' }]);
  const carolMemory = (await as(carol, () => one(
    `insert into public.memories (couple_id, created_by, title, happened_on) values ($1, $2, 'Theirs', current_date) returning id`,
    [otherCouple.id, carol],
  ))).id;
  await rejects(
    as(alice, () => q(`insert into public.memory_ratings (memory_id, owner_id, rating) values ($1, $2, 1)`, [carolMemory, alice])),
    /row-level security/,
    'rate another couple’s memory',
  );
});

console.log('\nHome');

await test('home: status is shared with my partner only, and only I can set mine', async () => {
  await as(alice, () => q(`update public.profiles set status_emoji = '😴', status_text = 'sleepy', status_at = now() where id = $1`, [alice]));
  assert.equal((await as(bob, () => q(`select status_text from public.profiles where id = $1`, [alice])))[0].status_text, 'sleepy');
  assert.equal((await as(carol, () => q(`select * from public.profiles where id = $1`, [alice]))).length, 0, 'outsider');
  assert.equal((await as(bob, () => q(`update public.profiles set status_text = 'x' where id = $1 returning 1`, [alice]))).length, 0, 'partner cannot set mine');
  await rejects(as(alice, () => q(`update public.profiles set status_text = repeat('a', 61) where id = $1`, [alice])), /status_text_len/, 'too long');
});

await test('home: couple photo is set by either partner, only inside our folder', async () => {
  const path = `${couple.id}/us.jpg`;
  assert.equal((await as(bob, () => one(`select photo_path from public.set_couple_photo($1)`, [path]))).photo_path, path);
  assert.equal((await as(alice, () => one(`select photo_path from public.couples`))).photo_path, path);
  await rejects(as(alice, () => q(`select public.set_couple_photo('someone-else/x.jpg')`)), /couple's folder/, 'foreign folder');
  await rejects(as(alice, () => q(`select public.set_couple_photo($1)`, [`${couple.id}/../x.jpg`])), /couple's folder/, 'traversal');
  await rejects(as(dave, () => q(`select public.set_couple_photo($1)`, [path])), /couple's folder/, 'another couple');
  assert.equal((await as(alice, () => one(`select photo_path from public.set_couple_photo(null)`))).photo_path, null, 'clear');
  await rejects(as(alice, () => q(`update public.couples set photo_path = 'x'`)), /permission denied/, 'no direct writes');
});

console.log('\nPhase 3 · Connect');

await test('future letters: written as yourself; only the author edits a sealed letter; nobody unlocks it directly', async () => {
  await rejects(
    as(bob, () => q(`insert into public.future_letters (couple_id, author_id, title, unlock_at) values ($1, $2, 'x', now())`, [couple.id, alice])),
    /row-level security/,
    'spoof author',
  );
  await rejects(
    as(alice, () => q(`insert into public.future_letters (couple_id, author_id, title, unlock_at, unlocked_at) values ($1, $2, 'x', now(), now())`, [couple.id, alice])),
    /row-level security/,
    'pre-unlocked',
  );
  const letter = (await as(alice, () => one(
    `insert into public.future_letters (couple_id, author_id, title, unlock_at) values ($1, $2, 'For our 5th', now() + interval '5 years') returning id`,
    [couple.id, alice],
  ))).id;
  assert.equal((await as(bob, () => q(`select title from public.future_letters`)))[0].title, 'For our 5th', 'partner sees the envelope');
  assert.equal((await as(carol, () => q(`select * from public.future_letters`))).length, 0, 'outsider');
  await rejects(as(bob, () => q(`update public.future_letters set unlocked_at = now()`)), /permission denied/, 'partner unlocks');
  await rejects(as(alice, () => q(`update public.future_letters set unlocked_at = now()`)), /permission denied/, 'author unlocks');
  assert.equal((await as(bob, () => q(`update public.future_letters set title = 'x' returning 1`))).length, 0, 'partner edits title');
  assert.equal((await as(alice, () => q(`update public.future_letters set title = 'For our fifth' returning 1`))).length, 1, 'author edits title');

  await as(alice, () => q(`insert into public.future_letter_bodies (letter_id, owner_id, ciphertext) values ($1, $2, 'sealed')`, [letter, alice]));
  assert.equal((await as(bob, () => q(`select * from public.future_letter_bodies`))).length, 0, 'body hidden from partner');
  const bobLetter = (await as(bob, () => one(
    `insert into public.future_letters (couple_id, author_id, title, unlock_milestone) values ($1, $2, 'Bob''s', 'wedding') returning id`,
    [couple.id, bob],
  ))).id;
  await rejects(
    as(alice, () => q(`insert into public.future_letter_bodies (letter_id, owner_id, ciphertext) values ($1, $2, 'x')`, [bobLetter, alice])),
    /row-level security/,
    'body for partner’s letter',
  );
});

await test('fight translator: start as yourself; entries go into our unrevealed sessions; reveal is server-only', async () => {
  await rejects(
    as(alice, () => q(`insert into public.fight_sessions (couple_id, started_by) values ($1, $2)`, [couple.id, bob])),
    /row-level security/,
    'spoof starter',
  );
  await rejects(
    as(alice, () => q(`insert into public.fight_sessions (couple_id, started_by, revealed_at) values ($1, $2, now())`, [couple.id, alice])),
    /row-level security/,
    'pre-revealed',
  );
  const session = (await as(alice, () => one(`insert into public.fight_sessions (couple_id, started_by) values ($1, $2) returning id`, [couple.id, alice]))).id;
  await rejects(as(bob, () => q(`update public.fight_sessions set revealed_at = now()`)), /permission denied/, 'client reveal');

  await as(alice, () => q(`insert into public.fight_entries (session_id, owner_id, raw_text) values ($1, $2, 'I felt ignored')`, [session, alice]));
  assert.equal((await as(bob, () => q(`select * from public.fight_entries`))).length, 0, 'raw text stays private');
  await rejects(
    as(bob, () => q(`insert into public.fight_entries (session_id, owner_id, raw_text, reframed_need) values ($1, $2, 'x', 'fake')`, [session, bob])),
    /row-level security/,
    'client writes the reframe',
  );
  await rejects(
    as(carol, () => q(`insert into public.fight_entries (session_id, owner_id, raw_text) values ($1, $2, 'x')`, [session, carol])),
    /row-level security/,
    'another couple’s session',
  );
  await rejects(as(alice, () => q(`update public.fight_entries set raw_text = 'edited'`)), /permission denied/, 'edit after submit');
});

await test('inside jokes: added as yourself, edited by either of us', async () => {
  await rejects(
    as(alice, () => q(`insert into public.inside_jokes (couple_id, created_by, phrase) values ($1, $2, 'x')`, [couple.id, bob])),
    /row-level security/,
    'spoof creator',
  );
  await as(alice, () => q(`insert into public.inside_jokes (couple_id, created_by, phrase) values ($1, $2, 'the duck')`, [couple.id, alice]));
  assert.equal((await as(bob, () => q(`update public.inside_jokes set story = 'Lisbon, 2025' returning 1`))).length, 1);
  await rejects(as(bob, () => q(`update public.inside_jokes set created_by = $1`, [bob])), /permission denied/, 'reassign creator');
  assert.equal((await as(carol, () => q(`select * from public.inside_jokes`))).length, 0);
});

await test('daily question: one shared prompt per day, created on demand, no repeats', async () => {
  const a = await as(alice, () => one(`select * from public.todays_question(current_date)`));
  const b = await as(bob, () => one(`select * from public.todays_question(current_date)`));
  assert.equal(a.id, b.id, 'same question for both of us');
  assert.ok(a.prompt.length > 5);
  const tomorrow = await as(bob, () => one(`select * from public.todays_question(current_date + 1)`));
  const yesterday = await as(bob, () => one(`select * from public.todays_question(current_date - 1)`));
  assert.equal(new Set([a.prompt, tomorrow.prompt, yesterday.prompt]).size, 3, 'prompts do not repeat');
  await rejects(as(alice, () => q(`select public.todays_question(current_date + 5)`)), /date_out_of_range/, 'far future');
  const theirs = await as(carol, () => one(`select * from public.todays_question(current_date)`));
  assert.notEqual(theirs.id, a.id, 'each couple has their own');
  assert.equal((await as(carol, () => q(`select * from public.daily_questions where id = $1`, [a.id]))).length, 0, 'outsider');
  await rejects(
    as(alice, () => q(`insert into public.daily_questions (couple_id, prompt) values ($1, 'x')`, [couple.id])),
    /permission denied/,
    'client creates questions',
  );
  const [erin] = (await q(`insert into auth.users (email) values ('erin@example.com') returning id`)).map((r) => r.id);
  await rejects(as(erin, () => q(`select public.todays_question()`)), /not_paired/, 'unpaired');
});

await test('daily question: answers stay hidden until both of us have answered, then are sealed', async () => {
  const { id } = await as(alice, () => one(`select id from public.todays_question(current_date)`));
  await as(alice, () => q(`insert into public.daily_answers (question_id, owner_id, answer) values ($1, $2, 'Coffee in bed')`, [id, alice]));

  let bobView = (await as(bob, () => q(`select * from public.daily_history()`))).find((r) => r.question_id === id);
  assert.equal(bobView.partner_answered, true, 'bob knows alice answered');
  assert.equal(bobView.partner_answer, null, 'but not what she said');
  assert.equal((await as(bob, () => q(`select * from public.daily_answers`))).length, 0, 'table stays private');

  let aliceView = (await as(alice, () => q(`select * from public.daily_history()`))).find((r) => r.question_id === id);
  assert.equal(aliceView.my_answer, 'Coffee in bed');
  assert.equal(aliceView.partner_answered, false);

  await as(bob, () => q(`insert into public.daily_answers (question_id, owner_id, answer) values ($1, $2, 'Dancing in the kitchen')`, [id, bob]));
  bobView = (await as(bob, () => q(`select * from public.daily_history()`))).find((r) => r.question_id === id);
  aliceView = (await as(alice, () => q(`select * from public.daily_history()`))).find((r) => r.question_id === id);
  assert.equal(bobView.partner_answer, 'Coffee in bed', 'revealed to bob');
  assert.equal(aliceView.partner_answer, 'Dancing in the kitchen', 'revealed to alice');
  assert.equal((await as(carol, () => q(`select * from public.daily_history()`))).some((r) => r.question_id === id), false, 'outsider');

  await rejects(as(alice, () => q(`update public.daily_answers set answer = 'changed'`)), /permission denied/, 'sealed');
  await rejects(
    as(alice, () => q(`insert into public.daily_answers (question_id, owner_id, answer) values ($1, $2, 'x')`, [id, alice])),
    /duplicate key/,
    'answer twice',
  );
  const carolQ = await as(carol, () => one(`select id from public.todays_question(current_date)`));
  await rejects(
    as(alice, () => q(`insert into public.daily_answers (question_id, owner_id, answer) values ($1, $2, 'x')`, [carolQ.id, alice])),
    /row-level security/,
    'answer another couple’s question',
  );
  await rejects(
    as(alice, () => q(`insert into public.daily_answers (question_id, owner_id, answer) values ($1, $2, '')`, [carolQ.id, alice])),
    /row-level security|daily_answers_answer_len/,
    'empty answer',
  );
});

console.log('\nTogether');

await test('countdowns: shared, added as yourself, editable by either of us', async () => {
  await rejects(
    as(alice, () => q(`insert into public.countdowns (couple_id, created_by, title, on_date) values ($1, $2, 'x', current_date)`, [couple.id, bob])),
    /row-level security/,
    'spoof creator',
  );
  await as(alice, () => q(`insert into public.countdowns (couple_id, created_by, title, emoji, on_date, yearly) values ($1, $2, 'Bob''s birthday', '🎂', '1995-03-14', true)`, [couple.id, alice]));
  assert.equal((await as(bob, () => q(`update public.countdowns set title = 'My birthday' returning 1`))).length, 1);
  await rejects(as(bob, () => q(`update public.countdowns set created_by = $1`, [bob])), /permission denied/, 'reassign creator');
  assert.equal((await as(carol, () => q(`select * from public.countdowns`))).length, 0, 'outsider');
});

await test('lists: shared; ticked off by one of us, never by an outsider', async () => {
  await rejects(
    as(alice, () => q(`insert into public.list_items (couple_id, list, text, added_by) values ($1, 'shopping', 'x', $2)`, [couple.id, alice])),
    /list_items_list_check/,
    'unknown list',
  );
  await rejects(
    as(alice, () => q(`insert into public.list_items (couple_id, list, text, added_by, done_at, done_by) values ($1, 'groceries', 'x', $2, now(), $2)`, [couple.id, alice])),
    /row-level security/,
    'pre-ticked',
  );
  const item = (await as(alice, () => one(`insert into public.list_items (couple_id, list, text, added_by) values ($1, 'groceries', 'Oat milk', $2) returning id`, [couple.id, alice]))).id;
  assert.equal((await as(bob, () => q(`update public.list_items set done_at = now(), done_by = $1 where id = $2 returning 1`, [bob, item]))).length, 1);
  await rejects(as(bob, () => q(`update public.list_items set done_by = $1 where id = $2`, [carol, item])), /row-level security/, 'outsider ticks');
  await rejects(as(bob, () => q(`update public.list_items set done_at = null where id = $1`, [item])), /list_items_done_shape/, 'half-ticked');
  assert.equal((await as(carol, () => q(`select * from public.list_items`))).length, 0, 'outsider');
});

await test('taps: sent as yourself, at most one every 10 seconds', async () => {
  await rejects(as(alice, () => q(`insert into public.taps (couple_id, from_id) values ($1, $2)`, [couple.id, bob])), /row-level security/, 'spoof sender');
  await as(alice, () => q(`insert into public.taps (couple_id, from_id) values ($1, $2)`, [couple.id, alice]));
  await rejects(as(alice, () => q(`insert into public.taps (couple_id, from_id) values ($1, $2)`, [couple.id, alice])), /too_soon/, 'flood');
  await as(bob, () => q(`insert into public.taps (couple_id, from_id) values ($1, $2)`, [couple.id, bob]));
  assert.equal((await as(alice, () => q(`select * from public.taps`))).length, 2);
  assert.equal((await as(carol, () => q(`select * from public.taps`))).length, 0, 'outsider');
});

await test('location: partner sees it only while I share; stopping clears it', async () => {
  await as(alice, () => q(
    `insert into public.location_shares (owner_id, couple_id, lat, lng, accuracy_m, sharing_until) values ($1, $2, 38.72, -9.14, 12, now() + interval '1 hour')`,
    [alice, couple.id],
  ));
  const seen = await as(bob, () => q(`select lat, lng from public.location_shares`));
  assert.deepEqual(seen, [{ lat: 38.72, lng: -9.14 }]);
  assert.equal((await as(carol, () => q(`select * from public.location_shares`))).length, 0, 'outsider');
  await rejects(as(bob, () => q(`insert into public.location_shares (owner_id, couple_id, sharing_until) values ($1, $2, now())`, [alice, couple.id])), /row-level security/, 'write theirs');
  assert.equal((await as(bob, () => q(`update public.location_shares set lat = 0 returning 1`))).length, 0, 'edit theirs');
  await rejects(
    as(alice, () => q(`update public.location_shares set sharing_until = now() + interval '30 days'`)),
    /location_shares_max_window/,
    'open-ended sharing',
  );
  await as(alice, () => q(`update public.location_shares set sharing_until = null`));
  assert.equal((await as(bob, () => q(`select * from public.location_shares`))).length, 0, 'hidden once stopped');
  const mine = await as(alice, () => one(`select lat, lng from public.location_shares`));
  assert.deepEqual(mine, { lat: null, lng: null }, 'coordinates scrubbed');
});

await test('arrival: either of us asks; only the traveller arrives; one open check each', async () => {
  await rejects(
    as(alice, () => q(`insert into public.arrival_checks (couple_id, requested_by, traveller_id) values ($1, $2, $3)`, [couple.id, alice, carol])),
    /row-level security/,
    'outsider traveller',
  );
  const check = (await as(alice, () => one(`insert into public.arrival_checks (couple_id, requested_by, traveller_id) values ($1, $2, $3) returning id`, [couple.id, alice, bob]))).id;
  await rejects(
    as(alice, () => q(`insert into public.arrival_checks (couple_id, requested_by, traveller_id) values ($1, $2, $3)`, [couple.id, alice, bob])),
    /duplicate key/,
    'second open check',
  );
  await rejects(as(alice, () => q(`select public.mark_arrived($1)`, [check])), /only the traveller/, 'requester arrives');
  await rejects(as(carol, () => q(`select public.mark_arrived($1)`, [check])), /check_not_found/, 'outsider');
  await rejects(as(bob, () => q(`update public.arrival_checks set arrived_at = now()`)), /permission denied/, 'direct update');
  assert.ok((await as(bob, () => one(`select arrived_at from public.mark_arrived($1)`, [check]))).arrived_at);
  const offer = (await as(bob, () => one(`insert into public.arrival_checks (couple_id, requested_by, traveller_id, label) values ($1, $2, $2, 'the office') returning id`, [couple.id, bob]))).id;
  assert.ok((await as(alice, () => one(`select cancelled_at from public.cancel_arrival($1)`, [offer]))).cancelled_at, 'either can cancel');
});

console.log('\nChat');

await test('chat: replies stay in our thread; media lives in our folder', async () => {
  const reply = (await as(bob, () => one(
    `insert into public.messages (couple_id, sender_id, body, reply_to) values ($1, $2, 'replying', $3) returning id`,
    [couple.id, bob, msgId],
  ))).id;
  assert.ok(reply);
  const carolMsg = (await as(carol, () => one(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'theirs') returning id`, [otherCouple.id, carol]))).id;
  await rejects(
    as(alice, () => q(`insert into public.messages (couple_id, sender_id, body, reply_to) values ($1, $2, 'x', $3)`, [couple.id, alice, carolMsg])),
    /row-level security/,
    'reply across couples',
  );
  await as(alice, () => q(
    `insert into public.messages (couple_id, sender_id, media_path, media_kind, media_meta) values ($1::uuid, $2, $1::text || '/v.m4a', 'audio', '{"duration_ms": 4200}')`,
    [couple.id, alice],
  ));
  await rejects(
    as(alice, () => q(`insert into public.messages (couple_id, sender_id, media_path, media_kind) values ($1, $2, $3, 'image')`, [couple.id, alice, `${otherCouple.id}/x.jpg`])),
    /messages_media_in_couple_folder/,
    'foreign folder',
  );
  await rejects(
    as(alice, () => q(`insert into public.messages (couple_id, sender_id, media_path) values ($1::uuid, $2, $1::text || '/x.jpg')`, [couple.id, alice])),
    /messages_media_shape/,
    'media without kind',
  );
  await rejects(as(alice, () => q(`insert into public.messages (couple_id, sender_id) values ($1, $2)`, [couple.id, alice])), /messages_shape/, 'empty');
  // GIFs and stickers are GIPHY links: accepted from GIPHY's media hosts only.
  await as(alice, () =>
    q(`insert into public.messages (couple_id, sender_id, media_kind, media_meta) values ($1, $2, 'gif', '{"url":"https://media2.giphy.com/media/abc/giphy.gif"}')`, [couple.id, alice]),
  );
  await rejects(
    as(alice, () =>
      q(`insert into public.messages (couple_id, sender_id, media_kind, media_meta) values ($1, $2, 'sticker', '{"url":"https://tracker.example/x.gif"}')`, [couple.id, alice]),
    ),
    /messages_media_shape/,
    'sticker from elsewhere',
  );
  await rejects(
    as(alice, () => q(`insert into public.messages (couple_id, sender_id, body, reactions) values ($1, $2, 'x', '{"a":"❤️"}')`, [couple.id, alice])),
    /row-level security/,
    'pre-reacted',
  );
});

await test('chat: one reaction each, pins by either of us, nothing for outsiders', async () => {
  await as(alice, () => q(`select public.react_to_message($1, '❤️')`, [msgId]));
  await as(bob, () => q(`select public.react_to_message($1, '😂')`, [msgId]));
  let row = await as(alice, () => one(`select (public.react_to_message($1, '🔥')).reactions`, [msgId]));
  assert.deepEqual(row.reactions, { [alice]: '🔥', [bob]: '😂' }, 'replaced, not added');
  row = await as(bob, () => one(`select (public.react_to_message($1, null)).reactions`, [msgId]));
  assert.deepEqual(row.reactions, { [alice]: '🔥' }, 'removed');
  await rejects(as(carol, () => q(`select public.react_to_message($1, '👀')`, [msgId])), /message_not_found/, 'outsider reacts');
  await rejects(as(alice, () => q(`update public.messages set reactions = '{}'`)), /permission denied/, 'direct edit');

  const pinned = await as(bob, () => one(`select pinned_at, pinned_by from public.pin_message($1, true)`, [msgId]));
  assert.ok(pinned.pinned_at);
  assert.equal(pinned.pinned_by, bob);
  assert.equal((await as(alice, () => one(`select pinned_at from public.pin_message($1, false)`, [msgId]))).pinned_at, null, 'unpinned');
  await rejects(as(carol, () => q(`select public.pin_message($1, true)`, [msgId])), /message_not_found/, 'outsider pins');
});

console.log('\nSnaps');

await test('snaps: shared with my partner for 24 hours, posted as yourself, in our folder', async () => {
  const post = (who, path) =>
    as(who, () => one(`insert into public.snaps (couple_id, author_id, photo_path, caption) values ($1::uuid, $2, $1::text || $3, 'hi') returning *`, [couple.id, who, path]));
  const snap = await post(alice, '/s1.jpg');
  assert.ok(new Date(snap.expires_at) - new Date(snap.created_at) <= 24 * 3600_000 + 1000, '24h window');
  assert.equal((await as(bob, () => q(`select id from public.snaps`))).length, 1, 'partner sees it');
  assert.equal((await as(carol, () => q(`select id from public.snaps`))).length, 0, 'outsider');
  await rejects(
    as(bob, () => q(`insert into public.snaps (couple_id, author_id, photo_path) values ($1::uuid, $2, $1::text || '/x.jpg')`, [couple.id, alice])),
    /row-level security/,
    'spoof author',
  );
  await rejects(
    as(alice, () => q(`insert into public.snaps (couple_id, author_id, photo_path) values ($1, $2, $3)`, [couple.id, alice, `${otherCouple.id}/x.jpg`])),
    /snaps_photo_in_couple_folder/,
    'foreign folder',
  );
  await rejects(
    as(alice, () => q(`insert into public.snaps (couple_id, author_id, photo_path, seen_at) values ($1::uuid, $2, $1::text || '/x.jpg', now())`, [couple.id, alice])),
    /row-level security/,
    'pre-seen',
  );
  await rejects(as(alice, () => q(`update public.snaps set caption = 'edited'`)), /permission denied/, 'direct edit');
  assert.equal((await as(bob, () => q(`delete from public.snaps returning id`))).length, 0, "partner can't delete mine");
  await rejects(
    q(`update public.snaps set expires_at = created_at + interval '30 days' where id = $1`, [snap.id]),
    /snaps_max_window/,
    'longer than a day',
  );
});

await test('snaps: only my partner marks seen and reacts; replies and keeps stay in our couple', async () => {
  const snap = (await as(alice, () => one(`select id from public.snaps`))).id;
  await rejects(as(alice, () => q(`select public.mark_snap_seen($1)`, [snap])), /only your partner/, 'own seen');
  await rejects(as(alice, () => q(`select public.react_to_snap($1, '❤️')`, [snap])), /only your partner/, 'own reaction');
  await rejects(as(carol, () => q(`select public.mark_snap_seen($1)`, [snap])), /snap_not_found/, 'outsider seen');
  const seen = (await as(bob, () => one(`select seen_at from public.mark_snap_seen($1)`, [snap]))).seen_at;
  assert.ok(seen);
  assert.equal((await as(bob, () => one(`select seen_at from public.mark_snap_seen($1)`, [snap]))).seen_at.getTime(), seen.getTime(), 'first time counts');
  assert.equal((await as(bob, () => one(`select reaction from public.react_to_snap($1, '😍')`, [snap]))).reaction, '😍');
  assert.equal((await as(bob, () => one(`select reaction from public.react_to_snap($1, null)`, [snap]))).reaction, null, 'taken back');

  await as(bob, () => q(`insert into public.messages (couple_id, sender_id, body, snap_id) values ($1, $2, 'love it', $3)`, [couple.id, bob, snap]));
  const theirs = (await as(carol, () => one(`insert into public.snaps (couple_id, author_id, photo_path) values ($1::uuid, $2, $1::text || '/c.jpg') returning id`, [otherCouple.id, carol]))).id;
  await rejects(
    as(alice, () => q(`insert into public.messages (couple_id, sender_id, body, snap_id) values ($1, $2, 'x', $3)`, [couple.id, alice, theirs])),
    /row-level security/,
    'reply to another couple',
  );
  const keep = `insert into public.memories (couple_id, created_by, title, happened_on, from_snap) values ($1, $2, 'kept', current_date, $3)`;
  await as(bob, () => q(keep, [couple.id, bob, snap]));
  await rejects(as(alice, () => q(keep, [couple.id, alice, snap])), /duplicate key/, 'kept twice');
  await rejects(as(alice, () => q(keep, [couple.id, alice, theirs])), /row-level security/, 'keep theirs');
});

await test('snaps: gone for both of us once expired; at most 10 live each', async () => {
  const snap = (await as(alice, () => one(`select id from public.snaps`))).id;
  await q(`update public.snaps set created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour' where id = $1`, [snap]);
  assert.equal((await as(alice, () => q(`select id from public.snaps`))).length, 0, 'author');
  assert.equal((await as(bob, () => q(`select id from public.snaps`))).length, 0, 'partner');
  await rejects(as(bob, () => q(`select public.react_to_snap($1, '❤️')`, [snap])), /snap_not_found/, 'react to expired');
  for (let i = 0; i < 10; i++) {
    await as(bob, () => q(`insert into public.snaps (couple_id, author_id, photo_path) values ($1::uuid, $2, $1::text || '/b' || $3 || '.jpg')`, [couple.id, bob, String(i)]));
  }
  await rejects(
    as(bob, () => q(`insert into public.snaps (couple_id, author_id, photo_path) values ($1::uuid, $2, $1::text || '/b10.jpg')`, [couple.id, bob])),
    /too_many_snaps/,
    'eleventh',
  );
});

console.log('\nPlant');

await test('plant: a day counts for each of us when we do something; outsiders see nothing; only triggers write', async () => {
  // Everything above happened "today": messages, taps, snaps, answers and calls from both of us.
  const rows = await as(bob, () => q(`select a_at, b_at from public.plant_days`));
  assert.equal(rows.length, 1);
  assert.ok(rows[0].a_at && rows[0].b_at, 'both watered');
  assert.equal((await as(carol, () => q(`select * from public.plant_days where couple_id = $1`, [couple.id]))).length, 0, 'outsider');
  await rejects(as(alice, () => q(`insert into public.plant_days (couple_id, day) values ($1, current_date + 1)`, [couple.id])), /permission denied/, 'insert');
  await rejects(as(alice, () => q(`update public.plant_days set b_at = now()`)), /permission denied/, 'update');
  await rejects(as(alice, () => q(`select public.plant_water($1, $2, now())`, [couple.id, alice])), /permission denied/, 'call plant_water');
});

await test('plant: a call waters both of us once it is answered; the call log itself does not', async () => {
  await q(`delete from public.plant_days`);
  const call = (await as(alice, () => one(`insert into public.calls (couple_id, caller_id, callee_id) values ($1, $2, $3) returning id`, [couple.id, alice, bob]))).id;
  assert.equal((await q(`select * from public.plant_days`)).length, 0, 'ringing waters nothing');
  await as(bob, () => q(`select public.set_call_status($1, 'active')`, [call]));
  const row = await one(`select a_at, b_at from public.plant_days where couple_id = $1`, [couple.id]);
  assert.ok(row.a_at && row.b_at, 'both, once answered');
  await q(`delete from public.plant_days`);
  await as(alice, () => q(`select public.set_call_status($1, 'ended')`, [call]));
  assert.equal((await q(`select * from public.plant_days`)).length, 0, 'call log entry waters nothing');
});

await test("plant: my timezone must be real, and the couple's day follows partner A's clock", async () => {
  await rejects(as(alice, () => q(`update public.profiles set timezone = 'Mars/Olympus' where id = $1`, [alice])), /profiles_timezone_valid/, 'made-up zone');
  await as(alice, () => q(`update public.profiles set timezone = 'Pacific/Kiritimati' where id = $1`, [alice]));
  await as(bob, () => q(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'still waters')`, [couple.id, bob]));
  const day = (await one(`select day::text from public.plant_days where couple_id = $1 and b_at is not null`, [couple.id])).day;
  assert.equal(day, (await one(`select (now() at time zone 'Pacific/Kiritimati')::date::text as d`)).d, "A's clock");
});

console.log('\nDraw together');

await test('draw: feature granted to the full plan and to people already on it', async () => {
  const plan = await one(`select features from public.plans where id = 'full'`);
  assert.ok(plan.features.includes('draw'));
  const founders = await q(`select features from public.user_access where plan_id = 'full'`);
  assert.ok(founders.length > 0 && founders.every((r) => r.features.includes('draw')));
  assert.equal((await one(`select module from public.features where key = 'draw'`)).module, 'connect');
});

const drawRow = (kind, by, extra = {}) => {
  const cols = {
    couple_id: couple.id,
    created_by: by,
    kind,
    strokes_path: `${couple.id}/${kind}-${Math.random()}.json`,
    png_path: `${couple.id}/${kind}-${Math.random()}.png`,
    ...extra,
  };
  const keys = Object.keys(cols);
  return [`insert into public.drawings (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, Object.values(cols)];
};

await test('drawings: couple-only, inserted as yourself, files in our folder, creator deletes', async () => {
  const d = await as(alice, () => one(...drawRow('canvas', alice, { artists: [alice, bob] })));
  assert.equal((await as(bob, () => q(`select id from public.drawings`))).length, 1);
  assert.equal((await as(carol, () => q(`select id from public.drawings`))).length, 0, 'outsider');
  await rejects(as(bob, () => q(...drawRow('canvas', alice))), /row-level security/, 'spoof creator');
  await rejects(as(alice, () => q(...drawRow('canvas', alice, { png_path: `${otherCouple.id}/x.png` }))), /files_in_couple_folder/, 'foreign folder');
  await as(bob, () => q(`delete from public.drawings where id = $1`, [d.id]));
  assert.equal((await as(alice, () => q(`select id from public.drawings where id = $1`, [d.id]))).length, 1, 'partner cannot delete');
  await as(bob, () => q(`update public.drawings set title = 'mine now' where id = $1`, [d.id]));
  assert.equal((await one(`select title from public.drawings where id = $1`, [d.id])).title, null, 'partner cannot rename');
  await as(alice, () => q(`update public.drawings set title = 'Under the sun' where id = $1`, [d.id]));
  await rejects(as(alice, () => q(`update public.drawings set seen_at = now() where id = $1`, [d.id])), /permission denied/, 'seen via update');
  await as(alice, () => q(`delete from public.drawings where id = $1`, [d.id]));
  assert.equal((await q(`select id from public.drawings where id = $1`, [d.id])).length, 0);
});

await test('doodles: for my partner only; only they mark it seen', async () => {
  await rejects(as(alice, () => q(...drawRow('doodle', alice, { for_user: carol }))), /row-level security/, 'outsider recipient');
  await rejects(as(alice, () => q(...drawRow('doodle', alice))), /doodle_has_recipient/, 'no recipient');
  const d = await as(alice, () => one(...drawRow('doodle', alice, { for_user: bob, note: 'chai date tonight?' })));
  await rejects(as(alice, () => q(`select public.mark_doodle_seen($1)`, [d.id])), /only the person/, 'sender');
  await rejects(as(carol, () => q(`select public.mark_doodle_seen($1)`, [d.id])), /drawing_not_found/, 'outsider');
  const seen = await as(bob, () => one(`select (public.mark_doodle_seen($1)).seen_at`, [d.id]));
  assert.ok(seen.seen_at);
});

await test('daily doodle: hidden until I draw mine that day', async () => {
  await as(alice, () => q(...drawRow('daily', alice, { day: '2026-10-26', prompt: 'Our first trip' })));
  let status = await as(bob, () => one(`select * from public.daily_doodle_status('2026-10-26')`));
  assert.deepEqual([status.mine, status.partner], [false, true]);
  assert.equal((await as(bob, () => q(`select id from public.drawings where kind = 'daily'`))).length, 0, 'hidden');
  await as(bob, () => q(...drawRow('daily', bob, { day: '2026-10-26', prompt: 'Our first trip' })));
  assert.equal((await as(bob, () => q(`select id from public.drawings where kind = 'daily'`))).length, 2, 'both now');
  await rejects(as(bob, () => q(...drawRow('daily', bob, { day: '2026-10-26' }))), /duplicate key/, 'one a day');
  status = await as(alice, () => one(`select * from public.daily_doodle_status('2026-10-26')`));
  assert.deepEqual([status.mine, status.partner], [true, true]);
});

await test('words and games: couple-scoped; scores only through functions', async () => {
  await as(alice, () => q(`insert into public.draw_words (couple_id, word, added_by) values ($1, 'Our Goa trip', $2)`, [couple.id, alice]));
  await rejects(as(bob, () => q(`insert into public.draw_words (couple_id, word, added_by) values ($1, ' our goa trip ', $2)`, [couple.id, bob])), /duplicate key/, 'dupe');
  assert.equal((await as(bob, () => q(`select word from public.draw_words`))).length, 1);
  assert.equal((await as(carol, () => q(`select word from public.draw_words`))).length, 0);
  const g = await as(alice, () => one(`insert into public.draw_games (couple_id, started_by, mode) values ($1, $2, 'live') returning *`, [couple.id, alice]));
  await rejects(as(alice, () => q(`insert into public.draw_games (couple_id, started_by, score) values ($1, $2, 900)`, [couple.id, alice])), /row-level security/, 'preset score');
  await rejects(as(alice, () => q(`update public.draw_games set score = 9999 where id = $1`, [g.id])), /permission denied/, 'direct score');
  await rejects(as(bob, () => q(`select public.finish_draw_game($1, 6, 5000, 6, 'x', 1)`, [g.id])), /bad_result/, 'impossible score');
  await rejects(as(carol, () => q(`select public.finish_draw_game($1, 6, 400, 5, 'x', 1)`, [g.id])), /game_not_found/, 'outsider');
  const done = await as(bob, () => one(`select * from public.finish_draw_game($1, 6, 412, 5, 'Haathi', 3000)`, [g.id]));
  assert.equal(done.score, 412);
  const again = await as(alice, () => one(`select * from public.finish_draw_game($1, 6, 10, 1, 'x', 1)`, [g.id]));
  assert.equal(again.score, 412, 'written once');
});

await test('turns: the word stays hidden from the guesser until they answer', async () => {
  const g = await as(alice, () => one(`insert into public.draw_games (couple_id, started_by, mode, rounds) values ($1, $2, 'turns', 2) returning *`, [couple.id, alice]));
  const d = await as(alice, () => one(...drawRow('guess', alice, { game_id: g.id, round: 0, meta: JSON.stringify({ level: 'medium' }) })));
  await as(alice, () => q(`insert into public.draw_secrets (drawing_id, couple_id, word) values ($1, $2, 'Golgappa')`, [d.id, couple.id]));
  await rejects(as(bob, () => q(`insert into public.draw_secrets (drawing_id, couple_id, word) values ($1, $2, 'x')`, [d.id, couple.id])), /row-level security|duplicate key/, 'guesser writes word');
  assert.equal((await as(bob, () => q(`select word from public.draw_secrets`))).length, 0, 'hidden before answering');
  assert.equal((await as(alice, () => q(`select word from public.draw_secrets`))).length, 1, 'drawer sees it');
  await rejects(as(alice, () => q(`select public.answer_guess($1, true, 1000, 100)`, [d.id])), /drawer cannot answer/, 'drawer');
  await rejects(as(bob, () => q(`select public.answer_guess($1, true, 1000, 999)`, [d.id])), /bad_answer/, 'too many points');
  const game = await as(bob, () => one(`select * from public.answer_guess($1, true, 12000, 120)`, [d.id]));
  assert.deepEqual([game.played, game.score, game.solved, game.best_word], [1, 120, 1, 'Golgappa']);
  assert.equal((await as(bob, () => one(`select word from public.draw_secrets`))).word, 'Golgappa', 'open after answering');
  await rejects(as(bob, () => q(`select public.answer_guess($1, true, 1000, 100)`, [d.id])), /already_answered/, 'twice');
});

await test('game settings: chosen draw time, hints and word choices, within limits; old games keep the old rules', async () => {
  const g = await as(alice, () => one(`insert into public.draw_games (couple_id, started_by, mode, rounds, draw_ms, hints, choices) values ($1, $2, 'live', 4, 60000, 2, 5) returning *`, [couple.id, alice]));
  assert.deepEqual([g.rounds, g.draw_ms, g.hints, g.choices], [4, 60000, 2, 5]);
  const plain = await as(alice, () => one(`insert into public.draw_games (couple_id, started_by) values ($1, $2) returning *`, [couple.id, alice]));
  assert.deepEqual([plain.draw_ms, plain.hints, plain.choices], [80000, 3, 3]);
  for (const [col, bad] of [['draw_ms', 5000], ['hints', 9], ['choices', 0]]) {
    await rejects(as(alice, () => q(`insert into public.draw_games (couple_id, started_by, ${col}) values ($1, $2, $3)`, [couple.id, alice, bad])), /check constraint/, col);
  }
});

console.log('\nStickers');

await test('stickers: couple-only, saved as yourself, file in our folder, one row per file, creator removes', async () => {
  const p1 = `${couple.id}/sticker-11111111-1111-4111-8111-111111111111.png`;
  const s = await as(alice, () => one(`insert into public.stickers (couple_id, created_by, path) values ($1, $2, $3) returning *`, [couple.id, alice, p1]));
  assert.equal((await as(bob, () => q(`select id from public.stickers`))).length, 1);
  assert.equal((await as(carol, () => q(`select id from public.stickers`))).length, 0, 'outsider');
  await rejects(as(bob, () => q(`insert into public.stickers (couple_id, created_by, path) values ($1, $2, $3)`, [couple.id, alice, `${couple.id}/sticker-22222222-2222-4222-8222-222222222222.png`])), /row-level security/, 'spoof');
  await rejects(as(alice, () => q(`insert into public.stickers (couple_id, created_by, path) values ($1, $2, $3)`, [couple.id, alice, `${otherCouple.id}/sticker-22222222-2222-4222-8222-222222222222.png`])), /file_in_couple_folder/, 'foreign folder');
  await rejects(as(alice, () => q(`insert into public.stickers (couple_id, created_by, path) values ($1, $2, $3)`, [couple.id, alice, `${couple.id}/../x.png`])), /file_in_couple_folder/, 'traversal');
  await rejects(as(bob, () => q(`insert into public.stickers (couple_id, created_by, path) values ($1, $2, $3)`, [couple.id, bob, p1])), /duplicate key/, 'saved twice');
  await as(bob, () => q(`delete from public.stickers where id = $1`, [s.id]));
  assert.equal((await q(`select id from public.stickers where id = $1`, [s.id])).length, 1, 'partner cannot remove');
  await as(alice, () => q(`delete from public.stickers where id = $1`, [s.id]));
  assert.equal((await q(`select id from public.stickers where id = $1`, [s.id])).length, 0);
  assert.ok((await one(`select features from public.plans where id = 'full'`)).features.includes('stickers'));
});

await test('sticker messages: a GIPHY link or one of our sticker files, nothing else', async () => {
  const path = `${couple.id}/sticker-33333333-3333-4333-8333-333333333333.png`;
  const send = (extra) => as(alice, () => q(`insert into public.messages (couple_id, sender_id, media_kind, media_path, media_meta) values ($1, $2, 'sticker', $3, $4)`, [couple.id, alice, extra.path ?? null, extra.meta ?? null]));
  await send({ path });
  await send({ meta: JSON.stringify({ url: 'https://media1.giphy.com/media/x/giphy.gif' }) });
  await rejects(send({ path: `${couple.id}/photo.png` }), /media_shape/, 'not a sticker file');
  await rejects(send({ path: `${otherCouple.id}/sticker-33333333-3333-4333-8333-333333333333.png` }), /media_shape|media_in_couple_folder/, 'other couple');
  await rejects(send({ meta: JSON.stringify({ url: 'https://evil.example.com/x.gif' }) }), /media_shape/, 'other host');
  // From the keyboard: an animated sticker keeps its type.
  await send({ path: `${couple.id}/sticker-44444444-4444-4444-8444-444444444444.gif` });
  await as(alice, () => q(`insert into public.stickers (couple_id, created_by, path) values ($1, $2, $3)`, [couple.id, alice, `${couple.id}/sticker-44444444-4444-4444-8444-444444444444.gif`]));
  await rejects(send({ path: `${couple.id}/sticker-55555555-5555-4555-8555-555555555555.mp4` }), /media_shape/, 'not a picture');
});

await test('deleting messages: mine for everyone, any for me, never theirs for everyone', async () => {
  const send = (who, body) => as(who, () => one(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, $3) returning id`, [couple.id, who, body]));
  const mine = await send(alice, 'oops');
  const theirs = await send(bob, 'hello');
  await rejects(as(alice, () => q(`select public.delete_message($1, true)`, [theirs.id])), /not_yours/, 'their message for everyone');
  await rejects(as(carol, () => q(`select public.delete_message($1, false)`, [mine.id])), /message_not_found/, 'outsider');
  await rejects(as(alice, () => q(`update public.messages set body = 'x' where id = $1`, [mine.id])), /permission denied/, 'no direct updates');
  const wiped = await as(alice, () => one(`select (public.delete_message($1, true)).*`, [mine.id]));
  assert.ok(wiped.deleted_at, 'marked deleted');
  assert.equal(wiped.body, null, 'content wiped');
  const hidden = await as(alice, () => one(`select (public.delete_message($1, false)).*`, [theirs.id]));
  assert.deepEqual(hidden.hidden_for, [alice]);
  await as(alice, () => q(`select public.delete_message($1, false)`, [theirs.id]));
  assert.deepEqual((await q(`select hidden_for from public.messages where id = $1`, [theirs.id]))[0].hidden_for, [alice], 'once only');
});

console.log('\nEncrypted chat');

const pub = (n) => Buffer.alloc(32, n).toString('base64');
const device = (user, n) => as(user, () => one(`insert into public.chat_devices (public_key, label) values ($1, 'Phone') returning id`, [pub(n)]));
let aliceDevice, bobDevice;

await test('chat devices: register as yourself, seen by the couple only', async () => {
  aliceDevice = (await device(alice, 1)).id;
  bobDevice = (await device(bob, 2)).id;
  await rejects(as(alice, () => q(`insert into public.chat_devices (user_id, public_key, label) values ($1, $2, 'x')`, [bob, pub(3)])), /row-level security/, 'spoof owner');
  await rejects(as(alice, () => q(`insert into public.chat_devices (public_key, label) values ('nope', 'x')`)), /check constraint/, 'not a key');
  assert.equal((await as(bob, () => q(`select id from public.chat_devices`))).length, 2);
  assert.equal((await as(carol, () => q(`select id from public.chat_devices`))).length, 0, 'outsider');
  await rejects(as(alice, () => q(`update public.chat_devices set revoked_at = now()`)), /permission denied/, 'update');
});

await test('chat key: one per couple even when both claim at once, sealed only to our devices', async () => {
  assert.equal((await as(alice, () => one(`select public.claim_chat_key(1::smallint, $1, 'sealed-a') as made`, [aliceDevice]))).made, true);
  assert.equal((await as(bob, () => one(`select public.claim_chat_key(1::smallint, $1, 'sealed-b') as made`, [bobDevice]))).made, false, 'second claim loses');
  await rejects(as(bob, () => q(`select public.claim_chat_key(2::smallint, $1, 'x')`, [aliceDevice])), /device_not_found/, 'someone else’s device');
  assert.equal((await as(bob, () => q(`select * from public.chat_keys`))).length, 1);
  assert.equal((await as(carol, () => q(`select * from public.chat_keys`))).length, 0, 'outsider');
  await rejects(as(alice, () => q(`insert into public.chat_keys (couple_id, key_version, created_by) values ($1, 5, $2)`, [couple.id, aliceDevice])), /permission denied/, 'direct insert');

  // Alice seals the key to Bob's device; Carol can't seal or read anything.
  await as(alice, () => q(`insert into public.chat_key_wraps (couple_id, key_version, device_id, wrapped_key, wrapped_by) values ($1, 1, $2, 'sealed-b', $3)`, [couple.id, bobDevice, aliceDevice]));
  await rejects(as(alice, () => q(`insert into public.chat_key_wraps (couple_id, key_version, device_id, wrapped_key, wrapped_by) values ($1, 1, $2, 'x', $3)`, [couple.id, bobDevice, bobDevice])), /row-level security/, 'as a device that isn’t mine');
  const carolDevice = (await device(carol, 4)).id;
  await rejects(as(alice, () => q(`insert into public.chat_key_wraps (couple_id, key_version, device_id, wrapped_key, wrapped_by) values ($1, 1, $2, 'x', $3)`, [couple.id, carolDevice, aliceDevice])), /row-level security/, 'to an outsider');
  assert.equal((await as(carol, () => q(`select * from public.chat_key_wraps`))).length, 0, 'outsider reads');
  assert.equal((await as(bob, () => q(`select * from public.chat_key_wraps`))).length, 2);
});

await test('chat key backups: mine alone', async () => {
  await as(alice, () => q(`insert into public.chat_key_backups (couple_id, key_version, salt, params, wrapped_key) values ($1, 1, 's', '{"n":131072}', 'w')`, [couple.id]));
  assert.equal((await as(alice, () => q(`select * from public.chat_key_backups`))).length, 1);
  assert.equal((await as(bob, () => q(`select * from public.chat_key_backups`))).length, 0, 'partner');
  await rejects(as(carol, () => q(`insert into public.chat_key_backups (couple_id, key_version, salt, params, wrapped_key) values ($1, 1, 's', '{}', 'w')`, [couple.id])), /row-level security/, 'other couple');
});

await test('encrypted messages: ciphertext instead of content, under one of our keys', async () => {
  const send = (cols, vals) => as(alice, () => one(`insert into public.messages (couple_id, sender_id, ${cols}) values ($1, $2, ${vals.map((_, i) => `$${i + 3}`).join(', ')}) returning *`, [couple.id, alice, ...vals]));
  const m = await send('ciphertext, key_version', ['Y2lwaGVy', 1]);
  assert.equal(m.body, null);
  await send('ciphertext, key_version, media_kind', ['Y2lwaGVy', 1, 'gif']);
  await rejects(send('ciphertext, key_version, body', ['Y2lwaGVy', 1, 'leak']), /encryption_shape/, 'plaintext alongside');
  await rejects(send('ciphertext', ['Y2lwaGVy']), /encryption_shape/, 'no key version');
  await rejects(send('ciphertext, key_version', ['Y2lwaGVy', 7]), /row-level security/, 'unknown key');

  // Reactions on encrypted messages are base64, longer than an emoji.
  const sealed = Buffer.alloc(60, 9).toString('base64');
  await as(bob, () => q(`select public.react_to_message($1, $2)`, [m.id, sealed]));
  await rejects(as(bob, () => q(`select public.react_to_message($1, $2)`, [m.id, 'not base64 '.repeat(4)])), /reaction_too_long/, 'long plaintext');
});

await test('legacy messages: encrypted once, in our thread, with the same reactions', async () => {
  const old = await as(alice, () => one(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'before') returning id`, [couple.id, alice]));
  await as(bob, () => q(`select public.react_to_message($1, '❤️')`, [old.id]));
  await rejects(as(bob, () => q(`select public.encrypt_legacy_message($1, 'Y3Q=', 1::smallint, '{}')`, [old.id])), /reactions_mismatch/, 'dropped a reaction');
  await rejects(as(carol, () => q(`select public.encrypt_legacy_message($1, 'Y3Q=', 1::smallint, $2)`, [old.id, { [bob]: 'c2VhbGVk' }])), /message_not_found/, 'outsider');
  await rejects(as(bob, () => q(`select public.encrypt_legacy_message($1, 'Y3Q=', 9::smallint, $2)`, [old.id, { [bob]: 'c2VhbGVk' }])), /key_not_found/, 'unknown key');
  const done = (await as(bob, () => one(`select (public.encrypt_legacy_message($1, 'Y3Q=', 1::smallint, $2)).*`, [old.id, { [bob]: 'c2VhbGVk' }])));
  assert.equal(done.body, null);
  assert.equal(done.ciphertext, 'Y3Q=');
  assert.equal(done.reactions[bob], 'c2VhbGVk');
  const again = await as(alice, () => one(`select (public.encrypt_legacy_message($1, 'b3RoZXI=', 1::smallint, $2)).*`, [old.id, { [bob]: 'x' }]));
  assert.equal(again.ciphertext, 'Y3Q=', 'only once');
});

await test('editing: my own encrypted text, within a day, under one of our keys', async () => {
  const m = await as(alice, () => one(`insert into public.messages (couple_id, sender_id, ciphertext, key_version) values ($1, $2, 'b2xk', 1) returning id`, [couple.id, alice]));
  const edit = (who, id, ct = 'bmV3', v = 1) => as(who, () => one(`select (public.edit_message($1, $2, $3::smallint)).*`, [id, ct, v]));
  await rejects(edit(bob, m.id), /not_yours/, 'partner');
  await rejects(edit(carol, m.id), /message_not_found/, 'outsider');
  await rejects(edit(alice, m.id, 'bmV3', 9), /key_not_found/, 'unknown key');
  const done = await edit(alice, m.id);
  assert.equal(done.ciphertext, 'bmV3');
  assert.ok(done.edited_at, 'edit time');
  const plain = await as(alice, () => one(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'plain') returning id`, [couple.id, alice]));
  await rejects(edit(alice, plain.id), /not_editable/, 'not encrypted');
  await as(alice, () => q(`select public.delete_message($1, true)`, [m.id]));
  await rejects(edit(alice, m.id), /not_editable/, 'deleted');
  const old = await as(alice, () => one(`insert into public.messages (couple_id, sender_id, ciphertext, key_version) values ($1, $2, 'b2xk', 1) returning id`, [couple.id, alice]));
  await q(`update public.messages set created_at = now() - interval '25 hours' where id = $1`, [old.id]);
  await rejects(edit(alice, old.id), /edit_too_late/, 'a day later');
  await rejects(as(alice, () => q(`update public.messages set edited_at = now() where id = $1`, [old.id])), /permission denied/, 'no direct update');
});

await test('revoking a chat device: mine only, and its sealed key goes', async () => {
  await rejects(as(alice, () => q(`select public.revoke_chat_device($1)`, [bobDevice])), /device_not_found/, 'partner’s device');
  await as(bob, () => q(`select public.revoke_chat_device($1)`, [bobDevice]));
  assert.equal((await q(`select count(*)::int as n from public.chat_key_wraps where device_id = $1`, [bobDevice]))[0].n, 0);
  await rejects(as(alice, () => q(`insert into public.chat_key_wraps (couple_id, key_version, device_id, wrapped_key, wrapped_by) values ($1, 1, $2, 'x', $3)`, [couple.id, bobDevice, aliceDevice])), /row-level security/, 'sealed to a revoked device');
});

console.log('\nMemory: photos and a video');

await test('memories: up to ten photos and a video, all in our folder; older rows keep their cover', async () => {
  const f = (name) => `${couple.id}/${name}`;
  const m = await as(alice, () => one(`insert into public.memories (couple_id, created_by, title, happened_on, photo_paths, photo_path, video_path, video_meta) values ($1, $2, 'Lisbon', '2026-06-01', $3, $4, $5, '{"duration_ms":12000}') returning id, photo_paths`, [couple.id, alice, [f('a.jpg'), f('b.jpg')], f('a.jpg'), f('video/v.mp4')]));
  assert.equal(m.photo_paths.length, 2);
  await rejects(as(alice, () => q(`insert into public.memories (couple_id, created_by, title, happened_on, photo_paths) values ($1, $2, 'x', '2026-06-01', $3)`, [couple.id, alice, [f('a.jpg'), 'someone-else/b.jpg']])), /photos_in_couple_folder/, 'a photo outside our folder');
  await rejects(as(alice, () => q(`insert into public.memories (couple_id, created_by, title, happened_on, photo_paths) values ($1, $2, 'x', '2026-06-01', $3)`, [couple.id, alice, [f('../x.jpg')]])), /photos_in_couple_folder/, 'a path that climbs out');
  await rejects(as(alice, () => q(`insert into public.memories (couple_id, created_by, title, happened_on, photo_paths) values ($1, $2, 'x', '2026-06-01', $3)`, [couple.id, alice, Array.from({ length: 11 }, (_, i) => f(`${i}.jpg`))])), /photos_max/, 'eleven photos');
  await rejects(as(alice, () => q(`insert into public.memories (couple_id, created_by, title, happened_on, video_path) values ($1, $2, 'x', '2026-06-01', $3)`, [couple.id, alice, f('v.mp4')])), /video_in_couple_folder/, 'a video outside video/');
  const edited = await as(bob, () => one(`update public.memories set photo_paths = $2, photo_path = $3 where id = $1 returning photo_paths`, [m.id, [f('b.jpg')], f('b.jpg')]));
  assert.deepEqual(edited.photo_paths, [f('b.jpg')], 'either of us edits');
  await q(`delete from public.memories where id = $1`, [m.id]);
});

await test('memory covers: our own cover and the video still stay in our folder', async () => {
  const f = (name) => `${couple.id}/${name}`;
  const m = await as(alice, () => one(`insert into public.memories (couple_id, created_by, title, happened_on, video_path, video_poster_path, cover_path) values ($1, $2, 'Beach', '2026-07-01', $3, $4, $5) returning id`, [couple.id, alice, f('video/v.mp4'), f('still.jpg'), f('mine.jpg')]));
  await rejects(as(bob, () => q(`update public.memories set cover_path = 'someone-else/x.jpg' where id = $1`, [m.id])), /cover_in_couple_folder/, 'a cover outside our folder');
  await rejects(as(bob, () => q(`update public.memories set video_poster_path = $2 where id = $1`, [m.id, f('../x.jpg')])), /poster_in_couple_folder/, 'a still that climbs out');
  await as(bob, () => q(`update public.memories set cover_path = null where id = $1`, [m.id]));
  await q(`delete from public.memories where id = $1`, [m.id]);
});

console.log('\nPlan: repeats and reminders');

await test('repeating plans and reminders: sane values, and the sent-log is server only', async () => {
  const e = await as(alice, () => one(`insert into public.calendar_events (couple_id, created_by, title, starts_at, repeat, repeat_tz, remind_before) values ($1, $2, 'Date night', now(), 'weekly', 'Asia/Kolkata', 60) returning id, repeat, skip_dates`, [couple.id, alice]));
  assert.equal(e.repeat, 'weekly');
  await rejects(as(alice, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at, repeat) values ($1, $2, 'x', now(), 'daily')`, [couple.id, alice])), /check/, 'unknown repeat');
  await rejects(as(alice, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at, remind_before) values ($1, $2, 'x', now(), 7)`, [couple.id, alice])), /check/, 'odd reminder');
  await rejects(as(alice, () => q(`insert into public.calendar_events (couple_id, created_by, title, starts_at, repeat_tz) values ($1, $2, 'x', now(), 'Mars/Olympus')`, [couple.id, alice])), /check/, 'unknown zone');
  const skipped = await as(bob, () => one(`update public.calendar_events set skip_dates = skip_dates || '2026-12-04'::date where id = $1 returning skip_dates`, [e.id]));
  assert.equal(skipped.skip_dates.length, 1, 'either of us takes one out');
  await rejects(as(alice, () => q(`select * from public.push_sent`)), /permission denied/, 'read sent-log');
  await rejects(as(alice, () => q(`insert into public.push_sent (key) values ('x')`)), /permission denied/, 'write sent-log');
  await q(`delete from public.calendar_events where id = $1`, [e.id]);
});

console.log('\nPlan: our own lists, receipts');

await test('own lists: ours alone, items stay inside them, at most twenty', async () => {
  const list = await as(alice, () => one(`insert into public.lists (couple_id, name, created_by) values ($1, 'Gifts', $2) returning id`, [couple.id, alice]));
  assert.equal((await as(bob, () => q(`select * from public.lists where id = $1`, [list.id]))).length, 1, 'partner sees it');
  assert.equal((await as(carol, () => q(`select * from public.lists where id = $1`, [list.id]))).length, 0, 'outsider doesn’t');
  await rejects(as(alice, () => q(`insert into public.lists (couple_id, name, created_by) values ($1, 'x', $2)`, [couple.id, bob])), /row-level security/, 'as someone else');
  await as(bob, () => q(`insert into public.list_items (couple_id, list, list_id, text, added_by) values ($1, 'custom', $2, 'Scarf', $3)`, [couple.id, list.id, bob]));
  await rejects(as(bob, () => q(`insert into public.list_items (couple_id, list, text, added_by) values ($1, 'custom', 'no list', $2)`, [couple.id, bob])), /list_items_list_check/, 'custom without a list');
  await rejects(as(bob, () => q(`insert into public.list_items (couple_id, list, list_id, text, added_by) values ($1, 'groceries', $2, 'mixed', $3)`, [couple.id, list.id, bob])), /list_items_list_check/, 'built-in with a list id');
  const theirs = await as(carol, () => one(`insert into public.lists (couple_id, name, created_by) values ((select public.current_couple_id()), 'Theirs', $1) returning id`, [carol]));
  await rejects(as(bob, () => q(`insert into public.list_items (couple_id, list, list_id, text, added_by) values ($1, 'custom', $2, 'sneak', $3)`, [couple.id, theirs.id, bob])), /row-level security/, 'another couple’s list');
  await rejects(as(bob, () => q(`update public.lists set couple_id = $1 where id = $2`, [couple.id, list.id])), /permission denied/, 'moving a list');
  await as(bob, () => q(`update public.lists set name = 'Gift ideas' where id = $1`, [list.id]));
  for (let i = 0; i < 19; i++) await as(alice, () => q(`insert into public.lists (couple_id, name, created_by) values ($1, $2, $3)`, [couple.id, `L${i}`, alice]));
  await rejects(as(alice, () => q(`insert into public.lists (couple_id, name, created_by) values ($1, 'one too many', $2)`, [couple.id, alice])), /too_many_lists/, 'twenty-first');
  await as(alice, () => q(`delete from public.lists where id = $1`, [list.id]));
  assert.equal((await q(`select count(*)::int as n from public.list_items where list_id = $1`, [list.id]))[0].n, 0, 'its items go with it');
  await q(`delete from public.lists where couple_id = $1`, [couple.id]);
});

await test('receipts: only a photo in our receipts folder', async () => {
  const add = (path) => as(alice, () => one(`insert into public.expenses (couple_id, paid_by, description, amount_cents, receipt_path) values ($1, $2, 'Lunch', 1200, $3) returning id`, [couple.id, alice, path]));
  const x = await add(`${couple.id}/receipts/a.jpg`);
  await rejects(add(`${couple.id}/a.jpg`), /receipt_in_couple_folder/, 'outside receipts/');
  await rejects(add('00000000-0000-0000-0000-000000000000/receipts/a.jpg'), /receipt_in_couple_folder/, 'another couple’s folder');
  const edited = await as(bob, () => one(`update public.expenses set amount_cents = 1500, receipt_path = null where id = $1 returning amount_cents, receipt_path`, [x.id]));
  assert.deepEqual(edited, { amount_cents: 1500, receipt_path: null }, 'either of us edits');
  await q(`delete from public.expenses where id = $1`, [x.id]);
});

console.log('\nChat info');

await test('saved messages, nickname and theme: mine stay mine, the theme is ours', async () => {
  const m = await as(alice, () => one(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'save me') returning id`, [couple.id, alice]));
  await as(bob, () => q(`insert into public.saved_messages (owner_id, message_id) values ($1, $2)`, [bob, m.id]));
  assert.equal((await as(alice, () => q(`select * from public.saved_messages where message_id = $1`, [m.id]))).length, 0, 'what bob saved is his alone');
  await rejects(as(bob, () => q(`insert into public.saved_messages (owner_id, message_id) values ($1, $2)`, [alice, m.id])), /row-level security/, 'saving for someone else');
  const theirs = await as(carol, () => one(`insert into public.messages (couple_id, sender_id, body) values ((select public.current_couple_id()), $1, 'not yours') returning id`, [carol]));
  await rejects(as(bob, () => q(`insert into public.saved_messages (owner_id, message_id) values ($1, $2)`, [bob, theirs.id])), /row-level security/, 'another couple’s message');
  await as(alice, () => q(`select public.delete_message($1, true)`, [m.id]));
  await q(`delete from public.messages where id = $1`, [m.id]);
  assert.equal((await q(`select count(*)::int as n from public.saved_messages where message_id = $1`, [m.id]))[0].n, 0, 'goes with its message');

  await as(alice, () => q(`insert into public.chat_settings (owner_id, partner_nickname) values ($1, 'Bunny')`, [alice]));
  assert.equal((await as(bob, () => q(`select * from public.chat_settings`))).length, 0, 'bob can’t see what alice calls him');
  await rejects(as(alice, () => q(`update public.chat_settings set partner_nickname = $2 where owner_id = $1`, [alice, 'x'.repeat(41)])), /check/, 'too long');

  await as(alice, () => q(`insert into public.chat_themes (couple_id, theme, updated_by) values ($1, 'rose', $2)`, [couple.id, alice]));
  assert.equal((await as(bob, () => one(`select theme from public.chat_themes where couple_id = $1`, [couple.id]))).theme, 'rose', 'shared with bob');
  await as(bob, () => q(`update public.chat_themes set theme = 'night', updated_by = $2 where couple_id = $1`, [couple.id, bob]));
  await rejects(as(bob, () => q(`update public.chat_themes set theme = 'neon', updated_by = $2 where couple_id = $1`, [couple.id, bob])), /check/, 'unknown theme');
  await rejects(as(bob, () => q(`update public.chat_themes set updated_by = $2 where couple_id = $1`, [couple.id, alice])), /row-level security/, 'as someone else');
  assert.equal((await as(carol, () => q(`select * from public.chat_themes where couple_id = $1`, [couple.id]))).length, 0, 'outsider');
});

console.log('\nTime capsules');

await test('time capsules: sealed from my partner, mine to change until they open, opened once', async () => {
  const seal = (who, at, ct = 'c2VhbGVk') => as(who, () => one(`insert into public.time_capsules (couple_id, sender_id, ciphertext, key_version, deliver_at) values ($1, $2, $3, 1, ${at}) returning id`, [couple.id, who, ct]));
  const cap = await seal(alice, "now() + interval '1 day'");
  assert.equal((await as(bob, () => q(`select * from public.time_capsules`))).length, 0, 'bob can’t see it exists');
  const teaser = await as(bob, () => one(`select * from public.capsules_waiting_for_me()`));
  assert.equal(teaser.waiting, 1, 'but he knows one is waiting');
  assert.ok(teaser.next_at, 'and when');
  assert.equal((await as(alice, () => one(`select * from public.capsules_waiting_for_me()`))).waiting, 0, 'my own aren’t waiting for me');
  await rejects(seal(alice, "now() + interval '2 minutes'"), /row-level security/, 'too soon');
  await rejects(seal(alice, "now() + interval '11 years'"), /time_capsules_window/, 'too far');
  await as(bob, () => q(`update public.time_capsules set ciphertext = 'Ym9i' where id = $1`, [cap.id]));
  assert.equal((await one(`select ciphertext from public.time_capsules where id = $1`, [cap.id])).ciphertext, 'c2VhbGVk', 'bob can’t change it');
  await as(alice, () => q(`update public.time_capsules set ciphertext = 'bmV3', deliver_at = now() + interval '2 days' where id = $1`, [cap.id]));
  await rejects(as(alice, () => q(`update public.time_capsules set delivered_at = now() where id = $1`, [cap.id])), /permission denied/, 'opening it by hand');
  await rejects(as(alice, () => q(`select * from public.deliver_due_capsules()`)), /permission denied/, 'running delivery');

  // Due: the server opens it into the chat, once.
  await q(`update public.time_capsules set deliver_at = now() - interval '1 minute' where id = $1`, [cap.id]);
  const opened = await q(`select * from public.deliver_due_capsules()`);
  assert.deepEqual(opened.map((r) => r.id), [cap.id]);
  assert.equal((await q(`select * from public.deliver_due_capsules()`)).length, 0, 'only once');
  const msg = await as(bob, () => one(`select ciphertext, capsule_sealed_at, sender_id from public.messages where id = $1`, [cap.id]));
  assert.deepEqual([msg.ciphertext, msg.sender_id], ['bmV3', alice]);
  assert.ok(msg.capsule_sealed_at, 'marked as a capsule');
  await as(alice, () => q(`delete from public.time_capsules where id = $1`, [cap.id]));
  assert.equal((await q(`select 1 from public.time_capsules where id = $1`, [cap.id])).length, 1, 'an opened capsule stays');

  // Open now, by the sender only.
  const early = await seal(alice, "now() + interval '30 days'");
  await rejects(as(bob, () => q(`select public.open_capsule_now($1)`, [early.id])), /capsule_not_found/, 'partner opening it');
  const m = await as(alice, () => one(`select * from public.open_capsule_now($1)`, [early.id]));
  assert.equal(m.id, early.id);
  await q(`delete from public.messages where id = any($1)`, [[cap.id, early.id]]);
  await q(`delete from public.time_capsules where couple_id = $1`, [couple.id]);
});

console.log('\nNotifications');

await test('notification settings: mine alone, with sane quiet hours', async () => {
  await as(alice, () => q(`insert into public.notification_prefs (user_id, off, quiet_start, quiet_end, hide_preview) values ($1, '{messages}', 1320, 420, true)`, [alice]));
  assert.equal((await as(bob, () => q(`select * from public.notification_prefs where user_id = $1`, [alice]))).length, 0, 'partner can’t read mine');
  await rejects(as(bob, () => q(`insert into public.notification_prefs (user_id) values ($1)`, [carol])), /row-level security/, 'someone else’s');
  await rejects(as(bob, () => q(`insert into public.notification_prefs (user_id, quiet_start) values ($1, 60)`, [bob])), /quiet_pair/, 'half a window');
  await rejects(as(bob, () => q(`insert into public.notification_prefs (user_id, quiet_start, quiet_end) values ($1, 2000, 60)`, [bob])), /check/, 'past midnight');
  const mine = await as(alice, () => one(`update public.notification_prefs set off = '{}' where user_id = $1 returning off`, [alice]));
  assert.deepEqual(mine.off, []);
  await as(bob, () => q(`update public.notification_prefs set off = '{snaps}'`));
  assert.deepEqual((await one(`select off from public.notification_prefs where user_id = $1`, [alice])).off, [], 'bob’s update touched nothing of mine');
});

console.log('\nCatch-up');

await test('topic changes: stamped by either of us, read by the couple only, caught up from a cursor', async () => {
  const start = (await as(alice, () => one(`select public.changed_topics(null) as r`))).r;
  assert.deepEqual(start.topics, [], 'no cursor yet: nothing to catch up');
  const since = new Date(Date.now() - 30_000).toISOString();
  await as(bob, () => q(`select public.touch_topic('plan:lists')`));
  await as(bob, () => q(`select public.touch_topic('plan:lists')`));
  const r = (await as(alice, () => one(`select public.changed_topics($1) as r`, [since]))).r;
  assert.ok(r.topics.includes('plan:lists'), 'list changed');
  assert.ok(r.cursor, 'next cursor');
  const later = (await as(alice, () => one(`select public.changed_topics(now() + interval '1 second') as r`))).r;
  assert.deepEqual(later.topics, [], 'nothing after now');
  assert.equal((await as(carol, () => q(`select * from public.topic_changes where couple_id = $1`, [couple.id]))).length, 0, 'outsider sees none');
  const theirs = (await as(carol, () => one(`select public.changed_topics($1) as r`, [since]))).r;
  assert.ok(!theirs.topics.includes('plan:lists'), "our topics never reach another couple");
  await rejects(as(alice, () => q(`insert into public.topic_changes (couple_id, topic) values ($1, 'x')`, [couple.id])), /permission denied/, 'insert');
  await rejects(as(alice, () => q(`update public.topic_changes set changed_at = now()`)), /permission denied/, 'update');
  await as(dave, () => q(`select public.touch_topic('home')`)); // another couple (carol and dave)
  const ours = (await as(alice, () => one(`select public.changed_topics($1) as r`, [since]))).r;
  assert.ok(!ours.topics.includes('home'), "another couple's change never reaches us");
});

console.log('\nLeaving');

await test('unpair: removes everything we shared, frees both of us', async () => {
  await rejects(as(null, () => q(`select public.unpair()`)), /not_paired/, 'signed out');
  await as(alice, () => q(`select public.unpair()`));
  assert.equal((await q(`select count(*)::int as n from public.couples where id = $1`, [couple.id]))[0].n, 0, 'couple gone');
  for (const table of ['messages', 'calls', 'calendar_events', 'memories', 'future_letters', 'daily_questions', 'inside_jokes', 'snaps', 'plant_days', 'chat_keys', 'chat_key_wraps', 'chat_key_backups']) {
    const n = (await q(`select count(*)::int as n from public.${table} where couple_id = $1`, [couple.id]))[0].n;
    assert.equal(n, 0, `${table} cleared`);
  }
  assert.deepEqual((await as(bob, () => q(`select id from public.profiles`))).map((r) => r.id), [bob], 'no longer see each other');
  assert.equal((await as(carol, () => q(`select * from public.couples`))).length, 1, 'other couples untouched');
  await rejects(as(bob, () => q(`select public.unpair()`)), /not_paired/, 'already unpaired');
  assert.match((await as(alice, () => one(`select code from public.create_invite()`))).code, /-/, 'can pair again');
});

console.log('\nAdmin');

const [jonal, parul] = (
  await q(`select id from auth.users where email in ('jonalsuthar@gmail.com', 'parulsutradhar11@gmail.com') order by email`)
).map((r) => r.id);
const ALL = (await q(`select key from public.features order by sort`)).map((r) => r.key);
const [erin, frank] = (
  await q(`insert into auth.users (email, raw_user_meta_data) values
    ('erin.admin@example.com', '{"display_name":"Erin"}'), ('frank@example.com', '{"display_name":"Frank"}') returning id`)
).map((r) => r.id);
let newCouple;

await test('founders: approved, protected, admin, everything, and their messages still there', async () => {
  const rows = await q(`select user_id, status, protected, is_admin from public.user_access where user_id = any ($1) order by user_id = $2 desc`, [[jonal, parul], jonal]);
  assert.deepEqual(rows.map((r) => [r.status, r.protected, r.is_admin]), [['approved', true, true], ['approved', true, false]]);
  for (const who of [jonal, parul]) {
    const access = (await as(who, () => one(`select public.my_access() as a`))).a;
    assert.equal(access.status, 'approved');
    assert.deepEqual(access.features, ALL);
    assert.equal((await as(who, () => q(`select body from public.messages where body = 'before admin'`))).length, 1);
  }
});

await test('sign-up: waits for approval, sees nothing, cannot invite', async () => {
  const access = (await as(erin, () => one(`select public.my_access() as a`))).a;
  assert.equal(access.status, 'pending');
  assert.deepEqual(access.features, []);
  await rejects(as(erin, () => q(`select public.create_invite()`)), /not_approved/, 'invite');
  assert.equal(await as(erin, () => one(`select public.current_couple_id() as c`)).then((r) => r.c), null);
});

await test('admin tools: only for admins', async () => {
  for (const fn of [`public.admin_stats()`, `public.admin_list_people()`, `public.admin_decide('${erin}', 'approved')`]) {
    await rejects(as(alice, () => q(`select ${fn}`)), /not_admin/, fn);
  }
  await rejects(as(alice, () => q(`update public.user_access set status = 'approved' where user_id = $1`, [erin])), null, 'direct write');
  assert.equal((await as(alice, () => q(`select * from public.user_access`))).length, 1, 'only my own row');
});

await test('approve: a plan gives its features; the couple shares the overlap', async () => {
  await as(jonal, () => q(`select public.admin_decide($1, 'approved', 'starter')`, [erin]));
  await as(jonal, () => q(`select public.admin_decide($1, 'approved', null, $2)`, [frank, ['chat', 'countdowns', 'memories']]));
  const { code } = await as(erin, () => one(`select code from public.create_invite()`));
  newCouple = await as(frank, () => one(`select * from public.redeem_invite($1)`, [code]));
  const features = (await as(erin, () => one(`select public.my_access() as a`))).a.features;
  assert.deepEqual(features, ['chat', 'countdowns']);
  await as(erin, () => q(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'hi')`, [newCouple.id, erin]));
  await rejects(
    as(frank, () => q(`insert into public.memories (couple_id, created_by, title, happened_on) values ($1, $2, 'x', current_date)`, [newCouple.id, frank])),
    /row-level security/,
    'memories not granted',
  );
});

await test('couple features: one edit, both partners', async () => {
  await as(jonal, () => q(`select public.admin_set_couple_features($1, null, $2)`, [newCouple.id, ['chat', 'calls', 'memories']]));
  for (const who of [erin, frank]) {
    assert.deepEqual((await as(who, () => one(`select public.my_access() as a`))).a.features, ['chat', 'calls', 'memories']);
  }
  await rejects(
    as(erin, () => q(`insert into public.countdowns (couple_id, created_by, title, on_date) values ($1, $2, 'x', current_date)`, [newCouple.id, erin])),
    /row-level security/,
    'countdowns taken away',
  );
});

await test('kill switch: pauses a feature for everyone but the founders', async () => {
  await as(jonal, () => q(`select public.admin_set_feature('chat', false, 'Back soon')`));
  await rejects(
    as(erin, () => q(`insert into public.messages (couple_id, sender_id, body) values ($1, $2, 'hi')`, [newCouple.id, erin])),
    /row-level security/,
    'chat paused',
  );
  assert.equal((await as(erin, () => one(`select public.my_access() as a`))).a.paused.chat, 'Back soon');
  assert.ok((await as(jonal, () => one(`select public.my_access() as a`))).a.features.includes('chat'), 'founders keep chat');
  await as(jonal, () => q(`select public.admin_set_feature('chat', true)`));
});

await test('emergency stop: a feature off for everyone, the founders too, and the database refuses it', async () => {
  await rejects(as(erin, () => q(`select public.admin_stop_feature('house', true)`)), /admin|permission|not allowed/i, 'not an admin');
  await as(jonal, () => q(`select public.admin_stop_feature('house', true, 'Fixing something')`));
  const me = (await as(jonal, () => one(`select public.my_access() as a`))).a;
  assert.ok(!me.features.includes('house'), 'founders lose it too');
  assert.equal(me.paused.house, 'Fixing something', 'and see why');
  await rejects(as(jonal, () => q(`select public.set_house_item('tv', '{"on":true}'::jsonb, 0)`)), /feature off/, 'the database refuses old apps');
  await as(jonal, () => q(`select public.admin_stop_feature('house', false)`));
  assert.ok((await as(jonal, () => one(`select public.my_access() as a`))).a.features.includes('house'), 'back again');
});

await test('our money: earned by doing things, spent on things, the server decides the amounts', async () => {
  const earn = (who, reason, ref) => as(who, () => one(`select public.earn($1, $2) as r`, [reason, ref])).then((x) => x.r);
  const spend = (who, item, ref) => as(who, () => one(`select public.spend($1, $2) as r`, [item, ref])).then((x) => x.r);
  assert.deepEqual(await earn(jonal, 'dinner', 'dinner:1'), { balance: 400, added: 400 });
  assert.equal((await earn(parul, 'dinner', 'dinner:1')).added, 0, 'the same dinner never pays twice');
  assert.equal((await earn(parul, 'daily', 'daily:parul:2026-11-22')).balance, 650, 'one balance for the two of us');
  // Caps: three dinners a day.
  await earn(jonal, 'dinner', 'dinner:2');
  await earn(jonal, 'dinner', 'dinner:3');
  assert.equal((await earn(jonal, 'dinner', 'dinner:4')).why, 'cap');
  await rejects(earn(jonal, 'lottery', 'x:1'), /bad reason/, 'only what the list pays for');
  await rejects(earn(jonal, 'dinner', 'bad ref!'), /bad ref/, 'refs are plain');
  // Spending.
  assert.deepEqual(await spend(parul, 'bread', 'bread:1'), { balance: 1370, spent: 80 });
  assert.equal((await spend(parul, 'bread', 'bread:1')).spent, 0, 'the same purchase never charges twice');
  await rejects(spend(parul, 'furniture:castle', 'f:1'), /bad item/, 'only what the list sells');
  assert.equal((await spend(jonal, 'furniture:bookshelf', 'shelf:0')).balance, 670);
  await rejects(spend(jonal, 'furniture:bookshelf', 'shelf:9'), /not enough/, 'not more than we have');
  const ledger = await as(jonal, () => q(`select reason, delta from public.wallet_ledger order by id`));
  assert.ok(ledger.some((r) => r.reason === 'spend:bread' && r.delta === -80), 'every change is written down');
  // Nobody else sees it or touches it.
  assert.equal((await as(erin, () => q(`select * from public.wallets`))).length, 0, 'outsider reads nothing');
  await rejects(as(jonal, () => q(`update public.wallets set balance = 99999`)), /permission denied/, 'no setting the balance');
  await rejects(as(jonal, () => q(`insert into public.wallet_ledger (couple_id, delta, reason, ref) select couple_id, 500, 'daily', 'x' from public.wallets`)), /permission denied/, 'no writing the ledger');
});

await test('app settings: everyone reads, only admins change them', async () => {
  await as(jonal, () => q(`select public.admin_set_config('required_update_after', '"2026-11-22T10:00:00Z"'::jsonb)`));
  const row = await as(erin, () => one(`select value from public.app_config where key = 'required_update_after'`));
  assert.equal(row.value, '2026-11-22T10:00:00Z');
  await rejects(as(erin, () => q(`select public.admin_set_config('required_update_after', '"x"'::jsonb)`)), /admin|permission|not allowed/i, 'not an admin');
  await rejects(as(erin, () => q(`update public.app_config set value = '"x"'`)), /permission denied/, 'direct write');
});

await test('protected: no admin action can touch the founders', async () => {
  await rejects(as(jonal, () => q(`select public.admin_decide($1, 'suspended')`, [parul])), /protected/, 'suspend');
  const founders = await one(`select id from public.couples where user_a_id = $1`, [jonal]);
  await rejects(as(jonal, () => q(`select public.admin_set_couple_features($1, 'starter')`, [founders.id])), /protected/, 'features');
});

await test('suspend: the couple closes for them; reinstating opens it again', async () => {
  await as(jonal, () => q(`select public.admin_decide($1, 'suspended', null, null, 'Spam')`, [frank]));
  assert.equal((await as(frank, () => q(`select * from public.messages`))).length, 0);
  assert.equal((await as(frank, () => one(`select public.my_access() as a`))).a.reason, 'Spam');
  assert.deepEqual((await as(erin, () => one(`select public.my_access() as a`))).a.features, [], 'partner suspended → nothing shared works');
  await as(jonal, () => q(`select public.admin_decide($1, 'approved')`, [frank]));
  assert.equal((await as(frank, () => q(`select * from public.messages`))).length, 1);
});

await test('stats, people and audit', async () => {
  const stats = (await as(jonal, () => one(`select public.admin_stats() as s`))).s;
  assert.equal(stats.people, (await one(`select count(*)::int as n from public.profiles`)).n);
  assert.equal(stats.couples, (await one(`select count(*)::int as n from public.couples`)).n);
  assert.equal(stats.by_status.approved + (stats.by_status.pending ?? 0), stats.people);
  const people = await as(jonal, () => q(`select * from public.admin_list_people(null, 'erin.admin')`));
  assert.equal(people.length, 1);
  assert.equal(people[0].partner_name, 'Frank');
  const log = await as(jonal, () => q(`select action from public.admin_audit_log(50)`));
  assert.ok(log.some((r) => r.action === 'decide:suspended'));
  assert.ok(log.some((r) => r.action === 'feature_switch'));
});

await test('quizzes: one round of each game a day, answers private until we have both answered', async () => {
  const founders = await one(`select id from public.couples where user_a_id = $1`, [jonal]);
  const today = await as(jonal, () => q(`select * from public.todays_quizzes()`));
  assert.deepEqual(today.map((r) => r.kind).sort(), ['know_me', 'most_likely', 'rate_it', 'this_or_that']);
  for (const r of today) {
    assert.equal(r.questions.length, 8);
    assert.deepEqual(r.items.map((x) => x.id), r.questions, 'questions spelled out in order');
  }
  const again = await as(parul, () => q(`select * from public.todays_quizzes()`));
  assert.deepEqual(again.map((r) => r.id).sort(), today.map((r) => r.id).sort(), 'the same rounds for both of us');
  const knowMe = today.find((r) => r.kind === 'know_me');
  assert.ok([jonal, parul].includes(knowMe.subject_id));
  const tomorrow = await as(jonal, () => q(`select * from public.todays_quizzes(current_date + 1)`));
  assert.notEqual(tomorrow.find((r) => r.kind === 'know_me').subject_id, knowMe.subject_id, 'know me takes turns');
  const used = today.find((r) => r.kind === 'this_or_that').questions;
  assert.ok(!tomorrow.find((r) => r.kind === 'this_or_that').questions.some((id) => used.includes(id)), 'new questions every day');
  await rejects(as(jonal, () => q(`select * from public.todays_quizzes(current_date + 5)`)), /date_out_of_range/, 'only around today');
  await rejects(
    as(jonal, () => q(`insert into public.quiz_rounds (couple_id, kind, created_by, questions) values ($1, 'this_or_that', $2, '{t01}')`, [founders.id, jonal])),
    /permission denied/,
    'rounds only come from todays_quizzes',
  );

  const r = today.find((x) => x.kind === 'rate_it');
  await rejects(as(jonal, () => q(`insert into public.quiz_answers (round_id, answers) values ($1, '{1,2}')`, [r.id])), /row-level security/, 'wrong number of answers');
  await rejects(as(jonal, () => q(`insert into public.quiz_answers (round_id, answers) values ($1, '{1,2,3,4,5,6,7,11}')`, [r.id])), /quiz_answers_range/, 'out of range');
  await as(jonal, () => q(`insert into public.quiz_answers (round_id, answers) values ($1, '{7,7,7,7,7,7,7,7}')`, [r.id]));
  await rejects(as(jonal, () => q(`update public.quiz_answers set answers = '{1,1,1,1,1,1,1,1}' where round_id = $1`, [r.id])), /permission denied/, 'sealed');
  assert.equal((await as(parul, () => q(`select * from public.quiz_answers`))).length, 0, 'partner can’t read my picks');
  let mine = (await as(parul, () => q(`select * from public.quiz_history()`))).find((x) => x.id === r.id);
  assert.equal(mine.partner_done, true);
  assert.equal(mine.partner_answers, null, 'hidden until I answer too');
  await as(parul, () => q(`insert into public.quiz_answers (round_id, answers) values ($1, '{8,3,7,7,10,1,2,3}')`, [r.id]));
  mine = (await as(parul, () => q(`select * from public.quiz_history()`))).find((x) => x.id === r.id);
  assert.deepEqual(mine.partner_answers, [7, 7, 7, 7, 7, 7, 7, 7]);
  assert.deepEqual(mine.my_answers, [8, 3, 7, 7, 10, 1, 2, 3]);
  assert.equal((await as(erin, () => q(`select * from public.quiz_history()`))).length, 0, 'outsider');
  const bank = await one(`select count(*) filter (where kind = 'know_me')::int as k, count(*) filter (where kind = 'this_or_that')::int as t,
    count(*) filter (where kind = 'most_likely')::int as m, count(*) filter (where kind = 'rate_it')::int as r from public.quiz_questions`);
  console.log('      question bank:', bank);
});

await test('birthday story: read-only, kept in Memories, nobody else ever', async () => {
  const room = await one(`select * from public.birthday_rooms`);
  assert.equal(room.from_id, jonal);
  assert.equal(room.for_id, parul);
  assert.ok(room.memory_id, 'every story has its memory');
  const memory = await as(parul, () => one(`select * from public.memories where id = $1`, [room.memory_id]));
  assert.equal(memory.body, 'Our birthday story. Open it any time.');
  assert.equal((await as(jonal, () => q(`select id from public.birthday_rooms where memory_id = $1`, [room.memory_id]))).length, 1);
  assert.equal((await as(parul, () => q(`select id from public.birthday_rooms where memory_id = $1`, [room.memory_id]))).length, 1);
  assert.equal((await as(erin, () => q(`select id from public.birthday_rooms`))).length, 0, 'outsider');
  assert.ok((await as(parul, () => one(`select public.birthday_totals() as t`))).t);

  // Kept as it was.
  await rejects(as(jonal, () => q(`update public.birthday_rooms set content = '{}' where id = $1`, [room.id])), /permission denied/, 'maker edits');
  await rejects(as(parul, () => q(`update public.birthday_rooms set content = '{}' where id = $1`, [room.id])), /permission denied/, 'she edits');
  await rejects(as(parul, () => q(`delete from public.birthday_rooms`)), /permission denied/, 'delete');
  await rejects(as(parul, () => q(`select public.birthday_keep($1)`, [room.id])), /does not exist/, 'the day’s functions are gone');
});

await test('our house: both of us change things, through the version check; nobody else sees them', async () => {
  assert.ok((await one(`select features from public.plans where id = 'full'`)).features.includes('house'));
  const set = (who, key, state, version) => as(who, () => one(`select public.set_house_item($1, $2::jsonb, $3) as v`, [key, state === null ? null : JSON.stringify(state), version]));
  // The same thing saved again within 200 ms is refused (the flood guard): space them out.
  const pause = () => new Promise((res) => setTimeout(res, 250));
  assert.equal((await set(jonal, 'floor_lamp', { on: false }, 0)).v, 1);
  await rejects(set(parul, 'floor_lamp', { on: true }, 1), /too fast/, 'saved again straight away: refused, before any lock');
  await pause();
  assert.equal((await set(parul, 'floor_lamp', { on: true }, 1)).v, 2, 'partner changes it');
  await pause();
  await rejects(set(jonal, 'floor_lamp', { on: false }, 1), /stale/, 'a change made on an old version');
  await rejects(set(jonal, 'floor_lamp', { on: false }, 0), /stale/, 'adding what is already there');
  const rows = await as(jonal, () => q(`select item_key, state, version, updated_by from public.house_items`));
  assert.deepEqual(rows.map((r) => [r.item_key, r.state.on, r.version, r.updated_by]), [['floor_lamp', true, 2, parul]]);
  assert.equal((await as(erin, () => q(`select item_key from public.house_items`))).length, 0, 'outsider reads nothing');
  await rejects(set(erin, 'floor_lamp', { on: false }, 1), /not paired|feature off/, 'outsider writes nothing');

  // Only through the function, and only sane keys and states.
  await rejects(as(jonal, () => q(`update public.house_items set state = '{}'`)), /permission denied/, 'direct update');
  await rejects(as(jonal, () => q(`insert into public.house_items (couple_id, item_key, state) select couple_id, 'x', '{}' from public.house_items limit 1`)), /permission denied/, 'direct insert');
  await rejects(as(jonal, () => q(`delete from public.house_items`)), /permission denied/, 'direct delete');
  await rejects(set(jonal, 'Bad Key!', {}, 0), /bad key/, 'key');
  await rejects(as(jonal, () => q(`select public.set_house_item('sofa', '[1]'::jsonb, 0)`)), /bad state/, 'not an object');
  await rejects(set(jonal, 'sofa', { junk: 'x'.repeat(3000) }, 0), /bad state/, 'too big');

  // Taking something away needs the version too.
  await set(jonal, 'add:plantpot:ab12cd', { x: 1, z: 1 }, 0);
  await pause();
  await rejects(set(parul, 'add:plantpot:ab12cd', null, 5), /stale/, 'remove on an old version');
  assert.equal((await set(parul, 'add:plantpot:ab12cd', null, 1)).v, 0);
  assert.equal((await as(jonal, () => q(`select item_key from public.house_items where item_key like 'add:%'`))).length, 0);

});

await test('isle rooms: anyone with a name, only seated people save, saves go forwards', async () => {
  const anon = async (fn) => {
    await db.exec(`reset role; set role anon; select set_config('request.jwt.claim.sub', '', false);`);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role;`);
    }
  };
  const call = (sql, params) => anon(async () => (await q(sql, params))[0].r);
  // save_isle_room turns away a second save within 100 ms.
  const pause = () => new Promise((res) => setTimeout(res, 150));
  const A = { pid: 'aaaaaaaa-1111', key: 'key-of-asha-0123456789' };
  const B = { pid: 'bbbbbbbb-2222', key: 'key-of-ravi-0123456789' };
  const C = { pid: 'cccccccc-3333', key: 'key-of-neel-0123456789' };

  const room = await call(`select public.create_isle_room('  Asha  ', $1, $2, 'guest-03') r`, [A.pid, A.key]);
  assert.match(room.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.deepEqual(room.seats, [{ id: A.pid, name: 'Asha', face: 'guest-03' }]);
  assert.equal(room.status, 'lobby');
  await rejects(call(`select public.create_isle_room('', $1, $2) r`, [A.pid, A.key]), /name needed/, 'no name');
  await rejects(call(`select public.create_isle_room('X', 'bad id!', $1) r`, [A.key]), /bad player/, 'bad id');

  // The tables themselves are shut, to anon and signed in alike.
  await rejects(anon(() => q(`select * from public.isle_rooms`)), /permission denied/, 'anon select');
  await rejects(anon(() => q(`select * from public.isle_room_keys`)), /permission denied/, 'anon keys');
  await rejects(as(jonal, () => q(`select * from public.isle_rooms`)), /permission denied/, 'user select');
  await rejects(anon(() => q(`select public.isle_room_holds($1, $2, $3)`, [room.code, A.pid, A.key])), /permission denied/, 'helper');

  // Joining: a lower-case code is fine; the same person again keeps one seat; someone else's id needs their key.
  const r2 = await call(`select public.join_isle_room(lower($1), 'Ravi', $2, $3) r`, [room.code, B.pid, B.key]);
  assert.deepEqual(r2.seats.map((s) => s.name), ['Asha', 'Ravi']);
  assert.equal(r2.seats[1].face, undefined, 'no face picked');
  // Again in the lobby: a new name and face; an unknown face is left out.
  const r3 = await call(`select public.join_isle_room($1, 'Ravi K', $2, $3, 'guest-07') r`, [room.code, B.pid, B.key]);
  assert.deepEqual(r3.seats[1], { id: B.pid, name: 'Ravi K', face: 'guest-07' });
  const r4 = await call(`select public.join_isle_room($1, 'Ravi', $2, $3, '../evil') r`, [room.code, B.pid, B.key]);
  assert.deepEqual(r4.seats[1], { id: B.pid, name: 'Ravi' });
  // An older page, without a face, still works.
  assert.equal((await call(`select public.join_isle_room($1, 'Ravi', $2, $3) r`, [room.code, B.pid, B.key])).seats.length, 2);
  await rejects(call(`select public.join_isle_room($1, 'Imp', $2, $3) r`, [room.code, B.pid, C.key]), /not your seat/, 'stolen id');
  await rejects(call(`select public.join_isle_room('ZZZZZZ', 'Neel', $1, $2) r`, [C.pid, C.key]), /no room/, 'no room');
  assert.equal(await call(`select public.get_isle_room('ZZZZZZ') r`), null);
  const seen = await call(`select public.get_isle_room($1) r`, [room.code]);
  assert.equal(JSON.stringify(seen).includes(A.key), false, 'keys never shown');

  // Dealing: the host only, with everyone seated at the table as a person.
  const players = (ids) => ids.map((id) => ({ id, bot: id.startsWith('bot:') }));
  const state = (mv, ids = [A.pid, B.pid, 'bot:meera', 'bot:kabir']) => JSON.stringify({ mv, phase: 'main', players: players(ids) });
  const start = (who, s) => call(`select public.start_isle_room($1, $2, $3, $4::jsonb) r`, [room.code, who.pid, who.key, s]);
  await rejects(start(B, state(0)), /host only/, 'not host');
  await rejects(start(A, state(0, [A.pid, 'bot:a', 'bot:b', 'bot:c'])), /bad seats/, 'left out');
  await rejects(start(A, JSON.stringify({ mv: 0, players: [{ id: A.pid, bot: false }, { id: B.pid, bot: false }, { id: 'x', bot: true }, { id: 'bot:c', bot: true }] })), /bad seats/, 'odd bot');
  const game = await start(A, state(0));
  await rejects(call(`select public.join_isle_room($1, 'Neel', $2, $3) r`, [room.code, C.pid, C.key]), /already started/, 'late');
  // Back in with my key after the deal.
  assert.equal((await call(`select public.join_isle_room($1, '', $2, $3) r`, [room.code, B.pid, B.key])).status, 'playing');

  // Saving: seated, with the key, the right game, further on.
  const save = (who, mv, g = game) => call(`select public.save_isle_room($1, $2, $3, $4, $5::jsonb) r`, [room.code, who.pid, who.key, g, state(mv)]);
  await pause();
  assert.equal(await save(B, 1), 1);
  await pause();
  await rejects(save(A, 1), /stale/, 'not further on');
  await rejects(save(C, 5), /not your seat/, 'not seated');
  await rejects(call(`select public.save_isle_room($1, $2, $3, $4, $5::jsonb) r`, [room.code, A.pid, B.key, game, state(5)]), /not your seat/, 'wrong key');
  await pause();
  await rejects(save(A, 6, '00000000-0000-0000-0000-000000000000'), /stale/, 'another game');
  await pause();
  assert.equal(await save(A, 2), 2);
  const after = await call(`select public.get_isle_room($1) r`, [room.code]);
  assert.equal(after.version, 2);
  assert.equal(after.game, game);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
await db.close();
