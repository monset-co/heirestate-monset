// Google Calendar on the business's Google account, connected once by any admin (OAuth, offline
// access). Bookings are Calendar events in Manila time; the guest's invitation, and any change or
// cancellation, is sent by Google from the connected Gmail address. The refresh token stays in
// google_account (Worker only).
//   POST /api/google/connect     → { url } to send the admin to Google's consent screen
//   GET  /api/google/callback    Google sends them back here (no sign-in header; a signed state instead)
//   GET  /api/google/status      → { email } or { email: null }
//   POST /api/google/disconnect
//   GET  /api/google/events      ?from=2026-11-01&to=2026-12-13 (Manila days, up to 100), else the next 60 days
//   POST /api/google/book        { title, start: "2026-11-20T14:00", end, allDay?, location?, guests?, notes?, color?, lead_id? }
//   POST /api/google/update      { id, …the same fields }
//   POST /api/google/cancel      { id }
//   POST /api/google/slides      a PowerPoint (the body, ?name=…) → { link } to it as Google Slides
// Email (read-only) is gmail.js, on the same connection.
// Needs GOOGLE_CLIENT_ID (var) and GOOGLE_CLIENT_SECRET (secret).
import { db } from "./supabase.js";
import { b64u, notify, unb64u } from "./push.js";

// Calendar to book; Gmail read-only for the Email page (gmail.js); Drive, only the files the admin
// itself makes there (drive.file: Mons's decks opened as Google Slides). Gmail and Drive are
// optional at consent.
const SCOPES = "openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.file";
const TZ = "Asia/Manila";
const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const redirect = (env) => `${env.ADMIN_URL}/api/google/callback`;

// state = email.expiry.signature, so only a signed-in admin's own request can finish a connection
const hmacKey = (secret, use) => crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [use]);
export async function sign(secret, email, now = Date.now()) {
  const body = `${b64u(new TextEncoder().encode(email))}.${now + 10 * 60e3}`;
  return `${body}.${b64u(await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), new TextEncoder().encode(body)))}`;
}
export async function unsign(secret, state, now = Date.now()) {
  const [e, exp, sig] = String(state).split(".");
  if (!sig || now > Number(exp)) return null;
  const raw = unb64u(sig);
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), raw, new TextEncoder().encode(`${e}.${exp}`));
  return ok ? new TextDecoder().decode(unb64u(e)) : null;
}

// the event Google keeps, from the form's fields, or { error } in the admin's words. Times are
// Manila wall-clock ("2026-11-20T14:00"); an all-day booking runs from one day to another,
// inclusive (Google's own end day is the day after). The nulls clear the other kind on an edit.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
export function fields(b) {
  const title = String(b.title ?? "").trim().slice(0, 200);
  if (!title) return { error: "Give the booking a title" };
  let start, end;
  if (b.allDay) {
    if (!DAY.test(b.start ?? "") || !DAY.test(b.end ?? "") || b.end < b.start) return { error: "Pick the days it runs, the last on or after the first" };
    start = { date: b.start, dateTime: null, timeZone: null };
    end = { date: nextDay(b.end), dateTime: null, timeZone: null };
  } else {
    if (!TIME.test(b.start ?? "") || !TIME.test(b.end ?? "") || b.end <= b.start) return { error: "Pick a start, and an end after it" };
    start = { dateTime: `${b.start}:00`, timeZone: TZ, date: null };
    end = { dateTime: `${b.end}:00`, timeZone: TZ, date: null };
  }
  const guests = [...new Set((Array.isArray(b.guests) ? b.guests : String(b.guests ?? "").split(/[\s,;]+/)).map((g) => String(g).trim().toLowerCase()).filter(Boolean))];
  const bad = guests.find((g) => !EMAIL.test(g));
  if (bad) return { error: `${bad} doesn't look like an email` };
  if (guests.length > 50) return { error: "50 guests at most" };
  const color = /^(?:[1-9]|1[01])$/.test(b.color ?? "") ? b.color : null; // Google's own 11 event colours; null: the calendar's
  // reminders, as Google sends them to the connected account: "popup" is a notification on its
  // phone and computer (the Google Calendar app), "email" an email. None given: the calendar's own.
  const rs = Array.isArray(b.reminders) ? b.reminders : null;
  if (rs && (rs.length > 5 || rs.some((r) => !["popup", "email"].includes(r?.method) || !(Number.isInteger(r.minutes) && r.minutes >= 0 && r.minutes <= 40320))))
    return { error: "Up to 5 reminders, each a notification or an email, at most 4 weeks before" };
  return {
    event: {
      summary: title,
      location: String(b.location ?? "").trim().slice(0, 500),
      description: String(b.notes ?? "").trim().slice(0, 8000),
      start,
      end,
      attendees: guests.map((email) => ({ email })),
      colorId: color,
      reminders: rs ? { useDefault: false, overrides: rs.map(({ method, minutes }) => ({ method, minutes })) } : { useDefault: true },
    },
    guests,
  };
}

