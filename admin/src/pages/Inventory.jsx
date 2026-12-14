// Inventory: every property the team can offer, from owners and other brokers (supabase/migrations
// …_inventory.sql), in tabs for pre-selling, rentals and sales. Not the public listings: nothing here
// shows on a site. A row opens its full record to read, copy the post summary from, or edit.
import { Check, ChevronDown, Copy, Download, ExternalLink, Globe, LayoutGrid, MapPin, Pencil, Plus, Search, SlidersHorizontal, Table2, Trash2 } from "lucide-react";
import { Chip } from "./Matches";
import PropertyFiles from "./PropertyFiles";
import { BUCKET } from "./Library";
import { AREAS, inArea, LANDMARK, LANDMARKS, RADII, distance } from "../match";
// the map (Leaflet, ~45 KB) loads when one is first shown, not with the table
const MapView = lazy(() => import("../MapView"));
const LazyMap = (p) => (
  <Suspense fallback={<div aria-hidden className={`rounded-lg border border-line bg-sunken ${p.className ?? "h-80"}`} />}>
    <MapView {...p} />
  </Suspense>
);
import { m as motion } from "motion/react";
import { createPortal } from "react-dom";
import { Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { supabase, run, every, PHOTOS } from "../supabase";
import { api } from "../api";
import { SkeletonRows, spring, toast } from "../motion";
import { RecentlyDeleted, binIt } from "../Bin";
import { Badge, Empty, ErrorNote, Field, Modal, PageHeader, TabPanel, Tabs, btn, btnDanger, btnGhost, card, input, th, Select, ask, ShareButton, useDismiss, useStored, useLeaveGuard } from "../ui";
import { peso } from "../crm";
import { download, toCsv } from "../csv";
import { slugify } from "../../../src/listings/rules.js";

const STATUSES = ["Pre-selling", "For Rent", "Rented", "For Sale", "Sold", "For Assume", "Reserved", "Unavailable"];
const TABS = [
  { id: "all", label: "All", has: null, start: [] },
  { id: "pre-selling", label: "Pre-selling", has: ["Pre-selling"], start: ["Pre-selling"] },
  { id: "rentals", label: "Rentals", has: ["For Rent", "Rented"], start: ["For Rent"] },
  { id: "sale", label: "For sale", has: ["For Sale", "Sold", "For Assume"], start: ["For Sale"] },
];
const TONE = { "Pre-selling": "inv-pre", "For Rent": "inv-for-rent", "For Sale": "inv-for-sale", "For Assume": "inv-assume", Reserved: "inv-reserved", Rented: "inv-rented", Sold: "inv-sold", Unavailable: "inv-unavailable" };
const OPEN = ["Pre-selling", "For Rent", "For Sale", "For Assume"]; // still on offer
// a quick status change also clears what it replaces: Rented ends For Rent, Sold ends the sale
const REPLACES = { Rented: ["For Rent"], "For Rent": ["Rented"], Sold: ["For Sale", "For Assume", "Pre-selling", "Reserved"], "For Sale": ["Sold"], Reserved: ["Pre-selling"] };
const DOMAIN = "heirestates.com"; // the public sites (as ListingDetail.jsx)
// a pin's colour on the map: the same colour as its status badge (ui.jsx "inv-*"). A property with
// several statuses takes the first of these, in order: what's on offer before what's gone.
const PIN_OF = { "Pre-selling": "#16a34a", "For Rent": "#f97316", "For Sale": "#38bdf8", "For Assume": "#facc15", Reserved: "#a1a1aa", Rented: "#dc2626", Sold: "#14213a", Unavailable: "#171717" };
const pinOf = (r) => PIN_OF[Object.keys(PIN_OF).find((s) => r.status.includes(s))] ?? "#a1a1aa";
// where a place is, through the admin's Worker (OpenStreetMap)
const lookUp = (q) => api(`geo?q=${encodeURIComponent(q)}`).then((r) => r.places);
const rentOnly = (r) => r.status.some((s) => s === "For Rent" || s === "Rented") && !r.status.some((s) => s === "For Sale" || s === "Sold" || s === "Pre-selling");
const priceOf = (r) => (r.price != null ? `${peso(r.price)}${rentOnly(r) ? "/mo" : ""}` : r.price_text ?? "—");
// the clipboard can refuse (no focus, plain http): then it says so instead of failing quietly
const copy = (text) =>
  (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
    () => toast("Summary copied"),
    () => toast("Couldn't copy it. Select the text and copy it instead.", { error: true })
  );
// a link as the sheet or a person wrote it: "www.rent.ph/…" or "rent.ph/…" opens as https://
// (not as a page of the admin), and anything that isn't a web address (javascript:, mailto:, text)
// isn't a link at all
export function webUrl(u) {
  const t = String(u ?? "").trim();
  if (/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(t)) return t;
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(t)) return `https://${t}`;
  return null;
}
const date = (d) => d && new Date(`${d}T00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });

export default function Inventory() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get("tab")) ?? TABS[2];
  const [list, setList] = useState(null);
  const [reloads, setReloads] = useState(0); // bumped when something comes back from Recently deleted
  const [error, setError] = useState("");
  const [q, setQ] = useState({ text: "", status: ["open"], max: "", furnishing: [], when: "", pets: false, where: "", building: "", near: "", km: "2" });
  const [view, setView] = useState("table"); // or "map"
  const [open, setOpen] = useState(null); // the row being read or edited; {} for a new one
  const [editing, setEditing] = useState(false);
  const show = (row, edit = false) => {
    setOpen(row);
    setEditing(edit);
  };

  useEffect(() => {
    every(() => supabase.from("inventory").select("*").order("updated_at", { ascending: false }).order("id")).then((rows) => {
      setList(rows);
    }, (e) => setError(e.message));
  }, []);

  // ?open=12, from a lead's matches or a link in Mons: open that property. Watched, not read once,
  // so a link followed while the Inventory is already open (the Mons panel beside it) still opens it.
  const want = params.get("open");
  useEffect(() => {
    if (!list || !want) return;
    const edit = params.has("edit");
    const row = list.find((r) => r.id === Number(want));
    if (row) show(row, edit);
    // not in the list this page loaded: added since (Mons, from the panel), so fetched
    else
      run(supabase.from("inventory").select("*").eq("id", Number(want) || 0).maybeSingle()).then((r) => {
        if (!r) return setError(`Property #${want} isn't in the inventory (it may have been deleted)`);
        setList((l) => (l.some((x) => x.id === r.id) ? l : [r, ...l]));
        show(r, edit);
      }, (e) => setError(e.message));
    // used once: closing the card and reloading shouldn't open it again
    setParams((p) => (p.delete("open"), p.delete("edit"), p), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, want]);

  // every building in the inventory, A to Z: the filter's choices and the form's suggestions
  const buildings = useMemo(() => [...new Set((list ?? []).map((r) => r.building).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [list]);
  // the building filter offers only the buildings in the area picked
  const buildingsHere = useMemo(() => (q.where ? buildings.filter((b) => list.some((r) => r.building === b && inArea(q.where, r))) : buildings), [buildings, list, q.where]);
  const inTab = (t, r) => !t.has || r.status.some((s) => t.has.includes(s));
  // ponytail: the whole inventory filtered in the browser; move to SQL past a few thousand rows
  const dq = useDeferredValue(q); // typing stays quick: the filtering catches up a beat behind
  const [limit, setLimit] = useState(100);
  useEffect(() => setLimit(100), [q, tab.id]);
  const shown = useMemo(() => {
    const q = dq;
    const words = q.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const max = Number(q.max.replace(/\D/g, "")) || 0;
    const today = new Date().toISOString().slice(0, 10);
    const rows = (list ?? []).filter(
      (r) =>
        inTab(tab, r) &&
        // several statuses picked: any of them will do; none: every status
        (!q.status.length ||
          q.status.some((v) => (v === "open" ? (r.status.some((s) => OPEN.includes(s)) && r.available !== false) || r.available_from > today : v === "both" ? r.status.includes("For Rent") && (r.status.includes("For Sale") || r.status.includes("For Assume")) : r.status.includes(v)))) &&
        (!q.furnishing.length || q.furnishing.includes(r.furnishing)) &&
        (!q.where || inArea(q.where, r)) &&
        (!q.building || r.building === q.building) &&
        (!q.near || (distance(r, q.near) ?? Infinity) <= Number(q.km)) &&
        (!q.pets || r.pet_friendly === "yes") &&
        (!q.when || (q.when === "now" ? r.available === true && !(r.available_from > today) : r.available_from > today)) &&
        (!max || (r.price != null && r.price <= max)) &&
        words.every((w) => [r.type, r.building, r.location, r.source, r.specs, r.furnishing, r.rph_code, r.fh_code, r.price_text].join(" ").toLowerCase().includes(w))
    );
    // near a place: closest first; coming up: soonest first
    if (q.near) return rows.sort((a, b) => distance(a, q.near) - distance(b, q.near));
    return q.when === "later" ? rows.sort((a, b) => a.available_from.localeCompare(b.available_from)) : rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, dq, tab.id]);
  const set = (k) => (e) => setQ({ ...q, [k]: e.target.value });
  // which filters are narrowing the list: those stand out, the rest sit gray at their defaults
  const on = { status: q.status.join() !== "open" && q.status.length > 0, max: !!q.max.trim(), where: !!q.where, building: !!q.building, furnishing: q.furnishing.length > 0, when: !!q.when, near: !!q.near, pets: q.pets };
  const active = Object.values(on).filter(Boolean).length;
  const f = (isOn) => (isOn ? `${input} border-navy! font-medium` : `${input} bg-sunken! text-muted!`);
  const [filters, setFilters] = useState(false); // phones: filters shown

  const [binOpen, setBinOpen] = useState(false);
  const saved = (row, gone) => {
    setList((all) => (gone ? all.filter((r) => r.id !== row.id) : all.some((r) => r.id === row.id) ? all.map((r) => (r.id === row.id ? row : r)) : [row, ...all]));
    // saved: back to the card (a new property's photos and papers go on it now), not closed
    setOpen(gone ? null : row);
    setEditing(false);
  };

  return (
    <>
      <PageHeader title="Inventory" sub="Every property on offer from owners and brokers. Private to the team: nothing here shows on the sites (that's Listings).">
        <button type="button" className={btnGhost} onClick={() => setBinOpen(true)}>
          <Trash2 className="size-4" aria-hidden /> Recently deleted
        </button>
        <button className={btn} onClick={() => show({ status: tab.start }, true)}>
          <Plus className="size-4" aria-hidden /> Add property
        </button>
      </PageHeader>
      <RecentlyDeleted table="inventory" open={binOpen} onClose={() => setBinOpen(false)} onRestored={() => setReloads((n) => n + 1)} />

      <div className="mt-6">
        <Tabs
          label="Kind of property"
          items={TABS.map((t) => ({ id: t.id, title: list ? `${t.label} ${list.filter((r) => inTab(t, r)).length}` : t.label }))}
          value={tab.id}
          onChange={(id) => setParams({ tab: id }, { replace: true })}
        />
      </div>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <div className="flex gap-3 sm:max-w-xs sm:flex-1">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search inventory</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" placeholder="Search place, type, owner, code…" value={q.text} onChange={(e) => {
            // a fresh search looks through everything: every tab, every status; narrow from there
            if (!q.text.trim() && e.target.value.trim()) {
              setQ({ ...q, text: e.target.value, status: [] });
              if (tab.id !== "all") setParams({ tab: "all" }, { replace: true });
            } else setQ({ ...q, text: e.target.value });
          }} className={`${input} pl-9`} />
        </label>
        {/* phones: the filters fold away behind this, with a count of the ones in use */}
        <button
          type="button"
          onClick={() => setFilters((f) => !f)}
          aria-expanded={filters}
          aria-controls="inv-filters inv-filters-more"
          className={`press relative inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm font-medium sm:hidden ${filters || active ? "border-navy text-fg" : "border-line text-muted"}`}
        >
          <SlidersHorizontal className="size-4" aria-hidden /> Filters
          {active > 0 && <span className="grid size-5 place-items-center rounded-full bg-navy text-[0.7rem] text-cream tabular-nums">{active}</span>}
        </button>
        </div>
        <div id="inv-filters" className={`flex-col gap-3 sm:flex sm:flex-row ${filters ? "flex" : "hidden"}`}>
        <Select multiple placeholder="Every status" aria-label="Filter by status" value={q.status} onChange={set("status")} className={`${f(on.status)} sm:w-48`}>
          <option value="open">Still available</option>
          <option value="both">For rent and for sale</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <input aria-label="Highest price" inputMode="numeric" placeholder="Up to ₱ (their budget)" value={q.max} onChange={set("max")} className={`${f(on.max)} sm:w-48`} />
        </div>
      </div>
      <div id="inv-filters-more" className={`mt-3 flex-col gap-3 sm:flex sm:flex-row sm:flex-wrap sm:items-center ${filters ? "flex" : "hidden"}`}>
        <Select
          aria-label="Filter by area"
          value={q.where}
          // a building outside the new area would hide everything: let it go
          onChange={(e) => setQ({ ...q, where: e.target.value, building: !q.building || !e.target.value || list?.some((r) => r.building === q.building && inArea(e.target.value, r)) ? q.building : "" })}
          className={`${f(on.where)} sm:w-60`}
        >
          <option value="">Anywhere</option>
          {Object.entries(AREAS).map(([g, list]) => (
            <optgroup key={g} label={g}>{Object.keys(list).map((k) => <option key={k} value={k}>{k}</option>)}</optgroup>
          ))}
        </Select>
        <Select aria-label="Filter by building" value={q.building} onChange={set("building")} className={`${f(on.building)} sm:w-60`}>
          <option value="">Any building</option>
          {buildingsHere.map((b) => <option key={b} value={b}>{b}</option>)}
        </Select>
        <Select multiple placeholder="Any furnishing" aria-label="Filter by furnishing" value={q.furnishing} onChange={set("furnishing")} className={`${f(on.furnishing)} sm:w-48`}>
          {FURNISHING.slice(1).map((o) => <option key={o} value={o}>{o}</option>)}
        </Select>
        <Select aria-label="Filter by when it's free" value={q.when} onChange={set("when")} className={`${f(on.when)} sm:w-56`}>
          <option value="">Free any time</option>
          <option value="now">Available now</option>
          <option value="later">To be available (has a date)</option>
        </Select>
        <Select aria-label="Near a place" value={q.near} onChange={set("near")} className={`${f(on.near)} sm:w-60`}>
          <option value="">Near anywhere</option>
          {Object.entries(LANDMARKS).map(([g, list]) => (
            <optgroup key={g} label={g}>{Object.keys(list).map((k) => <option key={k} value={k}>Near {k}</option>)}</optgroup>
          ))}
        </Select>
        {q.near && (
          <Select aria-label="Within" value={q.km} onChange={set("km")} className={`${f(true)} sm:w-32`}>
            {RADII.map((k) => <option key={k} value={String(k)}>within {k < 1 ? `${k * 1000} m` : `${k} km`}</option>)}
          </Select>
        )}
        <label className={`flex items-center gap-2 text-sm whitespace-nowrap ${q.pets ? "font-medium text-fg" : "text-muted"}`}>
          <input type="checkbox" checked={q.pets} onChange={(e) => setQ({ ...q, pets: e.target.checked })} className="size-4 accent-navy" /> Pet-friendly only
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <ErrorNote error={error} />
        <div role="radiogroup" aria-label="Show as" className="flex rounded-full border border-line bg-surface p-0.5">
          {[["table", "Table"], ["map", "Map"]].map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)} className={`relative rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors duration-150 ${view === k ? "text-cream" : "text-muted hover:text-fg"}`}>
              {view === k && <motion.span layoutId="inv-view" transition={spring} className="absolute inset-0 rounded-full bg-navy" />}
              <span className="relative">{l}</span>
            </button>
          ))}
        </div>
        {/* the legend: what the status colours mean */}
        <p className="ml-auto flex flex-wrap items-center gap-1.5 text-xs text-muted" aria-label="Legend">
          {STATUSES.map((s) => <Badge key={s} value={TONE[s]}>{s}</Badge>)}
          <Badge value="draft">From a date</Badge>
        </p>
      </div>

      {/* keyed by tab: a new tab's rows rise in rather than snap */}
      <TabPanel key={`${tab.id}:${view}`} className={`${card} mt-4 overflow-x-auto`}>
        {view === "map" && list ? (
          <div className="grid gap-2 p-3">
            <LazyMap
              className="h-[65vh]"
              pins={shown.filter((r) => r.lat != null).map((r) => ({ id: r.id, lat: r.lat, lng: r.lng, color: pinOf(r), label: `${r.type || "Property"} · ${priceOf(r)}`, row: r }))}
              ring={q.near ? { at: LANDMARK[q.near], km: Number(q.km), name: q.near } : null}
              onPin={(p) => show(list.find((r) => r.id === p.id) ?? p.row)} // the row as it is now, not as the pin was drawn
            />
            <p className="flex flex-wrap items-center gap-3 px-1 text-xs text-muted">
              {Object.entries(PIN_OF).map(([s, c]) => (
                <span key={s} className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: c }} /> {s}</span>
              ))}
              {shown.some((r) => r.lat == null) && <span className="ml-auto">{shown.filter((r) => r.lat == null).length} not on the map yet: open one and set its pin</span>}
            </p>
          </div>
        ) : !list ? (
          <SkeletonRows />
        ) : !shown.length ? (
          <Empty>{list.length ? "Nothing matches." : "No properties yet. Add your first one."}</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-line">
              <tr>
                <th className={th}>Property</th>
                {q.near && <th className={`${th} hidden text-right sm:table-cell`}>Distance</th>}
                <th className={`${th} hidden text-right sm:table-cell`}>Price</th>
                <th className={`${th} hidden md:table-cell`}>Furnishing</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.slice(0, limit).map((r) => (
                <tr key={r.id} onClick={() => show(r)} className="group cursor-pointer transition-colors hover:bg-bg active:bg-sunken">
                  {/* phones: the whole name and place, wrapped, with the price (and distance) beneath; from
                      tablets up they're one line each, with price and distance in their own columns */}
                  <td className="w-full max-w-0 px-4 py-3">
                    <button type="button" onClick={() => show(r)} className="block max-w-full text-left font-medium text-fg outline-offset-4 group-hover:text-accent-ink sm:truncate">
                      {r.type || "Property"}
                    </button>
                    <p className="text-xs text-muted sm:truncate">{[r.location, r.source].filter(Boolean).join(" · ")}</p>
                    <p className="mt-1 flex flex-wrap gap-x-2 text-sm font-medium text-fg tabular-nums sm:hidden">
                      {priceOf(r)}
                      {q.near && distance(r, q.near) != null && <span className="font-normal text-muted">{distance(r, q.near)?.toFixed(1) ?? "–"} km{r.geo === "approx" && " ≈"}</span>}
                    </p>
                  </td>
                  {q.near && <td className="hidden px-4 py-3 text-right whitespace-nowrap text-muted tabular-nums sm:table-cell">{distance(r, q.near)?.toFixed(1) ?? "–"} km{r.geo === "approx" && <span title="Only the neighbourhood is known"> ≈</span>}</td>}
                  <td className="hidden max-w-48 truncate px-4 py-3 text-right tabular-nums whitespace-nowrap sm:table-cell" title={r.price_note ?? undefined}>{priceOf(r)}</td>
                  <td className="hidden px-4 py-3 whitespace-nowrap md:table-cell">{r.furnishing ? <Chip tone="emerald">{r.furnishing}</Chip> : <span className="text-muted">—</span>}</td>
                  <td className="py-3 pr-4 align-top sm:px-4 sm:align-middle">
                    <span className="flex flex-col items-end gap-1 sm:flex-row sm:flex-wrap sm:items-center">
                      <QuickStatus row={r} onChange={(row) => setList((all) => all.map((x) => (x.id === row.id ? row : x)))} />
                      {r.available_from && <Badge value="draft">From {date(r.available_from)}</Badge>}
                      {r.pet_friendly === "yes" && <Badge value="draft">Pets OK</Badge>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </TabPanel>
      {list && shown.length > 0 && (
        <p className="mt-2 flex items-center gap-3 text-xs text-muted">
          {view !== "map" && shown.length > limit ? `${limit} of ${shown.length} shown` : `${shown.length} shown`}
          {view !== "map" && shown.length > limit && (
            <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => setLimit((n) => n + 200)}>Show more</button>
          )}
        </p>
      )}

      <Modal open={!!open} onClose={() => setOpen(null)} guard={editing} title={open?.id ? open.type || "Property" : "Add property"}>
        {open &&
          (editing ? (
            <PropertyForm row={open} onSaved={saved} onCancel={open.id ? () => setEditing(false) : null} buildings={buildings} owners={[...new Set((list ?? []).map((r) => r.source).filter(Boolean))].sort((a, b) => a.localeCompare(b))} />
          ) : (
            <PropertyView
              row={open}
              onEdit={() => setEditing(true)}
              onStatus={(row) => {
                setOpen(row);
                setList((all) => all.map((x) => (x.id === row.id ? row : x)));
              }}
            />
          ))}
      </Modal>
    </>
  );
}

// A property at a glance: price and status up top, the facts as chips, the long text in labelled
// blocks, links as buttons. Edit opens the full form.
export function PropertyView({ row: r, onEdit, onStatus }) {
  const today = new Date().toISOString().slice(0, 10);
  const [view, setView] = useStored("inventory-card-view", "card"); // card or table, kept on this device
  // its page on the websites, once it's been put there and published: the link a client can open
  const [web, setWeb] = useState(null);
  // the leads that reserved (or closed on) this unit (leads.inventory_id), each a link to the lead
  const [takenBy, setTakenBy] = useState([]);
  useEffect(() => {
    setWeb(null);
    setTakenBy([]);
    if (!r.id) return;
    let alive = true;
    run(supabase.from("listings").select("slug, project").eq("inventory_id", r.id).eq("published", true).neq("status", "hidden").limit(1)).then(
      ([l]) => alive && setWeb(l ? `https://${l.project ? `${l.project}.` : ""}${DOMAIN}/listings/${l.slug}` : null),
      () => {}
    );
    run(supabase.from("leads").select("id, name, stage").eq("inventory_id", r.id).in("stage", ["reserved", "closed"]).limit(5)).then((l) => alive && setTakenBy(l), () => {});
    return () => {
      alive = false;
    };
  }, [r.id]);
  const blocks = [
    ["Specs", r.specs],
    ["Inclusions", r.inclusions],
    ["Payment terms", r.payment_terms],
    ["Amenities and notes", r.notes],
  ].filter(([, v]) => v);
  const links = [
    ["Owner's profile", r.source_url],
    [r.fb_posted_on ? `Facebook post · ${date(r.fb_posted_on)}` : "Facebook post", r.fb_post_url],
    [`Rent.ph${r.rph_code ? ` · ${r.rph_code}` : ""}`, r.rph_url],
    [`Filipino Homes${r.fh_code ? ` · ${r.fh_code}` : ""}`, r.fh_url],
  ]
    .map(([l, u]) => [l, webUrl(u)])
    .filter(([, u]) => u);
  return (
    <div className="grid gap-5 text-sm">
      {r.id && (
        <div className="-mb-2 flex justify-end">
          <span role="group" aria-label="Show as" className="inline-flex rounded-md border border-line p-0.5 text-xs">
            {[
              ["card", "Card", LayoutGrid],
              ["table", "Table", Table2],
            ].map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`press inline-flex min-h-9 items-center gap-1.5 rounded px-2.5 font-medium ${view === v ? "bg-navy text-cream" : "text-muted hover:text-fg"}`}
              >
                <Icon className="size-3.5" aria-hidden /> {label}
              </button>
            ))}
          </span>
        </div>
      )}
      {takenBy.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-sm">
          <span className="text-muted">{takenBy.some((l) => l.stage === "closed") ? "Taken by" : "Reserved by"}</span>
          {takenBy.map((l) => (
            <Link key={l.id} to={`/leads/${l.id}`} className="font-medium text-fg underline decoration-gold/60 underline-offset-2 hover:decoration-gold">
              {l.name}
            </Link>
          ))}
        </p>
      )}
      {r.id && view === "table" ? (
        <PropertyTable row={r} />
      ) : (
        <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-display text-2xl text-ink tabular-nums">{priceOf(r)}</p>
          {r.price_note && <p className="text-xs text-muted">{r.price_note}</p>}
        </div>
        <span className="flex flex-wrap gap-1">{onStatus ? <QuickStatus row={r} onChange={onStatus} /> : r.status.map((s) => <Badge key={s} value={TONE[s]}>{s}</Badge>)}</span>
      </div>
      {r.location && (
        <p className="flex items-start gap-1.5 text-charcoal">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /> {r.location}
        </p>
      )}
      <p className="text-charcoal">
        <span className="text-muted">Owner:</span> {r.source || <span className="text-muted">not recorded</span>}
      </p>
      {r.lat != null ? (
        <div className="grid gap-1">
          <LazyMap className="h-48" zoom={16} pins={[{ id: r.id, lat: r.lat, lng: r.lng, color: pinOf(r) }]} />
          {r.geo === "approx" && <p className="text-xs text-muted">Only the neighbourhood is known. Edit to drag the pin onto the building.</p>}
        </div>
      ) : (
        <p className="text-xs text-muted">Not on the map yet. Edit to find it or drop a pin.</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {r.building && <Chip tone="teal">{r.building}</Chip>}
        {r.furnishing && <Chip tone="emerald">{r.furnishing}</Chip>}
        <Chip tone={r.available_from > today ? "burgundy" : r.available === false ? "off" : "sky"}>
          {r.available_from > today ? `Free from ${date(r.available_from)}` : r.available === false ? "Not available" : "Available now"}
        </Chip>
        <Chip tone={r.pet_friendly === "yes" ? "violet" : "off"}>{r.pet_friendly === "yes" ? "Pets OK" : r.pet_friendly === "no" ? "No pets" : "Pets not confirmed"}</Chip>
        {[["rapa", "RAPA"], ["ats", "ATS"], ["pictures", "Pictures"]].map(([k, l]) => (
          <Chip key={k} tone={r[k] ? "navy" : "off"}>{l}</Chip>
        ))}
      </div>
      {blocks.map(([k, v]) => (
        <div key={k}>
          <p className="label mb-1 text-muted">{k}</p>
          <p className="whitespace-pre-wrap text-charcoal">{v}</p>
        </div>
      ))}
      {r.summary && (
        <div className="rounded-lg bg-sunken/60 p-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="label text-muted">Summary for posts</p>
            <button type="button" className="press inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-fg hover:bg-surface" onClick={() => copy(r.summary)}>
              <Copy className="size-3.5" aria-hidden /> Copy
            </button>
          </div>
          <p className="text-charcoal">{r.summary}</p>
        </div>
      )}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {links.map(([l, u]) => (
            <a key={u} href={u} target="_blank" rel="noopener noreferrer" className={btnGhost}>
              <ExternalLink className="size-4" aria-hidden /> {l}
            </a>
          ))}
        </div>
      )}
        </>
      )}
      {/* its own folder: contracts and papers, and the team's photos of it */}
      {r.id && (
        <div className="border-t border-line pt-4">
          <PropertyFiles inventoryId={r.id} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {/* opened from a lead's matches there's no form here: Edit goes to the Inventory page */}
        {onEdit ? (
          <button type="button" className={btn} onClick={onEdit}>
            <Pencil className="size-4" aria-hidden /> Edit
          </button>
        ) : (
          <Link to={`/inventory?open=${r.id}&edit=1`} className={btnGhost}>
            <Pencil className="size-4" aria-hidden /> Edit in Inventory
          </Link>
        )}
        <ShareButton get={() => shareOf(r, web)} up />
        {r.id && <ToListing row={r} />}
      </div>
    </div>
  );
}

