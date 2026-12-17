// npm test: every migration run in PGlite (Postgres in WebAssembly, no Docker), with small
// stand-ins for Supabase's auth and storage schemas and its roles, then a check of who can do what.
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

test("row-level security, publishing rules, the activity log and the sign-up gate", async () => {

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role supabase_auth_admin nologin; create role service_role nologin;
  grant usage on schema public to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
  create schema auth; grant usage on schema auth to anon, authenticated;
  create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
  grant execute on function auth.jwt() to anon, authenticated;
  create schema storage; grant usage on schema storage to anon, authenticated;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id serial primary key, bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant all on storage.objects to anon, authenticated;
  grant usage on all sequences in schema storage to anon, authenticated;
  -- PGlite has neither pg_cron nor pgvector: a do-nothing scheduler, and vectors as real[] with a
  -- cosine-distance <=> (the HNSW indexes are dropped; the queries and policies are what's tested)
  create schema cron; create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
  create schema extensions;
  create function extensions.cosdist(a real[], b real[]) returns float8 language sql immutable as
    'select 1 - (select sum(x*y) from unnest(a, b) t(x, y)) / nullif(sqrt((select sum(x*x) from unnest(a) x)) * sqrt((select sum(y*y) from unnest(b) y)), 0)';
  create operator extensions.<=> (leftarg = real[], rightarg = real[], function = extensions.cosdist);
`);
const stand_ins = (sql) =>
  sql
    .replace(/create extension if not exists (pg_cron|vector)[^;]*;/g, "")
    .replace(/extensions\.vector\(\d+\)|extensions\.vector\b/g, "real[]")
    .replace(/create index \w+ on \w+ using hnsw[^;]*;/g, "");
const dir = new URL("./migrations/", import.meta.url);
for (const f of readdirSync(dir).sort()) await db.exec(stand_ins(readFileSync(new URL(f, dir), "utf8")));

// run as a role, signed in as an email in a session (or not)
const SESSION = "00000000-0000-4000-8000-000000000001";
async function as(role, email, sql, params, session = SESSION) {
  await db.exec(`reset role; select set_config('request.jwt.claims', '${email ? JSON.stringify({ email, session_id: session }) : ""}', false); set role ${role};`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec("reset role");
  }
}
const admin = (sql, p) => as("authenticated", "Heirestates.FH@gmail.com", sql, p);
const stranger = (sql, p) => as("authenticated", "someone@else.com", sql, p);
const anon = (sql, p) => as("anon", null, sql, p);
const fails = async (fn, why) => assert.match(await fn().then(() => "no error", (e) => e.message), why);

// the second step: until this session has passed it, even a listed admin sees nothing
assert.equal((await admin("select count(*)::int n from admin_users"))[0].n, 0, "password alone isn't enough");
await db.exec(`insert into second_factor (session_id, email, verified_at) values ('${SESSION}', 'heirestates.fh@gmail.com', now())`);
assert.equal((await as("authenticated", "heirestates.fh@gmail.com", "select count(*)::int n from second_factor"))[0].n, 0, "nobody signed in reads the codes");
assert.equal((await as("authenticated", "heirestates.fh@gmail.com", "select count(*)::int n from admin_users", [], "00000000-0000-4000-8000-000000000002"))[0].n, 0, "another session must pass on its own");

// admins, and only admins
assert.equal((await admin("select count(*)::int n from admin_users"))[0].n, 1);
assert.equal((await stranger("select count(*)::int n from admin_users"))[0].n, 0);
await fails(() => stranger("insert into listings (slug, title, type) values ('x', 'X', 'lot')"), /row-level security/);
await fails(() => admin("update admin_users set active = false"), /own account/);
await admin("insert into admin_users (email, name) values ('agent@example.com', 'An Agent')");
assert.equal((await admin("select on_website from admin_users where email = 'agent@example.com'"))[0].on_website, true, "a new account is offered on the website");
await fails(() => admin("insert into admin_users (email, name) values ('Upper@Example.com', 'Bad')"), /check constraint/);

// listings: drafts, then the rules for publishing
const [{ id }] = await admin("insert into listings (slug, title, type, project, owner_authority) values ('corner-lot', 'Corner lot', 'lot', 'wave', true) returning id, project");
assert.equal((await admin("select project from listings where id = $1", [id]))[0].project, null, "non-project types lose their project");
await fails(() => admin("update listings set published = true where id = $1", [id]), /broker/);
await admin("insert into settings (key, value) values ('broker_name', 'A. Broker'), ('broker_prc_no', '0001234')");
await admin("update listings set published = true, published_at = '2000-01-01' where id = $1", [id]);
const live = (await admin("select published_at from listings where id = $1", [id]))[0].published_at;
assert.ok(live > new Date("2020-01-01"), "published_at is the server's, not the client's");
await fails(() => admin("update listings set slug = 'other' where id = $1", [id]), /can't change/);
await fails(() => admin("insert into listings (slug, title, type, project, published) values ('u1', 'Unit', 'project_unit', 'wave', true)"), /lts_before_publishing/);
await fails(() => admin("insert into listings (slug, title, type) values ('u2', 'Unit', 'project_unit')"), /project_unit_has_project/);
await fails(() => admin("insert into listings (slug, title, type, published) values ('r1', 'Rental', 'rental', true)"), /authority_before_publishing/);
await fails(() => admin("insert into listings (slug, title, type, price_max) values ('r2', 'Rental', 'rental', 5)"), /range_has_minimum/);
await fails(() => admin("insert into listings (slug, title, type) values ('Bad Slug', 'Bad', 'lot')"), /slug_check/);
await admin("insert into listings (slug, title, type, project, lts_no, published, status) values ('wave-12f', 'Studio 12F', 'project_unit', 'wave', 'LTS-1', true, 'available')");
await admin("insert into listings (slug, title, type, project, lts_no, published, status) values ('wave-hidden', 'Hidden', 'project_unit', 'wave', 'LTS-1', true, 'hidden')");
await admin("insert into listings (slug, title, type) values ('draft', 'Draft', 'resale')");
await admin("insert into listing_photos (listing_id, storage_key, sort) values ($1, $2, 0)", [id, `${id}/a.webp`]);
const draftId = (await admin("select id from listings where slug = 'draft'"))[0].id;
await admin("insert into listing_photos (listing_id, storage_key) values ($1, $2)", [draftId, `${draftId}/b.webp`]);

// what the public sees
assert.equal((await anon("select count(*)::int n from listings"))[0].n, 0, "anon reads no table");
assert.equal((await anon("select count(*)::int n from leads"))[0].n, 0);
const all = await anon("select slug, cover from public_listings()");
assert.deepEqual(all.map((l) => l.slug).sort(), ["corner-lot", "wave-12f"]);
assert.equal(all.find((l) => l.slug === "corner-lot").cover, `${id}/a.webp`);
assert.deepEqual((await anon("select slug from public_listings('wave')")).map((l) => l.slug), ["wave-12f"]);
// featured ones come first, marked; a featured draft or hidden one still isn't shown
await admin("update listings set featured = true where slug in ('wave-12f', 'draft', 'wave-hidden')");
await admin("update listings set published_at = now() - interval '1 day' where slug = 'wave-12f'");
const ranked = await anon("select slug, featured from public_listings()");
assert.deepEqual(ranked.map((l) => [l.slug, l.featured]), [["wave-12f", true], ["corner-lot", false]], "featured first, even when older");
await admin("update listings set featured = false");
const one = (await anon("select public_listing('corner-lot') j"))[0].j;
assert.equal(one.broker.prc, "0001234");
assert.equal(one.photos[0].key, `${id}/a.webp`);
assert.equal(one.listing.id, undefined, "no internal ids");
assert.equal((await anon("select public_listing('draft') j"))[0].j, null);
assert.equal((await anon("select public_listing('wave-hidden') j"))[0].j, null);
await fails(() => anon("select is_admin()"), /permission denied/);
await fails(() => anon("select before_user_created('{}')"), /permission denied/);

// photos: public only while their listing is
await db.exec(`insert into storage.objects (bucket_id, name) values ('listing-photos', '${id}/a.webp'), ('listing-photos', '${draftId}/b.webp'), ('other', 'x')`);
assert.deepEqual((await anon("select name from storage.objects")).map((o) => o.name), [`${id}/a.webp`]);
assert.equal((await admin("select count(*)::int n from storage.objects"))[0].n, 2);

// the activity log
const log = await admin("select entity, entity_id, user_email, action, changes from activity order by id");
const pub = log.find((r) => r.entity === "listings" && r.action === "update");
assert.deepEqual(pub.changes.published, [false, true]);
assert.equal(pub.user_email, "Heirestates.FH@gmail.com");
assert.ok(log.some((r) => r.entity === "settings" && r.entity_id === "broker_name"));
await fails(() => admin("delete from activity"), /permission denied/);
await fails(() => admin("update activity set action = 'x'"), /permission denied/);

// leads: who gets them, and deletion on request
const agentId = (await admin("select id from admin_users where email = 'agent@example.com'"))[0].id;
await admin("update listings set agent_id = $1 where id = $2", [agentId, id]);
await admin("insert into settings (key, value) values ('default_agent_id', '1')");
const [viaListing] = await admin("insert into leads (source_site, listing_id, name, mobile, email, consent_at) values ('main', $1, 'Juan', '0917', 'j@x.co', now()) returning id, agent_id", [id]);
assert.equal(viaListing.agent_id, agentId, "a listing's lead goes to its agent");
const [general] = await admin("insert into leads (source_site, name, mobile, email, consent_at) values ('wave', 'Ana', '0918', 'a@x.co', now()) returning id, agent_id");
assert.equal(general.agent_id, 1, "anything else goes to the default agent");
await fails(() => admin("update leads set stage = 'lost' where id = $1", [general.id]), /lost_has_reason/);
await admin("update leads set stage = 'lost', lost_reason = 'Bought elsewhere' where id = $1", [general.id]);
const lead = viaListing.id;
await admin("insert into lead_notes (lead_id, body) values ($1, 'Called, prefers the 12th floor')", [lead]);
await admin("update lead_notes set pinned = true, color = 'pink' where lead_id = $1", [lead]);
await fails(() => admin("update lead_notes set color = 'purple'"), /check constraint/);
await admin("insert into lead_files (lead_id, folder, file_path, file_name) values ($1, 'ids', $2, 'passport.pdf')", [lead, `${lead}/x-passport.pdf`]);
await fails(() => admin("insert into lead_files (lead_id, folder, file_path, file_name) values ($1, 'secret', $2, 'a.pdf')", [lead, `${lead}/y.pdf`]), /check constraint/);
assert.equal((await stranger("select count(*)::int n from lead_files"))[0].n, 0, "only admins see a client's files");

// reserved: the 30-day clock starts, papers are checked off, the follow-up picture adds up
await admin("update leads set stage = 'reserved', temperature = 'hot' where id = $1", [lead]);
assert.ok((await admin("select reserved_at from leads where id = $1", [lead]))[0].reserved_at, "reserving starts the clock");
await admin("insert into lead_checklist (lead_id, item, status) values ($1, 'ids', 'verified')", [lead]);
await fails(() => admin("insert into lead_checklist (lead_id, item, status) values ($1, 'income', 'rejected')", [lead]), /rejected_has_reason/);
await fails(() => admin("update leads set temperature = 'lukewarm' where id = $1", [lead]), /check constraint/);
await admin("insert into reminders (lead_id, due_at, body) values ($1, now() + interval '1 day', 'Collect the payslips')", [lead]);
const [ov] = await admin("select * from lead_overview where id = $1", [lead]);
assert.equal(ov.papers_verified, 1);
assert.equal(ov.next_step, "Collect the payslips");
assert.ok(ov.last_contact_at, "a note and a stage change count as contact");
assert.equal((await stranger("select count(*)::int n from lead_overview"))[0].n, 0, "the view keeps RLS");
await admin("update leads set stage = 'viewing' where id = $1", [lead]);
assert.equal((await admin("select reserved_at from leads where id = $1", [lead]))[0].reserved_at, null, "back a stage stops the clock");
// Looking / in search: an open stage after Contacted; from Reserved it stops the clock too
await admin("update leads set stage = 'reserved' where id = $1", [lead]);
await admin("update leads set stage = 'searching' where id = $1", [lead]);
assert.equal((await admin("select reserved_at from leads where id = $1", [lead]))[0].reserved_at, null, "searching stops the clock");
// a lead that started on WhatsApp: no email, no website consent
await admin("insert into leads (source_site, name, mobile) values ('whatsapp', 'Ana', '+639181112222')");
// from the website's form: who referred them, or the agent they asked for, kept short
await fails(() => admin("insert into leads (source_site, name, mobile, referred_by) values ('main', 'Long', '+639181112223', repeat('x', 101))"), /check constraint/);
await admin("insert into reminders (lead_id, due_at, body) values ($1, now(), 'Call Juan back')", [lead]);
await admin("update leads set stage = 'contacted' where id = $1", [lead]);
assert.ok((await admin("select count(*)::int n from activity where lead_id = $1", [lead]))[0].n >= 4);
await fails(() => anon("select delete_lead($1)", [lead]), /permission denied/);
// WhatsApp: a chat finds its lead by mobile; only the Worker writes messages; deletion takes the chat
await admin("update leads set mobile = '0917 123 4567' where id = $1", [lead]);
await db.exec("reset role");
const [{ id: chatId, lead_id: chatLead }] = (await db.query("insert into wa_threads (wa_id, name) values ('639171234567', 'Juan') returning id, lead_id")).rows;
assert.equal(chatLead, lead, "0917… on the form is 63917… on WhatsApp");
await db.query("insert into wa_messages (thread_id, direction, body) values ($1, 'in', 'Hi')", [chatId]);
assert.equal((await admin("select count(*)::int n from wa_messages"))[0].n, 1);
assert.equal((await stranger("select count(*)::int n from wa_messages"))[0].n, 0);
assert.equal((await stranger("select count(*)::int n from wa_threads"))[0].n, 0);
await fails(() => admin("insert into wa_messages (thread_id, direction, body) values ($1, 'out', 'forged')", [chatId]), /permission denied/);
await fails(() => admin("update wa_messages set body = 'x'"), /permission denied/);
await fails(() => admin("update wa_threads set wa_id = '639999999999'"), /permission denied/);
await admin("update wa_threads set unread = 0, lead_id = $1 where id = $2", [lead, chatId]);
await admin("select delete_lead($1)", [lead]);
assert.equal((await admin("select count(*)::int n from leads where id = $1", [lead]))[0].n, 0);
assert.equal((await admin("select count(*)::int n from lead_notes"))[0].n, 0, "its notes go with it");
assert.equal((await admin("select count(*)::int n from lead_files"))[0].n, 0, "and its files' rows");
assert.equal((await admin("select count(*)::int n from wa_messages"))[0].n, 0, "and its WhatsApp chat");
assert.equal((await admin("select count(*)::int n from activity where lead_id = $1", [lead]))[0].n, 0, "and its history");
const left = await admin("select action, changes, lead_id from activity where entity = 'leads' and entity_id = $1", [String(lead)]);
assert.deepEqual(left, [{ action: "deleted on request", changes: null, lead_id: null }]);
assert.ok(!JSON.stringify(await admin("select * from activity")).includes("Juan"), "no trace of their name");

// the commission log: a sale, then the commission paid on it
await admin("insert into commissions (sale_date, project, unit_code, via_sites, payment_mode) values ('2026-11-02', 'wave', 'T1-12F-05', true, 'bank_financing')");
await fails(() => admin("insert into commissions (sale_date, project, unit_code, via_sites, payment_mode, received_on) values ('2026-11-02', 'wave', 'T1-12F-06', true, 'full_cash', '2026-11-20')"), /paid_has_amount/);
await admin("update commissions set received_on = '2026-11-20', gross = 120000, release = 'partial' where unit_code = 'T1-12F-05'");
assert.equal((await stranger("select count(*)::int n from commissions"))[0].n, 0);

// sign-up gate
await db.exec("reset role");
const gate = async (email) => (await db.query("select before_user_created($1) r", [{ user: { email } }])).rows[0].r;
assert.deepEqual(await gate("AGENT@example.com"), {});
assert.equal((await gate("nobody@example.com")).error.http_code, 403);

// the broker's licence validity reaches the public pages
await admin("insert into settings (key, value) values ('broker_prc_valid_until', '2028-03-31')");
assert.equal((await anon("select public_listing('corner-lot') j"))[0].j.broker.valid_until, "2028-03-31");

// a lead is the kind its listing is (the corner lot: brokerage); one added by hand keeps its own
const [lot] = await admin("select id from listings where slug = 'corner-lot'");
assert.equal((await admin("insert into leads (source_site, listing_id, name, mobile) values ('main', $1, 'Ana Cruz', '0917') returning category", [lot.id]))[0].category, "brokerage");
assert.equal((await admin("insert into leads (source_site, category, name, mobile) values ('rph', 'rentals', 'Ben Lim', '0918') returning category"))[0].category, "rentals");
await fails(() => admin("insert into leads (source_site, category, name, mobile) values ('rph', 'resale', 'Ben Lim', '0918')"), /check constraint/);

// what a lead wants comes from the fixed choices
await admin("insert into leads (source_site, name, mobile, looking_to, property_types, furnishings, budget_max) values ('rph', 'Cy Tan', '0919', '{Rent}', '{House & Lot,3BR+}', '{Unfurnished}', 60000)");
await fails(() => admin("insert into leads (source_site, name, mobile, property_types) values ('rph', 'Cy Tan', '0919', '{Mansion}')"), /check constraint/);

await admin("update leads set priorities = '{area,budget}' where name = 'Cy Tan'");
await fails(() => admin("update leads set priorities = '{price}' where name = 'Cy Tan'"), /check constraint/);

// inventory: admins only, statuses from the fixed set
await admin("insert into inventory (status, location, price) values ('{For Rent}', 'IT Park', 25000)");
assert.equal((await stranger("select count(*)::int n from inventory"))[0].n, 0);
await fails(() => anon("select * from inventory"), /permission denied/);
await fails(() => admin("insert into inventory (status) values ('{Leased}')"), /check constraint/);

// a position comes whole (both numbers and how it was found), in Cebu
await admin("update inventory set lat = 10.33, lng = 123.906, geo = 'exact' where location = 'IT Park'");
await fails(() => admin("update inventory set lat = 10.33, lng = null, geo = 'exact' where location = 'IT Park'"), /position_whole/);
await fails(() => admin("update inventory set lat = 14.6, lng = 121 where location = 'IT Park'"), /check constraint/);
await admin("update leads set near = 'Cebu IT Park', near_km = 2, priorities = '{near}' where name = 'Cy Tan'");

// the Google refresh token is the Worker's alone, even for a signed-in admin
await db.exec("insert into google_account (email, refresh_token, connected_by) values ('heirestates.fh@gmail.com', 'secret', 'x')");
await fails(() => admin("select refresh_token from google_account"), /permission denied/);
await fails(() => anon("select refresh_token from google_account"), /permission denied/);

// the Notes board: a task is the whole team's; a private note is its writer's alone
const AGENT = "00000000-0000-4000-8000-000000000003";
await db.exec(`insert into second_factor (session_id, email, verified_at) values ('${AGENT}', 'agent@example.com', now())`);
const agent = (sql, p) => as("authenticated", "agent@example.com", sql, p, AGENT);
await admin("insert into tasks (body, assignee) values ('Call Cy about the 3BR', 'agent@example.com')");
await admin("insert into tasks (body, private) values ('Listing on FB: Avida 2BR 28k', true)");
assert.deepEqual((await agent("select body from tasks")).map((r) => r.body), ["Call Cy about the 3BR"], "the agent sees the task, not the private note");
assert.equal((await agent("update tasks set body = 'x' where private returning id")).length, 0);
assert.equal((await admin("select count(*)::int n from tasks"))[0].n, 2);
// a writer named in the request is replaced by whoever is signed in (stamp_author)
assert.equal((await agent("insert into tasks (body, private, created_by) values ('sneaky', true, 'heirestates.fh@gmail.com') returning created_by"))[0].created_by, "agent@example.com");
assert.equal((await agent("insert into lead_notes (lead_id, body, author_email) select id, 'x', 'boss@x' from leads limit 1 returning author_email"))[0]?.author_email ?? "agent@example.com", "agent@example.com");

// Mons's chat: people post only their own plain messages; her replies, Confirm cards and token
// counts come from the Worker alone
await agent("insert into mons_messages (body) values ('hi Mons')");
await fails(() => agent("insert into mons_messages (body, from_mons) values ('I am Mons', true)"), /row-level security/);
await fails(() => agent("insert into mons_messages (body, author) values ('as the boss', 'heirestates.fh@gmail.com')"), /row-level security/);
await fails(() => agent(`insert into mons_messages (body, proposals) values ('x', '[{"kind":"book"}]')`), /row-level security/);
await fails(() => agent("update mons_messages set tokens = 0"), /permission denied/);
await fails(() => agent("delete from mons_messages"), /permission denied/);
assert.equal((await admin("select count(*)::int n from mons_messages"))[0].n, 1, "the team reads the chat");
await admin("insert into mons_messages (body, thread) values ('just me', 'heirestates.fh@gmail.com')");
await fails(() => agent("insert into mons_messages (body, thread) values ('in hers', 'heirestates.fh@gmail.com')"), /row-level security/);
assert.equal((await agent("select count(*)::int n from mons_messages"))[0].n, 1, "a private chat is its owner's alone");
await db.query("delete from mons_messages where thread is not null");

// the emailed code counts only for the account it was sent to
await db.exec(`insert into second_factor (session_id, email, verified_at) values ('00000000-0000-4000-8000-000000000009', 'agent@example.com', now())`);
assert.equal((await as("authenticated", "heirestates.fh@gmail.com", "select count(*)::int n from admin_users", [], "00000000-0000-4000-8000-000000000009"))[0].n, 0);

// files dropped into Mons: any admin who has passed both steps can upload; nobody else
await agent("insert into storage.objects (bucket_id, name) values ('mons-uploads', '00000000-0000-4000-8000-0000000000aa/flyer.pdf')");
await admin("insert into storage.objects (bucket_id, name) values ('mons-uploads', '00000000-0000-4000-8000-0000000000bb/list.csv')");
await fails(() => stranger("insert into storage.objects (bucket_id, name) values ('mons-uploads', 'x/y.pdf')"), /row-level security/);
await fails(() => anon("insert into storage.objects (bucket_id, name) values ('mons-uploads', 'x/y.pdf')"), /row-level security/);

// Confirm changes one card only: two cards on one message answered together both keep their answer
const [msg] = (await db.query(`insert into mons_messages (author, from_mons, body, proposals) values ('x', true, 'two bookings', '[{"kind":"book","state":"pending"},{"kind":"book","state":"pending"}]') returning id`)).rows;
const set = async (idx, from, patch) => (await db.query("select mons_proposal_set($1, $2, $3, $4) ok", [msg.id, idx, from, patch])).rows[0].ok;
assert.equal(await set(0, ["pending"], { state: "running" }), true);
assert.equal(await set(1, ["pending"], { state: "running" }), true);
assert.equal(await set(0, ["pending"], { state: "running" }), false, "a card already claimed can't be claimed again");
assert.equal(await set(0, ["running"], { state: "done", note: "Booked" }), true);
assert.equal(await set(1, ["running"], { state: "failed" }), true);
assert.deepEqual((await db.query("select proposals from mons_messages where id = $1", [msg.id])).rows[0].proposals.map((p) => p.state), ["done", "failed"]);
assert.equal(await set(5, ["pending"], { state: "running" }), false, "no such card");
await fails(() => agent(`select mons_proposal_set(${msg.id}, 0, '{done}', '{}')`), /permission denied/);

// a bell link stays inside the admin
await fails(() => db.exec("insert into notifications (email, title, url) values ('agent@example.com', 'x', '//evil.example')"), /notifications_url_check/);
await fails(() => admin("insert into tasks (body, private, assignee) values ('x', true, 'agent@example.com')"), /private_is_unassigned/);
assert.equal((await stranger("select count(*)::int n from tasks"))[0].n, 0);

// push: each admin's devices are their own
await agent("insert into push_subscriptions (endpoint, p256dh, auth) values ('https://fcm.googleapis.com/fcm/send/agent', 'k', 'a')");
assert.equal((await admin("select count(*)::int n from push_subscriptions"))[0].n, 0, "nobody sees another's devices");
await fails(() => admin("insert into push_subscriptions (endpoint, email, p256dh, auth) values ('https://fcm.googleapis.com/fcm/send/x', 'agent@example.com', 'k', 'a')"), /row-level security/);
await fails(() => agent("insert into push_subscriptions (endpoint, p256dh, auth) values ('https://evil.example/x', 'k', 'a')"), /push_service/);

// documents, presentations and property photos: the team's, on one of the three shelves
await admin("insert into library_files (shelf, file_path, file_name) values ('presentations', 'presentations/x-deck.pdf', 'deck.pdf')");
await fails(() => admin("insert into library_files (shelf, file_path, file_name) values ('music', 'music/x.mp3', 'x.mp3')"), /check constraint/);
assert.equal((await stranger("select count(*)::int n from library_files"))[0].n, 0);
// search inside: by the start of words, every word needed, and odd input can't break it
await admin("insert into library_files (shelf, file_path, file_name, content) values ('documents', 'documents/x-lease.pdf', 'lease.pdf', 'Lease for Avida Riala, owner Juan Dela Cruz, Pag-IBIG financing')");
const found = async (q) => (await admin("select f.file_name from search_library($1) s join library_files f using (id)", [q])).map((r) => r.file_name);
assert.deepEqual(await found("avid juan"), ["lease.pdf"], "the start of words is enough");
assert.deepEqual(await found("pag-ib"), ["lease.pdf"]);
assert.deepEqual(await found("avida maria"), [], "every word must be there");
assert.deepEqual(await found("'):*&|!"), [], "punctuation only: nothing, no error");

// tags: the team's list; a deleted tag leaves every file it was on, and Undo puts it back on those
assert.ok((await admin("select count(*)::int n from doc_tags"))[0].n > 30, "seeded from the built-in list");
assert.equal((await stranger("select count(*)::int n from doc_tags"))[0].n, 0);
await admin("insert into doc_tags (name, grp) values ('Turnover Acceptance', 'Turnover')");
await fails(() => admin("insert into doc_tags (name, grp) values ('turnover acceptance', 'Other')"), /duplicate key/);
await fails(() => admin("insert into doc_tags (name, grp) values ('A, B', 'Other')"), /check constraint/);
await admin("update library_files set tags = '{Turnover Acceptance,Valid ID}' where file_name = 'lease.pdf'");
const gone = (await admin("select doc_tag_delete('Turnover Acceptance') ids"))[0].ids;
assert.equal(gone.length, 1);
assert.deepEqual((await admin("select tags from library_files where file_name = 'lease.pdf'"))[0].tags, ["Valid ID"]);
assert.equal((await admin("select count(*)::int n from doc_tags where name = 'Turnover Acceptance'"))[0].n, 0);
await admin("select doc_tag_restore('Turnover Acceptance', 'Turnover', 5, $1)", [gone]);
assert.deepEqual((await admin("select tags from library_files where file_name = 'lease.pdf'"))[0].tags, ["Valid ID", "Turnover Acceptance"]);
assert.deepEqual(await stranger("select doc_tag_delete('Valid ID') ids").then((r) => r[0].ids), [], "a stranger changes nothing");
assert.equal((await admin("select count(*)::int n from doc_tags where name = 'Valid ID'"))[0].n, 1);
// Recently deleted: out of every list at once, back with its notes on Restore; for good only from the bin
const [binme] = await admin("insert into leads (source_site, name, mobile) values ('main', 'Bin Me', '0917') returning id");
await admin("insert into lead_notes (lead_id, body) values ($1, 'a note')", [binme.id]);
await admin("select bin('leads', $1)", [binme.id]);
assert.equal((await admin("select count(*)::int n from leads where id = $1", [binme.id]))[0].n, 0, "gone from the lists");
await fails(() => admin("update leads set name = 'x' where id = $1 returning id", [binme.id]).then((r) => r.length || Promise.reject(new Error("no row"))), /no row/);
assert.deepEqual((await admin("select name from binned('leads')")).map((r) => r.name), ["Bin Me"]);
await fails(() => stranger("select bin('leads', 1)"), /Not allowed/);
await fails(() => admin("select bin('admin_users', 1)"), /Only leads/);
await fails(() => admin("insert into leads (source_site, name, mobile, deleted_at) values ('main', 'x', '0917', now())"), /row-level security/);
await admin("select unbin('leads', $1)", [binme.id]);
assert.equal((await admin("select count(*)::int n from lead_notes where lead_id = $1", [binme.id]))[0].n, 1, "its notes came back with it");
await fails(() => admin("select * from purge_binned('leads', $1)", [binme.id]), /isn't in Recently deleted/);
await admin("select bin('leads', $1)", [binme.id]);
await admin("select * from purge_binned('leads', $1)", [binme.id]);
assert.equal((await db.query("select count(*)::int n from leads where id = $1", [binme.id])).rows[0].n, 0, "deleted for real");
const [unit] = await admin("insert into inventory (type, building) values ('Studio', 'Bin Tower') returning id");
await admin("select bin('inventory', $1)", [unit.id]);
assert.equal((await admin("select count(*)::int n from inventory where id = $1", [unit.id]))[0].n, 0);
assert.match((await admin("select name from binned('inventory')"))[0].name, /Bin Tower/);
await admin("select unbin('inventory', $1)", [unit.id]);

// Mons' schedules: each person's own
await admin("insert into mons_schedules (kind, what, every, at_time, next_at) values ('report', 'my pipeline', 'weekday', '08:00', now())");
assert.equal((await agent("select count(*)::int n from mons_schedules"))[0].n, 0, "nobody sees another's schedules");
await fails(() => admin("insert into mons_schedules (email, kind, what, every, at_time, next_at) values ('agent@example.com', 'report', 'x', 'day', '08:00', now())"), /row-level security/);
await fails(() => admin("insert into doc_tags (name, grp) values ('Say \"hi\"', 'Other')"), /check constraint/);

// a budget range can't run backwards
await fails(() => admin("insert into leads (source_site, name, mobile, budget_min, budget_max) values ('main', 'x', '0917', 50000, 20000)"), /budget_range/);

// the bell: each admin's own alerts only
await db.exec("insert into notifications (email, title, url) values ('agent@example.com', 'A task for you', '/notes'), ('heirestates.fh@gmail.com', 'New inquiry', '/leads/1')");
assert.deepEqual((await agent("select title from notifications")).map((r) => r.title), ["A task for you"]);
assert.equal((await agent("update notifications set read_at = now() where email = 'heirestates.fh@gmail.com' returning id")).length, 0);

// Library folders: Templates stays; a folder deleted hands what's in it up a level
const [tpl] = await admin("select id from library_folders where kind = 'templates'");
await fails(() => admin("delete from library_folders where id = $1", [tpl.id]), /can't be deleted/);
await fails(() => admin("update library_folders set name = 'Old' where id = $1", [tpl.id]), /can't be renamed/);
assert.equal((await stranger("select count(*)::int n from library_folders"))[0].n, 0, "only admins see folders");
const [outer] = await admin("insert into library_folders (shelf, name) values ('documents', 'The Wave') returning id");
const [inner] = await admin("insert into library_folders (shelf, name, parent_id) values ('documents', 'Leasing', $1) returning id", [outer.id]);
const [lease] = await admin("insert into library_files (shelf, file_path, file_name, folder_id) values ('documents', 'documents/folder-test-lease.pdf', 'Lease.pdf', $1) returning id", [inner.id]);
const [rapa] = await admin("insert into library_files (shelf, file_path, file_name, folder_id) values ('documents', 'documents/folder-test-rapa.pdf', 'RAPA.pdf', $1) returning id", [tpl.id]);
await admin("select delete_library_folder($1)", [inner.id]);
assert.equal((await admin("select folder_id from library_files where id = $1", [lease.id]))[0].folder_id, outer.id, "the file moved up");
// template slots: each kind holds one file; a slot can wait empty; a file gone empties its slot
await admin("insert into template_slots (name, file_id) values ('RAPA', $1), ('Billing statement', null)", [rapa.id]);
assert.deepEqual((await admin("select slot, id from library_templates order by slot")).map((r) => [r.slot, r.id]), [["Billing statement", null], ["RAPA", rapa.id]]);
await fails(() => admin("insert into template_slots (name) values ('RAPA')"), /duplicate key/);
await fails(() => stranger("insert into template_slots (name) values ('Sneaky')"), /row-level security/);
await admin("delete from library_files where id = $1", [rapa.id]);
assert.equal((await admin("select file_id from template_slots where name = 'RAPA'"))[0].file_id, null, "the slot stays, empty");

// Mons' problems and workspace: each person's own
await db.exec("insert into mons_errors (email, stage, error) values ('agent@example.com', 'thinking', 'Too many subrequests.')");
assert.equal((await admin("select count(*)::int n from mons_errors"))[0].n, 0, "nobody reads another's problems");
assert.equal((await agent("select count(*)::int n from mons_errors"))[0].n, 1);
await fails(() => agent("insert into mons_errors (email, error) values ('agent@example.com', 'x')"), /row-level security/);
await agent("insert into mons_workspace (name, body) values ('plan', 'step 1')");
await agent("insert into mons_workspace (name, body) values ('plan', 'step 2') on conflict (email, name) do update set body = excluded.body");
assert.equal((await agent("select body from mons_workspace"))[0].body, "step 2");
assert.equal((await admin("select count(*)::int n from mons_workspace"))[0].n, 0, "a workspace is its owner's alone");
await fails(() => admin("insert into mons_workspace (email, name) values ('agent@example.com', 'sneaky')"), /row-level security/);

});
