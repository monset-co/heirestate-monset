import { useEffect, useState } from "react";
import { supabase, run } from "../supabase";
import { toast } from "../motion";
import { ErrorNote, Field, btn, card, input, Select, ask, useLeaveGuard } from "../ui";
import { STATUSES, TYPES } from "../../../src/listings/types.js";
import { shape, check } from "../../../src/listings/rules.js";
import { order, projects } from "../../../src/projects.js";

const EMPTY = { title: "", slug: "", type: "project_unit", project: "", location: "", price_min: "", price_max: "", unit_type: "", floor_area: "", description: "", status: "available", lts_no: "", owner_authority: false, published: false, agent_id: "" };
// the form holds strings; shape() turns them back into the columns' numbers and nulls
const toForm = (l) => Object.fromEntries(Object.keys(EMPTY).map((k) => [k, typeof EMPTY[k] === "boolean" ? !!l[k] : l[k] == null ? "" : String(l[k])]));

// Published straight from the listing's header, through the same checks as the form's Save. What
// stands in the way comes back as the error, said as the form says it.
export async function publish(listing) {
  const b = await run(supabase.from("settings").select("key, value").in("key", ["broker_name", "broker_prc_no"]));
  const broker = Object.fromEntries(b.map((r) => [r.key, r.value]));
  const l = shape({ ...toForm(listing), published: true }, listing);
  const why = check(l, listing, broker, order);
  if (why) throw new Error(why);
  return run(supabase.from("listings").update(l).eq("id", listing.id).select().single());
}

// Featured on the sites (or not): it comes first on the home page and /listings, marked, while it's
// public. Offers Undo, which only takes back this change if nobody has changed it since.
export async function feature(listing, on, onSaved) {
  const set = (v, from) => run(supabase.from("listings").update({ featured: v }).eq("id", listing.id).eq("featured", from).select().maybeSingle());
  const row = await set(on, !on);
  if (!row) throw new Error("Someone changed it just now. Reload to see it.");
  onSaved(row);
  const live = row.published && row.status !== "hidden";
  toast(on ? (live ? `${row.title} is featured. First on the sites within a minute.` : `${row.title} is featured. It shows once it's published.`) : `${row.title} is no longer featured`, {
    action: { label: "Undo", run: () => set(!on, on).then((r) => (r ? onSaved(r) : toast("Someone changed it since: it stays as they left it")), (e) => toast(e.message, { error: true })) },
  });
}

function Section({ title, children }) {
  return (
    <fieldset className={`${card} grid gap-4 p-5 sm:grid-cols-2`}>
      <legend className="sr-only">{title}</legend>
      <h2 aria-hidden className="font-display text-xl text-ink sm:col-span-2">{title}</h2>
      {children}
    </fieldset>
  );
}

