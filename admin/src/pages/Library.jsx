// The team's own files, after dashboard-monset's Documents and Presentations: one page for each
// shelf. Drop files anywhere on the page, or on the bin (which also opens the file picker when
// clicked or tapped), and open them here: PDFs in the reader, or
// presented full screen; CSVs as a table; Excel, Word and PowerPoint in Microsoft's viewer.
import { ArrowDownToLine, ChevronRight, Download, Folder, FolderInput, FolderPlus, LayoutTemplate, Pencil, Play, RefreshCw, Search, SlidersHorizontal, Tag, Trash2 } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { supabase, run } from "../supabase";
import { Live, LiveLi, SkeletonRows, toast } from "../motion";
import { Empty, ErrorNote, Modal, PageHeader, Select, ask, btn, btnGhost, card, input, deleteWithUndo, putBack } from "../ui";
import { ago } from "../crm";
import { TagFilter, TagPicker } from "../Tags";
import { PickedPlace, PlaceSearch, loadPlaces, usePropertyPeek } from "../PropertyPeek";
import { ICON, Viewer, kindOf, size } from "./FilesTab";

export const BUCKET = "library";
const MAX_MB = 1024;
// a file with the property it's filed under, if any
// (named, not *: a file's words, for search, can run to 300,000 characters)
export const WITH_PROPERTY = "id, shelf, file_path, file_name, size, uploaded_by, created_at, tags, folder_id, version, replaced_at, inventory_id, listing_id, inventory(id, type, building, location, source, rph_code, fh_code), listings(id, title)";
export const propertyOf = (f) =>
  f.inventory
    ? { key: `i${f.inventory.id}`, name: [f.inventory.type, f.inventory.building ?? f.inventory.location].filter(Boolean).join(", ") || `Property #${f.inventory.id}`, to: `/inventory?open=${f.inventory.id}` }
    : f.listings
      ? { key: `l${f.listings.id}`, name: f.listings.title, to: `/listings/${f.listings.id}` }
      : null;
