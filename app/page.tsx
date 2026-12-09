import { PieceGrid } from "@/components/PieceGrid";
import { pieces } from "@/lib/pieces";

export default function HomePage() {
  const piano = pieces.filter((p) => p.instrument === "piano");
  const guitar = pieces.filter((p) => p.instrument === "guitar");
  return (
    <main className="home">
      <header className="hero">
        <div className="keys" aria-hidden />
        <p className="kicker">A practice room for one</p>
        <h1>Etude</h1>
        <p className="lede">
          Learn a piece the way teachers do: a few bars at a time. Loop a segment, slow it down, practise hands
          separately, let the tempo creep up each pass, and watch your mastered bars add up.
        </p>
        <ul className="features">
          <li>Loop &amp; slow down</li>
          <li>Hands separately</li>
          <li>Metronome &amp; count-in</li>
          <li>Speed up each loop</li>
          <li>MIDI play-along</li>
        </ul>
      </header>

      <section className="shelf">
        <h2>Piano</h2>
        <PieceGrid pieces={piano} />
      </section>
      <section className="shelf">
        <h2>Classical guitar</h2>
        <PieceGrid pieces={guitar} />
      </section>

      <section className="about">
        <h2>Where the music comes from</h2>
        <p>
          Every score comes from the <a href="https://www.mutopiaproject.org">Mutopia Project</a>, where volunteers
          typeset public-domain music in LilyPond. Etude converts each piece&apos;s Mutopia MIDI file into notation and
          practice segments; no notes are added or changed. Each piece page credits its typesetter, edition and license.
          Notation is engraved in your browser by OpenSheetMusicDisplay; sound is Tone.js with the Salamander Grand
          Piano samples (Alexander Holm, CC BY 3.0) and a plucked-string synth for guitar.
        </p>
        <p className="small">Progress is saved in this browser only. No account, no tracking of what you play.</p>
      </section>
    </main>
  );
}
