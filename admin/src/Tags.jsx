// The Library's tags (doc_tags): the team's own list, grouped. Shared by the tag picker (FileIt in
// pages/Library.jsx, also on each property's files), the Library's tag filter and Mons. One copy in
// memory for every screen; adding or deleting a tag here updates them all.
import { ChevronDown, Plus, Tag as TagIcon, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase, run } from "./supabase";
import { toast } from "./motion";
import { TAG_GROUPS } from "./doctags";
import { input, useDismiss } from "./ui";

let cache = null; // [{ name, grp, sort }]
const subs = new Set();
export async function loadTags() {
  cache = await run(supabase.from("doc_tags").select("name, grp, sort").order("sort").order("name"));
  subs.forEach((f) => f(cache));
  return cache;
}
// [[group, [names]]], groups in the order of their first tag; the built-in list until the team's loads
const grouped = (rows) => {
  if (!rows?.length) return TAG_GROUPS;
  const m = new Map();
  for (const r of rows) m.set(r.grp, [...(m.get(r.grp) ?? []), r.name]);
  return [...m];
};
export function useDocTags() {
  const [rows, setRows] = useState(cache);
  useEffect(() => {
    subs.add(setRows);
    if (cache) setRows(cache); // loaded by another screen between this one's render and now
    else loadTags().catch(() => {});
    return () => void subs.delete(setRows);
  }, []);
  return { rows: rows ?? [], groups: useMemo(() => grouped(rows), [rows]) };
}

const chip = (on) => `press inline-flex items-center gap-1 rounded-full border px-2.5 py-1 pointer-coarse:py-2 text-xs font-medium ${on ? "border-navy bg-navy text-cream" : "border-line bg-surface text-fg hover:border-muted/50"}`;

/** The tags a file has, picked from groups that open like dropdowns; several at once (up to 12).
 * Manage adds a tag to a group (or a new group) and deletes one from the list and every file, with Undo.
 * onChange takes an updater (a state setter), so a pick made while a save is on its way isn't lost.
 * onRemoved(name, ids) / onRestored(name, ids): which files lost or got back a tag, to update a list on screen. */
