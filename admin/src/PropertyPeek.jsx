// An Inventory card opened over the page it was found on (a search, a lead, Mons' reply), so the
// agent can check it's the right unit without leaving. "See in inventory" goes there; an action
// (Reserve this unit) can do the job straight from the card.
import { Eye, ExternalLink, Search, X } from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { supabase, run } from "./supabase";
import { SkeletonRows } from "./motion";
import { Modal, btn, btnGhost, input } from "./ui";

const PropertyView = lazy(() => import("./pages/Inventory").then((m) => ({ default: m.PropertyView })));

/** const [peek, peeking] = usePropertyPeek(onError); peek(id, action?) opens it; render {peeking}.
 * action: { label, run } shown beside "See in inventory". */
export function usePropertyPeek(onError = () => {}) {
  const [p, setP] = useState(null); // { id, loading } then the row, plus its action
  async function peek(id, action) {
    setP({ id, loading: true, action });
    try {
      const row = await run(supabase.from("inventory").select("*").eq("id", id).maybeSingle());
      if (!row) throw new Error(`Property #${id} isn't in the inventory any more (it may have been deleted).`);
      setP((x) => (x?.id === id ? { ...row, action } : x));
    } catch (e) {
      setP((x) => (x?.id === id ? null : x)); // only this one's box: another may have opened since
      onError(e.message);
    }
  }
  const close = () => setP(null);
  // put on the page's body: opened from inside a form (Tag and file), the card's buttons mustn't submit it
  const peeking = createPortal(
    <Modal open={!!p} onClose={close} title={p?.type || "Property"} guard={false}>
      {p &&
        (p.loading ? (
          <SkeletonRows n={4} />
        ) : (
          <>
            <Suspense fallback={<SkeletonRows n={4} />}>
              <PropertyView row={p} />
            </Suspense>
            <div className="sticky bottom-0 -mx-1 mt-4 flex flex-wrap justify-end gap-2 border-t border-line bg-surface px-1 pt-3 pb-1">
              <Link to={`/inventory?open=${p.id}`} onClick={close} className={p.action ? btnGhost : btn}>
                <ExternalLink className="size-4" aria-hidden /> See in inventory
              </Link>
              {p.action && (
                <button type="button" className={btn} onClick={() => (close(), p.action.run(p))}>
                  {p.action.label}
                </button>
              )}
            </div>
          </>
        ))}
    </Modal>,
    document.body
  );
  return [peek, peeking];
}

// the Inventory and listings to search, shared by every search on the page and kept two minutes
let places = null;
export function loadPlaces() {
  if (places && Date.now() - places.at < 120_000) return places.p;
  const p = Promise.all([
    run(supabase.from("inventory").select("id, type, building, location, source, rph_code, fh_code, price, price_text").order("updated_at", { ascending: false }).limit(3000)),
    run(supabase.from("listings").select("id, title, location").order("updated_at", { ascending: false }).limit(1000)),
  ]).then(([inv, lis]) => ({ inv, lis }));
  places = { at: Date.now(), p };
  p.catch(() => (places = null)); // a failed load is tried again next time
  return p;
}
const low = (s) => String(s ?? "").toLowerCase().replace(/[_\-.]+/g, " ");
export const unitName = (u) => [u.type, u.building ?? u.location].filter(Boolean).join(", ") || `Property #${u.id}`;
const unitText = (u) => low([u.id, u.type, u.building, u.location, u.source, u.rph_code, u.fh_code].filter(Boolean).join(" "));

/** Find a property (and, with listings, a listing) by any word of its building, area, owner or
 * code, or its #id. The matches list under the box, as wide as it; tapping one opens its card here
 * to check it, with "Pick" on the card and on the row. onPick({ inventory_id } | { listing_id }, name, row). */