// The consent round trip is tied to this browser and used once: the state names its purpose
// ("oauth:", so an email-view ticket signed with the same key can't stand in for it) and carries a
// nonce that must match a short-lived cookie set here and cleared on the way back.
const NONCE = "__Host-google-oauth";
export const cookieOf = (req, name) =>
  (req.headers.get("Cookie") ?? "")
    .split(";")
    .map((c) => c.trim().split("="))
    .find(([k]) => k === name)?.[1];
export function connect(env, me) {
  const nonce = crypto.randomUUID();
  return sign(env.GOOGLE_CLIENT_SECRET, `oauth:${nonce}:${me.email}`).then((state) => {
    const p = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirect(env),
      response_type: "code",
      scope: SCOPES,
      access_type: "offline",
      prompt: "consent", // always hand back a refresh token
      state,
    });
    const r = json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${p}` });
    r.headers.append("Set-Cookie", `${NONCE}=${nonce}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
    return r;
  });
}

async function tokens(env, params) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
  });
  const out = await r.json();
  if (!r.ok) throw Object.assign(new Error(`Google token: ${out.error}`), { google: out.error });
  return out;
}

export async function callback(req, env) {
  const url = new URL(req.url);
  const back = (q) => {
    const r = new Response(null, { status: 302, headers: { Location: `${env.ADMIN_URL}/calendar?${q}` } });
    r.headers.append("Set-Cookie", `${NONCE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`); // used once
    return r;
  };
  const state = /^oauth:([0-9a-f-]{36}):(.+)$/.exec((await unsign(env.GOOGLE_CLIENT_SECRET, url.searchParams.get("state"))) ?? "");
  const cookie = cookieOf(req, NONCE);
  if (!state || state[1] !== cookie) return back("google=expired");
  const by = state[2];
  if (!url.searchParams.get("code")) return back("google=declined");
  const t = await tokens(env, { grant_type: "authorization_code", code: url.searchParams.get("code"), redirect_uri: redirect(env) });
  if (!t.refresh_token || !t.scope?.includes("calendar.events")) return back("google=missing");
  // the id_token came straight from Google over TLS, so its claims can be read as they are
  const { email } = JSON.parse(new TextDecoder().decode(unb64u(t.id_token.split(".")[1])));
  await db(env).upsert("google_account", { id: 1, email, refresh_token: t.refresh_token, connected_by: by, connected_at: new Date().toISOString() });
  cached = null;
  return back("google=connected");
}

// an access token, kept for this isolate until shortly before it expires
let cached = null;
export async function access(env) {
  if (cached && cached.until > Date.now()) return cached.token;
  const [row] = await db(env).get("google_account?select=refresh_token");
  if (!row) throw Object.assign(new Error("Google isn't connected"), { status: 409 });
  try {
    const t = await tokens(env, { grant_type: "refresh_token", refresh_token: row.refresh_token });
    cached = { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000 };
    return cached.token;
  } catch (e) {
    // revoked in their Google account, or the password changed: they need to connect again
    if (e.google === "invalid_grant") {
      await db(env).remove("google_account?id=eq.1");
      throw Object.assign(new Error("Google access was withdrawn. Connect the account again."), { status: 409 });
    }
    throw e;
  }
}

async function google(env, path, init = {}) {
  const r = await fetch(`${CAL}${path}`, { ...init, headers: { Authorization: `Bearer ${await access(env)}`, "Content-Type": "application/json" } });
  if (r.status === 204 || r.status === 410) return null; // 410: already deleted
  const out = await r.json();
  if (!r.ok) throw Object.assign(new Error(`Google Calendar: ${out.error?.message ?? r.status}`), { status: 502 });
  return out;
}

export async function status(env) {
  const [row] = await db(env).get("google_account?select=email,connected_by,connected_at");
  return json(row ?? { email: null });
}

