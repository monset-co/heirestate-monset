import { useMemo, useRef } from "react";
import { useInView } from "motion/react";
import FinEdge from "@/components/FinEdge";
import { sprigs } from "@/lib/branch";
import { ridge } from "@/lib/topo";

// The top edge of a dark section, in its project's hand: Alto Ranudo's fins, North Grove's
// ridgeline of hills with its first two contours drawing in above it, or BE Uptown Park's young
// trees. Its parent must be
// positioned. Without a motif there is no edge.
export default function Edge({ motif }) {
  if (motif === "fins") return <FinEdge />;
  if (motif === "contours") return <RidgeEdge />;
  if (motif === "branches") return <SprigEdge />;
  return null;
}

// BE Uptown Park's: a row of young trees standing on the section, growing in trunk first
function SprigEdge() {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -8% 0px" });
  const segs = useMemo(() => sprigs(4), []);
  return (
    <svg
      ref={ref}
      viewBox="0 0 1000 60"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
      className="pointer-events-none absolute bottom-[calc(100%-1px)] left-0 h-[clamp(36px,6vw,90px)] w-full"
    >
      {segs.map((s, i) => (
        <path
          key={i}
          d={s.d}
          pathLength="1"
          fill="none"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          strokeWidth={s.w * 0.6}
          className="draw stroke-navy-deep/45"
          style={{ strokeDashoffset: inView ? 0 : 1, transitionDuration: "900ms", transitionDelay: `${200 + s.depth * 220}ms` }}
        />
      ))}
      <rect y="59" width="1000" height="1" className="fill-navy-deep" />
    </svg>
  );
}

function RidgeEdge() {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -8% 0px" });
  const { fill, contours } = useMemo(() => ridge(5), []);
  return (
    <svg
      ref={ref}
      viewBox="0 0 1000 60"
      preserveAspectRatio="none"
      aria-hidden="true"
      className="pointer-events-none absolute bottom-[calc(100%-1px)] left-0 h-[clamp(36px,6vw,90px)] w-full"
    >
      {contours.map((d, i) => (
        <path
          key={i}
          d={d}
          pathLength="1"
          fill="none"
          vectorEffect="non-scaling-stroke"
          className="draw stroke-navy-deep/35"
          strokeWidth="1"
          style={{ strokeDashoffset: inView ? 0 : 1, transitionDelay: `${300 + i * 250}ms` }}
        />
      ))}
      <path d={fill} className="fill-navy-deep" />
    </svg>
  );
}