export function PlaceSearch({ onPick, listings = false, placeholder = "Type a building, owner, code or #id…", autoFocus = false, onError }) {
  const [data, setData] = useState(null);
  const [q, setQ] = useState("");
  const [peek, peeking] = usePropertyPeek(onError);
  useEffect(() => {
    let live = true;
    loadPlaces().then((d) => live && setData(d), (e) => onError?.(e.message));
    return () => void (live = false);
  }, []);
  // each one's words worked out once when they load, not on every keystroke
  const texts = useMemo(() => data && { inv: data.inv.map(unitText), lis: data.lis.map((l) => low(`${l.id} ${l.title} ${l.location ?? ""}`)) }, [data]);
  const hits = useMemo(() => {
    const want = low(q).replace(/#/g, "").split(/\s+/).filter(Boolean);
    if (!data || !want.length) return [];
    const ok = (t) => want.every((w) => t.includes(w));
    return [
      ...data.inv.filter((u, i) => ok(texts.inv[i])).map((u) => ({ key: `i${u.id}`, id: u.id, name: unitName(u), sub: [u.building && u.location, u.source && `Owner: ${u.source}`].filter(Boolean).join(" · "), link: { inventory_id: u.id }, row: u })),
      ...(listings ? data.lis.filter((l, i) => ok(texts.lis[i])).map((l) => ({ key: `l${l.id}`, name: l.title, sub: `Listing #${l.id}`, link: { listing_id: l.id }, row: l })) : []),
    ].slice(0, 30);
  }, [data, texts, q, listings]);
  const pick = (h) => (onPick(h.link, h.name, h.row), setQ(""));
  return (
    <div className="grid min-w-0 gap-1.5">
      <label className="relative block">
        <span className="sr-only">Search the inventory</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus}
          // Enter opens the first match to check, and never sends the form around the search
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), hits[0] && (hits[0].id ? peek(hits[0].id, { label: "Pick this", run: () => pick(hits[0]) }) : pick(hits[0])))} placeholder={data ? placeholder : "Loading the inventory…"} className={`${input} w-full pl-9`} />
      </label>
      {q.trim() && (
        <ul className="max-h-64 min-w-0 divide-y divide-line overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface" aria-label="Matches">
          {!data ? (
            <li className="px-3 py-2.5 text-xs text-muted">Loading…</li>
          ) : !hits.length ? (
            <li className="px-3 py-2.5 text-xs text-muted">Nothing matches “{q.trim()}”.</li>
          ) : (
            hits.map((h) => (
              <li key={h.key} className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => (h.id ? peek(h.id, { label: "Pick this", run: () => pick(h) }) : pick(h))}
                  className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2.5 text-left hover:bg-bg"
                  title={h.id ? "Open its card to check" : undefined}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-fg">{h.name}</span>
                    {h.sub && <span className="block truncate text-xs text-muted">{h.sub}</span>}
                  </span>
                  {h.id && <Eye className="size-4 shrink-0 text-muted" aria-label="Open its card" />}
                </button>
                <button type="button" onClick={() => pick(h)} className="press mr-1.5 min-h-9 shrink-0 rounded-md px-3 text-xs font-medium text-accent-ink hover:bg-sunken pointer-coarse:min-h-11">
                  Pick
                </button>
              </li>
            ))
          )}
        </ul>
      )}
      {peeking}
    </div>
  );
}

/** What's picked, as a chip: tap it to open its card (a property), × to clear it. */
export function PickedPlace({ link, name, onClear, onError }) {
  const [peek, peeking] = usePropertyPeek(onError);
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-bg px-3 py-2">
      {link.inventory_id ? (
        <button type="button" onClick={() => peek(link.inventory_id)} className="min-w-0 flex-1 truncate text-left text-sm font-medium text-fg hover:underline">
          {name}
        </button>
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{name}</span>
      )}
      {onClear && (
        <button type="button" onClick={onClear} className="grid size-8 shrink-0 place-items-center rounded-md text-muted hover:bg-sunken hover:text-fg" aria-label="Clear">
          <X className="size-4" aria-hidden />
        </button>
      )}
      {peeking}
    </div>
  );
}
