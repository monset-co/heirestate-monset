// A property's own folder in the Library: its papers (contracts, authorities, proposals…, each
// tagged) and, for an Inventory property, its own photos. Shown on the property's card in the
// Inventory and on a listing's Documents tab. Everything here is also on the Library pages, filed
// under the property, and Mons can find, file and add to it.
import { Check, Download, ImagePlus, Share2, Tag, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { supabase, run } from "../supabase";
import { toast } from "../motion";
import { DropZone, ErrorNote, Modal, ask, btn, btnDanger, btnGhost, resign, deleteWithUndo, putBack } from "../ui";
import { BUCKET, FileIt, WITH_PROPERTY, addToLibrary, signed } from "./Library";
import { ICON, Viewer, kindOf, size } from "./FilesTab";
import { shrink } from "./PhotosTab";

const DOC_TYPES = [".pdf", ".docx", ".xlsx", ".xls", ".csv", ".pptx", ".jpg", ".jpeg", ".png", ".webp"];

export default function PropertyFiles({ inventoryId, listingId }) {
  const link = inventoryId ? { inventory_id: inventoryId } : { listing_id: listingId };
  const [files, setFiles] = useState(null);
  const [urls, setUrls] = useState({}); // photo thumbnails, by path
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState(null);
  const [filing, setFiling] = useState(null);
  const [added, setAdded] = useState(false);
  const [picked, setPicked] = useState(null); // photos ticked to delete together; null when not selecting // photos uploaded since it opened: offer Save
  const docPick = useRef(null);
  const photoPick = useRef(null);

  useEffect(() => {
    let live = true;
    const [col, id] = Object.entries(link)[0];
    run(supabase.from("library_files").select(WITH_PROPERTY).eq(col, id).order("created_at", { ascending: false })).then((r) => live && setFiles(r), (e) => live && setError(e.message));
    return () => (live = false);
  }, [inventoryId, listingId]);

  const photos = (files ?? []).filter((f) => f.shelf === "photos");
  const docs = (files ?? []).filter((f) => f.shelf !== "photos");
  // the bucket is private: thumbnails through links signed for an hour
  useEffect(() => {
    const need = photos.filter((p) => !urls[p.file_path]).map((p) => p.file_path);
    if (!need.length) return;
    run(supabase.storage.from(BUCKET).createSignedUrls(need, 3600)).then((r) => setUrls((u) => ({ ...u, ...Object.fromEntries(r.map((x) => [x.path, x.signedUrl])) })), () => {});
  }, [files]);

  async function add(list, photo) {
    const all = [...list];
    setError("");
    const failed = [];
    const docs = [];
    for (const [i, file] of all.entries()) {
      setBusy(`Adding ${i + 1} of ${all.length}…`);
      try {
        const small = photo && (await shrink(file));
        const row = photo ? await addToLibrary("photos", small, link, `${file.name.replace(/\.[^.]+$/, "")}.${small.type === "image/webp" ? "webp" : "jpg"}`) : await addToLibrary("documents", file, link);
        setFiles((fs) => [row, ...(fs ?? [])]);
        if (!photo) docs.push(row);
      } catch (err) {
        failed.push(err.message);
      }
    }
    setBusy("");
    if (failed.length) setError(failed.join(" · "));
    else toast(photo ? "Photos added" : "Added");
    if (docs.length) setFiling({ ...docs[0], batch: docs }); // tagged together, straight away
    if (photo && failed.length < all.length) setAdded(true);
  }

  async function view(f) {
    try {
      const url = await signed(f, 3600); // an hour: the viewer's Download reuses this link
      if (kindOf(f.file_name)) setOpen({ file: f, url });
      else location.href = `${url}&download=${encodeURIComponent(f.file_name)}`;
    } catch (err) {
      setError(err.message);
    }
  }

  function remove(f) {
    deleteWithUndo(`“${f.file_name}” deleted`, {
      hide: () => setFiles((fs) => fs.filter((x) => x.id !== f.id)),
      restore: () => setFiles(putBack(f)),
      commit: async () => {
        await run(supabase.from("library_files").delete().eq("id", f.id));
        await supabase.storage.from(BUCKET).remove([f.file_path]);
      },
    });
  }

  function removePicked() {
    const gone = files.filter((f) => picked.has(f.id));
    setPicked(null);
    deleteWithUndo(`${gone.length} ${gone.length === 1 ? "photo" : "photos"} deleted`, {
      hide: () => setFiles((fs) => fs.filter((x) => !gone.includes(x))),
      restore: () => setFiles((fs) => gone.reduce((all, f) => putBack(f)(all), fs)),
      commit: async () => {
        await run(supabase.from("library_files").delete().in("id", gone.map((f) => f.id)));
        await supabase.storage.from(BUCKET).remove(gone.map((f) => f.file_path));
      },
    });
  }

  // photos sent together (apart from the card's own Share, which sends its details): the phone's
  // share sheet with the files, or a zip to download where a browser can't share files (most PCs)
  async function sharePhotos(list) {
    setBusy("Getting the photos ready…");
    setError("");
    try {
      const signedUrls = await run(supabase.storage.from(BUCKET).createSignedUrls(list.map((p) => p.file_path), 600));
      const files = await Promise.all(
        list.map(async (p, i) => {
          // a link not signed comes back as null, and fetching "null" would get the admin's own page
          if (!signedUrls[i]?.signedUrl) throw new Error(`${p.file_name} couldn't be fetched`);
          const r = await fetch(signedUrls[i].signedUrl);
          if (!r.ok) throw new Error(`${p.file_name} couldn't be fetched`);
          const b = await r.blob();
          return new File([b], p.file_name, { type: b.type });
        })
      );
      // ponytail: fetched before sharing, so a slow connection can outlast the tap's permission
      // (Safari); then it falls back to the zip, which always works
      if (navigator.canShare?.({ files })) {
        try {
          await navigator.share({ files });
          setPicked(null);
          return;
        } catch (e) {
          if (e.name === "AbortError") return; // closed the share sheet
        }
      }
      const { zipSync } = await import("fflate");
      const seen = {};
      const entries = await Promise.all(files.map(async (f) => [f.name, new Uint8Array(await f.arrayBuffer())]));
      const zip = zipSync(Object.fromEntries(entries.map(([n, d]) => [(seen[n] = (seen[n] ?? 0) + 1) > 1 ? n.replace(/(\.[^.]+)?$/, ` (${seen[n]})$1`) : n, [d, { level: 0 }]])));
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([zip], { type: "application/zip" })), download: `photos-${files.length}.zip` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      toast(`${files.length} photos zipped to send`);
      setPicked(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  const small = "press grid size-8 pointer-coarse:size-11 place-items-center rounded-md text-muted hover:bg-sunken hover:text-fg";
  return (
    <div className="grid gap-4 text-sm">
      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className="label text-muted">Documents {docs.length > 0 && <span className="tabular-nums">· {docs.length}</span>}</p>
          <button type="button" className={`${btnGhost} px-3 py-1.5 text-xs`} onClick={() => docPick.current.click()} disabled={!!busy}>
            <Upload className="size-3.5" aria-hidden /> Add documents
          </button>
        </div>
        {!files ? (
          <p className="text-xs text-muted">Loading…</p>
        ) : !docs.length ? (
          <p className="text-xs text-muted">No contracts or papers filed here yet.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {docs.map((f) => {
              const Icon = ICON[kindOf(f.file_name)] ?? ICON.pdf;
              return (
                <li key={f.id} className="flex items-center gap-2 px-3 py-2">
                  <Icon className="size-4 shrink-0 text-muted" aria-hidden />
                  <button type="button" onClick={() => view(f)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate font-medium text-fg hover:underline">{f.file_name}</span>
                    <span className="block truncate text-xs text-muted">{f.tags?.length ? f.tags.join(" · ") : `${size(f.size)} · not tagged`}</span>
                  </button>
                  <button type="button" onClick={() => setFiling(f)} className={small} aria-label={`Tag ${f.file_name}`}><Tag className="size-4" /></button>
                  <button type="button" onClick={() => signed(f).then((u) => (location.href = `${u}&download=${encodeURIComponent(f.file_name)}`), (e) => setError(e.message))} className={small} aria-label={`Download ${f.file_name}`}><Download className="size-4" /></button>
                  <button type="button" onClick={() => remove(f)} className={`${small} hover:text-danger`} aria-label={`Delete ${f.file_name}`}><Trash2 className="size-4" /></button>
                </li>
              );
            })}
          </ul>
        )}
        <DropZone accept={DOC_TYPES} onFiles={(fs) => add(fs, false)} disabled={!!busy} label={busy || "Drop documents here, or click to pick"} />
        <input ref={docPick} type="file" multiple hidden accept={DOC_TYPES.join(",")} onChange={(e) => (add(e.target.files, false), (e.target.value = ""))} />
      </section>

      {inventoryId && (
        <section className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <p className="label text-muted">Photos {photos.length > 0 && <span className="tabular-nums">· {photos.length}</span>}</p>
            <span className="flex gap-2">
              {/* several at once: tap the photos, then delete them together */}
              {picked ? (
                <>
                  <button type="button" className={`${btnGhost} px-3 py-1.5 text-xs`} onClick={() => setPicked(null)}>
                    Cancel
                  </button>
                  <button type="button" className={`${btnGhost} px-3 py-1.5 text-xs`} disabled={!picked.size || !!busy} onClick={() => sharePhotos(photos.filter((p) => picked.has(p.id)))}>
                    <Share2 className="size-3.5" aria-hidden /> Share {picked.size || ""}
                  </button>
                  <button type="button" className={`${btnDanger} px-3 py-1.5 text-xs`} disabled={!picked.size} onClick={removePicked}>
                    <Trash2 className="size-3.5" aria-hidden /> Delete {picked.size || ""}
                  </button>
                </>
              ) : (
                <>
                  {photos.length > 0 && (
                    <button type="button" className={`${btnGhost} px-3 py-1.5 text-xs`} onClick={() => sharePhotos(photos)} disabled={!!busy} title="Send the photos: tap Select to pick some">
                      <Share2 className="size-3.5" aria-hidden /> {busy.startsWith("Getting") ? "Getting ready…" : `Share all ${photos.length}`}
                    </button>
                  )}
                  {photos.length > 1 && (
                    <button type="button" className={`${btnGhost} px-3 py-1.5 text-xs`} onClick={() => setPicked(new Set())}>
                      Select
                    </button>
                  )}
                  <button type="button" className={`${btnGhost} px-3 py-1.5 text-xs`} onClick={() => photoPick.current.click()} disabled={!!busy}>
                    <ImagePlus className="size-3.5" aria-hidden /> Add photos
                  </button>
                </>
              )}
            </span>
          </div>
          {files && !photos.length && <p className="text-xs text-muted">No photos yet. They're the team's own: the website's photos are on its listing.</p>}
          {photos.length > 0 && (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {photos.map((p) => (
                <li key={p.id} className="group relative aspect-square overflow-hidden rounded-md bg-sunken">
                  <button
                    type="button"
                    onClick={() => (picked ? setPicked((s) => (s.has(p.id) ? new Set([...s].filter((x) => x !== p.id)) : new Set(s).add(p.id))) : view(p))}
                    aria-pressed={picked ? picked.has(p.id) : undefined}
                    className={`size-full ${picked?.has(p.id) ? "opacity-60 ring-4 ring-gold ring-inset" : ""}`}
                    aria-label={picked ? `Select ${p.file_name}` : `Open ${p.file_name}`}
                  >
                    {urls[p.file_path] && <img src={urls[p.file_path]} alt={p.file_name} loading="lazy" onError={resign(BUCKET, p.file_path, (url) => setUrls((u) => ({ ...u, [p.file_path]: url })))} className="size-full object-cover" />}
                  </button>
                  {picked?.has(p.id) && <Check className="pointer-events-none absolute top-1.5 left-1.5 size-5 rounded-full bg-gold p-0.5 text-navy" aria-hidden />}
                  <button type="button" onClick={() => remove(p)} hidden={!!picked} className="absolute top-1 right-1 grid size-7 pointer-coarse:size-10 place-items-center rounded-md bg-navy-deep/70 text-cream opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Delete ${p.file_name}`}>
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!picked && <DropZone accept="image/*" onFiles={(fs) => add(fs, true)} disabled={!!busy} label={busy || "Drop photos here, or click to pick"} />}
          <input ref={photoPick} type="file" multiple hidden accept="image/*" onChange={(e) => (add(e.target.files, true), (e.target.value = ""))} />
          {added && !busy && photos.length > 0 && (
            <button
              type="button"
              className={`${btn} justify-self-end`}
              onClick={(e) => {
                setAdded(false);
                e.currentTarget.closest("dialog")?.close(); // the property's card closes, done
              }}
            >
              <Check className="size-4" aria-hidden /> Save
            </button>
          )}
        </section>
      )}
      {busy && <p className="text-xs text-muted">{busy}</p>}
      <ErrorNote error={error} />
      {open && <Viewer {...open} onClose={() => setOpen(null)} />}
      <Modal open={!!filing} onClose={() => setFiling(null)} title={filing?.batch?.length > 1 ? `Tag and file ${filing.batch.length} files` : "Tag and file"}>
        {filing && (
          <FileIt
            file={filing}
            onSaved={(row) => {
              // filed somewhere else: it leaves this folder
              setFiles((fs) => (row.inventory_id === (inventoryId ?? null) && row.listing_id === (listingId ?? null) ? fs.map((x) => (x.id === row.id ? row : x)) : fs.filter((x) => x.id !== row.id)));
              setFiling(null);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
