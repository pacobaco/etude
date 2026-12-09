# Etude

A practice trainer for public-domain piano and classical-guitar pieces, by [Saga Dog Labs](https://sagadoglabs.com).
Live at **https://etude.sagadoglabs.com**. Sister site of [Cantus](https://cantus.sagadoglabs.com).

Pick a piece, and Etude splits it into short segments (2–4 bars). For each segment you can:

- see the notation (OpenSheetMusicDisplay) with a cursor that follows playback
- loop it, slow it down (25–120 %), add a metronome and a count-in bar
- practise hands separately (piano), optionally hearing the other hand softly
- let the tempo rise a few percent after every loop until full speed
- play along on a MIDI keyboard (Web MIDI, Chrome/Edge): the cursor waits for the right notes
- mark it mastered (saved in `localStorage`)

## Pieces and sources

All music comes from the [Mutopia Project](https://www.mutopiaproject.org). `scripts/build_pieces.py`
quantizes each piece's Mutopia MIDI with music21, re-spells accidentals (MIDI carries no spelling),
and writes per-segment MusicXML + note JSON into `public/pieces/`. No notes are invented.

| Piece | Mutopia | License | Typesetter |
| --- | --- | --- | --- |
| Minuet in G, BWV Anh. 114 (attr. J. S. Bach) | [#75](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=75) | Public Domain | Allen Garvin |
| Prelude in C, BWV 846 (J. S. Bach) | [#5](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=5) | Public Domain | Tobias Erbsland |
| Gymnopédie No. 1 (Satie) | [#37](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=37) | Public Domain | Evin Robertson |
| Für Elise, WoO 59 (Beethoven), bars 1–22 | [#931](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=931) | Public Domain | Stelios Samelis |
| Étude Op. 60 No. 1 (Carcassi), guitar | [#13](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=13) | Public Domain | Jeff Covey |
| Étude Op. 60 No. 3 (Carcassi), guitar | [#14](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=14) | Public Domain | Jeff Covey |

Piano sound: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm (CC BY 3.0),
via the Tone.js sample set, self-hosted in `public/samples/piano`. Guitar sound: Tone.js PluckSynth.

## Develop

```bash
npm install
npm run dev
# regenerate piece data (needs python + music21 and the Mutopia .mid files)
python scripts/build_pieces.py path/to/mid-files public/pieces
```
