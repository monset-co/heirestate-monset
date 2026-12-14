// Mons' schedules (mons_schedules), run by the cron every 15 minutes: a repeating reminder lands in
// its person's private Mons chat with a push; a report or check is marked due, and their admin, when
// open, asks Mons it with their own sign-in (admin/src/pages/Mons.jsx), so it sees and does only what
// they may, and a big change still waits as a card. Also here: Recently deleted, emptied after 30 days.
import { db, headers } from "./supabase.js";
import { notify } from "./push.js";

const H8 = 8 * 3600e3; // the Philippines: UTC+8 all year, no daylight saving
const DAY = 864e5;

/** The next time a schedule fires after `after` (ms), Philippine time; null for a used-up "once". */
export function nextRun({ every, at_time, weekday, monthday }, after = Date.now()) {
  const [h, m] = String(at_time).split(":").map(Number);
  const local = new Date(after + H8);
  let t = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), h, m);
  for (let i = 0; i < 400; i++, t += DAY) {
    if (t <= after + H8) continue;
    const d = new Date(t);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); // a short month: its last day
    const ok =
      every === "weekday" ? d.getUTCDay() >= 1 && d.getUTCDay() <= 5
      : every === "week" ? d.getUTCDay() === Number(weekday ?? 1)
      : every === "month" ? d.getUTCDate() === Math.min(Number(monthday ?? 1), last)
      : true; // day, once
    if (ok) return t - H8;
  }
  return null;
}

export async function run(env, now = Date.now()) {
  const d = db(env);
  const due = await d.get(`mons_schedules?active=eq.true&next_at=lte.${new Date(now).toISOString()}&select=*&order=next_at&limit=50`);
  for (const s of due) {
    const next = s.every === "once" ? null : nextRun(s, now);
    const report = s.kind !== "reminder";
    // claimed by moving it on first: a cron run that overlaps this one finds nothing left to fire
    const [claimed] = await d.update(`mons_schedules?id=eq.${s.id}&next_at=eq.${encodeURIComponent(s.next_at)}`, {
      next_at: new Date(next ?? now).toISOString(),
      last_at: new Date(now).toISOString(),
      active: next != null,
      ...(report && { due_at: new Date(now).toISOString() }),
    });
    if (!claimed) continue;
    try {
      if (report) {
        await notify(env, s.email, { title: `Mons: time for “${s.what.slice(0, 80)}”`, body: "Open the admin and Mons does it in your private chat.", url: "/mons?chat=me" });
      } else {
        await d.insert("mons_messages", { author: s.email, thread: s.email, from_mons: true, body: `Your reminder: ${s.what}` });
        await notify(env, s.email, { title: "Mons: reminder", body: s.what.slice(0, 200), url: "/mons?chat=me" });
      }
    } catch (e) {
      console.error("mons schedule", s.id, e);
    }
  }
}

// files storage won't let the database remove, removed here with the service key
async function removeFiles(env, bucket, paths) {
  if (!paths.length) return;
  const r = await fetch(`${env.SUPABASE_URL}/storage/v1/object/${bucket}`, {
    method: "DELETE",
    headers: { ...headers(env.SUPABASE_SECRET_KEY), "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: paths }),
  });
  if (!r.ok) console.error("bin files", bucket, r.status, await r.text());
}

/** Recently deleted, emptied of what's been there 30 days: for good, with their stored files. */
export async function emptyBin(env, now = Date.now()) {
  const d = db(env);
  const old = new Date(now - 30 * DAY).toISOString();
  const leads = (await d.get(`leads?select=id&deleted_at=lt.${old}&limit=200`)).map((r) => r.id);
  if (leads.length) {
    const files = await d.get(`lead_files?select=file_path&lead_id=in.(${leads})`);
    await d.remove(`leads?id=in.(${leads})`);
    await d.remove(`activity?lead_id=in.(${leads})`);
    await removeFiles(env, "client-files", files.map((f) => f.file_path));
  }
  const units = (await d.get(`inventory?select=id&deleted_at=lt.${old}&limit=200`)).map((r) => r.id);
  if (units.length) {
    const photos = await d.get(`library_files?select=id,file_path&shelf=eq.photos&inventory_id=in.(${units})`);
    if (photos.length) await d.remove(`library_files?id=in.(${photos.map((p) => p.id)})`);
    await d.remove(`inventory?id=in.(${units})`);
    await removeFiles(env, "library", photos.map((p) => p.file_path));
  }
}
