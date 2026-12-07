import { useLayoutEffect, useMemo, useRef } from "react";
import { animate, createDrawable } from "animejs";
import { useInView } from "motion/react";
import { tree } from "@/lib/branch";

// BE Uptown Park's tree, faint behind a section: when the section comes into view it grows, the
// trunk first and then each fork in turn out to the twigs. Its parent must be positioned; it sits
// behind everything and takes no pointer. `trees` places them: [x, height, lean] in a 1000 x 600 box.
export default function Branches({ seed = 1, trees = [[500, 190, 0]], className = "stroke-ink/15", delay = 0 }) {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, amount: 0.1 });
  const segs = useMemo(() => trees.flatMap(([x, height, lean], i) => tree(seed + i * 31, { x, height, lean })), [seed, trees]);

  // before the first paint in view, so the whole tree never flashes up ahead of its growth
  useLayoutEffect(() => {
    if (!inView || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // each level of forks starts as the one below it is half drawn, so the growth runs up the wood
    const a = animate(createDrawable(ref.current.querySelectorAll("path")), {
      draw: ["0 0", "0 1"],
      duration: (el) => 520 + Number(el.dataset.depth) * 40,
      delay: (el) => delay + Number(el.dataset.depth) * 260,
      ease: "out(3)",
    });
    return () => a.revert();
  }, [inView, delay]);

  return (
    <svg
      ref={ref}
      viewBox="0 0 1000 600"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 size-full ${inView ? "" : "invisible"} ${className}`}
    >
      {segs.map((s, i) => (
        <path key={i} d={s.d} data-depth={s.depth} fill="none" strokeLinecap="round" vectorEffect="non-scaling-stroke" strokeWidth={s.w} />
      ))}
    </svg>
  );
}
