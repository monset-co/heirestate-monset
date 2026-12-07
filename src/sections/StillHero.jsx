import { motion, useReducedMotion } from "motion/react";
import Branches from "@/components/Branches";

const EASE = [0.23, 1, 0.32, 1];
const EASE_IO = [0.77, 0, 0.175, 1];
const GUTTER = "px-[clamp(16px,4vw,64px)]";

// A project told by a still, not a film (BE Uptown Park): its tower rises into a tall window, its
// name stands beside it a word to a line, and the tree from its plan sheets grows behind them.
// t0 is when the title may start (later when the page grew out of a window).
export default function StillHero({ p, Title, t0, onBook }) {
  const reduce = useReducedMotion();
  return (
    <section className="relative isolate overflow-hidden">
      <Branches seed={5} trees={TREES} className="-z-10 stroke-ink/[0.13]" delay={(t0 + 0.4) * 1000} />
      <div className={`mx-auto grid min-h-svh max-w-[1440px] items-end gap-10 pt-24 pb-[clamp(32px,7vh,80px)] md:grid-cols-[minmax(0,1fr)_minmax(0,0.72fr)] md:gap-16 md:pt-28 ${GUTTER}`}>
        <motion.figure
          className="relative h-[56svh] overflow-hidden bg-stone md:order-2 md:h-[calc(100svh-9rem)]"
          initial={reduce ? { opacity: 0 } : { clipPath: "inset(100% 0% 0% 0%)" }}
          animate={reduce ? { opacity: 1 } : { clipPath: "inset(0% 0% 0% 0%)" }}
          transition={{ duration: 1.4, ease: EASE_IO, delay: t0 }}
        >
          <motion.img
            src={`${p.hero}.jpg`}
            alt={`${p.name}, the developer's render of its towers at dusk`}
            fetchPriority="high"
            className="size-full object-cover object-[50%_30%]"
            initial={reduce ? false : { transform: "scale(1.14)" }}
            animate={{ transform: "scale(1)" }}
            transition={{ duration: 2.2, ease: EASE, delay: t0 }}
          />
        </motion.figure>

        <div className="md:order-1 md:pb-4">
          <motion.p
            className="font-inscription text-[clamp(0.72rem,1vw,0.9rem)] tracking-[0.3em] text-gold-ink uppercase"
            initial={{ opacity: 0, filter: "blur(6px)" }}
            animate={{ opacity: 1, filter: "blur(0px)" }}
            transition={{ duration: 1, ease: EASE, delay: t0 + 0.2 }}
          >
            {p.kicker}
          </motion.p>
          <Title className="font-display mt-5 text-[clamp(3.4rem,9.5vw,9rem)] leading-[0.9] font-normal tracking-[-0.03em] text-ink">
            {p.name.split(" ").map((w, i) => (
              <span key={i} className="block overflow-hidden pb-[0.06em]">
                <motion.span
                  className="block"
                  initial={reduce ? false : { transform: "translateY(105%)" }}
                  animate={{ transform: "translateY(0%)" }}
                  transition={{ duration: 1.1, ease: EASE, delay: t0 + 0.35 + i * 0.09 }}
                >
                  {w}
                </motion.span>
              </span>
            ))}
          </Title>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1, delay: t0 + 0.8 }}>
            <p className="font-display mt-7 max-w-[30ch] text-[clamp(1.15rem,1.6vw,1.45rem)] leading-snug text-ink/75 italic">{p.tagline}</p>
            <div className="mt-9 flex flex-wrap items-center gap-x-8 gap-y-4">
              {p.agent && (
                <button
                  type="button"
                  onClick={onBook}
                  className="rounded-full bg-(--accent) px-7 py-4 text-[0.95rem] text-paper transition-[background-color,transform] duration-200 hover:bg-ink active:scale-[0.97] motion-reduce:transform-none"
                >
                  Book a viewing
                </button>
              )}
              <a href="#residences" className="group font-inscription flex items-center gap-3 text-[0.78rem] tracking-[0.3em] text-ink uppercase">
                The residences
                <svg viewBox="0 0 10 24" className="h-5 transition-transform duration-300 group-hover:translate-y-1" aria-hidden="true">
                  <path d="M5 0v22M1 18l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.2" />
                </svg>
              </a>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}

// one tree rooted under the title, a smaller one under the window's far side
const TREES = [
  [170, 125, -0.06],
  [940, 80, 0.1],
];