// The listing's details tab: everything but its photos.
export default function ListingForm({ listing, onSaved }) {
  const [f, setF] = useState(() => toForm(listing));
  const [users, setUsers] = useState([]);
  const [broker, setBroker] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      run(supabase.from("admin_users").select("id, name").eq("active", true).order("name")),
      run(supabase.from("settings").select("key, value").in("key", ["broker_name", "broker_prc_no"])),
    ]).then(([u, b]) => {
      setUsers(u);
      setBroker(Object.fromEntries(b.map((r) => [r.key, r.value])));
    }, (e) => setError(e.message));
  }, []);

  const t = TYPES[f.type];
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(listing));
  // published from the header: the switch follows, and anything typed here stays
  useEffect(() => setF((x) => ({ ...x, published: toForm(listing).published })), [listing.published]); // eslint-disable-line react-hooks/exhaustive-deps

  useLeaveGuard(dirty, "Your changes to this listing aren't saved yet.");

  async function save(e) {
    e.preventDefault();
    setError("");
    const l = shape(f, listing);
    const why = check(l, listing, broker, order);
    if (why) return setError(why);
    setBusy(true);
    try {
      const row = await run(supabase.from("listings").update(l).eq("id", listing.id).select().single());
      onSaved(row);
      setF(toForm(row));
      toast(row.published && !listing.published ? "Published. It's on the sites within a minute." : "Saved");
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  // what still stands between this listing and the sites
  const missing = [
    t.project && !f.lts_no.trim() && "the DHSUD License to Sell no.",
    !t.project && !f.owner_authority && "the owner's authority on file",
    (!broker.broker_name || !broker.broker_prc_no) && "the broker's details in Settings",
  ].filter(Boolean);

  return (
    <form onSubmit={save} className="stagger grid max-w-3xl gap-6">
      <ErrorNote error={error} />

      <Section title="The listing">
        <div className="sm:col-span-2">
          <Field label="Title">
            <input value={f.title} onChange={set("title")} required minLength={2} maxLength={150} className={input} />
          </Field>
        </div>
        <Field label="Type">
          <Select value={f.type} onChange={set("type")} className={input}>
            {Object.entries(TYPES).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}
          </Select>
        </Field>
        {t.project ? (
          <Field label="Project" hint={f.type === "rfo_unit" ? "Leave empty for an RFO unit outside these projects" : undefined}>
            <Select value={f.project} onChange={set("project")} required={f.type === "project_unit"} className={input}>
              <option value="">{f.type === "rfo_unit" ? "None" : "Choose a project"}</option>
              {order.map((id) => <option key={id} value={id}>{projects[id].name}</option>)}
            </Select>
          </Field>
        ) : (
          <div className="hidden sm:block" />
        )}
        <Field label="Address on the site" hint={listing.published_at ? "Fixed once published, so links keep working" : "Made from the title if left empty"}>
          <input value={f.slug} onChange={set("slug")} disabled={!!listing.published_at} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} className={input} />
        </Field>
        <Field label="Location">
          <input value={f.location} onChange={set("location")} maxLength={200} className={input} />
        </Field>
      </Section>

      <Section title="Price and unit">
        <Field label={f.type === "rental" ? "Monthly rent (₱)" : "Price (₱)"} hint="Leave empty for “Price on request”">
          <input value={f.price_min} onChange={(e) => setF({ ...f, price_min: e.target.value.split(".")[0].replace(/\D/g, "") })} inputMode="numeric" className={`${input} tabular-nums`} />
        </Field>
        <Field label="Up to (₱)" hint="For a price range only">
          <input value={f.price_max} onChange={(e) => setF({ ...f, price_max: e.target.value.split(".")[0].replace(/\D/g, "") })} inputMode="numeric" className={`${input} tabular-nums`} />
        </Field>
        <Field label="Unit type">
          <input value={f.unit_type} onChange={set("unit_type")} placeholder="Studio, 1 bedroom, 2 bedroom…" maxLength={80} className={input} />
        </Field>
        <Field label="Floor area (sqm)">
          <input value={f.floor_area} onChange={(e) => setF({ ...f, floor_area: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal" className={`${input} tabular-nums`} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Description" hint="A blank line starts a new paragraph">
            <textarea value={f.description} onChange={set("description")} rows={7} maxLength={8000} className={input} />
          </Field>
        </div>
      </Section>

      <Section title="Status and publishing">
        <Field label="Status">
          <Select value={f.status} onChange={set("status")} className={input}>
            {Object.entries(STATUSES).map(([k, s]) => <option key={k} value={k}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Agent" hint="Shown on the listing page; gets its inquiries">
          <Select value={f.agent_id} onChange={set("agent_id")} className={input}>
            <option value="">None</option>
            {users.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
          </Select>
        </Field>
        {t.project ? (
          <Field label="DHSUD License to Sell no.">
            <input value={f.lts_no} onChange={set("lts_no")} maxLength={60} className={input} />
          </Field>
        ) : (
          <label className="flex items-center gap-3 self-end py-2 text-sm text-fg">
            <input type="checkbox" checked={f.owner_authority} onChange={set("owner_authority")} className="size-4 accent-navy" />
            The owner's authority to sell or lease is on file
          </label>
        )}
        <label className="flex items-center gap-3 self-end py-2 text-sm text-fg">
          <input type="checkbox" checked={f.published} onChange={set("published")} className="size-4 accent-navy" />
          Published on the sites
        </label>
        {f.published && missing.length > 0 && <p className="text-sm text-danger sm:col-span-2">To publish, add {missing.join(", ")}.</p>}
      </Section>

      {/* rides along the bottom of the screen only while there's something to save */}
      <div className={`flex items-center gap-4 ${dirty ? "sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+0.75rem)]" : ""}`}>
        <button className={`${btn} shadow-[0_8px_24px_-8px_rgb(12_21_38/0.5)]`} disabled={busy || !dirty}>
          {busy ? "Saving…" : "Save changes"}
        </button>
        {dirty && !busy && <span className="text-sm text-muted">Unsaved changes</span>}
      </div>
    </form>
  );
}