// Every field of a property, one row each, as its CSV column and value: for checking a card at a
// glance or pasting into a sheet. Private fields (owner, codes, papers) are here too: it's the
// team's own view, never what's shared with a client.
const yes = (v) => (v == null ? "" : v ? "Yes" : "No");
const FIELDS = [
  ["Type", (r) => r.type],
  ["Building", (r) => r.building],
  ["Location", (r) => r.location],
  ["Status", (r) => r.status.join(", ")],
  ["Price (₱)", (r) => r.price],
  ["Price, in words", (r) => r.price_text],
  ["Price note", (r) => r.price_note],
  ["Available", (r) => yes(r.available)],
  ["Available from", (r) => r.available_from],
  ["Furnishing", (r) => r.furnishing],
  ["Pet-friendly", (r) => r.pet_friendly],
  ["Specs", (r) => r.specs],
  ["Inclusions", (r) => r.inclusions],
  ["Payment terms", (r) => r.payment_terms],
  ["Amenities and notes", (r) => r.notes],
  ["Summary for posts", (r) => r.summary],
  ["Owner or broker", (r) => r.source],
  ["Owner's profile", (r) => r.source_url],
  ["Facebook post", (r) => r.fb_post_url],
  ["Posted on Facebook", (r) => r.fb_posted_on],
  ["Facebook note", (r) => r.fb_post_note],
  ["Rent.ph code", (r) => r.rph_code],
  ["Rent.ph link", (r) => r.rph_url],
  ["Filipino Homes code", (r) => r.fh_code],
  ["Filipino Homes link", (r) => r.fh_url],
  ["RAPA", (r) => yes(r.rapa)],
  ["ATS", (r) => yes(r.ats)],
  ["Pictures", (r) => yes(r.pictures)],
  ["Map pin", (r) => (r.lat != null ? `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}${r.geo === "approx" ? " (neighbourhood only)" : ""}` : "")],
  ["ID", (r) => r.id],
  ["Added", (r) => r.created_at?.slice(0, 10)],
  ["Last changed", (r) => r.updated_at?.slice(0, 10)],
];