export async function disconnect(env) {
  const [row] = await db(env).get("google_account?select=refresh_token");
  if (row) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(row.refresh_token)}`, { method: "POST" }).catch(() => {});
  await db(env).remove("google_account?id=eq.1");
  cached = null;
  return json({ ok: true });
}

// a window of Manila days the calendar asks for, if it's a sane one
export function manilaDays(from, to) {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(from ?? "") || !day.test(to ?? "")) return null;
  const a = Date.parse(`${from}T00:00:00+08:00`);
  const b = Date.parse(`${to}T00:00:00+08:00`) + 864e5;
  return a < b && b - a <= 100 * 864e5 ? { timeMin: new Date(a).toISOString(), timeMax: new Date(b).toISOString() } : null;
}

export async function events(env, url) {
  const range = manilaDays(url.searchParams.get("from"), url.searchParams.get("to"));
  const p = new URLSearchParams({
    timeMin: range?.timeMin ?? new Date().toISOString(),
    timeMax: range?.timeMax ?? new Date(Date.now() + 60 * 864e5).toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
    timeZone: TZ,
  });
  const out = await google(env, `?${p}`);
  return json({ events: out.items.map(shape) });
}

// one booking, as events() lists it (Mons changes one detail and keeps the rest)
export async function one(env, id) {
  if (!ID.test(id ?? "")) return null;
  return shape(await google(env, `/${id}?timeZone=${TZ}`));
}

function shape(e) {
  return {
      id: e.id,
      title: e.summary ?? "(no title)",
      start: e.start.dateTime ?? e.start.date,
      end: e.end.dateTime ?? e.end.date,
      allDay: !e.start.dateTime,
      location: e.location ?? "",
      notes: e.description ?? "",
      color: e.colorId ?? null,
      reminders: e.reminders?.useDefault === false ? (e.reminders.overrides ?? []) : null, // null: the calendar's own
      // invitations from other people's calendars can't be changed from here
      editable: !!(e.organizer?.self || e.guestsCanModify),
      recurring: !!e.recurringEventId,
      guests: (e.attendees ?? []).filter((a) => !a.self).map((a) => ({ email: a.email, response: a.responseStatus })),
      lead_id: Number(e.extendedProperties?.private?.lead_id) || null,
      link: e.htmlLink,
  };
}

export async function book(req, env, me) {
  const b = (await req.json().catch(() => ({}))) ?? {};
  const f = fields(b);
  if (f.error) return json({ error: f.error }, 400);
  const lead = Number(b.lead_id) || null;
  f.event.description = [f.event.description, lead && `Lead: ${env.ADMIN_URL}/leads/${lead}`, `Booked by ${me.admin.name ?? me.email} in the Heir Estates admin`].filter(Boolean).join("\n\n");
  const e = await google(env, `?sendUpdates=${f.guests.length ? "all" : "none"}`, {
    method: "POST",
    // who booked it, so its reminders reach them (pushReminders)
    body: JSON.stringify({ ...f.event, extendedProperties: { private: { booked_by: me.email.toLowerCase(), ...(lead ? { lead_id: String(lead) } : {}) } } }),
  });
  return json({ id: e.id, link: e.htmlLink });
}

const ID = /^[a-v0-9_]{5,1024}$/i;

// an edit: only what the form holds changes (PATCH), so Google keeps the rest (a Meet link, the
// guests' replies); guests hear about it from Google
export async function update(req, env) {
  const b = (await req.json().catch(() => ({}))) ?? {};
  if (!ID.test(b.id ?? "")) return json({ error: "No such booking" }, 400);
  const f = fields(b);
  if (f.error) return json({ error: f.error }, 400);
  // a guest who stays keeps their reply: Google is sent them as they are now
  const was = await google(env, `/${b.id}`);
  const kept = new Map((was.attendees ?? []).map((a) => [a.email.toLowerCase(), a]));
  f.event.attendees = [...(was.attendees ?? []).filter((a) => a.self || a.resource), ...f.guests.map((g) => kept.get(g) ?? { email: g })].filter((a, i, all) => all.findIndex((x) => x.email === a.email) === i);
  // a lead picked while editing: the booking becomes theirs (the other private keys stay)
  if (Number(b.lead_id)) f.event.extendedProperties = { private: { lead_id: String(Number(b.lead_id)) } };
  const e = await google(env, `/${b.id}?sendUpdates=all`, { method: "PATCH", body: JSON.stringify(f.event) });
  return json({ id: e.id, link: e.htmlLink });
}

export async function cancel(req, env) {
  const { id } = (await req.json().catch(() => ({}))) ?? {};
  if (!ID.test(id ?? "")) return json({ error: "No such booking" }, 400);
  await google(env, `/${id}?sendUpdates=all`, { method: "DELETE" });
  return json({ ok: true });
}

// A deck (admin/src/pptx.js) into the business Drive, converted to Google Slides, and shared with
// whoever asked so it opens in their own Google account. Needs the drive.file permission: an
// account connected before it was added says so, to be connected again.
const MAX_DECK = 50 * 1048576;
export async function slides(req, env, me) {
  const name = String(new URL(req.url).searchParams.get("name") ?? "Presentation").replace(/[^\w .()&-]+/g, "_").slice(0, 120) || "Presentation";
  const bytes = await req.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_DECK) return json({ error: "The deck is empty or over 50 MB" }, 400);
  if (new Uint8Array(bytes, 0, 2).join() !== "80,75") return json({ error: "That isn't a PowerPoint file" }, 400); // a zip starts "PK"
  const token = await access(env);
  const boundary = `deck${crypto.randomUUID()}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: "application/vnd.google-apps.presentation" })}\r\n--${boundary}\r\nContent-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation\r\n\r\n`,
    bytes,
    `\r\n--${boundary}--`,
  ]);
  const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  const out = await r.json().catch(() => ({}));
  if (r.status === 403 && /scope|insufficient/i.test(JSON.stringify(out)))
    return json({ error: "The Google account was connected before Google Slides was added. On the Calendar page, disconnect Google and connect it again, allowing Google Drive." }, 409);
  if (!r.ok) return json({ error: `Google Drive: ${out.error?.message ?? r.status}` }, 502);
  // theirs to open and edit; a work email with no Google account just can't be added
  await fetch(`https://www.googleapis.com/drive/v3/files/${out.id}/permissions?sendNotificationEmail=false`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ role: "writer", type: "user", emailAddress: me.email }),
  }).catch(() => {});
  return json({ link: out.webViewLink });
}

