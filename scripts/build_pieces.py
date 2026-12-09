"""Convert Mutopia Project MIDI files into Etude practice data.

For each piece: quantize the Mutopia MIDI with music21, split it into short
segments of N bars, write one MusicXML file per segment (rendered by
OpenSheetMusicDisplay) and a JSON note list per segment (played by Tone.js).
No notes are invented: everything comes from the Mutopia MIDI, which LilyPond
generated from the typesetter's source.

Usage: python scripts/build_pieces.py <dir-with-mid-files> public/pieces
"""
import copy, json, os, sys
import music21 as m

SRC, OUT = sys.argv[1], sys.argv[2]

PIECES = [
    dict(slug="minuet-in-g", file="anna-magdalena-04.mid", instrument="piano",
         title="Minuet in G", composer="Attributed to J. S. Bach (likely Christian Petzold)",
         opus="BWV Anh. 114", year="1725", level="Beginner", bars=4,
         hands=["Right hand", "Left hand"], order=[0, 1], tempo=120,
         mutopiaId=75, license="Public Domain", typesetter="Allen Garvin",
         edition="Bach-Gesellschaft",
         blurb="The first piece in countless piano books: a singing right hand over a simple walking bass."),
    dict(slug="prelude-in-c", file="wtk1-prelude1.mid", instrument="piano",
         title="Prelude in C major", composer="J. S. Bach", opus="BWV 846 (Well-Tempered Clavier I)",
         year="1722", level="Intermediate", bars=2, hands=["Right hand", "Left hand"], order=[1, 0],
         tempo=66, mutopiaId=5, license="Public Domain", typesetter="Tobias Erbsland",
         edition="Not stated",
         blurb="One broken-chord pattern per bar. Learn the harmony and the hands follow."),
    dict(slug="gymnopedie-1", file="gymnopedie_1.mid", instrument="piano",
         title="Gymnopédie No. 1", composer="Erik Satie", opus="", year="1888",
         level="Beginner+", bars=4, hands=["Right hand", "Left hand"], order=[0, 1],
         tempo=66, mutopiaId=37, license="Public Domain", typesetter="Evin Robertson",
         edition="Dover Edition",
         blurb="Slow and spacious. Practise the left-hand leaps until they float."),
    dict(slug="fur-elise", file="fur_Elise_WoO59.mid", instrument="piano",
         title="Für Elise (opening section)", composer="Ludwig van Beethoven", opus="WoO 59",
         year="1810", level="Intermediate", bars=4, hands=["Right hand", "Left hand"], order=[0, 1],
         tempo=72, mutopiaId=931, license="Public Domain", typesetter="Stelios Samelis",
         edition="Breitkopf & Härtel, 1888", pickup=0.5, lastBar=23,
         blurb="The famous A section and its answer, bars 1–22 of the Mutopia edition."),
    dict(slug="carcassi-etude-1", file="carcassi-op60-01.mid", instrument="guitar",
         title="Étude No. 1 in C", composer="Matteo Carcassi", opus="Op. 60 No. 1", year="1852",
         level="Intermediate", bars=2, hands=None, order=[0], tempo=120,
         mutopiaId=13, license="Public Domain", typesetter="Jeff Covey", edition="Not stated",
         blurb="Scales across the fingerboard. Start slow, keep it even, then let the speed ramp up."),
    dict(slug="carcassi-etude-3", file="carcassi-op60-03.mid", instrument="guitar",
         title="Étude No. 3 in A", composer="Matteo Carcassi", opus="Op. 60 No. 3", year="1852",
         level="Intermediate", bars=2, hands=None, order=[0], tempo=60,
         mutopiaId=14, license="Public Domain", typesetter="Jeff Covey",
         edition="Mayence, B. Schott's Söhne",
         blurb="Triplet arpeggios with the melody in the bass: a right-hand workout."),
]

SHARP = {1: "C#", 3: "D#", 6: "F#", 8: "G#", 10: "A#"}
FLAT = {1: "D-", 3: "E-", 6: "G-", 8: "A-", 10: "B-"}


