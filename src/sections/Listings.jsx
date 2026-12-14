import { useEffect, useState } from "react";

const GUTTER = "px-[clamp(16px,4vw,64px)]";

// The team's featured listings, then the newest, live from /api/listings (src/listings/serve.js), each card the
// picture Mons designed for it once approved, or its first photo. Nothing shows until there's
// something to show, so the page never waits on it or shows an empty shelf.
export default function Listings() {
  const [list, setList] = useState([]);
  useEffect(() => {
    fetch("/api/listings")
      .then((r) => (r.ok ? r.json() : []))
      .then((l) => Array.isArray(l) && setList(l))
      .catch(() => {});
  }, []);
  if (!list.length) return null;
  return (
    <section id="listings" aria-labelledby="listings-title" className="bg-paper py-[clamp(64px,11vh,128px)]">
      <div className={`mx-auto flex max-w-[1480px] flex-wrap items-end justify-between gap-4 ${GUTTER}`}>
        <div>
          <p className="font-inscription text-[0.78rem] tracking-[0.3em] text-gold-ink uppercase">On the market</p>
          <h2 id="listings-title" className="font-display mt-3 text-[clamp(2.2rem,5vw,4rem)] leading-[0.95] tracking-[-0.02em] text-ink">
            {list[0].featured ? "Featured listings" : "Latest listings"}
          </h2>
        </div>
        <a href="/listings" className="text-ink underline-offset-4 hover:underline">
          See every listing
        </a>
      </div>
      <ul className={`mx-auto mt-8 flex max-w-[1480px] snap-x snap-mandatory scroll-px-[clamp(16px,4vw,64px)] gap-6 overflow-x-auto pb-4 ${GUTTER}`}>
        {list.map((l) => (
          <li key={l.href} className="w-[min(80vw,340px)] shrink-0 snap-start">
            <a href={l.href} className="group block">
              <div className="aspect-[4/3] overflow-hidden rounded-md bg-stone">
                {l.image && (
                  <img src={l.image} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]" />
                )}
              </div>
              <div className="mt-3 flex items-start justify-between gap-3">
                <h3 className="font-display text-[1.3rem] leading-tight text-ink">{l.title}</h3>
                {l.status === "reserved" ? (
                  <span className="font-inscription rounded-full bg-burgundy px-2.5 py-0.5 text-[0.7rem] tracking-[0.14em] text-paper uppercase">Reserved</span>
                ) : (
                  l.featured && <span className="shrink-0 rounded-full bg-gold px-2.5 py-0.5 font-inscription text-[0.7rem] tracking-[0.14em] text-ink uppercase">Featured</span>
                )}
              </div>
              {l.location && <p className="mt-1 text-[0.9rem]">{l.location}</p>}
              <p className="mt-2 font-medium text-ink tabular-nums">{l.price}</p>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
