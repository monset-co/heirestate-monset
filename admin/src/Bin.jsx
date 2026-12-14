// Recently deleted, for Leads and the Inventory: what was deleted in the last 30 days, each with
// Restore (all of it comes back: notes, files, reminders, links) and Delete for good (a person's
// request to have their data deleted is done from here). The cron clears it after 30 days.
import { RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase, run } from "./supabase";
import { SkeletonRows, toast } from "./motion";
import { Empty, ErrorNote, Modal, ask, btnGhost } from "./ui";

const BUCKETS = ["client-files", "library"];
const daysLeft = (at) => Math.max(0, 30 - Math.floor((Date.now() - Date.parse(at)) / 864e5));

/** Into the bin, with Undo. table: "leads" or "inventory". */
export async function binIt(table, id, name, onBack) {
  await run(supabase.rpc("bin", { p_table: table, p_id: id }));
  toast(`${name} moved to Recently deleted`, {
    action: { label: "Undo", run: () => run(supabase.rpc("unbin", { p_table: table, p_id: id })).then(() => (toast("Restored"), onBack?.()), (e) => toast(e.message, { error: true })) },
  });
}

export function RecentlyDeleted({ table, open, onClose, onRestored }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    if (!open) return;
    setRows(null);
    setError("");
    run(supabase.rpc("binned", { p_table: table })).then(setRows, (e) => setError(e.message));
  }, [open, table]);

  async function restore(r) {
    setBusy(r.id);
    try {
      await run(supabase.rpc("unbin", { p_table: table, p_id: r.id }));
      setRows((x) => x.filter((y) => y.id !== r.id));
      toast(`${r.name} restored`);
      onRestored?.(r.id);
    } catch (e) {
      setError(e.message);
    }
    setBusy(null);
  }
  async function purge(r) {
    const lead = table === "leads";
    if (!(await ask({ title: `Delete ${r.name} for good?`, body: lead ? "Their notes, files, reminders and history go too, and can't be brought back. Do this when they ask for their data to be deleted." : "It's removed with its team photos and can't be brought back. Its documents stay in the Library.", yes: "Delete for good", danger: true }))) return;
    setBusy(r.id);
    try {
      const files = await run(supabase.rpc("purge_binned", { p_table: table, p_id: r.id }));
      setRows((x) => x.filter((y) => y.id !== r.id));
      // the files after the rows: a failed removal leaves files nobody points to, never rows with no files
      for (const b of BUCKETS) {
        const paths = files.filter((f) => f.bucket === b).map((f) => f.path);
        if (paths.length) await supabase.storage.from(b).remove(paths);
      }
      toast(`${r.name} deleted for good`);
    } catch (e) {
      setError(e.message);
    }
    setBusy(null);
  }

  return (
    <Modal open={open} onClose={onClose} title="Recently deleted" guard={false}>
      <p className="mb-3 text-sm text-muted">Kept 30 days, then deleted for good. Restore brings everything back with it.</p>
      <ErrorNote error={error} />
      {!rows ? (
        !error && <SkeletonRows n={3} />
      ) : !rows.length ? (
        <Empty>Nothing deleted in the last 30 days.</Empty>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
              <span className="min-w-0 flex-1 basis-48">
                <span className="block truncate text-sm font-medium text-fg">{r.name}</span>
                <span className="block truncate text-xs text-muted">
                  {[r.detail, `by ${r.deleted_by?.split("@")[0] ?? "someone"}`, `${daysLeft(r.deleted_at)} days left`].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="flex gap-1.5 max-sm:w-full max-sm:justify-end">
                <button type="button" className={`${btnGhost} px-3`} disabled={busy === r.id} onClick={() => restore(r)}>
                  <RotateCcw className="size-4" aria-hidden /> Restore
                </button>
                <button type="button" className={`${btnGhost} px-3 hover:text-danger`} disabled={busy === r.id} onClick={() => purge(r)} aria-label={`Delete ${r.name} for good`}>
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
