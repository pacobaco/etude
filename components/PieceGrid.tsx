"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { PieceMeta } from "@/lib/pieces";
import { getMastered } from "@/lib/progress";

export function PieceGrid({ pieces }: { pieces: PieceMeta[] }) {
  const [done, setDone] = useState<Record<string, number>>({});
  useEffect(() => {
    const load = () => setDone(Object.fromEntries(pieces.map((p) => [p.slug, getMastered(p.slug).length])));
    load();
    window.addEventListener("etude-progress", load);
    return () => window.removeEventListener("etude-progress", load);
  }, [pieces]);

  return (
    <ul className="pieces">
      {pieces.map((p) => {
        const n = done[p.slug] ?? 0;
        return (
          <li key={p.slug}>
            <Link href={`/piece/${p.slug}`}>
              <span className={`inst ${p.instrument}`}>{p.instrument === "piano" ? "Piano" : "Guitar"}</span>
              <strong>{p.title}</strong>
              <em>
                {p.composer}
                {p.opus ? ` · ${p.opus}` : ""}
              </em>
              <small>{p.blurb}</small>
              <span className="meta-row">
                <span>{p.level}</span>
                <span>
                  {p.bars} bars · {p.segments} segments
                </span>
              </span>
              <span className="bar" aria-label={`${n} of ${p.segments} segments mastered`}>
                <i style={{ width: `${(100 * n) / p.segments}%` }} />
              </span>
              <span className="count">{n ? `${n}/${p.segments} mastered` : "Not started"}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