function PropertyTable({ row: r }) {
  const [empty, setEmpty] = useState(false); // the blank fields, shown only when asked
  const rows = FIELDS.map(([label, get]) => [label, get(r)]);
  const shown = empty ? rows : rows.filter(([, v]) => v != null && v !== "");
  const csv = () => toCsv([r], FIELDS);
  const name = `${slugify([r.type, r.building].filter(Boolean).join(" ")).slice(0, 60) || "property"}-${r.id}.csv`;
  return (
    <div className="grid gap-2">
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {shown.map(([label, v]) => (
              <tr key={label} className="align-top">
                <th scope="row" className="label w-40 bg-sunken/50 px-3 py-2 text-left font-normal whitespace-nowrap text-muted">
                  {label}
                </th>
                <td className="px-3 py-2 break-words whitespace-pre-wrap text-fg">
                  {/^https?:\/\//i.test(String(v ?? "")) && webUrl(v) ? (
                    <a href={webUrl(v)} target="_blank" rel="noopener noreferrer" className="underline decoration-gold/60 underline-offset-2">
                      {v}
                    </a>
                  ) : v === "" || v == null ? (
                    <span className="text-muted">—</span>
                  ) : (
                    String(v)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btnGhost}
          onClick={() =>
            (navigator.clipboard?.writeText(csv()) ?? Promise.reject()).then(
              () => toast("Copied as CSV: paste it into a sheet"),
              () => toast("Couldn't copy. Use Download instead.", { error: true })
            )
          }
        >
          <Copy className="size-4" aria-hidden /> Copy as CSV
        </button>
        <button type="button" className={btnGhost} onClick={() => download(name, csv())}>
          <Download className="size-4" aria-hidden /> Download CSV
        </button>
        <label className="ml-auto inline-flex min-h-10 cursor-pointer items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={empty} onChange={(e) => setEmpty(e.target.checked)} className="size-4 accent-navy" />
          Show empty fields
        </label>
      </div>
    </div>
  );
}

// a property as a message for a client: what it is, where, the price and the facts, its own
// write-up, and its public links: its page on our websites, then Rent.ph, Filipino Homes and the
// Facebook post. The first of those is the card's link (the preview Messenger and Facebook show).
// Never the owner, the codes or the papers.
function shareOf(r, web) {
  r = { ...r, rph_url: webUrl(r.rph_url), fh_url: webUrl(r.fh_url), fb_post_url: webUrl(r.fb_post_url) };
  const links = [
    web && `More photos and details: ${web}`,
    r.rph_url && `Rent.ph: ${r.rph_url}`,
    r.fh_url && `Filipino Homes: ${r.fh_url}`,
    r.fb_post_url && `Facebook: ${r.fb_post_url}`,
  ].filter(Boolean);
  const main = web || r.rph_url || r.fh_url || r.fb_post_url || undefined;
  const today = new Date().toISOString().slice(0, 10);
  const facts = [
    r.furnishing,
    r.available_from > today ? `Available from ${date(r.available_from)}` : r.available === false ? null : "Available now",
    r.pet_friendly === "yes" ? "Pet-friendly" : null,
  ].filter(Boolean);
  const title = [r.type, r.location].filter(Boolean).join(", ") || "A property";
  const text = r.summary?.trim()
    ? [title, `${priceOf(r)}${r.price_note ? ` (${r.price_note})` : ""}`, r.summary.trim()]
    : [title, `${priceOf(r)}${r.price_note ? ` (${r.price_note})` : ""}`, facts.join(" · "), r.specs && `Specs: ${r.specs}`, r.inclusions && `Inclusions: ${r.inclusions}`, r.payment_terms && `Payment terms: ${r.payment_terms}`];
  // the card's own link goes as its link (the share sheet attaches it, the fallback menu adds it at
  // the end), so the text lists the others
  return { title, text: [...text, links.filter((l) => !l.endsWith(main)).join("\n")].filter(Boolean).join("\n\n"), url: main };
}

// The status badges as a button: tap, pick, saved. Picking one clears what it replaces (REPLACES);
// tapping one that's on turns it off, as long as one stays.
function QuickStatus({ row: r, onChange }) {
  const [openMenu, setOpenMenu] = useState(null); // where it opens, on screen: the table scrolls inside its card, which would clip it
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  const menu = useRef(null);
  // the menu is drawn in <body> (or the open dialog), not inside the page: a parent with a
  // transform (the page's rise-in, a card) moves a "fixed" menu away from its badges
  const inside = { current: { contains: (t) => !!(box.current?.contains(t) || menu.current?.contains(t)) } };
  useDismiss(inside, !!openMenu, () => setOpenMenu(null));
  // a scroll or resize would leave it floating in the wrong place: close it, as <select> does
  useEffect(() => {
    if (!openMenu) return;
    const close = (e) => !inside.current.contains(e?.target) && setOpenMenu(null);
    addEventListener("scroll", close, true);
    addEventListener("resize", close);
    return () => {
      removeEventListener("scroll", close, true);
      removeEventListener("resize", close);
    };
  }, [openMenu]);
  function toggle(e) {
    if (openMenu) return setOpenMenu(null);
    const b = e.currentTarget.getBoundingClientRect();
    const right = innerWidth - b.right;
    // below the badges, or above them when there isn't room for the eight choices
    setOpenMenu(innerHeight - b.bottom > 360 ? { top: b.bottom + 4, right } : { bottom: innerHeight - b.top + 4, right });
  }
  async function pick(s) {
    const on = r.status.includes(s);
    const next = STATUSES.filter((x) => (x === s ? !on : r.status.includes(x) && !(!on && REPLACES[s]?.includes(x))));
    if (!next.length) return;
    setBusy(true);
    try {
      const saved = await run(supabase.from("inventory").update({ status: next }).eq("id", r.id).select().single());
      onChange(saved);
      toast(`Now ${next.join(", ")}`);
      setOpenMenu(null);
    } catch (e) {
      toast(e.message, { error: true });
    }
    setBusy(false);
  }
  return (
    <span ref={box} className="relative inline-flex" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={!!openMenu}
        aria-label={`Status: ${r.status.join(", ") || "none"}. Change`}
        className="press flex min-h-11 flex-wrap items-center justify-end gap-1 rounded-full outline-offset-2"
      >
        {r.status.length ? r.status.map((s) => <Badge key={s} value={TONE[s]}>{s}</Badge>) : <Badge value="draft">No status</Badge>}
        <ChevronDown className="size-3.5 self-center text-muted" aria-hidden />
      </button>
      {openMenu &&
        createPortal(
        <span ref={menu} role="menu" style={openMenu} onClick={(e) => e.stopPropagation()} className="fixed z-50 grid max-h-[calc(100dvh-1rem)] w-48 overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-[0_12px_32px_-8px_rgb(12_21_38/0.28)] [animation:fade-in_140ms_var(--ease-out)]">
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="menuitemcheckbox"
              aria-checked={r.status.includes(s)}
              disabled={busy}
              onClick={() => pick(s)}
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm text-fg hover:bg-sunken disabled:opacity-60"
            >
              <Check className={`size-4 shrink-0 ${r.status.includes(s) ? "text-fg" : "text-transparent"}`} aria-hidden />
              <Badge value={TONE[s]}>{s}</Badge>
            </button>
          ))}
        </span>,
          box.current.closest("dialog") ?? document.body
        )}
    </span>
  );
}