export function TagPicker({ value, onChange, onRemoved, onRestored }) {
  const { rows, groups } = useDocTags();
  const [managing, setManaging] = useState(false);
  const [adding, setAdding] = useState({ name: "", grp: "" });
  const [busy, setBusy] = useState(false);
  const toggle = (t) => onChange((v) => (v.includes(t) ? v.filter((x) => x !== t) : [...v, t].slice(0, 12)));

  async function add(e) {
    e.preventDefault();
    const name = adding.name.trim().replace(/,/g, " ").replace(/\s+/g, " ");
    const grp = adding.grp.trim() || "Other";
    if (!name || busy) return;
    if (/["\\{}]/.test(name)) return toast("A tag can't have quotes, backslashes or braces", { error: true });
    if (rows.some((r) => r.name.toLowerCase() === name.toLowerCase())) return toast(`“${name}” is already a tag`, { error: true });
    setBusy(true);
    try {
      // after the last tag of its group (or at the end, for a new group)
      const sort = Math.max(0, ...rows.filter((r) => r.grp === grp || !rows.some((x) => x.grp === grp)).map((r) => r.sort)) + 1;
      await run(supabase.from("doc_tags").insert({ name, grp, sort }));
      await loadTags();
      onChange((v) => [...v, name].slice(0, 12)); // the tag just made is the one wanted
      setAdding({ name: "", grp });
      toast(`Added “${name}” to ${grp}`);
    } catch (err) {
      toast(err.message, { error: true });
    }
    setBusy(false);
  }

  async function remove(t) {
    if (busy) return;
    const row = rows.find((r) => r.name === t);
    setBusy(true);
    try {
      const ids = await run(supabase.rpc("doc_tag_delete", { p_name: t }));
      await loadTags();
      onChange((v) => v.filter((x) => x !== t));
      onRemoved?.(t, ids);
      toast(`Deleted “${t}”${ids.length ? `, from ${ids.length} file${ids.length > 1 ? "s" : ""}` : ""}`, {
        action: {
          label: "Undo",
          run: () =>
            run(supabase.rpc("doc_tag_restore", { p_name: t, p_grp: row?.grp ?? "Other", p_sort: row?.sort ?? 0, p_ids: ids })).then(
              () => (loadTags().catch(() => {}), onRestored?.(t, ids)),
              (e) => toast(e.message, { error: true })
            ),
        },
      });
    } catch (err) {
      toast(err.message, { error: true });
    }
    setBusy(false);
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <span className="label text-ink">Tags {value.length > 0 && <span className="font-normal text-muted">· {value.length} picked</span>}</span>
        <button type="button" onClick={() => setManaging((m) => !m)} aria-pressed={managing} className="text-xs font-medium text-accent-ink hover:underline">
          {managing ? "Done" : "Add or delete tags"}
        </button>
      </div>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Picked">
          {value.map((t) => (
            <button key={t} type="button" onClick={() => toggle(t)} className={chip(true)} aria-label={`Remove ${t}`}>
              {t} <X className="size-3" aria-hidden />
            </button>
          ))}
        </div>
      )}
      <div className="divide-y divide-line rounded-lg border border-line">
        {groups.map(([group, ts]) => {
          const n = ts.filter((t) => value.includes(t)).length;
          return (
            <details key={group} className="group/g" open={managing || undefined}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium text-fg hover:bg-bg [&::-webkit-details-marker]:hidden">
                <span>
                  {group} {n > 0 && <span className="ml-1 rounded-full bg-navy px-1.5 py-0.5 text-[0.65rem] text-cream tabular-nums">{n}</span>}
                </span>
                <ChevronDown className="size-4 text-muted transition-transform group-open/g:rotate-180" aria-hidden />
              </summary>
              <div className="flex flex-wrap gap-1.5 px-3 pt-1 pb-3">
                {ts.map((t) =>
                  managing ? (
                    <span key={t} className={`${chip(false)} pr-1`}>
                      {t}
                      <button type="button" onClick={() => remove(t)} disabled={busy} className="grid size-5 pointer-coarse:size-9 place-items-center rounded-full text-muted hover:bg-danger/10 hover:text-danger" aria-label={`Delete the tag ${t}`}>
                        <X className="size-3" aria-hidden />
                      </button>
                    </span>
                  ) : (
                    <button key={t} type="button" aria-pressed={value.includes(t)} onClick={() => toggle(t)} className={chip(value.includes(t))}>
                      {t}
                    </button>
                  )
                )}
              </div>
            </details>
          );
        })}
      </div>
      {managing && (
        // a form inside FileIt's form would be invalid HTML: fields and a button that act as one
        <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Add a tag">
          <label className="grid min-w-0 flex-1 basis-40 gap-1 text-xs text-muted">
            New tag
            <input value={adding.name} maxLength={60} onChange={(e) => setAdding({ ...adding, name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add(e)} placeholder="e.g. Turnover Acceptance" className={input} />
          </label>
          <label className="grid min-w-0 flex-1 basis-32 gap-1 text-xs text-muted">
            In the group
            <input list="tag-groups" value={adding.grp} maxLength={60} onChange={(e) => setAdding({ ...adding, grp: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add(e)} placeholder="Other, or a new one" className={input} />
            <datalist id="tag-groups">{groups.map(([g]) => <option key={g} value={g} />)}</datalist>
          </label>
          <button type="button" onClick={add} disabled={busy || !adding.name.trim()} className="press inline-flex min-h-10 items-center gap-1 rounded-md bg-navy px-3 text-sm font-medium text-cream disabled:opacity-50">
            <Plus className="size-4" aria-hidden /> Add
          </button>
        </div>
      )}
    </div>
  );
}

/** The Library's tag filter: a dropdown of the groups, each opening to its tags with how many files
 * have each; several can be picked, and a file with any of them shows. */
export function TagFilter({ value, onChange, counts }) {
  const { groups } = useDocTags();
  // only tags some file here has, in their groups; tags no longer on the list still show, under Other
  const known = new Set(groups.flatMap(([, ts]) => ts));
  // keyed apart from the team's groups, so one they name "Other tags" can't clash with this one
  const shown = [...groups.map(([g, ts]) => [`g:${g}`, g, ts.filter((t) => counts.get(t))]), ["extra", "Other tags", [...counts.keys()].filter((t) => !known.has(t))]].filter(([, , ts]) => ts.length);
  const box = useRef(null);
  const [open, setOpen] = useState(false);
  useDismiss(box, open, () => setOpen(false)); // a tap outside or Esc closes it
  if (!shown.length) return null;
  const toggle = (t) => onChange(value.includes(t) ? value.filter((x) => x !== t) : [...value, t]);
  return (
    // phones: as wide as the screen, so the panel can't open off its edge
    <details ref={box} open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="relative w-full sm:w-auto">
      <summary className={`${input} flex w-full min-w-40 cursor-pointer sm:w-auto list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden ${value.length ? "border-navy" : ""}`}>
        <span className="flex items-center gap-1.5">
          <TagIcon className="size-4 text-muted" aria-hidden /> {value.length ? `${value.length} tag${value.length > 1 ? "s" : ""}` : "Any tag"}
        </span>
        <ChevronDown className="size-4 text-muted" aria-hidden />
      </summary>
      <div className="absolute inset-x-0 z-20 mt-1 max-h-[60dvh] overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface p-1 shadow-lg sm:inset-x-auto sm:right-0 sm:w-72">
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="w-full rounded px-3 py-2 text-left text-xs font-medium text-accent-ink hover:bg-bg">
            Clear tags
          </button>
        )}
        {shown.map(([key, g, ts]) => (
          <details key={key} className="group/f" open={ts.some((t) => value.includes(t)) || undefined}>
            <summary className="flex cursor-pointer list-none items-center justify-between rounded px-3 py-2 text-sm font-medium text-fg hover:bg-bg [&::-webkit-details-marker]:hidden">
              {g}
              <ChevronDown className="size-4 text-muted transition-transform group-open/f:rotate-180" aria-hidden />
            </summary>
            {ts.map((t) => (
              <label key={t} className="flex cursor-pointer items-center gap-2 rounded px-3 py-1.5 pointer-coarse:py-2.5 pl-5 text-sm text-fg hover:bg-bg">
                <input type="checkbox" checked={value.includes(t)} onChange={() => toggle(t)} className="size-4 accent-navy" />
                <span className="min-w-0 flex-1 truncate">{t}</span>
                <span className="text-xs text-muted tabular-nums">{counts.get(t)}</span>
              </label>
            ))}
          </details>
        ))}
      </div>
    </details>
  );
}
