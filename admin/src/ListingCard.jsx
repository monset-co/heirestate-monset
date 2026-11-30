// A listing's website card: the picture it shows in the websites' carousels (and the home page's).
// Mons designs it from the listing's facts and photos (admin/worker/mons.js card) and it waits here
// as a draft; approving draws it to a picture and saves it beside the photos (listings.card_key),
// which is what the public see. Until then the carousels show the first photo.
import { Check, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase, run, PHOTOS } from "./supabase";
import { api } from "./api";
import { Skeleton, toast } from "./motion";
import { ErrorNote, btn, btnGhost, card, input } from "./ui";
import { build, raster } from "./Design";

const UPLOADS = "mons-uploads";

export default function ListingCard({ listing: l, onChange }) {
  const [shown, setShown] = useState(null); // { url, draft } of what's on screen
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    let made;
    setShown(null);
    if (l.card_draft) build({ path: l.card_draft, name: "card.html" }).then((d) => alive && setShown({ ...(made = d), draft: true }), (e) => alive && setError(e.message));
    else if (l.card_key) run(supabase.storage.from(PHOTOS).createSignedUrl(l.card_key, 3600)).then(({ signedUrl }) => alive && setShown({ url: signedUrl }), (e) => alive && setError(e.message));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made.url);
    };
  }, [l.card_draft, l.card_key]);

  const reload = async () => onChange(await run(supabase.from("listings").select("*").eq("id", l.id).single()));
  const go = (kind, fn) => async () => {
    setBusy(kind);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  };

  const design = go("design", async () => {
    await api("mons/card", { listing_id: l.id, note: note.trim() || undefined });
    setNote("");
    await reload();
  });

  // the draft, drawn as a picture (WebP where the browser can make one), saved beside the photos
  const approve = go("approve", async () => {
    let blob = await raster(shown, "image/webp");
    if (blob.type !== "image/webp") blob = await raster(shown, "image/jpeg");
    const key = `${l.id}/${crypto.randomUUID()}.${blob.type === "image/webp" ? "webp" : "jpg"}`;
    const { error: up } = await supabase.storage.from(PHOTOS).upload(key, blob, { contentType: blob.type });
    if (up) throw new Error(`The card couldn't be saved: ${up.message}`);
    const old = [l.card_key, l.card_draft];
    try {
      onChange(await run(supabase.from("listings").update({ card_key: key, card_draft: null }).eq("id", l.id).select().single()));
    } catch (e) {
      await supabase.storage.from(PHOTOS).remove([key]);
      throw e;
    }
    // the old picture and the draft are no longer used
    if (old[0]) supabase.storage.from(PHOTOS).remove([old[0]]);
    if (old[1]) supabase.storage.from(UPLOADS).remove([old[1]]);
    toast(l.published ? "Approved. It's in the carousels within a minute." : "Approved. It shows once the listing is published.");
  });

  const discard = go("discard", async () => {
    const was = l.card_draft;
    onChange(await run(supabase.from("listings").update({ card_draft: null }).eq("id", l.id).select().single()));
    supabase.storage.from(UPLOADS).remove([was]);
  });

  const remove = go("remove", async () => {
    const was = l.card_key;
    onChange(await run(supabase.from("listings").update({ card_key: null }).eq("id", l.id).select().single()));
    supabase.storage.from(PHOTOS).remove([was]);
    toast("Removed. The carousels show the first photo again.");
  });

  const has = l.card_draft || l.card_key;
  return (
    <section aria-labelledby="card-title" className={`${card} grid gap-4 p-5`}>
      <div>
        <h2 id="card-title" className="font-semibold text-fg">
          Website card {l.card_draft && <span className="ml-1 rounded-full bg-gold/15 px-2 py-0.5 text-xs font-medium text-gold-ink">Waiting for approval</span>}
        </h2>
        <p className="mt-1 text-sm text-muted">
          The picture this listing shows in the websites' carousels. Mons designs it from the details and photos; it only goes on the sites once you approve it. Until then they show the first photo.
        </p>
      </div>
      <ErrorNote error={error} />
      {has && (
        <div className="max-w-md">
          {shown ? (
            <img src={shown.url} alt={l.card_draft ? "Mons' draft card" : "The approved card"} width={1200} height={900} className="h-auto w-full rounded-md border border-line" />
          ) : (
            <Skeleton className="aspect-[4/3] w-full" />
          )}
        </div>
      )}
      {busy === "design" && <p className="text-sm text-muted">Mons is designing it. This takes about half a minute…</p>}
      <div className="flex flex-wrap items-end gap-2">
        {l.card_draft && (
          <button type="button" className={btn} disabled={!shown?.draft || !!busy} onClick={approve}>
            <Check className="size-4" aria-hidden /> {busy === "approve" ? "Saving…" : "Approve"}
          </button>
        )}
        <label className="grid min-w-56 flex-1 gap-1 text-sm">
          <span className="text-muted">{has ? "What to change (optional)" : "Anything to go for (optional)"}</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. use the balcony photo, bigger price" className={input} />
        </label>
        <button type="button" className={has ? btnGhost : btn} disabled={!!busy} onClick={design}>
          {has ? <RefreshCw className="size-4" aria-hidden /> : <Sparkles className="size-4" aria-hidden />} {has ? "Have Mons redo it" : "Have Mons design it"}
        </button>
        {l.card_draft && (
          <button type="button" className={btnGhost} disabled={!!busy} onClick={discard}>
            Discard draft
          </button>
        )}
        {!l.card_draft && l.card_key && (
          <button type="button" className={btnGhost} disabled={!!busy} onClick={remove} aria-label="Remove the card">
            <Trash2 className="size-4" aria-hidden /> Remove
          </button>
        )}
      </div>
      {l.card_draft && <p className="text-xs text-muted">Laid out by Mons. Check the price and every detail before approving.</p>}
    </section>
  );
}
