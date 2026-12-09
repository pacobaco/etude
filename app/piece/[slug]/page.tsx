import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Trainer } from "@/components/Trainer";
import { getPiece, pieces } from "@/lib/pieces";

export function generateStaticParams() {
  return pieces.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = getPiece(slug);
  if (!p) return {};
  return {
    title: `${p.title} — ${p.composer} · Etude`,
    description: `Practise ${p.title} (${p.composer}) a few bars at a time: loop, slow down${
      p.hands ? ", hands separately" : ""
    }, metronome and progress tracking.`,
  };
}

export default async function PiecePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = getPiece(slug);
  if (!p) notFound();
  return (
    <main className="piece">
      <nav className="crumbs">
        <Link href="/">← All pieces</Link>
      </nav>
      <header className="piece-head">
        <p className="kicker">
          {p.instrument === "piano" ? "Piano" : "Classical guitar"} · {p.level} · {p.timeSig}
        </p>
        <h1>{p.title}</h1>
        <p className="composer">
          {p.composer}
          {p.opus ? ` · ${p.opus}` : ""}
          {p.year ? ` · ${p.year}` : ""}
        </p>
        <p className="lede">{p.blurb}</p>
      </header>
      <Trainer meta={p} />
      <aside className="credit">
        <h3>Source &amp; license</h3>
        <p>
          Score typeset by <strong>{p.typesetter}</strong> for the{" "}
          <a href={p.source} rel="noopener">
            Mutopia Project (piece #{p.mutopiaId})
          </a>
          . Edition: {p.edition}. License: <strong>{p.license}</strong>. Etude converted the Mutopia{" "}
          <a href={p.midiFile} rel="noopener">
            MIDI file
          </a>{" "}
          into notation and {p.segments} practice segments; automatic conversion can simplify some notation details
          (ornaments, voicing, stems), so check the Mutopia PDF for the engraved original.
        </p>
      </aside>
    </main>
  );
}