// A booking's notification reminders ("popup": its own, or the calendar's defaults) that fall due
// in (from, to], as { event, minutes }. An all-day booking counts from midnight, Manila time.
export function dueReminders(items, defaults, from, to) {
  const out = [];
  for (const e of items) {
    if (e.status === "cancelled") continue;
    const start = e.start?.dateTime ? Date.parse(e.start.dateTime) : Date.parse(`${e.start?.date}T00:00:00+08:00`);
    // the calendar's defaults are for timed bookings; Google keeps all-day ones separately
    const list = e.reminders?.useDefault === false ? (e.reminders.overrides ?? []) : e.start?.dateTime ? defaults : [];
    for (const r of list ?? []) if (r.method === "popup" && start - r.minutes * 60e3 > from && start - r.minutes * 60e3 <= to) out.push({ event: e, minutes: r.minutes });
  }
  return out;
}

const before = (m) => (m === 0 ? "Starting now" : m < 60 ? `In ${m} minutes` : m < 1440 ? `In ${m / 60 === 1 ? "an hour" : `${Math.round(m / 6) / 10} hours`}` : m === 1440 ? "Tomorrow" : `In ${Math.round(m / 1440)} days`);

// Every 15 minutes (index.js scheduled): the bookings' notification reminders, pushed to the agents
// they're for: whoever booked it, the lead's agent, and team members invited to it; a booking with
// none of those (made in Google itself) goes to everyone. The window is the 15 minutes up to this
// run, so each reminder goes once.
// ponytail: a run Cloudflare skips loses its reminders; keep a sent-log table if that ever matters
export async function pushReminders(env, at = Date.now()) {
  if (!env.GOOGLE_CLIENT_ID) return;
  const [account] = await db(env).get("google_account?select=email");
  if (!account) return;
  const from = at - 15 * 60e3;
  // reminders up to four weeks ahead, the most Google allows
  const p = new URLSearchParams({ timeMin: new Date(from).toISOString(), timeMax: new Date(at + 29 * 864e5).toISOString(), singleEvents: "true", maxResults: "250", timeZone: TZ });
  const out = await google(env, `?${p}`);
  const due = dueReminders(out.items ?? [], out.defaultReminders ?? [], from, at);
  if (!due.length) return;
  const team = (await db(env).get("admin_users?select=id,email&active=eq.true")).map((a) => a.email);
  for (const { event: e, minutes } of due) {
    const priv = e.extendedProperties?.private ?? {};
    const to = new Set([priv.booked_by, ...(e.attendees ?? []).map((a) => a.email?.toLowerCase())].filter((x) => team.includes(x)));
    if (Number(priv.lead_id)) {
      const [lead] = await db(env).get(`leads?select=agent:admin_users(email)&id=eq.${Number(priv.lead_id)}`);
      if (lead?.agent?.email) to.add(lead.agent.email);
    }
    const when = e.start.dateTime ? new Date(e.start.dateTime).toLocaleTimeString("en-PH", { timeZone: TZ, hour: "numeric", minute: "2-digit" }) : "All day";
    await notify(env, to.size ? [...to] : null, {
      title: `${before(minutes)}: ${e.summary ?? "a booking"}`,
      body: [when, e.location].filter(Boolean).join(" · "),
      // straight to the booking's day (Calendar reads ?day=)
      url: `/calendar?day=${String(e.start.dateTime ?? e.start.date).slice(0, 10)}`,
    });
  }
}