def respell(part):
    """MIDI has no enharmonic spelling. Re-spell black-key notes from the key
    signature, leading-note/chromatic semitone steps, and common defaults."""
    ks = part.flatten().getElementsByClass("KeySignature")
    k = ks[0] if ks else m.key.KeySignature(0)
    sharps = k.sharps
    mode = getattr(k, "mode", "major")
    tonic_pc = k.asKey(mode if mode in ("major", "minor") else "major").tonic.pitchClass
    scale = {pt.pitchClass: pt.name for pt in k.asKey("major").getScale().getPitches("C4", "B4")}
    events = []  # (offset, pitch)
    for n in part.flatten().notes:
        for pt in (n.pitches if n.isChord else [n.pitch]):
            events.append((float(n.offset), pt))
    events.sort(key=lambda e: (e[0], e[1].midi))
    for i, (off, pt) in enumerate(events):
        pc = pt.pitchClass
        if pc in scale:
            name = scale[pc]
        elif pc in SHARP:
            if mode == "minor" and pc == (tonic_pc + 11) % 12:
                name = SHARP[pc]
            else:
                nxt = next((e[1] for e in events[i + 1:] if e[0] > off + 1e-6), None)
                step = (nxt.midi - pt.midi) if nxt is not None else 0
                if step == 1:
                    up = True  # leading note: D# -> E
                elif step == -1:
                    up = False  # chromatic descent: Eb -> D
                elif sharps > 0:
                    up = True
                elif sharps < 0:
                    up = False
                else:
                    up = pc in (1, 6, 8)  # C#, F#, G# but Bb, Eb in C / A minor
                name = SHARP[pc] if up else FLAT[pc]
        else:
            continue
        if pt.name != name:
            octave = pt.octave
            midi = pt.midi
            pt.name = name
            pt.octave = octave
            if pt.midi != midi:
                pt.octave = octave + (1 if pt.midi < midi else -1)


def shift_midi(path, quarters):
    """Delay every track by `quarters` so a pickup lands at the end of bar 1."""
    mf = m.midi.MidiFile(); mf.open(path); mf.read(); mf.close()
    ticks = int(mf.ticksPerQuarterNote * quarters)
    for tr in mf.tracks:
        # Push the first note (and everything after it) later; leave the
        # time/key signature meta events at tick 0.
        for i, e in enumerate(tr.events):
            if not isinstance(e, m.midi.DeltaTime) and e.type == m.midi.ChannelVoiceMessages.NOTE_ON:
                tr.events[i - 1].time += ticks
                break
    return m.midi.translate.midiFileToStream(mf)


def first_measure_offset(score):
    return score.parts[0].getElementsByClass("Measure")[0].offset


