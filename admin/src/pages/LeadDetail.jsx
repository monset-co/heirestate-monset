import { BellRing, Building2, CalendarPlus, ChevronLeft, ChevronRight, Mail, MessageCircle, Pencil, Phone, PhoneCall, Plus, Trash2, X } from "lucide-react";
import Matches, { Chip } from "./Matches";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { supabase, run } from "../supabase";
import { Live, LiveLi, Skeleton, SkeletonRows, toast } from "../motion";
import { Badge, Empty, ErrorNote, Field, Modal, TabPanel, Tabs, btn, btnDanger, btnGhost, card, input, Select, ask } from "../ui";
import LeadForm from "./LeadForm";
import { CATEGORIES, ON_THE_CLOCK, OPEN, SITES, SOURCES, STAGES, TEMPS, ago, papersDue, quiet, peso, when } from "../crm";
import Activity from "./Activity";
import FilesTab, { FILES } from "./FilesTab";
import { NOTE, Notes, Pinned } from "./StickyNotes";
import { Chat, THREAD } from "./WhatsApp";
import { useMe } from "../me";

const TABS = ["Overview", "Notes", "Files", "WhatsApp", "Reminders", "Activity"];

// One lead, laid out as the dashboard's client pages are: a header, then tabs kept in the address.
export default function LeadDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [lead, setLead] = useState(null);
  const [chat, setChat] = useState(null); // their WhatsApp chat, if they've written
  const [overview, setOverview] = useState(null); // last contact, next step, papers verified (lead_overview)
  const [notes, setNotes] = useState(null); // shared by the pinned stickies up top and the Notes tab
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const tab = TABS.includes(params.get("tab")) ? params.get("tab") : "Overview";
  // the lead on screen now: a late answer for one we've left is dropped
  const shown = useRef(id);
  shown.current = id;
  const still = (lid) => String(lid) === shown.current;

  useEffect(() => {
    let alive = true;
    const keep = (set) => (v) => alive && set(v);
    setEditing(false);
    setLead(null);
    setNotes(null);
    setChat(null);
    setOverview(null);
    setError("");
    run(supabase.from("leads").select(LEAD).eq("id", id).maybeSingle()).then(keep((row) => (row ? setLead(row) : setError("No such lead. It may have been deleted."))), keep((e) => setError(e.message)));
    run(supabase.from("lead_notes").select(NOTE).eq("lead_id", id).order("created_at", { ascending: false })).then(keep(setNotes), keep((e) => setError(e.message)));
    run(supabase.from("wa_threads").select(THREAD).eq("lead_id", id).limit(1).maybeSingle()).then(keep(setChat), () => {});
    run(supabase.from("lead_overview").select("*").eq("id", id).maybeSingle()).then(keep(setOverview), () => {});
    return () => {
      alive = false;
    };
  }, [id]);

  const me = useMe();
  const [reminding, setReminding] = useState(false);
  const refreshOverview = () => {
    const lid = lead.id;
    run(supabase.from("lead_overview").select("*").eq("id", lid).maybeSingle()).then((o) => still(lid) && o && setOverview(o), () => {});
  };

  // the Data Privacy Act: a person may ask for their details to be deleted
  async function remove() {
    if (!(await ask({ title: `Delete ${lead.name} for good?`, body: "Their notes, files, reminders, WhatsApp chat and history go too. Do this when they ask for their data to be deleted. It can't be undone.", yes: "Delete for good", danger: true }))) return;
    try {
      // Storage won't let the database delete files, so their paths are read first and the files go
      // once the lead is gone (a failed delete then leaves their files working, not broken)
      const files = await run(supabase.from("lead_files").select("file_path").eq("lead_id", lead.id));
      await run(supabase.rpc("delete_lead", { p_id: lead.id }));
      if (files.length) await run(supabase.storage.from(FILES).remove(files.map((f) => f.file_path)));
      toast("Lead deleted, with its notes, files, reminders and history");
      navigate("/leads");
    } catch (e) {
      setError(e.message);
    }
  }

  if (!lead)
    return error ? (
      <>
        <ErrorNote error={error} />
        <Link to="/leads" className="mt-4 inline-block text-sm underline">Back to leads</Link>
      </>
    ) : (
      <div aria-busy="true" aria-label="Loading" className="grid gap-4">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-9 w-64" />
        <Skeleton className="mt-4 h-10 w-full max-w-md" />
        <Skeleton className="h-56 w-full max-w-3xl" />
      </div>
    );

  return (
    <>
      <Link to="/leads" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ChevronLeft className="size-4" aria-hidden />
        Leads
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="font-display text-[2.1rem] leading-tight tracking-[-0.01em] text-ink">{lead.name}</h1>
        <Badge value={lead.stage}>{STAGES[lead.stage]}</Badge>
        <Temperature lead={lead} onSaved={(temperature) => setLead((x) => (x?.id === lead.id ? { ...x, temperature } : x))} />
        <button className={`${btnGhost} ml-auto`} onClick={() => setEditing(true)}>
          <Pencil className="size-4" aria-hidden /> Edit details
        </button>
        <button className={btnDanger} onClick={remove}>
          <Trash2 className="size-4" aria-hidden /> Delete on request
        </button>
      </div>
      <p className="mt-1 text-sm text-muted">
        {[CATEGORIES[lead.category], lead.interest, SITES[lead.source_site] ?? lead.source_site, when(lead.created_at)].filter(Boolean).join(" · ")}
      </p>
      <FollowUp
        lead={lead}
        o={overview}
        onTab={(t) => setParams({ tab: t }, { replace: true })}
        onRemind={(due) => {
          if (reminding) return;
          setReminding(true);
          remind(lead, me, due, "")
            .then(
              () => (refreshOverview(), toast(`Reminder set for ${when(due.toISOString())}`)),
              (e) => setError(e.message)
            )
            .finally(() => setReminding(false));
        }}
        busy={reminding}
      />
      <div className="mt-3">
        <ErrorNote error={error} />
      </div>

      <Pinned notes={notes} onOpen={() => setParams({ tab: "Notes" }, { replace: true })} />

      <div className="mt-6">
        <Tabs label="Lead sections" items={TABS.map((t) => ({ id: t, title: t }))} value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} />
      </div>
      <TabPanel key={tab} className="mt-6">
        {tab === "Overview" && (
          <Overview
            lead={lead}
            onSaved={(l) => setLead((x) => (x?.id === l.id ? { ...x, ...l } : x))}
            onEdit={() => setEditing(true)}
            onNote={(n) => (setNotes((ns) => [n, ...(ns ?? [])]), refreshOverview())}
          />
        )}
        {tab === "Notes" && <Notes leadId={lead.id} notes={notes} setNotes={setNotes} />}
        {tab === "Files" && <FilesTab leadId={lead.id} lead={lead} onChecked={(papers_verified) => setOverview((o) => o && { ...o, papers_verified })} />}
        {tab === "WhatsApp" && <LeadChat lead={lead} chat={chat} setChat={setChat} onNote={() => run(supabase.from("lead_notes").select(NOTE).eq("lead_id", lead.id).order("created_at", { ascending: false })).then((ns) => still(lead.id) && setNotes(ns), () => {})} />}
        {tab === "Reminders" && <Reminders lead={lead} onChange={refreshOverview} />}
        {tab === "Activity" && <Activity lead={lead.id} />}
      </TabPanel>

      <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${lead.name}`}>
        {editing && (
          <LeadForm
            lead={lead}
            onSaved={(row) => {
              setLead({ ...lead, ...row });
              setEditing(false);
            }}
          />
        )}
      </Modal>
    </>
  );
}

// Hot, warm or cold: tap one to set it, tap it again to clear it.
function Temperature({ lead, onSaved }) {
  async function set(t) {
    const temperature = lead.temperature === t ? null : t;
    onSaved(temperature);
    try {
      await run(supabase.from("leads").update({ temperature }).eq("id", lead.id));
    } catch (e) {
      onSaved(lead.temperature);
      toast(e.message, { error: true });
    }
  }
  return (
    <div role="group" aria-label="How warm is this lead" className="inline-flex rounded-md border border-line bg-surface p-0.5">
      {Object.entries(TEMPS).map(([k, label]) => (
        <button key={k} type="button" aria-pressed={lead.temperature === k} onClick={() => set(k)} className={`press rounded px-3 py-2 text-xs font-semibold transition-colors duration-150 ${lead.temperature === k ? { hot: "bg-burgundy text-cream", warm: "bg-gold text-navy", cold: "bg-sky-700 text-white" }[k] : "text-muted hover:text-fg"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

// the line every CRM puts under a name: when we last spoke, what happens next, and the papers clock
function FollowUp({ lead, o, onTab, onRemind, busy }) {
  if (!o) return null;
  const open = OPEN.includes(lead.stage);
  const days = lead.stage === "reserved" && papersDue(lead.reserved_at);
  const link = "underline-offset-2 hover:underline";
  return (
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <span className={open && quiet(o.last_contact_at) ? "font-medium text-danger" : "text-muted"}>
        Last contact {ago(o.last_contact_at)}
        {open && quiet(o.last_contact_at) && " · gone quiet"}
      </span>
      {o.next_step ? (
        <button type="button" onClick={() => onTab("Reminders")} className={`${link} ${Date.parse(o.next_step_at) < Date.now() ? "text-danger" : "text-fg"}`}>
          Next: {o.next_step} · {ago(o.next_step_at)}
        </button>
      ) : (
        open && (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className="text-accent-ink">No next step. Remind:</span>
            {SOON.slice(1).map(([label, due]) => (
              <button key={label} type="button" disabled={busy} onClick={() => onRemind(due())} className="press min-h-8 rounded-full border border-line px-2.5 text-xs font-medium hover:bg-sunken">
                {label}
              </button>
            ))}
          </span>
        )
      )}
      {days !== false && days != null && (
        <button type="button" onClick={() => onTab("Files")} className={`${link} ${o.papers_verified < ON_THE_CLOCK.length && days <= 7 ? "font-medium text-danger" : "text-fg"}`}>
          Papers {o.papers_verified} of {ON_THE_CLOCK.length} verified
          {o.papers_verified < ON_THE_CLOCK.length && ` · ${days >= 0 ? `${days} days left` : "past the 30 days"}`}
        </button>
      )}
    </p>
  );
}

// Their WhatsApp chat, the same as in the inbox. No chat yet: open one from a phone with click-to-chat.
function LeadChat({ lead, chat, setChat, onNote }) {
  if (chat)
    return (
      <div className={`${card} flex h-[min(42rem,calc(100dvh-14rem))] max-w-4xl flex-col overflow-hidden`}>
        <Chat thread={chat} onChange={(row) => setChat((c) => ({ ...c, ...row }))} onNote={onNote} />
      </div>
    );
  const digits = (lead.mobile ?? "").replace(/\D/g, "").replace(/^0/, "63");
  return (
    <div className={`${card} grid max-w-xl justify-items-start gap-3 p-5 text-sm`}>
      <h2 className="font-display text-xl text-ink">No WhatsApp chat yet</h2>
      <p className="text-muted">
        Their chat shows here once they write to the business number, or once a chat on that number is linked to them. To start one now, message them from a phone; WhatsApp only lets a business open a chat with an approved template.
      </p>
      {digits ? (
        <a href={`https://wa.me/${digits}`} target="_blank" rel="noopener noreferrer" className={btnGhost}>
          <MessageCircle className="size-4" aria-hidden /> Open in WhatsApp
        </a>
      ) : (
        <p className="text-muted">No mobile on file: add one with Edit to open a chat.</p>
      )}
    </div>
  );
}

// a lead with what it came from on the website and the unit it reserved (leads.inventory_id)
const LEAD = "*, listing:listings(id, title), unit:inventory(id, type, building, location, price, price_text, status)";
const unitName = (u) => [u.type, u.building ?? u.location].filter(Boolean).join(", ") || `Property #${u.id}`;

// The unit a lead reserved: its Inventory card, a tap away, or a picker to say which when it's not
// set yet (straight after moving to Reserved). Saves as it's picked, with Undo.
function ReservedUnit({ lead, change, busy }) {
  const [units, setUnits] = useState(null);
  const [typed, setTyped] = useState("");
  const [picking, setPicking] = useState(!lead.inventory_id);
  const want = picking || !lead.inventory_id;
  useEffect(() => {
    if (!want || units) return;
    run(supabase.from("inventory").select("id, type, building, location, source").order("updated_at", { ascending: false }).limit(3000)).then(
      (r) => setUnits(r.map((u) => [`#${u.id} · ${[unitName(u), u.building && u.location, u.source && `Owner: ${u.source}`].filter(Boolean).join(" · ")}`, u.id])),
      () => setUnits([])
    );
  }, [want, units]);
  async function save(id) {
    await change({ inventory_id: id }, id ? "Reserved unit saved. Its papers go on its Inventory card too." : "Reserved unit removed");
    setPicking(false);
    setTyped("");
  }
  const u = lead.unit;
  if (u && !picking)
    return (
      <div className="flex items-stretch gap-2">
        <Link to={`/inventory?open=${u.id}`} className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-line bg-bg px-3 py-2.5 hover:border-muted/50">
          <Building2 className="size-5 shrink-0 text-gold-ink" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-fg group-hover:text-accent-ink">{unitName(u)}</span>
            <span className="block truncate text-xs text-muted">{[u.building && u.location, u.price != null ? peso(u.price) : u.price_text, u.status?.join(", ")].filter(Boolean).join(" · ")}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
        </Link>
        <button type="button" disabled={busy} onClick={() => setPicking(true)} className="press rounded-md px-2 text-xs font-medium text-accent-ink hover:bg-sunken">
          Change
        </button>
      </div>
    );
  const id = units?.find(([label]) => label === typed)?.[1];
  return (
    <div className="flex gap-2">
      <input list="reserved-units" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Which unit? Type a building, owner or #id" aria-label="Reserved unit" className={input} />
      <datalist id="reserved-units">{(units ?? []).map(([label]) => <option key={label} value={label} />)}</datalist>
      <button type="button" className={btn} disabled={busy || !id} onClick={() => save(id)}>
        Save
      </button>
      {u && (
        <button type="button" className={btnGhost} onClick={() => setPicking(false)}>
          Cancel
        </button>
      )}
      {lead.inventory_id && (
        <button type="button" className={btnGhost} disabled={busy} onClick={() => save(null)} aria-label="Remove the reserved unit">
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

// The deal saves as it's picked, with Undo: no Save to press. Lost waits for its reason.
function Overview({ lead, onSaved, onEdit, onNote }) {
  const [losing, setLosing] = useState(false); // Lost picked, its reason not yet given
  const [reason, setReason] = useState("");
  const [users, setUsers] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    run(supabase.from("admin_users").select("id, name").eq("active", true).order("name")).then(setUsers, (e) => setError(e.message));
  }, []);
  const update = (patch) => run(supabase.from("leads").update(patch).eq("id", lead.id).select(LEAD).single());

  async function change(patch, said) {
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, lead[k] ?? null])); // only what this change touched
    setBusy(true);
    setError("");
    try {
      onSaved(await update(patch));
      setLosing(false);
      toast(said, { action: { label: "Undo", run: () => update(before).then(onSaved, (e) => setError(e.message)) } });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  const pickStage = (stage) => (stage === "lost" ? setLosing(true) : (setLosing(false), stage !== lead.stage && change({ stage, lost_reason: null }, `Moved to ${STAGES[stage]}`)));
  function lose(e) {
    e.preventDefault();
    if (!reason.trim()) return setError("Say why the deal was lost");
    change({ stage: "lost", lost_reason: reason.trim() }, "Marked lost");
  }

  // a call made: noted (so "last contact" moves) and a new lead moves to Contacted
  async function logCall() {
    setBusy(true);
    setError("");
    try {
      onNote(await run(supabase.from("lead_notes").insert({ lead_id: lead.id, body: "Called" }).select(NOTE).single()));
      if (lead.stage === "new") return await change({ stage: "contacted" }, "Call logged. Moved to Contacted");
      toast("Call logged");
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  // what they want, each kind of wish in its own colour (the same colours as the matches below)
  const wants = [
    ["Looking to", lead.looking_to, "navy"],
    ["Type", lead.property_types, "violet"],
    ["Where", lead.areas, "sky"],
    ["Building", lead.buildings, "teal"],
    ["Near", lead.near ? [`within ${lead.near_km < 1 ? `${lead.near_km * 1000} m` : `${lead.near_km} km`} of ${lead.near}`] : [], "sky"],
    ["Furnishing", lead.furnishings, "emerald"],
    ["Budget", lead.budget_max || lead.budget_min ? [`${lead.budget_min && lead.budget_max ? `${peso(lead.budget_min)} to ${peso(lead.budget_max)}` : lead.budget_max ? `up to ${peso(lead.budget_max)}` : `from ${peso(lead.budget_min)}`}${lead.looking_to?.includes("Rent") ? "/mo" : ""}`] : lead.budget ? [lead.budget] : [], "gold"],
    ["Needed by", lead.needed_by ? [new Date(`${lead.needed_by}T00:00`).toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" })] : [], "burgundy"],
  ];
  const site = [
    ["Asked about", lead.interest],
    ["Listing", lead.listing && <Link key="l" to={`/listings/${lead.listing.id}`} className="underline underline-offset-2">{lead.listing.title}</Link>],
    ["Preferred viewing", lead.viewing_time],
    // from the website's form: an agent they asked for (the lead was given to them) or who sent them
    ["Referred by or asked for", lead.referred_by],
  ].filter(([, v]) => v);
  return (
    <>
    <div className="stagger grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="grid h-fit gap-4">
        <section className={`${card} grid gap-3 p-4 text-sm`} aria-label="Contact">
          <div className="flex flex-wrap gap-2">
            {lead.mobile && (
              <a href={`tel:${lead.mobile.replace(/[^\d+]/g, "")}`} className={`${btnGhost} tabular-nums`}>
                <Phone className="size-4" aria-hidden /> {lead.mobile}
              </a>
            )}
            <button type="button" onClick={logCall} disabled={busy} className={btnGhost}>
              <PhoneCall className="size-4" aria-hidden /> Log call
            </button>
            {lead.email && (
              <a href={`mailto:${encodeURIComponent(lead.email)}`} className={`${btnGhost} min-w-0`}>
                <Mail className="size-4 shrink-0" aria-hidden /> <span className="truncate">{lead.email}</span>
              </a>
            )}
            {/* both are optional: whoever gets them adds them later */}
            {(!lead.mobile || !lead.email) && (
              <button type="button" onClick={onEdit} className={`${btnGhost} border-dashed`}>
                <Plus className="size-4" aria-hidden /> Add {!lead.mobile && !lead.email ? "mobile or email" : !lead.mobile ? "mobile" : "email"}
              </button>
            )}
            <Link to={`/calendar?lead=${lead.id}`} className={btnGhost}>
              <CalendarPlus className="size-4" aria-hidden /> Book a viewing
            </Link>
          </div>
          <p className="text-xs text-muted">
            Came through {SITES[lead.source_site] ?? lead.source_site}
            {lead.consent_at ? ` · consent given ${when(lead.consent_at)}` : " · no website consent form"}
          </p>
        </section>

        <section className={`${card} p-4`} aria-labelledby="wants-title">
          <h2 id="wants-title" className="label mb-3 text-ink">What they want</h2>
          <dl className="grid gap-2.5 text-sm">
            {wants.map(([k, v, tone]) => (
              <div key={k} className="grid grid-cols-[6.5rem_1fr] items-start gap-3">
                <dt className="pt-0.5 text-muted">{k}</dt>
                <dd className="flex flex-wrap gap-1.5">
                  {v?.length ? v.map((x) => <Chip key={x} tone={tone}>{x}</Chip>) : <span className="text-muted">Any</span>}
                </dd>
              </div>
            ))}
          </dl>
          {site.length > 0 && (
            <dl className="mt-4 grid gap-1.5 border-t border-line pt-3 text-sm">
              {site.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-3">
                  <dt className="text-muted">{k}</dt>
                  <dd className="break-words">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {lead.message && <p className="mt-4 border-t border-line pt-3 text-sm whitespace-pre-wrap text-charcoal">{lead.message}</p>}
        </section>
      </div>

      <form onSubmit={lose} className={`${card} grid h-fit gap-4 p-5`}>
        <h2 className="font-display text-xl text-ink">The deal</h2>
        <ErrorNote error={error} />
        <Field label="Stage">
          <Select value={losing ? "lost" : lead.stage} onChange={(e) => pickStage(e.target.value)} disabled={busy} className={input}>
            {Object.entries(STAGES).map(([k, s]) => <option key={k} value={k}>{s}</option>)}
          </Select>
        </Field>
        {/* reserved (or closed): which unit, linked to its Inventory card */}
        {(["reserved", "closed"].includes(lead.stage) || lead.inventory_id) && (
          // not a <label> (Field): it holds a link and buttons, and a label would press the first one
          <div className="text-sm" role="group" aria-labelledby="reserved-unit">
            <span id="reserved-unit" className="label mb-1.5 block text-ink">{lead.stage === "closed" ? "Unit" : "Reserved unit"}</span>
            <ReservedUnit key={lead.inventory_id ?? "none"} lead={lead} change={change} busy={busy} />
          </div>
        )}
        {(losing || lead.stage === "lost") && (
          <Field label="Why it was lost">
            {losing ? (
              <div className="flex gap-2">
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required autoFocus placeholder="Bought elsewhere, budget, timing…" className={input} />
                <button className={btn} disabled={busy}>Mark lost</button>
              </div>
            ) : (
              <p className="flex items-center justify-between gap-2 text-sm text-charcoal">
                {lead.lost_reason}
                <button type="button" className="press min-h-9 rounded-md px-2 text-xs font-medium text-accent-ink hover:bg-sunken" onClick={() => (setReason(lead.lost_reason ?? ""), setLosing(true))}>
                  Change
                </button>
              </p>
            )}
          </Field>
        )}
        <Field label="Agent">
          <Select value={lead.agent_id == null ? "" : String(lead.agent_id)} disabled={busy} onChange={(e) => change({ agent_id: e.target.value ? Number(e.target.value) : null }, e.target.value ? `Given to ${users.find((u) => String(u.id) === e.target.value)?.name ?? "them"}` : "No agent now")} className={input}>
            <option value="">No one yet</option>
            {users.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
          </Select>
        </Field>
      </form>
    </div>
    <Matches lead={lead} onSaved={onSaved} />
    </>
  );
}

// a reminder on this lead: its agent's, or (unassigned) whoever sets it; "Follow up" when no words
const REMINDER = "id, body, due_at, done_at, emailed_at";
const remind = (lead, me, due, body) =>
  run(supabase.from("reminders").insert({ lead_id: lead.id, agent_id: lead.agent_id ?? me?.id, due_at: due.toISOString(), body: body.trim() || "Follow up" }).select(REMINDER).single());
// one tap for the usual follow-ups
const at = (days, hour) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d;
};
const SOON = [
  ["In 3 hours", () => new Date(Date.now() + 3 * 36e5)],
  ["Tomorrow 9 AM", () => at(1, 9)],
  ["In 3 days", () => at(3, 9)],
  ["Next week", () => at(7, 9)],
];

// the local date and time an <input type="datetime-local"> wants, a day from now
const tomorrow = () => {
  const d = new Date(Date.now() + 864e5);
  d.setMinutes(0, 0, 0);
  return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
};

function Reminders({ lead, onChange }) {
  const me = useMe(); // an unassigned lead's reminder is yours, not everyone's
  const [list, setList] = useState(null);
  const [f, setF] = useState({ due: tomorrow(), body: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    run(supabase.from("reminders").select(REMINDER).eq("lead_id", lead.id).order("due_at")).then(setList, (e) => setError(e.message));
  }, [lead.id]);

  async function add(e) {
    e.preventDefault?.();
    setBusy(true);
    setError("");
    try {
      const r = await remind(lead, me, e.due ?? new Date(f.due), f.body);
      setList((l) => [...(l ?? []), r].sort((a, b) => a.due_at.localeCompare(b.due_at)));
      setF({ due: tomorrow(), body: "" });
      onChange(); // the next step up top
      toast("Reminder set. It's emailed to the agent when it's due.");
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  async function toggle(r) {
    const done_at = r.done_at ? null : new Date().toISOString();
    setList((l) => l.map((x) => (x.id === r.id ? { ...x, done_at } : x)));
    try {
      await run(supabase.from("reminders").update({ done_at }).eq("id", r.id));
      onChange();
    } catch (err) {
      setList((l) => l.map((x) => (x.id === r.id ? { ...x, done_at: r.done_at } : x))); // put it back as it was
      setError(err.message);
    }
  }

  async function remove(r) {
    if (!(await ask({ title: "Delete this reminder?", body: r.body, yes: "Delete", danger: true }))) return;
    try {
      await run(supabase.from("reminders").delete().eq("id", r.id));
      setList((l) => l.filter((x) => x.id !== r.id));
      onChange();
    } catch (err) {
      setError(err.message);
    }
  }

  const now = new Date().toISOString();
  return (
    <div className="grid max-w-3xl gap-4">
      <form onSubmit={add} className={`${card} grid gap-3 p-4 sm:grid-cols-[13rem_1fr_auto] sm:items-end`}>
        <div className="sm:col-span-3">
          <ErrorNote error={error} />
        </div>
        <Field label="When">
          <input type="datetime-local" required value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} className={input} />
        </Field>
        <Field label="Follow up on">
          <input maxLength={300} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder="Follow up" className={input} />
        </Field>
        <button className={btn} disabled={busy}>
          <BellRing className="size-4" aria-hidden /> {busy ? "Setting…" : "Remind"}
        </button>
        {/* one tap: set at that time, with what's typed (or "Follow up") */}
        <div className="flex flex-wrap items-center gap-1.5 sm:col-span-3">
          <span className="text-xs text-muted">Or now for</span>
          {SOON.map(([label, due]) => (
            <button key={label} type="button" disabled={busy} onClick={() => add({ due: due() })} className="press min-h-9 rounded-full border border-line px-3 text-xs font-medium hover:bg-sunken">
              {label}
            </button>
          ))}
        </div>
      </form>
      <div className={card}>
        {!list ? (
          <SkeletonRows n={2} />
        ) : !list.length ? (
          <Empty>No reminders. Set one so this lead isn't forgotten.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            <Live>
              {list.map((r, i) => (
                <LiveLi key={r.id} i={i} className="flex items-start gap-1 py-1 pr-2 pl-1 text-sm">
                  <label className="grid size-10 shrink-0 cursor-pointer place-items-center">
                    <input type="checkbox" checked={!!r.done_at} onChange={() => toggle(r)} aria-label={`Done: ${r.body}`} className="size-4 accent-navy" />
                  </label>
                  <div className="min-w-0 flex-1 py-2">
                    <p className={r.done_at ? "text-muted line-through" : "text-fg"}>{r.body}</p>
                    <p className={`mt-0.5 text-xs ${!r.done_at && r.due_at < now ? "font-medium text-danger" : "text-muted"}`}>
                      {when(r.due_at)}
                      {!r.done_at && r.due_at < now && " · overdue"}
                      {r.emailed_at && " · emailed"}
                    </p>
                  </div>
                  <button type="button" onClick={() => remove(r)} aria-label={`Delete reminder: ${r.body}`} className="press grid size-10 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-danger">
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </LiveLi>
              ))}
            </Live>
          </ul>
        )}
      </div>
    </div>
  );
}
