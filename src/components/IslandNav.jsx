import { useState } from "react";
import { AnimatePresence, motion, useMotionValueEvent, useScroll } from "motion/react";
import Logo, { Mark } from "@/components/Logo";
import { projects } from "@/projects";

const SPRING = { type: "spring", duration: 0.55, bounce: 0.18 };

// The top bar. At the top of the page it is an open row over the hero's film; once you scroll it
// gathers into a floating navy island (after the Dynamic Island idea: Skiper UI skiper02,
// VengeanceUI notch-navbar) that stays on screen and names the section you are in. Motion's
// layout animation does the morphing between the two.
export default function IslandNav({ section, hidden }) {
  const { scrollY } = useScroll();
  const [island, setIsland] = useState(false);
  useMotionValueEvent(scrollY, "change", (v) => setIsland(v > 60));

  const current = projects[section];
  const link = "font-inscription rounded-full px-4 py-2 text-[0.7rem] tracking-[0.26em] uppercase transition-colors duration-200";

  return (
    <motion.header
      className="pointer-events-none fixed inset-x-0 top-0 z-40 flex justify-center px-3 pt-[max(12px,env(safe-area-inset-top))] sm:pt-[max(16px,env(safe-area-inset-top))]"
      initial={{ opacity: 0, transform: "translateY(-12px)" }}
      animate={hidden ? { opacity: 0, transform: "translateY(-12px)" } : { opacity: 1, transform: "translateY(0px)" }}
      transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
    >
      <motion.nav
        layout
        aria-label="Main"
        transition={SPRING}
        style={{ borderRadius: 999 }}
        className={`overflow-hidden ${hidden ? "" : "pointer-events-auto"} ${
          island ? "bg-ink text-paper shadow-[0_18px_40px_-18px_rgb(20_33_58/0.55)]" : "w-full max-w-[1480px] text-paper"
        }`}
      >
        <motion.div layout="position" transition={SPRING} className={`flex items-center gap-2 ${island ? "py-1.5 pr-1.5 pl-4" : "justify-between px-[clamp(4px,2.4vw,36px)] py-2"}`}>
          <motion.a layout="position" href="#top" aria-label="Heir Estates, back to top" className="flex items-center gap-3 py-1">
            {island ? <Mark className="h-9" /> : <Logo />}
          </motion.a>

          {/* where you are on the page, with that project's colour */}
          <AnimatePresence mode="popLayout" initial={false}>
            {island && (
              <motion.span
                key={section}
                layout="position"
                className="font-inscription hidden items-center gap-2 border-l border-paper/20 pr-2 pl-4 text-[0.68rem] tracking-[0.24em] whitespace-nowrap text-champagne uppercase md:flex"
                initial={{ opacity: 0, filter: "blur(4px)" }}
                animate={{ opacity: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, filter: "blur(4px)" }}
                transition={{ duration: 0.3 }}
              >
                <span className="size-1.5 rounded-full ring-1 ring-paper/70" style={{ background: current?.accent ?? "var(--color-gold)" }} />
                {current?.name ?? "The collection"}
              </motion.span>
            )}
          </AnimatePresence>

          <motion.div layout="position" className="flex items-center gap-1">
            {/* every project is chosen from the collection's index, the one place that lists them all */}
            <a href="#collection" className={`${link} hover:bg-paper/10`}>
              Projects
            </a>
            <a href="#portfolio" className={`${link} hidden md:block hover:bg-paper/10`}>
              Portfolio
            </a>
            <a href="#agents" className={`${link} hidden lg:block hover:bg-paper/10`}>
              Agents
            </a>
            <a href="#enquiry" className={`${link} bg-gold text-ink hover:bg-champagne`}>
              Enquire
            </a>
          </motion.div>
        </motion.div>
      </motion.nav>
    </motion.header>
  );
}