def main():
    os.makedirs(OUT, exist_ok=True)
    index = []
    for cfg in PIECES:
        path = os.path.join(SRC, cfg["file"])
        pickup = cfg.get("pickup")
        if pickup:
            ts0 = m.converter.parse(path).parts[0].flatten().getElementsByClass("TimeSignature")[0]
            pad = ts0.barDuration.quarterLength - pickup
            score = shift_midi(path, pad)
        else:
            score = m.converter.parse(path)
            pad = 0.0
        parts = [score.parts[i] for i in cfg["order"]]
        for p in parts:
            respell(p)
            for pt in p.recurse().pitches:
                if pt.accidental is not None:
                    pt.accidental.displayStatus = None
            p.makeAccidentals(overrideStatus=True, cautionaryNotImmediateRepeat=False, inPlace=True)
        ts = parts[0].flatten().getElementsByClass("TimeSignature")[0]
        bar_q = float(ts.barDuration.quarterLength)
        measures = parts[0].getElementsByClass("Measure")
        n_bars = len(measures)
        last = min(n_bars, cfg.get("lastBar", n_bars))

        # Notes per hand, absolute offsets in quarters, ties merged.
        hand_notes = []
        for hi, p in enumerate(parts):
            flat = p.stripTies().flatten()
            evs = []
            for n in flat.notes:
                pitches = [n.pitch] if n.isNote else list(n.pitches)
                for pt in pitches:
                    evs.append(dict(t=float(n.offset), d=float(n.quarterLength), m=int(pt.midi), h=hi,
                                    v=round((n.volume.velocity or 80) / 127, 2)))
            hand_notes.append(evs)

        slug = cfg["slug"]
        os.makedirs(os.path.join(OUT, slug), exist_ok=True)
        segs = []
        bars = cfg["bars"]
        # First segment (with pickup) is counted from bar 1 (which holds the pickup).
        b = 1
        while b <= last:
            e = min(b + bars - 1, last)
            if last - e > 0 and last - e < max(2, bars // 2) and bars > 2:
                e = last  # don't leave a tiny tail
            sub = m.stream.Score()
            for pi, p in enumerate(parts):
                sp = p.measures(b, e)
                sp.partName = ""
                sp.partAbbreviation = ""
                inst = sp.getInstrument(returnDefault=False)
                if inst is not None:
                    inst.partName = ""; inst.instrumentName = ""; inst.partAbbreviation = ""
                if cfg["instrument"] == "guitar":
                    for c in sp.recurse().getElementsByClass("Clef"):
                        sp.remove(c, recurse=True)
                    sp.getElementsByClass("Measure")[0].insert(0, m.clef.Treble8vbClef())
                sub.insert(0, sp)
            if cfg["instrument"] == "piano" and len(parts) == 2:
                sub.insert(0, m.layout.StaffGroup(sub.parts, symbol="brace", barTogether=True))
            # Pickup: trim the padding rest out of bar 1 so it renders as an anacrusis.
            start_q = (b - 1) * bar_q
            end_q = e * bar_q
            play_from = start_q
            if pad and b == 1:
                play_from = pad
                for sp in sub.parts:
                    m1 = sp.getElementsByClass("Measure")[0]
                    for el in list(m1.recurse().notesAndRests):
                        if el.isRest and el.offset < pad - 1e-6 and el.activeSite is not None:
                            el.activeSite.remove(el)
                    for container in [m1] + list(m1.voices):
                        for el in list(container.notesAndRests):
                            container.coreSetElementOffset(el, el.offset - pad)
                        container.coreElementsChanged()
                    m1.paddingLeft = pad
            if pad:
                for sp in sub.parts:
                    for meas in sp.getElementsByClass("Measure"):
                        meas.number = meas.number - 1
            sub.metadata = m.metadata.Metadata()
            sub.metadata.title = ""
            fname = f"seg-{len(segs)+1:02d}.musicxml"
            xml_path = os.path.join(OUT, slug, fname)
            sub.write("musicxml", fp=xml_path)
            if pad and b == 1:
                x = open(xml_path).read().replace('<measure implicit="no" number="0">', '<measure implicit="yes" number="0">')
                open(xml_path, "w").write(x)
            notes = []
            for evs in hand_notes:
                for n in evs:
                    if play_from - 1e-6 <= n["t"] < end_q - 1e-6:
                        d = min(n["d"], end_q - n["t"])
                        notes.append(dict(t=round(n["t"] - play_from, 4), d=round(d, 4), m=n["m"], h=n["h"], v=n["v"]))
            notes.sort(key=lambda x: (x["t"], x["m"]))
            bar_from = 0 if (pad and b == 1) else b
            segs.append(dict(n=len(segs) + 1, from_=b if not pad else b - 1 if b > 1 else 0,
                             to=e - (1 if pad else 0), xml=fname, barOffset=pad if (pad and b == 1) else 0, length=round(end_q - play_from, 4),
                             notes=notes))
            b = e + 1
        for s in segs:
            s["from"] = s.pop("from_")
        meta = {k: v for k, v in cfg.items() if k not in ("file", "order", "pickup", "lastBar", "bars")}
        meta.update(
            timeSig=ts.ratioString, beatsPerBar=ts.numerator, beatUnit=ts.denominator,
            barQuarters=bar_q, segments=len(segs),
            bars=last - (1 if pad else 0),
            source=f"https://www.mutopiaproject.org/cgibin/piece-info.cgi?id={cfg['mutopiaId']}",
            midiFile=f"https://www.mutopiaproject.org/ftp/{cfg['file']}",
        )
        json.dump(dict(meta=meta, segments=segs), open(os.path.join(OUT, slug, "piece.json"), "w"))
        index.append(meta)
        print(slug, "bars", meta["bars"], "segments", len(segs), "notes", sum(len(s["notes"]) for s in segs))
    json.dump(index, open(os.path.join(OUT, "index.json"), "w"), indent=1, ensure_ascii=False)


main()