const FURNISHING = ["", "Fully furnished", "Semi-furnished", "Furnished", "Finished", "Unfurnished"];
const TEXT = ["type", "location", "building", "price_text", "price_note", "furnishing", "specs", "inclusions", "payment_terms", "notes", "summary", "source", "source_url", "fb_post_note", "fb_post_url", "rph_code", "rph_url", "fh_code", "fh_url", "available_from", "fb_posted_on"];

function PropertyForm({ row, onSaved, onCancel, buildings = [], owners = [] }) {
  const [f, setF] = useState(() => ({
    ...Object.fromEntries(TEXT.map((k) => [k, row[k] ?? ""])),
    status: row.status ?? [],
    price: row.price != null ? String(row.price) : "",
    available: row.available == null ? "" : String(row.available),
    pet_friendly: row.pet_friendly ?? "unconfirmed",
    rapa: !!row.rapa,
    ats: !!row.ats,
    pictures: !!row.pictures,
    pos: row.lat != null ? [row.lat, row.lng] : null,
    geo: row.geo ?? null,
  }));
  const [start] = useState(() => JSON.stringify(f));
  // Back (a phone's swipe too) with the form half filled asks before it's thrown away
  useLeaveGuard(JSON.stringify(f) !== start, "What you typed for this property isn't saved yet.");
  const [found, setFound] = useState(""); // what OpenStreetMap matched, shown under the map
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const toggle = (s) => setF({ ...f, status: f.status.includes(s) ? f.status.filter((x) => x !== s) : [...f.status, s] });

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const out = {
      ...Object.fromEntries(TEXT.map((k) => [k, f[k].trim() || null])),
      status: STATUSES.filter((s) => f.status.includes(s)),
      price: f.price.replace(/\D/g, "") ? Number(f.price.replace(/\D/g, "")) : null,
      available: f.available === "" ? null : f.available === "true",
      pet_friendly: f.pet_friendly,
      rapa: f.rapa,
      ats: f.ats,
      pictures: f.pictures,
      lat: f.pos?.[0] ?? null,
      lng: f.pos?.[1] ?? null,
      geo: f.pos ? f.geo : null,
    };
    // no building given, but the location names one the inventory knows: that's its building
    if (!out.building && out.location) out.building = buildings.find((b) => out.location.toLowerCase().includes(b.toLowerCase())) ?? null;
    // look the position up on the way in: a new property with no pin, or a changed location whose
    // pin wasn't placed by hand (quietly: no answer just means no pin, never an old, wrong one)
    const moved = row.id && out.location !== (row.location ?? null) && f.geo !== "pinned";
    if (out.location && ((!row.id && !f.pos) || moved)) {
      const hit = (await lookUp(out.location).catch(() => []))[0];
      Object.assign(out, hit ? { lat: hit.lat, lng: hit.lng, geo: hit.exact ? "exact" : "approx" } : moved ? { lat: null, lng: null, geo: null } : {});
    }
    try {
      const q = row.id ? supabase.from("inventory").update(out).eq("id", row.id) : supabase.from("inventory").insert(out);
      onSaved(await run(q.select().single()));
      toast(row.id ? "Saved" : "Property added");
    } catch (err) {
      setError(/check constraint .*url/.test(err.message) ? "Links must start with https://" : err.message);
    }
    setBusy(false);
  }

  async function find() {
    setError("");
    try {
      const [hit] = await lookUp(f.location);
      if (!hit) return setError("OpenStreetMap couldn't find that location. Click the map where it is instead.");
      setF((x) => ({ ...x, pos: [hit.lat, hit.lng], geo: hit.exact ? "exact" : "approx" }));
      setFound(`${hit.exact ? "Found" : "Only the neighbourhood was found"}: ${hit.name.split(",").slice(0, 3).join(",")}`);
    } catch (err) {
      setError(err.message);
    }
  }

  // into Recently deleted, with Undo; its photos stay until it's deleted for good (from there, or after 30 days)
  async function remove() {
    try {
      await binIt("inventory", row.id, [row.type, row.building ?? row.location].filter(Boolean).join(", ") || "The property", () => onSaved(row));
      onSaved(row, true);
    } catch (err) {
      setError(err.message);
    }
  }


  const area = (k, label, rows = 3, max = 4000) => (
    <Field label={label}>
      <textarea value={f[k]} onChange={set(k)} rows={rows} maxLength={max} className={input} />
    </Field>
  );
  const link = (k, label) => (
    <Field label={label}>
      <span className="flex gap-2">
        <input type="url" value={f[k]} onChange={set(k)} placeholder="https://" className={input} />
        {webUrl(f[k]) && (
          <a href={webUrl(f[k])} target="_blank" rel="noopener noreferrer" className={btnGhost} aria-label={`Open ${label}`}>
            <ExternalLink className="size-4" aria-hidden />
          </a>
        )}
      </span>
    </Field>
  );

  return (
    <form onSubmit={save} className="grid gap-4">
      <ErrorNote error={error} />
      <fieldset>
        <legend className="label mb-1.5 text-ink">Status</legend>
        <div className="flex flex-wrap gap-2">
          {STATUSES.map((s) => (
            <label key={s} className={`press cursor-pointer rounded-full border px-3 py-1.5 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-navy ${f.status.includes(s) ? "border-navy bg-navy text-cream" : "border-line text-fg"}`}>
              <input type="checkbox" className="sr-only" checked={f.status.includes(s)} onChange={() => toggle(s)} />
              {s}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type">
          <input value={f.type} onChange={set("type")} maxLength={200} placeholder="1BR Condo, With balcony" className={input} />
        </Field>
        <Field label="Location">
          <input value={f.location} onChange={set("location")} maxLength={500} className={input} />
        </Field>
        <Field label="Building" hint="A condo or development: pick one, or type a new name">
          <input value={f.building} onChange={set("building")} list="inventory-buildings" maxLength={120} autoComplete="off" placeholder="None" className={input} />
          <datalist id="inventory-buildings">
            {buildings.map((b) => <option key={b} value={b} />)}
          </datalist>
        </Field>
        <Field label="Price (₱)" hint="Sale price, or rent per month">
          <input inputMode="numeric" value={f.price} onChange={set("price")} className={`${input} tabular-nums`} />
        </Field>
        <Field label="Or the price in words" hint="When it's not one number">
          <input value={f.price_text} onChange={set("price_text")} maxLength={500} placeholder="Rent: ₱35,000 / Sale: ₱5,500,000" className={input} />
        </Field>
      </div>
      <Field label="Price note">
        <input value={f.price_note} onChange={set("price_note")} maxLength={1000} placeholder="Inclusive of condo dues, NET…" className={input} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Available now">
          <Select value={f.available} onChange={set("available")} className={input}>
            <option value="">Not known</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </Select>
        </Field>
        <Field label="Available from">
          <input type="date" value={f.available_from} onChange={set("available_from")} className={input} />
        </Field>
        <Field label="Furnishing">
          <Select value={f.furnishing} onChange={set("furnishing")} className={input}>
            {(FURNISHING.includes(f.furnishing) ? FURNISHING : [...FURNISHING, f.furnishing]).map((o) => (
              <option key={o} value={o}>{o || "Not set"}</option>
            ))}
          </Select>
        </Field>
      </div>
      {area("specs", "Specs")}
      {area("inclusions", "Inclusions", 2)}
      {area("payment_terms", "Payment terms", 2, 2000)}
      {area("notes", "Amenities and other notes", 3, 8000)}
      <Field label="Pet-friendly">
        <Select value={f.pet_friendly} onChange={set("pet_friendly")} className={input}>
          <option value="unconfirmed">Not confirmed</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </Select>
      </Field>
      <div>
        {area("summary", "Summary for posts", 4)}
        {f.summary && (
          <button type="button" className={`${btnGhost} mt-2`} onClick={() => copy(f.summary)}>
            <Copy className="size-4" aria-hidden /> Copy summary
          </button>
        )}
      </div>

      <h3 className="mt-2 font-display text-lg text-ink">On the map</h3>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btnGhost} onClick={find} disabled={!f.location.trim()}>
            <MapPin className="size-4" aria-hidden /> Find from the location
          </button>
          {f.pos && (
            <button type="button" className={btnDanger} onClick={() => setF({ ...f, pos: null, geo: null })}>Remove pin</button>
          )}
          <span className="text-xs text-muted">{f.pos ? (f.geo === "pinned" ? "Pinned by hand" : f.geo === "approx" ? "Neighbourhood only: drag the pin onto the building" : "Found on OpenStreetMap") : "Or click the map where it is"}</span>
        </div>
        <LazyMap className="h-64" movable={f.pos} onMove={(pos) => setF((x) => ({ ...x, pos, geo: "pinned" }))} />
        {found && <p className="text-xs text-muted">{found}</p>}
      </div>

      <h3 className="mt-2 font-display text-lg text-ink">Source and posts</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Owner or broker">
          <input value={f.source} onChange={set("source")} maxLength={300} list="inventory-owners" autoComplete="off" className={input} />
          <datalist id="inventory-owners">
            {owners.map((o) => <option key={o} value={o} />)}
          </datalist>
        </Field>
        {link("source_url", "Their profile or post")}
        <Field label="Posted on Facebook">
          <input type="date" value={f.fb_posted_on} onChange={set("fb_posted_on")} className={input} />
        </Field>
        {link("fb_post_url", "Facebook post")}
        <Field label="Rent.ph code">
          <input value={f.rph_code} onChange={set("rph_code")} maxLength={100} className={input} />
        </Field>
        {link("rph_url", "Rent.ph page")}
        <Field label="Filipino Homes code">
          <input value={f.fh_code} onChange={set("fh_code")} maxLength={100} className={input} />
        </Field>
        {link("fh_url", "Filipino Homes page")}
      </div>
      <Field label="Posting note">
        <input value={f.fb_post_note} onChange={set("fb_post_note")} maxLength={300} placeholder="tbp, owner no reply yet…" className={input} />
      </Field>

      <fieldset className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <legend className="label mb-1.5 text-ink">Papers in hand</legend>
        {[["rapa", "RAPA"], ["ats", "ATS"], ["pictures", "Pictures folder"]].map(([k, l]) => (
          <label key={k} className="flex items-center gap-2">
            <input type="checkbox" checked={f[k]} onChange={set(k)} className="size-4 accent-navy" /> {l}
          </label>
        ))}
      </fieldset>

      <div className="sticky bottom-0 -mx-1 flex items-center gap-2 bg-surface px-1 pt-2">
        <button className={btn} disabled={busy}>{busy ? "Saving…" : row.id ? "Save" : "Add property"}</button>
        {onCancel && (
          <button type="button" className={btnGhost} onClick={onCancel}>
            Cancel
          </button>
        )}
        {row.id && (
          <button type="button" className={`${btnDanger} ml-auto`} onClick={remove}>
            <Trash2 className="size-4" aria-hidden /> Delete
          </button>
        )}
      </div>
    </form>
  );
}

// A property put on the websites: a draft listing made from it, opened in Listings to check, add
// photos and publish. It takes the public facts only (never the owner, the codes or the notes), and
// the same property made twice opens the listing already made (its address ends in the id).
// The property's team photos, oldest first, copied into its new listing (they're private until it's
// published, and can be removed or reordered there). A photo that won't copy is skipped, not fatal.
async function copyPhotos(inventoryId, listingId) {
  const photos = await run(supabase.from("library_files").select("file_path").eq("inventory_id", inventoryId).eq("shelf", "photos").order("created_at")).catch(() => []);
  let sort = 0;
  for (const p of photos) {
    const key = `${listingId}/${crypto.randomUUID()}.${p.file_path.split(".").pop().toLowerCase()}` // the public site serves .jpg, not .JPG;
    try {
      const blob = await run(supabase.storage.from(BUCKET).download(p.file_path));
      await run(supabase.storage.from(PHOTOS).upload(key, blob, { contentType: blob.type || "image/webp" }));
      try {
        await run(supabase.from("listing_photos").insert({ listing_id: listingId, storage_key: key, sort }));
        sort++;
      } catch (e) {
        await supabase.storage.from(PHOTOS).remove([key]); // no file without its row
        throw e;
      }
    } catch {
      // skipped
    }
  }
  return sort;
}

function ToListing({ row: r }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  async function go() {
    if (busy) return;
    setBusy(true);
    try {
      await make();
    } catch (e) {
      toast(e.message, { error: true });
    }
    setBusy(false);
  }
  async function make() {
    const title = [r.type, r.building ? `at ${r.building}` : r.location?.split(",")[0]].filter(Boolean).join(" ").slice(0, 140) || `Property ${r.id}`;
    const slug = `${slugify(title).slice(0, 70).replace(/-+$/, "")}-${r.id}`.replace(/^-+/, "");
    const [made] = await run(supabase.from("listings").select("id").eq("inventory_id", r.id));
    if (made) return navigate(`/listings/${made.id}`);
    const rent = r.status.some((s) => s === "For Rent" || s === "Rented");
    const type = rent ? "rental" : /\blots?\b/i.test(r.type ?? "") && !/house/i.test(r.type ?? "") ? "lot" : "resale";
    const description = r.summary?.trim() || [r.specs && `Specs: ${r.specs}`, r.inclusions && `Inclusions: ${r.inclusions}`, r.payment_terms && `Payment terms: ${r.payment_terms}`, r.furnishing && `Furnishing: ${r.furnishing}`].filter(Boolean).join("\n\n");
    const l = await run(
      supabase
        .from("listings")
        .insert({ inventory_id: r.id, title, slug, type, location: r.location?.slice(0, 200) || null, price_min: r.price ?? null, unit_type: r.type?.slice(0, 80) || null, description: description.slice(0, 8000) || null, status: "available", published: false })
        .select("id")
        .single()
    );
    const copied = await copyPhotos(r.id, l.id);
    toast(`Draft listing made${copied ? ` with its ${copied === 1 ? "photo" : `${copied} photos`}` : ""}. Nothing shows on the sites until it's published.`);
    navigate(`/listings/${l.id}?tab=Photos`);
  }
  return (
    <button type="button" className={btnGhost} onClick={go} disabled={busy}>
      <Globe className="size-4" aria-hidden /> {busy ? "Making the draft…" : "Put on the websites"}
    </button>
  );
}
