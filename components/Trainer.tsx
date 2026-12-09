"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import type { PieceData, PieceMeta, Segment } from "@/lib/pieces";
import { getEngine } from "@/lib/audio";
import { getMastered, resetPiece, setMastered } from "@/lib/progress";
import { DEFAULT_MIC_SETTINGS, freqToMidi, midiName as noteName, type MicSettings } from "@/lib/mic";
import { startMic, type MicHandle } from "@/lib/micInput";

type Hands = "both" | "right" | "left";
type Step = { q: number };
type InputMode = "midi" | "mic";
type MicState = "off" | "starting" | "on" | "denied" | "unsupported";

function loadMicSettings(): MicSettings {
  try {
    const raw = window.localStorage.getItem("etude-mic");
    if (raw) return { ...DEFAULT_MIC_SETTINGS, ...JSON.parse(raw) };
  } catch {}
  return DEFAULT_MIC_SETTINGS;
}

const EPS = 1e-4;

function barLabel(seg: Segment) {
  if (seg.from === 0) return seg.to === 0 ? "Pickup" : `Pickup – bar ${seg.to}`;
  return seg.from === seg.to ? `Bar ${seg.from}` : `Bars ${seg.from}–${seg.to}`;
}

export function Trainer({ meta }: { meta: PieceMeta }) {
  const [data, setData] = useState<PieceData | null>(null);
  const [segIdx, setSegIdx] = useState(0);
  const [tempoPct, setTempoPct] = useState(70);
  const [loop, setLoop] = useState(true);
  const [hands, setHands] = useState<Hands>("both");
  const [otherSoft, setOtherSoft] = useState(false);
  const [metronome, setMetronome] = useState(true);
  const [countIn, setCountIn] = useState(true);
  const [progressive, setProgressive] = useState(false);
  const [progStep, setProgStep] = useState(5);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loops, setLoops] = useState(0);
  const [livePct, setLivePct] = useState<number | null>(null);
  const [mastered, setMasteredState] = useState<number[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [scoreReady, setScoreReady] = useState(false);
  const [scoreError, setScoreError] = useState<string | null>(null);

  // Play-along (Web MIDI)
  const [midiState, setMidiState] = useState<"off" | "unsupported" | "denied" | "no-input" | "on">("off");
  const [midiName, setMidiName] = useState("");
  const [follow, setFollow] = useState(false);
  const [followStats, setFollowStats] = useState({ hit: 0, total: 0, wrong: 0, done: false });
  const [lastWrong, setLastWrong] = useState(false);

  // Play-along (microphone)
  const [inputMode, setInputMode] = useState<InputMode>("midi");
  const [micState, setMicState] = useState<MicState>("off");
  const [micSettings, setMicSettings] = useState<MicSettings>(() =>
    // only rendered once the student picks "Microphone", so no hydration mismatch
    typeof window === "undefined" ? DEFAULT_MIC_SETTINGS : loadMicSettings(),
  );
  const [micLevel, setMicLevel] = useState(-100);
  const [micHeard, setMicHeard] = useState<string>("");
  const [calibrating, setCalibrating] = useState(false);
  const micRef = useRef<MicHandle | null>(null);
  const calRef = useRef<number[] | null>(null);
  const uiTick = useRef(0);

  const scoreRef = useRef<HTMLDivElement>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const stepsRef = useRef<Step[]>([]);
  const cursorIdx = useRef(0);
  const runId = useRef(0);
  const followRef = useRef({ idx: 0, pressed: new Set<number>(), hit: 0, wrong: 0 });

  const isPiano = meta.instrument === "piano" && !!meta.hands;
  const seg = data?.segments[segIdx];

  useEffect(() => {
    let cancelled = false;
    fetch(`/pieces/${meta.slug}/piece.json`)
      .then((r) => r.json())
      .then((d: PieceData) => {
        if (!cancelled) setData(d);
      });
    const onProg = () => setMasteredState(getMastered(meta.slug));
    onProg();
    window.addEventListener("etude-progress", onProg);
    return () => {
      cancelled = true;
      window.removeEventListener("etude-progress", onProg);
    };
  }, [meta.slug]);

  // ---- Score rendering -------------------------------------------------
  useEffect(() => {
    if (!seg || !scoreRef.current) return;
    let cancelled = false;
    setScoreReady(false);
    setScoreError(null);
    (async () => {
      try {
        const { OpenSheetMusicDisplay } = await import("opensheetmusicdisplay");
        if (!osmdRef.current) {
          osmdRef.current = new OpenSheetMusicDisplay(scoreRef.current!, {
            autoResize: true,
            backend: "svg",
            drawTitle: false,
            drawSubtitle: false,
            drawComposer: false,
            drawPartNames: false,
            drawPartAbbreviations: false,
            drawCredits: false,
            drawMeasureNumbers: true,
            measureNumberInterval: 1,
            followCursor: false,
            cursorsOptions: [{ type: 0, color: "#c8742f", alpha: 0.55, follow: false }],
          });
        }
        const osmd = osmdRef.current;
        const xml = await fetch(`/pieces/${meta.slug}/${seg.xml}`).then((r) => r.text());
        if (cancelled) return;
        await osmd.load(xml);
        if (cancelled) return;
        osmd.zoom = window.innerWidth < 640 ? 0.62 : 0.9;
        osmd.render();
        osmd.cursor.show();
        osmd.cursor.reset();
        // Walk the cursor once to learn where each step sits in time (quarters).
        const steps: Step[] = [];
        const it = osmd.cursor.Iterator;
        let first: number | null = null;
        while (!it.EndReached) {
          const ts = it.currentTimeStamp.RealValue * 4;
          if (first === null) first = ts;
          steps.push({ q: ts - first });
          osmd.cursor.next();
        }
        osmd.cursor.reset();
        cursorIdx.current = 0;
        stepsRef.current = steps;
        setScoreReady(true);
      } catch (e) {
        if (!cancelled) setScoreError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [seg, meta.slug]);

  const moveCursorTo = useCallback((i: number) => {
    const osmd = osmdRef.current;
    if (!osmd) return;
    if (i < cursorIdx.current) {
      osmd.cursor.reset();
      cursorIdx.current = 0;
    }
    while (cursorIdx.current < i && !osmd.cursor.Iterator.EndReached) {
      osmd.cursor.next();
      cursorIdx.current++;
    }
  }, []);

  // ---- Playback ----------------------------------------------------------
  const audible = useCallback(
    (h: number) => {
      if (!isPiano || hands === "both") return 1;
      const mine = hands === "right" ? 0 : 1;
      if (h === mine) return 1;
      return otherSoft ? 0.25 : 0;
    },
    [hands, isPiano, otherSoft],
  );

  const stop = useCallback(async () => {
    runId.current++;
    const engine = getEngine();
    if (engine.T) {
      const tr = engine.T.getTransport();
      tr.stop();
      tr.cancel();
      engine.silence();
    }
    setPlaying(false);
    setLivePct(null);
    moveCursorTo(0);
  }, [moveCursorTo]);

  const markMastered = useCallback(
    (n: number, msg: string) => {
      setMasteredState(setMastered(meta.slug, n, true));
      setToast(msg);
      window.setTimeout(() => setToast(null), 3500);
    },
    [meta.slug],
  );

  const play = useCallback(async () => {
    if (!seg) return;
    setFollow(false);
    const engine = getEngine();
    setLoading(true);
    const T = await import("tone");
    await T.start();
    await engine.load();
    setLoading(false);
    const tr = T.getTransport();
    tr.stop();
    tr.cancel();
    tr.position = 0;
    const draw = T.getDraw();
    const id = ++runId.current;
    const steps = stepsRef.current;
    const beatQ = 4 / meta.beatUnit;
    const barQ = meta.barQuarters;

    const clicksFor = (base: number, spq: number, startQ: number, lengthQ: number) => {
      // beat grid relative to the bar: first beat at or after startQ
      let q = Math.ceil((startQ - EPS) / beatQ) * beatQ;
      for (; q < startQ + lengthQ - EPS; q += beatQ) {
        const accent = Math.abs(q % barQ) < EPS || Math.abs((q % barQ) - barQ) < EPS;
        const when = base + (q - startQ) * spq;
        tr.schedule((time) => engine.tick(accent, time), when);
      }
    };

    const scheduleLoop = (base: number, pct: number, n: number) => {
      if (id !== runId.current) return;
      const spq = 60 / (meta.tempo * (pct / 100));
      for (const ev of seg.notes) {
        const amp = audible(ev.h);
        if (amp <= 0) continue;
        tr.schedule((time) => engine.note(meta.instrument, ev.m, ev.d * spq * 0.98, time, ev.v * amp), base + ev.t * spq);
      }
      if (metronome) clicksFor(base, spq, seg.barOffset, seg.length);
      steps.forEach((s, i) => {
        tr.schedule((time) => draw.schedule(() => id === runId.current && moveCursorTo(i), time), base + s.q * spq);
      });
      tr.schedule((time) => draw.schedule(() => id === runId.current && setLivePct(pct), time), base);
      const end = base + seg.length * spq;
      tr.schedule((time) => {
        draw.schedule(() => {
          if (id !== runId.current) return;
          setLoops(n);
          if (progressive && pct >= 100) {
            markMastered(seg.n, `Segment ${seg.n} played at full tempo — marked mastered.`);
          }
        }, time);
      }, end - 0.02);
      if (loop) {
        const nextPct = progressive ? Math.min(100, pct + progStep) : pct;
        const done = progressive && pct >= 100;
        if (done) {
          tr.schedule(() => draw.schedule(() => id === runId.current && stop(), T.now()), end + 0.4);
        } else {
          tr.schedule(() => scheduleLoop(end, nextPct, n + 1), Math.max(base, end - 0.4));
        }
      } else {
        tr.schedule(() => draw.schedule(() => id === runId.current && stop(), T.now()), end + 0.4);
      }
    };

    let base = 0.05;
    const startPct = tempoPct;
    if (countIn) {
      const spq = 60 / (meta.tempo * (startPct / 100));
      // A pickup enters part-way through the count-in bar.
      const lead = seg.barOffset || barQ;
      for (let q = 0; q < lead - EPS; q += beatQ) {
        const accent = q < EPS;
        tr.schedule((time) => engine.tick(accent, time), base + q * spq);
      }
      base += lead * spq;
    }
    moveCursorTo(0);
    setLoops(0);
    setPlaying(true);
    scheduleLoop(base, startPct, 1);
    tr.start("+0.05");
  }, [seg, meta, tempoPct, metronome, countIn, loop, progressive, progStep, audible, moveCursorTo, markMastered, stop]);

  // stop when segment or piece changes / unmount
  useEffect(() => {
    return () => {
      runId.current++;
      const engine = getEngine();
      if (engine.T) {
        engine.T.getTransport().stop();
        engine.T.getTransport().cancel();
      }
    };
  }, [segIdx]);

  // ---- Play-along with Web MIDI ---------------------------------------------
  const groups = useMemo(() => {
    if (!seg) return [] as { t: number; pitches: number[] }[];
    const map = new Map<number, number[]>();
    for (const ev of seg.notes) {
      if (isPiano && hands !== "both" && ev.h !== (hands === "right" ? 0 : 1)) continue;
      const k = Math.round(ev.t * 1000) / 1000;
      map.set(k, [...(map.get(k) ?? []), ev.m]);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([t, pitches]) => ({ t, pitches }));
  }, [seg, hands, isPiano]);

  const resetFollow = useCallback(() => {
    followRef.current = { idx: 0, pressed: new Set(), hit: 0, wrong: 0 };
    setFollowStats({ hit: 0, total: groups.length, wrong: 0, done: false });
    moveCursorTo(0);
    const g = groups[0];
    if (g) {
      const target = stepsRef.current.findIndex((s) => s.q >= g.t - EPS);
      if (target > 0) moveCursorTo(target);
    }
  }, [groups, moveCursorTo]);

  const micTarget = useCallback(
    (i: number) => {
      const g = groups[i];
      if (!g) return [] as number[];
      return micSettings.mode === "melody" ? [Math.max(...g.pitches)] : g.pitches;
    },
    [groups, micSettings.mode],
  );

  /** Shared by MIDI and mic: some expected pitches were heard. */
  const followHit = useCallback(
    (pitches: number[]) => {
      const st = followRef.current;
      const g = groups[st.idx];
      if (!g) return;
      const need = inputMode === "mic" ? micTarget(st.idx) : g.pitches;
      pitches.forEach((p) => need.includes(p) && st.pressed.add(p));
      if (need.every((p) => st.pressed.has(p))) {
        st.hit++;
        st.idx++;
        st.pressed = new Set();
        const next = groups[st.idx];
        if (next) {
          const target = stepsRef.current.findIndex((s) => s.q >= next.t - EPS);
          if (target >= 0) moveCursorTo(target);
        }
        if (inputMode === "mic") micRef.current?.detector.setTarget(micTarget(st.idx));
      }
      const done = st.idx >= groups.length;
      setFollowStats({ hit: st.hit, total: groups.length, wrong: st.wrong, done });
      if (done && seg) {
        setFollow(false);
        if (st.wrong === 0) markMastered(seg.n, `Clean run! Segment ${seg.n} marked mastered.`);
      }
    },
    [groups, inputMode, micTarget, moveCursorTo, markMastered, seg],
  );

  const followWrong = useCallback(() => {
    const st = followRef.current;
    st.wrong++;
    setLastWrong(true);
    window.setTimeout(() => setLastWrong(false), 250);
    setFollowStats({ hit: st.hit, total: groups.length, wrong: st.wrong, done: false });
  }, [groups.length]);

  const onMidi = useCallback(
    (e: MIDIMessageEvent) => {
      const d = e.data;
      if (!d || d.length < 3) return;
      const cmd = d[0] & 0xf0;
      if (cmd !== 0x90 || d[2] === 0) return;
      const pitch = d[1];
      const engine = getEngine();
      if (engine.T) engine.note(meta.instrument, pitch, 0.6, engine.T.now(), Math.min(1, d[2] / 110));
      if (!follow || inputMode !== "midi") return;
      const g = groups[followRef.current.idx];
      if (!g) return;
      if (g.pitches.includes(pitch)) followHit([pitch]);
      else followWrong();
    },
    [follow, inputMode, groups, meta.instrument, followHit, followWrong],
  );

  // ---- Play-along with the microphone ------------------------------------------
  const followLive = useRef(false);
  useEffect(() => {
    followLive.current = follow;
  }, [follow]);
  const micCbRef = useRef({ followHit, followWrong });
  useEffect(() => {
    micCbRef.current = { followHit, followWrong };
  }, [followHit, followWrong]);

  const updateMic = useCallback((patch: Partial<MicSettings>) => {
    setMicSettings((cur) => {
      const next = { ...cur, ...patch };
      try {
        window.localStorage.setItem("etude-mic", JSON.stringify(next));
      } catch {}
      if (micRef.current) micRef.current.detector.settings = { ...next };
      return next;
    });
  }, []);

  const stopMic = useCallback(() => {
    micRef.current?.stop();
    micRef.current = null;
    setMicState("off");
    setMicLevel(-100);
    setMicHeard("");
  }, []);

  const connectMic = useCallback(async () => {
    setMicState("starting");
    try {
      const handle = await startMic(micSettings, (info, event) => {
        // calibration: collect clear YIN readings
        if (calRef.current && info.yin && info.yin.clarity > 0.85) calRef.current.push(info.yin.freq);
        if (++uiTick.current % 4 === 0) {
          setMicLevel(info.db);
          const a4 = micRef.current?.detector.settings.a4 ?? 440;
          if (info.yin && info.yin.clarity > 0.8) {
            const m = freqToMidi(info.yin.freq, a4);
            const c = Math.round((m - Math.round(m)) * 100);
            setMicHeard(`${noteName(m)} ${c >= 0 ? "+" : "−"}${Math.abs(c)}¢`);
          } else if (info.db < (micRef.current?.detector.settings.gateDb ?? -50)) setMicHeard("");
        }
        if (!event || !followLive.current) return;
        if (event.type === "match") micCbRef.current.followHit(event.pitches);
        else micCbRef.current.followWrong();
      });
      micRef.current = handle;
      setMicState("on");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setMicState(msg === "unsupported" ? "unsupported" : "denied");
    }
  }, [micSettings]);

  useEffect(() => () => micRef.current?.stop(), []);

  useEffect(() => {
    if (follow && inputMode === "mic") micRef.current?.detector.setTarget(micTarget(followRef.current.idx));
  }, [follow, inputMode, micTarget]);

  const calibrate = useCallback(() => {
    calRef.current = [];
    setCalibrating(true);
    window.setTimeout(() => {
      const vals = (calRef.current ?? []).sort((a, b) => a - b);
      calRef.current = null;
      setCalibrating(false);
      if (vals.length < 10) {
        setToast("Calibration heard nothing steady. Hold one note (an A is ideal) for two seconds.");
        window.setTimeout(() => setToast(null), 4000);
        return;
      }
      const f = vals[vals.length >> 1];
      const m = Math.round(freqToMidi(f, 440));
      const a4 = Math.round(10 * f * Math.pow(2, (69 - m) / 12)) / 10;
      if (a4 < 415 || a4 > 466) return;
      updateMic({ a4 });
      setToast(`Tuned to your instrument: A4 = ${a4} Hz (heard ${noteName(m)}).`);
      window.setTimeout(() => setToast(null), 4000);
    }, 2200);
  }, [updateMic]);

  const onMidiRef = useRef(onMidi);
  useEffect(() => {
    onMidiRef.current = onMidi;
  }, [onMidi]);

  const connectMidi = useCallback(async () => {
    if (!("requestMIDIAccess" in navigator)) {
      setMidiState("unsupported");
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess();
      const attach = () => {
        const inputs = [...access.inputs.values()];
        inputs.forEach((inp) => (inp.onmidimessage = (ev) => onMidiRef.current(ev)));
        setMidiState(inputs.length ? "on" : "no-input");
        setMidiName(inputs.map((i) => i.name).join(", "));
      };
      access.onstatechange = attach;
      attach();
      const T = await import("tone");
      await T.start();
      await getEngine().load();
    } catch {
      setMidiState("denied");
    }
  }, []);

  const startFollow = useCallback(async () => {
    await stop();
    resetFollow();
    if (inputMode === "mic") micRef.current?.detector.setTarget(micTarget(0));
    setFollow(true);
  }, [resetFollow, stop, inputMode, micTarget]);

  // ---- UI ---------------------------------------------------------------------
  const go = (i: number) => {
    if (!data) return;
    void stop();
    setFollow(false);
    setLoops(0);
    setSegIdx(Math.max(0, Math.min(data.segments.length - 1, i)));
  };

  const pctNow = livePct ?? tempoPct;
  const bpmNow = Math.round((meta.tempo * pctNow) / 100);
  const isMastered = seg ? mastered.includes(seg.n) : false;

  return (
    <section className="trainer">
      <div className="seg-strip" role="tablist" aria-label="Practice segments">
        {data?.segments.map((s, i) => (
          <button
            key={s.n}
            role="tab"
            aria-selected={i === segIdx}
            className={`seg-chip${i === segIdx ? " active" : ""}${mastered.includes(s.n) ? " done" : ""}`}
            onClick={() => go(i)}
            title={barLabel(s)}
          >
            {mastered.includes(s.n) ? "✓" : s.n}
          </button>
        ))}
      </div>

      <div className="stage">
        <div className="stage-head">
          <div>
            <p className="kicker">
              Segment {seg?.n ?? "–"} of {data?.segments.length ?? "–"}
            </p>
            <h2>{seg ? barLabel(seg) : "Loading…"}</h2>
          </div>
          <div className="stage-nav">
            <button onClick={() => go(segIdx - 1)} disabled={!data || segIdx === 0} aria-label="Previous segment">
              ← Prev
            </button>
            <button onClick={() => go(segIdx + 1)} disabled={!data || segIdx >= (data?.segments.length ?? 1) - 1} aria-label="Next segment">
              Next →
            </button>
          </div>
        </div>

        <div className={`score-card${lastWrong ? " wrong" : ""}`}>
          {!scoreReady && !scoreError && <p className="score-loading">Engraving…</p>}
          {scoreError && <p className="score-loading">Could not render this segment: {scoreError}</p>}
          <div ref={scoreRef} className="score" />
        </div>

        <div className="transport">
          {!playing ? (
            <button className="primary big" onClick={play} disabled={!scoreReady || loading}>
              {loading ? "Loading sounds…" : "▶ Play segment"}
            </button>
          ) : (
            <button className="primary big" onClick={stop}>
              ■ Stop
            </button>
          )}
          <div className="readout">
            <strong>{bpmNow}</strong> bpm <span>({pctNow}%)</span>
            {playing && loop && <span className="loops"> · loop {loops + 1}</span>}
          </div>
          <button
            className={`master${isMastered ? " on" : ""}`}
            onClick={() => seg && setMasteredState(setMastered(meta.slug, seg.n, !isMastered))}
            disabled={!seg}
          >
            {isMastered ? "✓ Mastered" : "Mark mastered"}
          </button>
        </div>
        {toast && <p className="toast">{toast}</p>}
      </div>

      <div className="controls">
        <label className="ctl wide">
          <span>Tempo · {tempoPct}% of {meta.tempo} bpm</span>
          <input
            type="range"
            min={25}
            max={120}
            step={5}
            value={tempoPct}
            disabled={playing}
            onChange={(e) => setTempoPct(Number(e.target.value))}
          />
        </label>

        <label className="ctl check">
          <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} disabled={playing} />
          <span>Loop segment</span>
        </label>
        <label className="ctl check">
          <input type="checkbox" checked={metronome} onChange={(e) => setMetronome(e.target.checked)} disabled={playing} />
          <span>Metronome</span>
        </label>
        <label className="ctl check">
          <input type="checkbox" checked={countIn} onChange={(e) => setCountIn(e.target.checked)} disabled={playing} />
          <span>Count-in bar</span>
        </label>
        <label className="ctl check">
          <input
            type="checkbox"
            checked={progressive}
            onChange={(e) => {
              setProgressive(e.target.checked);
              if (e.target.checked) setLoop(true);
            }}
            disabled={playing}
          />
          <span>Speed up each loop</span>
        </label>
        {progressive && (
          <label className="ctl">
            <span>Step</span>
            <select value={progStep} onChange={(e) => setProgStep(Number(e.target.value))} disabled={playing}>
              <option value={2}>+2%</option>
              <option value={5}>+5%</option>
              <option value={10}>+10%</option>
            </select>
          </label>
        )}

        {isPiano && (
          <div className="ctl hands" role="radiogroup" aria-label="Hands">
            <span>Hands</span>
            <div className="seg-toggle">
              {(["both", "right", "left"] as Hands[]).map((h) => (
                <button
                  key={h}
                  role="radio"
                  aria-checked={hands === h}
                  className={hands === h ? "on" : ""}
                  onClick={() => setHands(h)}
                  disabled={playing}
                >
                  {h === "both" ? "Both" : h === "right" ? "Right" : "Left"}
                </button>
              ))}
            </div>
            {hands !== "both" && (
              <label className="check small">
                <input type="checkbox" checked={otherSoft} onChange={(e) => setOtherSoft(e.target.checked)} disabled={playing} />
                <span>Hear the other hand softly</span>
              </label>
            )}
          </div>
        )}
      </div>

      <div className="playalong">
        <div className="playalong-intro">
          <h3>Play along</h3>
          <div className="seg-toggle input-toggle" role="radiogroup" aria-label="Play-along input">
            {(["midi", "mic"] as InputMode[]).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={inputMode === m}
                className={inputMode === m ? "on" : ""}
                onClick={() => {
                  setFollow(false);
                  setInputMode(m);
                }}
              >
                {m === "midi" ? "MIDI keyboard" : "Microphone"}
              </button>
            ))}
          </div>
          {inputMode === "midi" ? (
            <p>
              Plug in a MIDI keyboard (Chrome or Edge) and the cursor waits for you: play each note or chord of the segment
              {isPiano && hands !== "both" ? ` (${hands} hand only)` : ""} and it moves on. A clean run marks the segment
              mastered.
            </p>
          ) : (
            <p>
              Play your acoustic {meta.instrument} near the device&apos;s microphone. The cursor waits for each note or
              chord{isPiano && hands !== "both" ? ` (${hands} hand only)` : ""}; wrong notes flash red, and a clean run
              marks the segment mastered. Each note needs a fresh attack, so re-strike repeated notes.
            </p>
          )}
        </div>
        <div className="playalong-actions">
          {inputMode === "midi" ? (
            <>
              {midiState !== "on" ? (
                <button onClick={connectMidi}>Connect MIDI keyboard</button>
              ) : !follow ? (
                <button className="primary" onClick={startFollow} disabled={!scoreReady}>
                  Start play-along
                </button>
              ) : (
                <button onClick={() => setFollow(false)}>End play-along</button>
              )}
              <small>
                {midiState === "unsupported" && "This browser has no Web MIDI. Try Chrome or Edge on a computer."}
                {midiState === "denied" && "MIDI access was blocked."}
                {midiState === "no-input" && "No MIDI keyboard found yet. Plug one in."}
                {midiState === "on" && `Connected: ${midiName}`}
              </small>
            </>
          ) : (
            <>
              <div className="mic-row">
                {micState !== "on" ? (
                  <button onClick={connectMic} disabled={micState === "starting"}>
                    {micState === "starting" ? "Opening mic…" : "🎙 Turn on microphone"}
                  </button>
                ) : !follow ? (
                  <button className="primary" onClick={startFollow} disabled={!scoreReady}>
                    Start play-along
                  </button>
                ) : (
                  <button onClick={() => setFollow(false)}>End play-along</button>
                )}
                {micState === "on" && (
                  <button className="link" onClick={stopMic}>
                    Mic off
                  </button>
                )}
              </div>
              {micState === "on" && (
                <div className="mic-meter" aria-label="Input level">
                  <div className="meter">
                    <i
                      className={micLevel >= micSettings.gateDb ? "live" : ""}
                      style={{ width: `${Math.max(0, Math.min(100, ((micLevel + 80) / 80) * 100))}%` }}
                    />
                    <b style={{ left: `${((micSettings.gateDb + 80) / 80) * 100}%` }} title="Sensitivity threshold" />
                  </div>
                  <span className="heard">{micHeard || "…"}</span>
                </div>
              )}
              <small>
                {micState === "denied" && "Microphone access was blocked. Allow it in the browser's address bar."}
                {micState === "unsupported" && "This browser can't open the microphone."}
                {micState === "on" &&
                  (micSettings.mode === "chords"
                    ? "Chord checking is experimental: if it stalls on chords, switch to “Top note only”."
                    : "Checking only the top note of each chord.")}
              </small>
            </>
          )}
          {(follow || followStats.done) && (
            <p className="follow-stats">
              {followStats.hit}/{followStats.total} notes · {followStats.wrong} wrong
              {followStats.done && (followStats.wrong === 0 ? " · clean!" : " · try again")}
            </p>
          )}
        </div>
        {inputMode === "mic" && (
          <div className="mic-settings">
            <label className="ctl">
              <span>Check</span>
              <select value={micSettings.mode} onChange={(e) => updateMic({ mode: e.target.value as MicSettings["mode"] })}>
                <option value="chords">Every note of each chord</option>
                <option value="melody">Top note only</option>
              </select>
            </label>
            <label className="ctl">
              <span>Sensitivity · ignore below {micSettings.gateDb} dB</span>
              <input
                type="range"
                min={-75}
                max={-25}
                step={1}
                value={-100 - micSettings.gateDb}
                onChange={(e) => updateMic({ gateDb: -100 - Number(e.target.value) })}
                aria-label="Sensitivity"
              />
            </label>
            <label className="ctl">
              <span>Tuning tolerance · ±{micSettings.tolCents}¢</span>
              <input
                type="range"
                min={15}
                max={50}
                step={5}
                value={micSettings.tolCents}
                onChange={(e) => updateMic({ tolCents: Number(e.target.value) })}
              />
            </label>
            <label className="ctl">
              <span>A4 reference (Hz)</span>
              <span className="a4-row">
                <input
                  type="number"
                  min={415}
                  max={466}
                  step={0.5}
                  value={micSettings.a4}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (v >= 415 && v <= 466) updateMic({ a4: v });
                  }}
                />
                <button onClick={calibrate} disabled={micState !== "on" || calibrating}>
                  {calibrating ? "Listening…" : "Calibrate"}
                </button>
                {micSettings.a4 !== 440 && (
                  <button className="link" onClick={() => updateMic({ a4: 440 })}>
                    440
                  </button>
                )}
              </span>
              <small>Calibrate: hold one note (an A is ideal) for two seconds.</small>
            </label>
          </div>
        )}
      </div>

      <div className="progress-row">
        <span>
          Progress: {mastered.length}/{data?.segments.length ?? meta.segments} segments mastered
        </span>
        <div className="bar">
          <i style={{ width: `${(100 * mastered.length) / (data?.segments.length ?? meta.segments)}%` }} />
        </div>
        {mastered.length > 0 && (
          <button
            className="link"
            onClick={() => {
              if (window.confirm("Clear progress for this piece?")) resetPiece(meta.slug);
            }}
          >
            Reset
          </button>
        )}
      </div>
    </section>
  );
}
