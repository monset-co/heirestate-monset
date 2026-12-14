// A report or check someone scheduled with Mons (mons_schedules), due: the cron marks it, and this,
// on every page of the admin, asks Mons it in their private chat with their own sign-in. Claimed
// first (due_at cleared only if still set), so two open tabs don't both ask. Checked on load, every
// five minutes, and when the tab comes back into view.
import { useEffect } from "react";
import { api } from "./api";
import { supabase } from "./supabase";

export function useScheduledMons() {
  useEffect(() => {
    let busy = false;
    async function check() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const { data: due } = await supabase.from("mons_schedules").select("id, what").not("due_at", "is", null).limit(5);
        for (const s of due ?? []) {
          const { data: mine } = await supabase.from("mons_schedules").update({ due_at: null }).eq("id", s.id).not("due_at", "is", null).select("id");
          if (mine?.length) await api("mons", { text: `[scheduled] ${s.what}`, private: true, page: "/mons" }).catch((e) => console.error("scheduled Mons", e));
        }
      } finally {
        busy = false;
      }
    }
    check();
    const t = setInterval(check, 5 * 60e3);
    document.addEventListener("visibilitychange", check);
    return () => (clearInterval(t), document.removeEventListener("visibilitychange", check));
  }, []);
}