const SHELVES = {
  documents: {
    title: "Documents",
    sub: "The team's own files: forms, price lists, spreadsheets, CSV exports.",
    types: ["pdf", "xlsx", "xls", "csv", "docx", "pptx", "jpg", "jpeg", "png", "webp"],
    say: "PDF, Excel, CSV, Word, PowerPoint and photos",
  },
  presentations: {
    title: "Presentations",
    sub: "Decks to show a client. Present plays one full screen: arrow keys or swipe to move, F for full screen, Esc to stop.",
    types: ["pdf", "pptx"],
    say: "PDF and PowerPoint",
  },
  // each property's own photos: no page of their own, they're on the property (PropertyFiles.jsx)
  photos: { title: "Photos", types: ["webp", "jpg", "jpeg", "png"], say: "photos" },
};
// the bucket's types (supabase/migrations), by extension: Windows sends a CSV as an Excel file
const MIME = {
  pdf: "application/pdf",
  csv: "text/csv",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const ext = (name) => name.split(".").pop().toLowerCase();

// the kinds a shelf can be filtered by, each by its file endings
const KINDS = [
  ["PDF", ["pdf"]],
  ["Spreadsheets", ["xlsx", "xls", "csv"]],
  ["Word", ["docx"]],
  ["PowerPoint", ["pptx"]],
  ["Photos", ["jpg", "jpeg", "png", "webp"]],
];
const kindName = (name) => KINDS.find(([, es]) => es.includes(ext(name)))?.[0] ?? "Other";
const SORTS = {
  new: ["Newest first", (a, b) => b.created_at.localeCompare(a.created_at)],
  old: ["Oldest first", (a, b) => a.created_at.localeCompare(b.created_at)],
  name: ["Name, A to Z", (a, b) => a.file_name.localeCompare(b.file_name, "en", { numeric: true, sensitivity: "base" })],
  size: ["Largest first", (a, b) => (b.size ?? 0) - (a.size ?? 0)],
};
// a name as it's searched: "Price_List-2026.pdf" finds "price list 2026"
export const words = (s) => s.toLowerCase().replace(/[_\-.]+/g, " ");
// everything a property is known by, for search and for picking it: its name, where it is, its
// owner or broker, and its Rent.ph / Filipino Homes codes
export const propertyWords = (r) => [r.type, r.building, r.location, r.source, r.rph_code, r.fh_code].filter(Boolean).join(" ");
// a property as the picker lists it: "Property #12 · 2BR Condo, Avida Riala · Lahug · Owner: Juan Cruz"
export const signed = async (f, secs = 300) => (await run(supabase.storage.from(BUCKET).createSignedUrl(f.file_path, secs))).signedUrl;

/** Stores one file on a shelf, filed under a property if `link` says ({ inventory_id } or { listing_id }); the row comes back. */
export async function addToLibrary(shelf, file, link = {}, name = file.name) {
  const s = SHELVES[shelf];
  const e = ext(name);
  if (!s.types.includes(e)) throw new Error(`${name}: ${s.title} takes ${s.say} files`);
  if (file.size > MAX_MB * 1048576) throw new Error(`${name}: files must be 1 GB or smaller`);
  const folder = link.inventory_id ? `${link.inventory_id}/` : link.listing_id ? `l${link.listing_id}/` : "";
  const path = `${shelf}/${folder}${crypto.randomUUID()}-${name.replace(/[^\w.-]+/g, "_").slice(-120)}`;
  await run(supabase.storage.from(BUCKET).upload(path, file, { contentType: MIME[e] }));
  try {
    return await run(supabase.from("library_files").insert({ shelf, file_path: path, file_name: name.slice(0, 200), size: file.size, ...link }).select(WITH_PROPERTY).single());
  } catch (err) {
    await supabase.storage.from(BUCKET).remove([path]); // no file without its row
    throw err;
  }
}

// Tag a file and file it under a property or listing, found by any word of its name, owner or code
// and opened right here to check it's the one.
export function FileIt({ file, onSaved, onTagRemoved, onTagRestored }) {
  const [tags, setTags] = useState(file.tags ?? []);
  const p = propertyOf(file);
  // where it's filed: { link: { inventory_id } | { listing_id }, name }, or null
  const [where, setWhere] = useState(p ? { link: p.key.startsWith("i") ? { inventory_id: Number(p.key.slice(1)) } : { listing_id: Number(p.key.slice(1)) }, name: p.name } : null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const link = { inventory_id: where?.link.inventory_id ?? null, listing_id: where?.link.listing_id ?? null };
      const ids = (file.batch ?? [file]).map((f) => f.id);
      const rows = await run(supabase.from("library_files").update({ tags, ...link }).in("id", ids).select(WITH_PROPERTY));
      rows.forEach(onSaved);
      toast(rows.length > 1 ? `${rows.length} files filed` : "Filed");
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="grid gap-4 text-sm">
      <p className="truncate text-muted">{(file.batch ?? [file]).map((f) => f.file_name).join(", ")}</p>
      <div className="grid min-w-0 gap-1.5">
        <span className="label text-ink">Property or listing</span>
        {where ? (
          <PickedPlace link={where.link} name={where.name} onClear={() => setWhere(null)} onError={setError} />
        ) : (
          <PlaceSearch listings onPick={(link, name) => setWhere({ link, name })} placeholder="A building, unit, owner's name, code or listing…" onError={setError} />
        )}
      </div>
      <TagPicker value={tags} onChange={setTags} onRemoved={onTagRemoved} onRestored={onTagRestored} />
      <ErrorNote error={error} />
      <button type="submit" className={btn} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}

// a property opens its card over the page (peek, from usePropertyPeek); a listing opens its page
function Place({ to, peek, className, children }) {
  const id = to.match(/^\/inventory\?open=(\d+)/)?.[1];
  return id ? (
    <button type="button" onClick={(e) => (e.stopPropagation(), peek(Number(id)))} className={`${className} text-left`}>
      {children}
    </button>
  ) : (
    <Link to={to} className={className} onClick={(e) => e.stopPropagation()}>
      {children}
    </Link>
  );
}

// ── folders ─────────────────────────────────────────────────────────────────────────────────────
// A shelf's folders as Windows has them: inside one another, Templates first, then A to Z.
const FILE_DRAG = "application/x-library-file";
const byName = (a, b) => (b.kind === "templates") - (a.kind === "templates") || a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" });
// a template type named after its file: "acknowledgment-receipt.pdf" is "Acknowledgment receipt"
const slotName = (file) => {
  const n = file.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || file;
  return (n[0].toUpperCase() + n.slice(1)).slice(0, 80);
};
// the folders from the top down to this one
const pathTo = (byId, id) => {
  const p = [];
  for (let f = byId.get(id); f && p.length < 50; f = byId.get(f.parent_id)) p.unshift(f);
  return p;
};
// the property or listing the nearest folder up is for, as library_files columns; {} when none
const linkOf = (byId, id) => {
  const f = pathTo(byId, id).reverse().find((x) => x.inventory_id || x.listing_id);
  return f ? (f.inventory_id ? { inventory_id: f.inventory_id } : { listing_id: f.listing_id }) : {};
};

// a new folder where they are, optionally for one property or listing
function NewFolder({ shelf, parent, onMade }) {
  const [name, setName] = useState("");
  const [where, setWhere] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      onMade(await run(supabase.from("library_folders").insert({ shelf, parent_id: parent, name: name.trim() || where?.name || "New folder", ...where?.link }).select().single()));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="grid gap-4 text-sm">
      <label className="grid gap-1.5">
        <span className="label text-ink">Name</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={where?.name ?? "e.g. The Wave, Leasing, Client forms"} className={input} />
      </label>
      <div className="grid min-w-0 gap-1.5">
        <span className="label text-ink">For a property or listing <span className="font-normal text-muted">(optional: files put in it are filed under it too)</span></span>
        {where ? (
          <PickedPlace link={where.link} name={where.name} onClear={() => setWhere(null)} onError={setError} />
        ) : (
          <PlaceSearch listings onPick={(link, name) => setWhere({ link, name })} placeholder="A building, unit, owner's name, code or listing…" onError={setError} />
        )}
      </div>
      <ErrorNote error={error} />
      <button type="submit" className={btn} disabled={busy}>{busy ? "Making it…" : "Make folder"}</button>
    </form>
  );
}

// where to move a file: every folder, indented under its parent
function MoveTo({ title, folders, here, onPick }) {
  const kids = (id) => folders.filter((f) => f.parent_id === id).sort(byName);
  const row = (f, depth) => (
    <li key={f?.id ?? "top"}>
      <button
        type="button"
        disabled={(f?.id ?? null) === here}
        onClick={() => onPick(f?.id ?? null)}
        style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}
        className="press flex w-full items-center gap-2 rounded-md py-2 pr-3 text-left text-fg hover:bg-sunken disabled:text-muted disabled:hover:bg-transparent"
      >
        {f?.kind === "templates" ? <LayoutTemplate className="size-4 shrink-0 text-gold-ink" aria-hidden /> : <Folder className="size-4 shrink-0 text-gold-ink" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{f ? f.name : title}</span>
        {(f?.id ?? null) === here && <span className="text-xs">Here now</span>}
      </button>
      {kids(f?.id ?? null).length > 0 && <ul>{kids(f?.id ?? null).map((k) => row(k, depth + 1))}</ul>}
    </li>
  );
  return <ul className="-mx-2 max-h-[60vh] overflow-y-auto text-sm">{row(null, 0)}</ul>;
}

export default function Library({ shelf }) {
  const s = SHELVES[shelf];
  const [files, setFiles] = useState(null);
  const current = useRef(null); // the list as it is now, for the upload's same-name check
  current.current = files;
  // search, kind, who added it and the order live in the address: kept on coming back, and shareable
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const kind = params.get("kind") ?? "";
  const by = params.get("by") ?? "";
  const [filters, setFilters] = useState(false); // phones: the filters shown
  // tags picked in the filter: a file with any of them shows (?tag=A,B)
  const picked = useMemo(() => (params.get("tag") ?? "").split(",").filter(Boolean), [params]);
  const grouped = params.get("group") === "property";
  const sort = SORTS[params.get("sort")] ? params.get("sort") : "new";
  const setParam = (k, v) => setParams((p) => (v ? p.set(k, v) : p.delete(k), p), { replace: true });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null); // { at, of } while uploading
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(null); // { file, url, present }
  const [filing, setFiling] = useState(null); // the file being tagged and filed
  const picker = useRef(null);
  // folders: the open one lives in the address (?folder=12), so Back steps out of it
  const [folders, setFolders] = useState([]);
  const here = Number(params.get("folder")) || null;
  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const trail = useMemo(() => pathTo(folderById, here), [folderById, here]);
  const inTemplates = (id) => pathTo(folderById, id).some((f) => f.kind === "templates");
  const [making, setMaking] = useState(false); // the New folder form
  const [moving, setMoving] = useState(null); // the file being moved
  const [dropOn, setDropOn] = useState(null); // the folder a file is dragged over
  const swapper = useRef(null);
  const swapping = useRef(null); // the template a new version is being picked for
  // template slots (Documents only): each kind of template and the file that's its latest version
  const [slots, setSlots] = useState(null);
  const templatesId = folders.find((d) => d.kind === "templates")?.id ?? null;
  const filler = useRef(null); // the picker for an empty slot's file
  const filling = useRef(null); // the slot it's for
  useEffect(() => {
    if (shelf !== "documents") return setSlots(null);
    let live = true;
    run(supabase.from("template_slots").select("id, name, file_id")).then((r) => live && setSlots(r), (e) => live && setError(e.message));
    return () => (live = false);
  }, [shelf]);

  async function newSlot() {
    const typed = await ask({ title: "New template type", body: "A kind of document the team drafts from, like “Acknowledgement receipt”. Add its file after, or leave it empty for now.", input: { placeholder: "e.g. Reservation agreement" }, yes: "Add" });
    if (!typed?.trim()) return;
    try {
      const row = await run(supabase.from("template_slots").insert({ name: typed.trim().slice(0, 80) }).select().single());
      setSlots((ss) => [...(ss ?? []), row]);
    } catch (err) {
      setError(/duplicate|unique/i.test(err.message) ? `There's already a “${typed.trim()}” template` : err.message);
    }
  }

  async function renameSlot(t) {
    const typed = await ask({ title: "Rename template type", body: `Now: ${t.name}`, input: { placeholder: t.name }, yes: "Rename" });
    if (!typed?.trim()) return;
    try {
      const row = await run(supabase.from("template_slots").update({ name: typed.trim().slice(0, 80) }).eq("id", t.id).select().single());
      setSlots((ss) => ss.map((x) => (x.id === t.id ? row : x)));
    } catch (err) {
      setError(/duplicate|unique/i.test(err.message) ? `There's already a “${typed.trim()}” template` : err.message);
    }
  }

  // the type goes; its file stays in Templates, loose
  function removeSlot(t) {
    deleteWithUndo(`Template type “${t.name}” removed${t.file_id ? ". Its file stays in Templates" : ""}`, {
      hide: () => setSlots((ss) => ss.filter((x) => x.id !== t.id)),
      restore: () => setSlots((ss) => [...ss, t]),
      commit: () => run(supabase.from("template_slots").delete().eq("id", t.id)),
    });
  }

  useEffect(() => {
    setFiles(null);
    let live = true; // switching shelves fast: the old shelf's answer is dropped
    run(supabase.from("library_files").select(WITH_PROPERTY).eq("shelf", shelf).order("created_at", { ascending: false })).then((r) => live && setFiles(r), (e) => live && setError(e.message));
    run(supabase.from("library_folders").select("*").eq("shelf", shelf)).then((r) => live && setFolders(r), (e) => live && setError(e.message));
    return () => (live = false);
  }, [shelf]);

  // a file into a folder; one for a property or listing files it under that too
  async function moveTo(f, folderId) {
    setMoving(null);
    if ((f.folder_id ?? null) === folderId) return;
    try {
      const row = await run(supabase.from("library_files").update({ folder_id: folderId, ...linkOf(folderById, folderId) }).eq("id", f.id).select(WITH_PROPERTY).single());
      setFiles((fs) => fs.map((x) => (x.id === f.id ? row : x)));
      toast(`Moved to ${folderById.get(folderId)?.name ?? s.title}`, { action: { label: "Undo", run: () => run(supabase.from("library_files").update({ folder_id: f.folder_id ?? null }).eq("id", f.id)).then(() => setFiles((fs) => fs.map((x) => (x.id === f.id ? { ...x, folder_id: f.folder_id } : x))), (e) => setError(e.message)) } });
    } catch (err) {
      setError(err.message);
    }
  }

  async function renameFolder(d) {
    const typed = await ask({ title: "Rename folder", body: `Now: ${d.name}`, input: { placeholder: d.name }, yes: "Rename" });
    if (!typed?.trim()) return;
    try {
      const row = await run(supabase.from("library_folders").update({ name: typed.trim().slice(0, 80) }).eq("id", d.id).select().single());
      setFolders((ds) => ds.map((x) => (x.id === d.id ? row : x)));
    } catch (err) {
      setError(err.message);
    }
  }

  // a folder goes, what's in it moves up a level (delete_library_folder); undone, nothing happened
  function removeFolder(d) {
    const was = { folders, files };
    deleteWithUndo(`Folder “${d.name}” deleted. What was in it moved up a level`, {
      hide: () => {
        setFolders((ds) => ds.filter((x) => x.id !== d.id).map((x) => (x.parent_id === d.id ? { ...x, parent_id: d.parent_id } : x)));
        setFiles((fs) => fs.map((x) => (x.folder_id === d.id ? { ...x, folder_id: d.parent_id } : x)));
      },
      restore: () => (setFolders(was.folders), setFiles(was.files)),
      commit: () => run(supabase.rpc("delete_library_folder", { p_id: d.id })),
    });
  }

  // a template swapped for its new version: same id, name and place, so Mons and everyone keep
  // finding it; the words are read again. The old file is kept until Undo has had its 6 seconds.
  async function replace(f, file) {
    const e = ext(file.name);
    if (!s.types.includes(e)) return setError(`${file.name}: ${s.title} takes ${s.say} files`);
    if (file.size > MAX_MB * 1048576) return setError(`${file.name}: files must be 1 GB or smaller`);
    const name = ext(f.file_name) === e ? f.file_name : `${f.file_name.replace(/\.[^.]+$/, "")}.${e}`;
    const path = `${shelf}/${crypto.randomUUID()}-${name.replace(/[^\w.-]+/g, "_").slice(-120)}`;
    const back = { file_path: f.file_path, file_name: f.file_name, size: f.size, version: f.version, replaced_at: f.replaced_at, content: null };
    try {
      setBusy({ at: 0, of: 1 });
      await run(supabase.storage.from(BUCKET).upload(path, file, { contentType: MIME[e] }));
      let row;
      try {
        row = await run(supabase.from("library_files").update({ file_path: path, file_name: name, size: file.size, version: (f.version ?? 1) + 1, replaced_at: new Date().toISOString(), content: null }).eq("id", f.id).select(WITH_PROPERTY).single());
      } catch (err) {
        await supabase.storage.from(BUCKET).remove([path]);
        throw err;
      }
      setFiles((fs) => fs.map((x) => (x.id === f.id ? row : x)));
      deleteWithUndo(`“${name}” is now version ${row.version}`, {
        hide: () => {},
        restore: () => {
          setFiles((fs) => fs.map((x) => (x.id === f.id ? f : x)));
          run(supabase.from("library_files").update(back).eq("id", f.id)).then(() => supabase.storage.from(BUCKET).remove([path]), (err) => setError(err.message));
        },
        commit: () => supabase.storage.from(BUCKET).remove([f.file_path]),
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }

  // a file put straight into Templates takes a slot: the one picked (an empty one being filled), or
  // a new one named after the file
  async function slotFor(row, slotId) {
    try {
      const pick = slotId ? supabase.from("template_slots").update({ file_id: row.id }).eq("id", slotId) : supabase.from("template_slots").insert({ name: slotName(row.file_name), file_id: row.id });
      const made = await run(pick.select().single()).catch(() => run(supabase.from("template_slots").insert({ name: `${slotName(row.file_name)} (${row.id})`.slice(0, 80), file_id: row.id }).select().single()));
      setSlots((ss) => [...(ss ?? []).filter((x) => x.id !== made.id), made]);
    } catch (err) {
      setError(err.message);
    }
  }

  async function upload(list, folderId = here, slotId = null) {
    let files = [...list]; // a copy: the picker's list empties as soon as it's reset
    setError("");
    // a name already on the shelf is asked about once, so a file isn't added twice by mistake
    const have = new Set((current.current ?? []).filter((f) => (f.folder_id ?? null) === folderId).map((f) => f.file_name.toLowerCase()));
    const again = files.filter((f) => have.has(f.name.toLowerCase()));
    if (again.length) {
      const one = again.length === 1;
      const yes = await ask({
        title: one ? `“${again[0].name}” is already here` : `${again.length} of these are already here`,
        body: one ? "Add it again as a second copy, or skip it?" : `${again.map((f) => f.name).slice(0, 4).join(", ")}${again.length > 4 ? "…" : ""}. Add them again as second copies, or skip them?`,
        yes: one ? "Add a copy" : "Add copies",
        no: "Skip",
      });
      if (!yes) files = files.filter((f) => !have.has(f.name.toLowerCase()));
      if (!files.length) return;
    }
    const failed = [];
    const added = [];
    for (const [i, file] of files.entries()) {
      setBusy({ at: i, of: files.length });
      try {
        const row = await addToLibrary(shelf, file, { folder_id: folderId, ...linkOf(folderById, folderId) });
        setFiles((fs) => [row, ...(fs ?? [])]);
        added.push(row);
        if (folderId && folderId === templatesId) await slotFor(row, slotId);
      } catch (err) {
        failed.push(err.message);
      }
    }
    setBusy(null);
    if (failed.length) setError(failed.join(" · "));
    // then tagged and filed together, not one by one
    if (added.length) {
      toast(`${added.length === 1 ? "File" : `${added.length} files`} added`);
      setFiling({ ...added[0], batch: added });
    }
  }

  async function view(f, present = false) {
    const kind = kindOf(f.file_name);
    if (kind === "office" && !localStorage.getItem("office-viewer-ok")) {
      if (!(await ask({ title: "Open in Microsoft's viewer?", body: "Word, Excel and PowerPoint files open in Microsoft's Office viewer, which fetches the file through a link that lasts 10 minutes. You're asked once on this device.", yes: "Open it" }))) return;
      localStorage.setItem("office-viewer-ok", "1");
    }
    try {
      const url = await signed(f, kind === "office" ? 600 : 300);
      if (kind) setOpen({ file: f, url, present });
      else location.href = `${url}&download=${encodeURIComponent(f.file_name)}`;
    } catch (err) {
      setError(err.message);
    }
  }

  async function download(f) {
    try {
      // cross-origin, so the download attribute is ignored; Supabase's ?download= sets the header
      location.href = `${await signed(f)}&download=${encodeURIComponent(f.file_name)}`;
    } catch (err) {
      setError(err.message);
    }
  }

  // a clearer name for the team; the file itself stays where it is
  async function rename(f) {
    const dot = f.file_name.lastIndexOf(".");
    const end = dot > 0 ? f.file_name.slice(dot) : "";
    const typed = await ask({ title: "Rename", body: `Now: ${f.file_name}`, input: { placeholder: f.file_name.slice(0, dot > 0 ? dot : undefined) }, yes: "Rename" });
    if (!typed) return;
    const name = (typed.toLowerCase().endsWith(end.toLowerCase()) ? typed : `${typed}${end}`).slice(0, 200);
    try {
      const row = await run(supabase.from("library_files").update({ file_name: name }).eq("id", f.id).select(WITH_PROPERTY).single());
      setFiles((fs) => fs.map((x) => (x.id === f.id ? row : x)));
    } catch (err) {
      setError(err.message);
    }
  }

  function remove(f) {
    deleteWithUndo(`“${f.file_name}” deleted`, {
      hide: () => setFiles((fs) => fs.filter((x) => x.id !== f.id)),
      restore: () => setFiles(putBack(f)),
      // the row first: if the file then can't go, it's only an unseen leftover, not a broken entry
      commit: async () => {
        await run(supabase.from("library_files").delete().eq("id", f.id));
        await supabase.storage.from(BUCKET).remove([f.file_path]);
      },
    });
  }

  const typed = useDeferredValue(q);
  // what the files say: ids that match the search inside, each with the words around the match
  const [inside, setInside] = useState(null);
  useEffect(() => {
    if (typed.trim().length < 3) return setInside(null);
    let live = true;
    const t = setTimeout(() => run(supabase.rpc("search_library", { q: typed })).then((r) => live && setInside(new Map(r.map((x) => [x.id, x.snippet]))), () => {}), 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [typed]);
  const kinds = useMemo(() => KINDS.map(([k]) => [k, (files ?? []).filter((f) => kindName(f.file_name) === k).length]).filter(([, n]) => n), [files]);
  const people = useMemo(() => [...new Set((files ?? []).map((f) => f.uploaded_by).filter(Boolean))].sort(), [files]);
  // how many files here have each tag, for the filter
  const tagCounts = useMemo(() => {
    const m = new Map();
    for (const f of files ?? []) for (const t of f.tags ?? []) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  }, [files]);
  // a search finds a file by its name, kind, tags, who added it, and the property it's filed under
  // (its building, area, owner's name and codes); what's inside comes from search_library. Built once
  // per list, not on every keystroke.
  const texts = useMemo(
    () => new Map((files ?? []).map((f) => [f.id, words([f.file_name, kindName(f.file_name), ...(f.tags ?? []), f.uploaded_by ?? "", f.inventory ? propertyWords(f.inventory) : "", f.listings?.title ?? ""].join(" "))])),
    [files]
  );
  const shown = useMemo(() => {
    if (!files) return null;
    const want = words(typed).split(/\s+/).filter(Boolean);
    // a search or filter looks in every folder, as Windows' search does; otherwise, the open one
    const everywhere = !!(want.length || kind || by || picked.length);
    return files
      .filter((f) => (everywhere || (f.folder_id ?? null) === here) && (!kind || kindName(f.file_name) === kind) && (!by || f.uploaded_by === by) && (!picked.length || picked.some((t) => f.tags?.includes(t))) && (want.every((w) => texts.get(f.id).includes(w)) || inside?.has(f.id)))
      .sort(SORTS[sort][1]);
  }, [files, texts, typed, kind, by, picked, sort, inside, here]);
  // the folders to show: inside the open one, or, searching, those whose name matches
  const subfolders = useMemo(() => {
    const want = words(typed).split(/\s+/).filter(Boolean);
    if (kind || by || picked.length) return [];
    return folders.filter((d) => (want.length ? want.every((w) => words(d.name).includes(w)) : (d.parent_id ?? null) === here)).sort(byName);
  }, [folders, typed, kind, by, picked, here]);
  // what's in each folder (its files and folders), for the count beside it
  const holds = useMemo(() => {
    const m = new Map();
    for (const x of [...(files ?? []).map((f) => f.folder_id), ...folders.map((d) => d.parent_id)]) if (x) m.set(x, (m.get(x) ?? 0) + 1);
    return m;
  }, [files, folders]);
  // the properties and listings the search names (by building, area, owner or code), each a link to
  // its card: loaded the first time someone searches, then kept
  const [places, setPlaces] = useState(null);
  useEffect(() => {
    if (places || typed.trim().length < 2) return;
    loadPlaces().then(setPlaces, () => setPlaces({ inv: [], lis: [] }));
  }, [typed, places]);
  // a property found or filed here opens its card over the page, to check it; a listing opens its page
  const [peek, peeking] = usePropertyPeek(setError);

  // each property's and listing's words worked out once when they load, not on every keystroke
  const placeWords = useMemo(() => places && { inv: places.inv.map((r) => words(propertyWords(r))), lis: places.lis.map((l) => words(`${l.title} ${l.location ?? ""}`)) }, [places]);
  const placeHits = useMemo(() => {
    const want = words(typed).split(/\s+/).filter(Boolean);
    if (!places || !want.length || typed.trim().length < 2) return [];
    const hit = (text) => want.every((w) => text.includes(w));
    return [
      ...places.inv.filter((r, i) => hit(placeWords.inv[i])).map((r) => ({ key: `i${r.id}`, name: [r.type, r.building ?? r.location].filter(Boolean).join(", ") || `Property #${r.id}`, sub: r.source, to: `/inventory?open=${r.id}`, kind: "Inventory" })),
      ...places.lis.filter((l, i) => hit(placeWords.lis[i])).map((l) => ({ key: `l${l.id}`, name: l.title, sub: l.location, to: `/listings/${l.id}`, kind: "Listing" })),
    ].slice(0, 8);
  }, [places, placeWords, typed]);
  // grouped: a folder for each property with more than one file; the rest stay loose below
  const groups = useMemo(() => {
    if (!grouped || !shown) return [];
    // by hand, not Map.groupBy: iPhones before iOS 17.4 don't have it
    const groups = new Map();
    for (const f of shown.filter(propertyOf)) groups.set(propertyOf(f).key, [...(groups.get(propertyOf(f).key) ?? []), f]);
    return [...groups.values()].filter((fs) => fs.length > 1).map((fs) => ({ ...propertyOf(fs[0]), files: fs })).sort((a, b) => a.name.localeCompare(b.name));
  }, [grouped, shown]);
  const inFolder = new Set(groups.flatMap((d) => d.files.map((f) => f.id)));
  const loose = shown?.filter((f) => !inFolder.has(f.id));
  const filtering = !!(q || kind || by || picked.length);
  const narrowing = !!by + picked.length + grouped + (sort !== "new"); // what the folded Filters hold
  const small = "press grid size-9 pointer-coarse:size-11 place-items-center rounded-md text-muted hover:bg-sunken hover:text-fg";

  // one file's row: open it, its tags and property, then tag, rename, download, delete
  const fileRow = (f, i) => {
    const kind = kindOf(f.file_name);
    const Icon = ICON[kind] ?? ICON.pdf;
    return (
      // phones: the name has the row, its tags and the actions wrap onto lines below it
      // dragged onto a folder (desktop), it moves there; phones use Move. (The capture event: Motion
      // keeps onDragStart for its own gestures.)
      <LiveLi key={f.id} i={i} draggable onDragStartCapture={(e) => (e.dataTransfer.setData(FILE_DRAG, String(f.id)), (e.dataTransfer.effectAllowed = "move"))} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <Icon className="size-5 shrink-0 text-muted" aria-hidden />
        <button type="button" onClick={() => view(f)} className="min-w-0 flex-1 basis-40 text-left">
          <span className="block font-medium text-fg [overflow-wrap:anywhere] hover:underline focus-visible:underline max-sm:line-clamp-2 sm:truncate">{f.file_name}</span>
          <span className="block text-xs text-muted">
            {size(f.size)} · {f.uploaded_by?.split("@")[0]} · {f.version > 1 ? `version ${f.version}, updated ${ago(f.replaced_at)}` : ago(f.created_at)}
          </span>
          {/* where the search was found inside it, «matches» marked */}
          {q && inside?.get(f.id) && (
            <span className="mt-0.5 line-clamp-2 block text-xs text-charcoal">
              …{inside.get(f.id).split(/«|»/).map((part, k) => (k % 2 ? <mark key={k} className="rounded-sm bg-gold/25 text-fg">{part}</mark> : part))}…
            </span>
          )}
        </button>
        {/* its tags and property: a tap on a tag shows everything tagged so */}
        <span className="flex flex-wrap gap-1 empty:hidden max-sm:order-last max-sm:w-full max-sm:pl-8 sm:max-w-[45%] sm:justify-end">
          {(f.tags ?? []).map((t) => (
            <button key={t} type="button" onClick={() => setParam("tag", t)} title={`Show everything tagged ${t}`} className="press rounded-full bg-sunken px-2 py-0.5 text-xs text-fg hover:bg-line">{t}</button>
          ))}
          {/* found by a search in another folder: which one, a tap opens it */}
          {(f.folder_id ?? null) !== here && f.folder_id && folderById.has(f.folder_id) && (
            <button type="button" onClick={() => setParams({ folder: f.folder_id }, { replace: false })} title="Open its folder" className="press inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:text-fg">
              <Folder className="size-3" aria-hidden /> {pathTo(folderById, f.folder_id).map((d) => d.name).join(" › ")}
            </button>
          )}
          {!grouped && propertyOf(f) && (
            <Place peek={peek} to={propertyOf(f).to} className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:text-fg">
              <Folder className="size-3" aria-hidden /> {propertyOf(f).name}
            </Place>
          )}
        </span>
        <span className="flex items-center gap-1 max-sm:w-full max-sm:justify-end">
        {shelf === "presentations" && kind === "pdf" && (
          <button type="button" onClick={() => view(f, true)} className={`${btnGhost} px-3 py-1.5 text-xs`}>
            <Play className="size-3.5" aria-hidden /> Present
          </button>
        )}
        {atTemplates && !slotted.has(f.id) && (
          <button type="button" onClick={() => slotFor(f)} className={`${btnGhost} px-3 py-1.5 text-xs`} title="Make it a template type of its own, named after the file">
            <LayoutTemplate className="size-3.5" aria-hidden /> Give it a type
          </button>
        )}
        {inTemplates(f.folder_id) && (
          <button type="button" onClick={() => ((swapping.current = f), swapper.current.click())} className={`${btnGhost} px-3 py-1.5 text-xs`} title="Swap in the updated version: it keeps its name and place, and Mons uses the new one">
            <RefreshCw className="size-3.5" aria-hidden /> New version
          </button>
        )}
        <button type="button" onClick={() => setFiling(f)} className={small} aria-label={`Tag and file ${f.file_name}`}>
          <Tag className="size-4" />
        </button>
        <button type="button" onClick={() => setMoving(f)} className={small} aria-label={`Move ${f.file_name} to a folder`}>
          <FolderInput className="size-4" />
        </button>
        <button type="button" onClick={() => rename(f)} className={small} aria-label={`Rename ${f.file_name}`}>
          <Pencil className="size-4" />
        </button>
        <button type="button" onClick={() => download(f)} className={small} aria-label={`Download ${f.file_name}`}>
          <Download className="size-4" />
        </button>
        <button type="button" onClick={() => remove(f)} className={`${small} hover:text-danger`} aria-label={`Delete ${f.file_name}`}>
          <Trash2 className="size-4" />
        </button>
        </span>
      </LiveLi>
    );
  };

  // one folder's row: opens it; a file dragged onto it moves in, files from the computer are added to it
  const folderRow = (d) => {
    const Icon = d.kind === "templates" ? LayoutTemplate : Folder;
    const takes = (e) => [...e.dataTransfer.types].some((t) => t === FILE_DRAG || t === "Files");
    return (
      <li
        key={`d${d.id}`}
        data-over={dropOn === d.id || undefined}
        onDragOver={(e) => takes(e) && (e.preventDefault(), e.stopPropagation(), setDropOn(d.id))}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDropOn(null)}
        onDrop={(e) => {
          if (!takes(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setDropOn(null);
          setOver(false);
          const id = Number(e.dataTransfer.getData(FILE_DRAG));
          if (id) moveTo(files.find((x) => x.id === id), d.id);
          else if (e.dataTransfer.files.length) upload(e.dataTransfer.files, d.id);
        }}
        className="flex items-center gap-3 px-4 py-3 transition-colors duration-150 data-over:bg-gold/15"
      >
        <button type="button" onClick={() => setParams({ folder: d.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Icon className="size-5 shrink-0 text-gold-ink" aria-hidden />
          <span className="min-w-0">
            <span className="block truncate font-medium text-fg hover:underline">{d.name}</span>
            <span className="block text-xs text-muted">
              {holds.get(d.id) ? `${holds.get(d.id)} item${holds.get(d.id) === 1 ? "" : "s"}` : "Empty"}
              {d.kind === "templates" && " · what Mons drafts from"}
              {typed && d.parent_id && ` · in ${pathTo(folderById, d.parent_id).map((x) => x.name).join(" › ")}`}
            </span>
          </span>
        </button>
        {(d.inventory_id || d.listing_id) && (
          <Place peek={peek} to={d.inventory_id ? `/inventory?open=${d.inventory_id}` : `/listings/${d.listing_id}`} className="shrink-0 rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:text-fg max-sm:hidden">
            {d.inventory_id ? "Property" : "Listing"} →
          </Place>
        )}
        {d.kind !== "templates" && (
          <span className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => renameFolder(d)} className={small} aria-label={`Rename folder ${d.name}`}>
              <Pencil className="size-4" />
            </button>
            <button type="button" onClick={() => removeFolder(d)} className={`${small} hover:text-danger`} aria-label={`Delete folder ${d.name}`}>
              <Trash2 className="size-4" />
            </button>
          </span>
        )}
      </li>
    );
  };
  const atName = trail.at(-1)?.name ?? s.title;
  // in Templates itself, not searching: the types show first, files with a type aren't shown twice
  const atTemplates = !!(here && here === templatesId && !filtering && slots && files);
  const slotted = new Set((slots ?? []).map((t) => t.file_id).filter(Boolean));

  return (
    <div
      className="relative min-h-[60vh]"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
      }}
    >
      <PageHeader title={s.title} sub={s.sub} />

      <div className="mt-6 grid max-w-5xl gap-4">
        {/* the bin: files dropped here (or anywhere on the page) are added; a click or tap picks them */}
        <button
          type="button"
          onClick={() => picker.current.click()}
          disabled={!!busy}
          data-over={over || undefined}
          className="group relative grid place-items-center gap-1 overflow-hidden rounded-xl border-[1.5px] border-dashed border-line bg-surface/60 px-4 py-4 text-center sm:px-6 sm:py-7 transition-[border-color,background-color,transform] duration-200 ease-[var(--ease-out)] hover:border-muted/60 hover:bg-surface active:scale-[0.99] disabled:cursor-progress data-over:scale-[1.01] data-over:border-gold data-over:bg-gold/10"
        >
          <span className="grid size-10 place-items-center rounded-full bg-sunken text-muted transition-[transform,background-color,color] duration-200 ease-[var(--ease-out)] group-hover:-translate-y-0.5 group-hover:text-fg group-data-over:-translate-y-1 group-data-over:bg-gold group-data-over:text-navy-deep">
            <ArrowDownToLine className="size-5" aria-hidden />
          </span>
          <span className="mt-1 text-sm font-medium text-fg">
            {busy ? `Adding ${busy.at + 1} of ${busy.of}…` : over ? `Let go to add to ${atName}` : <><span className="pointer-coarse:hidden">Drop files here, or choose them</span><span className="hidden pointer-coarse:inline">Choose files to add</span></>}
          </span>
          <span className="text-xs text-muted max-sm:hidden">{s.say} · up to 1 GB each</span>
          {busy && (
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-gold/20">
              <span className="block h-full bg-gold transition-[width] duration-300 ease-[var(--ease-out)]" style={{ width: `${((busy.at + 0.5) / busy.of) * 100}%` }} />
            </span>
          )}
        </button>
        <input ref={picker} type="file" multiple hidden accept={s.types.map((t) => `.${t}`).join(",")} onChange={(e) => (upload(e.target.files), (e.target.value = ""))} />
        <ErrorNote error={error} />
        {/* find: by name, then narrow by kind and who added it, in the order wanted. Phones: the search
            stays in view as the list scrolls, and the rest folds behind Filters, as on Leads */}
        <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-10 -mx-4 flex gap-2 bg-bg px-4 py-2 sm:static sm:mx-0 sm:p-0 lg:top-0">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search {s.title.toLowerCase()}</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input type="search" placeholder="Search names, owners, properties, tags, what's inside…" value={q} onChange={(e) => setParam("q", e.target.value)} className={`${input} pl-9`} />
          </label>
          <button type="button" onClick={() => setFilters((x) => !x)} aria-expanded={filters} className={`${btnGhost} shrink-0 px-3 sm:hidden ${narrowing ? "border-navy" : ""}`}>
            <SlidersHorizontal className="size-4" aria-hidden /> Filters{narrowing ? ` · ${narrowing}` : ""}
          </button>
        </div>
        <div className={`${filters ? "flex" : "hidden"} -mt-1 flex-col gap-3 sm:mt-0 sm:flex sm:flex-row sm:flex-wrap`}>
          {people.length > 1 && (
            <div className="sm:min-w-40">
              <Select aria-label="Added by" value={by} onChange={(e) => setParam("by", e.target.value)} className={`${input} w-full`}>
                <option value="">Added by anyone</option>
                {people.map((p) => <option key={p} value={p}>{`Added by ${p.split("@")[0]}`}</option>)}
              </Select>
            </div>
          )}
          <TagFilter value={picked} onChange={(ts) => setParam("tag", ts.join(","))} counts={tagCounts} />
          <button type="button" aria-pressed={grouped} onClick={() => setParam("group", grouped ? "" : "property")} className={`${btnGhost} ${grouped ? "border-navy bg-navy text-cream" : ""}`}>
            <Folder className="size-4" aria-hidden /> By property
          </button>
          <div className="sm:min-w-40">
            <Select aria-label="Order" value={sort} onChange={(e) => setParam("sort", e.target.value === "new" ? "" : e.target.value)} className={`${input} w-full`}>
              {Object.entries(SORTS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </div>
        </div>
        {kinds.length > 1 && (
          // phones: one row that scrolls sideways, not a wall of chips
          <div role="group" aria-label="Kind of file" className="-mx-4 -mt-1 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>button]:shrink-0">
            {[["", files.length], ...kinds].map(([k, n]) => (
              <button
                key={k || "all"}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setParam("kind", k)}
                className={`press inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${kind === k ? "border-navy bg-navy text-cream" : "border-line bg-surface text-fg hover:border-muted/50"}`}
              >
                {k || "All"} <span className={`text-xs tabular-nums ${kind === k ? "text-cream/70" : "text-muted"}`}>{n}</span>
              </button>
            ))}
          </div>
        )}

        {/* where they are, as Windows' address bar: each step opens that folder */}
        <div className="flex items-center gap-2">
          <nav aria-label="Folder" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm">
            {[{ id: null, name: s.title }, ...trail].map((d, k, all) => (
              <span key={d.id ?? "top"} className="inline-flex min-w-0 items-center gap-1">
                {k > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted" aria-hidden />}
                {k === all.length - 1 ? (
                  <span aria-current="page" className="truncate font-medium text-fg">{d.name}</span>
                ) : (
                  <button type="button" onClick={() => setParams(d.id ? { folder: d.id } : {})} className="truncate text-muted underline-offset-2 hover:text-fg hover:underline">{d.name}</button>
                )}
              </span>
            ))}
          </nav>
          {atTemplates && (
            <button type="button" onClick={newSlot} className={`${btnGhost} shrink-0 px-3`}>
              <LayoutTemplate className="size-4" aria-hidden /> New template type
            </button>
          )}
          <button type="button" onClick={() => setMaking(true)} className={`${btnGhost} shrink-0 px-3`}>
            <FolderPlus className="size-4" aria-hidden /> New folder
          </button>
        </div>
        {/* Templates: each kind of document and its current file. Mons drafts from these. */}
        {atTemplates && (
          <div className={card}>
            {!slots.length ? (
              <Empty>No template types yet. Drop the templates in the bin above (each becomes its own type), or add a type with New template type.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {[...slots].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })).map((t) => {
                  const f = t.file_id && files.find((x) => x.id === t.file_id);
                  const Icon = f ? (ICON[kindOf(f.file_name)] ?? ICON.pdf) : LayoutTemplate;
                  return (
                    <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                      <Icon className={`size-5 shrink-0 ${f ? "text-muted" : "text-line"}`} aria-hidden />
                      <div className="min-w-0 flex-1 basis-48">
                        <span className="block font-medium text-fg">{t.name}:</span>
                        {f ? (
                          <button type="button" onClick={() => view(f)} className="block max-w-full truncate text-left text-sm text-charcoal hover:underline">
                            {f.file_name} <span className="text-xs text-muted">· {f.version > 1 ? `version ${f.version}, updated ${ago(f.replaced_at)}` : `added ${ago(f.created_at)}`}</span>
                          </button>
                        ) : (
                          <span className="block text-sm text-muted">No file yet</span>
                        )}
                      </div>
                      <span className="flex items-center gap-1 max-sm:w-full max-sm:justify-end">
                        {f ? (
                          <>
                            <button type="button" onClick={() => ((swapping.current = f), swapper.current.click())} className={`${btnGhost} px-3 py-1.5 text-xs`} title="Swap in the updated version: Mons uses it from then on">
                              <RefreshCw className="size-3.5" aria-hidden /> New version
                            </button>
                            <button type="button" onClick={() => download(f)} className={small} aria-label={`Download ${f.file_name}`}>
                              <Download className="size-4" />
                            </button>
                          </>
                        ) : (
                          <button type="button" onClick={() => ((filling.current = t), filler.current.click())} className={`${btnGhost} px-3 py-1.5 text-xs`}>
                            <ArrowDownToLine className="size-3.5" aria-hidden /> Add file
                          </button>
                        )}
                        <button type="button" onClick={() => renameSlot(t)} className={small} aria-label={`Rename template type ${t.name}`}>
                          <Pencil className="size-4" />
                        </button>
                        <button type="button" onClick={() => removeSlot(t)} className={`${small} hover:text-danger`} aria-label={`Remove template type ${t.name}`}>
                          <Trash2 className="size-4" />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
        {atTemplates && (loose?.some((f) => !slotted.has(f.id)) || subfolders.length > 0) && <p className="-mb-2 text-xs text-muted">Also in Templates, not given a type yet</p>}
        {!(atTemplates && !loose?.some((f) => !slotted.has(f.id)) && !subfolders.length) && <div className={card}>
          {!shown ? (
            error ? (
              <Empty>
                Couldn't load the files.{" "}
                <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => location.reload()}>Try again</button>
              </Empty>
            ) : (
              <div className="p-4"><SkeletonRows n={4} /></div>
            )
          ) : !shown.length && !subfolders.length ? (
            <Empty>
              {filtering ? (
                <>
                  Nothing matches.{" "}
                  <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => setParams({}, { replace: true })}>Clear the search and filters</button>
                </>
              ) : here ? (
                `${atName} is empty. Drop files in the bin above to add them here, or move files in with the folder button on each.`
              ) : (
                `No ${s.title.toLowerCase()} yet. Drop the first ones in the bin above.`
              )}
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {subfolders.map(folderRow)}
              {groups.map((d) => (
                <li key={d.key}>
                  <details open className="group">
                    <summary className="flex cursor-pointer items-center gap-2 bg-sunken/50 px-4 py-2.5 text-sm font-medium text-fg">
                      <Folder className="size-4 text-gold-ink" aria-hidden /> <span className="min-w-0 flex-1 truncate">{d.name}</span>
                      <span className="text-xs text-muted tabular-nums">{d.files.length}</span>
                      <Place peek={peek} to={d.to} className="text-xs text-muted underline underline-offset-2 hover:text-fg">Open property</Place>
                    </summary>
                    <ul className="divide-y divide-line border-t border-line pl-4">{d.files.map(fileRow)}</ul>
                  </details>
                </li>
              ))}
              <Live>{(atTemplates ? loose.filter((f) => !slotted.has(f.id)) : loose).map(fileRow)}</Live>
            </ul>
          )}
        </div>}
        {placeHits.length > 0 && (
          <div className="-mt-1 grid gap-1.5">
            <p className="text-xs text-muted">Properties and listings that match</p>
            <ul className="flex flex-wrap gap-2">
              {placeHits.map((h) => (
                <li key={h.key}>
                  <Place peek={peek} to={h.to} className="press inline-flex max-w-full sm:max-w-[22rem] items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-fg hover:border-muted/50">
                    <Folder className="size-4 shrink-0 text-gold-ink" aria-hidden />
                    <span className="min-w-0 truncate">
                      <span className="font-medium">{h.name}</span>
                      {h.sub && <span className="text-muted"> · {h.sub}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-muted">{h.kind} →</span>
                  </Place>
                </li>
              ))}
            </ul>
          </div>
        )}
        {shown?.length > 0 && filtering && (
          <p className="-mt-2 flex items-center gap-3 text-xs text-muted">
            {shown.length} of {files.length}
            <button type="button" className="font-medium text-fg underline underline-offset-2" onClick={() => setParams(sort === "new" ? {} : { sort }, { replace: true })}>Clear filters</button>
          </p>
        )}
      </div>

      {over && <div aria-hidden className="pointer-events-none absolute -inset-3 z-20 rounded-2xl ring-2 ring-gold/40" />}
      {open && <Viewer {...open} onClose={() => setOpen(null)} />}
      {peeking}
      <input ref={filler} type="file" hidden accept={s.types.map((t) => `.${t}`).join(",")} onChange={(e) => (e.target.files[0] && upload([e.target.files[0]], templatesId, filling.current.id), (e.target.value = ""))} />
      <input ref={swapper} type="file" hidden accept={s.types.map((t) => `.${t}`).join(",")} onChange={(e) => (e.target.files[0] && replace(swapping.current, e.target.files[0]), (e.target.value = ""))} />
      <Modal open={making} onClose={() => setMaking(false)} title={`New folder in ${atName}`}>
        {making && <NewFolder shelf={shelf} parent={here} onMade={(d) => (setFolders((ds) => [...ds, d]), setMaking(false), toast(`Folder “${d.name}” made`))} />}
      </Modal>
      <Modal open={!!moving} onClose={() => setMoving(null)} title={moving ? `Move “${moving.file_name}”` : "Move"}>
        {moving && <MoveTo title={s.title} folders={folders} here={moving.folder_id ?? null} onPick={(id) => moveTo(moving, id)} />}
      </Modal>
      <Modal open={!!filing} onClose={() => setFiling(null)} title={filing?.batch?.length > 1 ? `Tag and file ${filing.batch.length} files` : "Tag and file"}>
        {filing && (
          <FileIt
            file={filing}
            onSaved={(row) => {
              setFiles((fs) => fs.map((x) => (x.id === row.id ? row : x)));
              setFiling(null);
            }}
            // a tag deleted (or brought back) changes files beyond this one: the list shows it at once
            onTagRemoved={(t, ids) => setFiles((fs) => fs.map((x) => (ids.includes(x.id) ? { ...x, tags: x.tags.filter((y) => y !== t) } : x)))}
            onTagRestored={(t, ids) => setFiles((fs) => fs.map((x) => (ids.includes(x.id) && !x.tags.includes(t) ? { ...x, tags: [...x.tags, t] } : x)))}
          />
        )}
      </Modal>
    </div>
  );
}
