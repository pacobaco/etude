/**
 * Microphone note checking for Etude, all in the browser, no model download.
 *
 * - Monophonic pitch: YIN (de Cheveigné & Kawahara 2002) on the latest ~43 ms.
 * - Polyphonic check: an 8192-point FFT (4096-sample Hann window, zero-padded) turned into a
 *   harmonic-sum "salience" per semitone (a light constant-Q / chroma style estimate).
 * - Onsets: relative spectral flux. Each onset opens a short window; the detector compares the
 *   *newly added* energy (current spectrum minus the spectrum just before the onset) with the
 *   notes the score expects, so ringing notes from the last chord don't count twice and a
 *   repeated note needs a fresh attack.
 *
 * The detector is score-informed: it does not transcribe blindly, it verifies the expected notes.
 * Pure TypeScript with no DOM use, so it can be tested offline in Node.
 */

export type MicSettings = {
  /** Input gate in dBFS: anything quieter is ignored. */
  gateDb: number;
  /** How far off pitch (in cents) still counts as the right note. */
  tolCents: number;
  /** Reference pitch for A4 in Hz. */
  a4: number;
  /** "chords" checks every expected note; "melody" checks only the top note of each chord. */
  mode: "chords" | "melody";
};

export const DEFAULT_MIC_SETTINGS: MicSettings = { gateDb: -50, tolCents: 40, a4: 440, mode: "chords" };

export type DetectorEvent =
  | { type: "match"; pitches: number[]; complete: boolean }
  | { type: "wrong"; heard: number | null };

export type FrameInfo = {
  db: number;
  /** YIN estimate (Hz) and its clarity 0..1, or null when nothing periodic. */
  yin: { freq: number; clarity: number } | null;
  onset: boolean;
};

export const WINDOW = 4096;
const NFFT = 8192;
const MIDI_LO = 28; // E1
const MIDI_HI = 100; // E7
const EVAL_FRAMES = 9; // frames examined after each onset (~180 ms at a 20 ms hop)

export function midiToFreq(m: number, a4 = 440) {
  return a4 * Math.pow(2, (m - 69) / 12);
}
export function freqToMidi(f: number, a4 = 440) {
  return 69 + 12 * Math.log2(f / a4);
}
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
export function midiName(m: number) {
  const r = Math.round(m);
  return `${NAMES[((r % 12) + 12) % 12]}${Math.floor(r / 12) - 1}`;
}

// ---- DSP helpers -------------------------------------------------------------

function fftInPlace(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** YIN pitch estimate on `buf`. Returns null if nothing periodic enough. */
export function yin(buf: Float32Array, sr: number, fmin = 50, fmax = 1400, threshold = 0.15) {
  const maxTau = Math.min(Math.floor(sr / fmin), Math.floor(buf.length / 2));
  const minTau = Math.max(2, Math.floor(sr / fmax));
  const W = buf.length - maxTau;
  const d = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let s = 0;
    for (let i = 0; i < W; i++) {
      const x = buf[i] - buf[i + tau];
      s += x * x;
    }
    d[tau] = s;
  }
  // cumulative mean normalized difference
  let run = 0;
  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  for (let tau = 1; tau <= maxTau; tau++) {
    run += d[tau];
    cmnd[tau] = run > 0 ? (d[tau] * tau) / run : 1;
  }
  let tau = -1;
  for (let t = minTau; t <= maxTau; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= maxTau && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    // fall back to the global minimum if it is reasonably clear
    let best = minTau;
    for (let t = minTau; t <= maxTau; t++) if (cmnd[t] < cmnd[best]) best = t;
    if (cmnd[best] > 0.35) return null;
    tau = best;
  }
  // parabolic interpolation
  let betterTau = tau;
  if (tau > 1 && tau < maxTau) {
    const s0 = cmnd[tau - 1], s1 = cmnd[tau], s2 = cmnd[tau + 1];
    const den = 2 * (2 * s1 - s2 - s0);
    if (den !== 0) betterTau = tau + (s2 - s0) / den;
  }
  return { freq: sr / betterTau, clarity: Math.max(0, 1 - cmnd[tau]) };
}

// ---- Detector ----------------------------------------------------------------

export class Detector {
  sr: number;
  settings: MicSettings;
  private win: Float32Array;
  private re = new Float32Array(NFFT);
  private im = new Float32Array(NFFT);
  private hist: Float32Array[] = []; // recent magnitude spectra, newest last
  private fluxHist: number[] = [];
  private lastOnsetFrame = -100;
  private frame = 0;
  private target: number[] = [];
  private prevTarget: number[] = [];
  private evalLeft = 0;
  private ref: Float32Array | null = null;
  private dmax: Float32Array | null = null;
  private matchedThisOnset = new Set<number>();
  private onsetDb = -100;
  private yinHits: Record<number, number> = {};
  private decided = false;
  private hits: Record<number, number> = {};
  private curPeak = 0;
  private curMag: Float32Array | null = null;
  /** Last evaluation details, for debugging. */
  lastEval: unknown = null;

  constructor(sr: number, settings: MicSettings = DEFAULT_MIC_SETTINGS) {
    this.sr = sr;
    this.settings = { ...settings };
    this.win = new Float32Array(WINDOW);
    for (let i = 0; i < WINDOW; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1));
  }

  /** Set the notes the score expects next (already filtered by hand / melody mode). */
  setTarget(pitches: number[]) {
    this.prevTarget = this.target;
    this.target = [...pitches];
    this.evalLeft = 0; // a new target always needs a fresh attack
    this.decided = true;
  }

  private spectrum(frame: Float32Array) {
    const re = this.re, im = this.im;
    re.fill(0);
    im.fill(0);
    const off = frame.length - WINDOW;
    for (let i = 0; i < WINDOW; i++) re[i] = frame[off + i] * this.win[i];
    fftInPlace(re, im);
    const mag = new Float32Array(NFFT / 2);
    for (let k = 0; k < NFFT / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    return mag;
  }

  /** Harmonic-sum salience of MIDI note `m` in spectrum `mag`. */
  salience(mag: Float32Array, m: number) {
    const { a4, tolCents } = this.settings;
    const df = this.sr / NFFT;
    const f0 = midiToFreq(m, a4);
    const ratio = Math.pow(2, tolCents / 1200) - 1;
    let s = 0;
    let fund = 0;
    for (let h = 1; h <= 8; h++) {
      const f = f0 * h * (1 + 0.0004 * h * h); // allow a little string inharmonicity
      if (f > 5500 || f > this.sr / 2 - 200) break;
      const c = f / df;
      const w = Math.max(1.2, c * ratio);
      // strongest *local peak* inside the window (a neighbour's skirt does not count)
      let mx = 0;
      const lo = Math.max(1, Math.floor(c - w)), hi = Math.min(mag.length - 2, Math.ceil(c + w));
      for (let k = lo; k <= hi; k++) if (mag[k] > mx && mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1]) mx = mag[k];
      if (h <= 2) fund = Math.max(fund, mx);
      s += mx / Math.pow(h, 0.7);
    }
    return { s, fund };
  }

  /**
   * Analyse the newest WINDOW (or more) samples. `frame` should hold the latest samples, newest last.
   * Call about every 20 ms.
   */
  push(frame: Float32Array): { info: FrameInfo; event: DetectorEvent | null } {
    this.frame++;
    let e = 0;
    const tail = frame.subarray(frame.length - 2048);
    for (let i = 0; i < tail.length; i++) e += tail[i] * tail[i];
    const rms = Math.sqrt(e / tail.length);
    const db = 20 * Math.log10(rms + 1e-9);
    const gated = db < this.settings.gateDb;
    const y = gated ? null : yin(tail, this.sr);

    const mag = this.spectrum(frame);
    const prev = this.hist.length >= 2 ? this.hist[this.hist.length - 2] : null; // ~40 ms back
    this.hist.push(mag);
    if (this.hist.length > 6) this.hist.shift();

    // relative spectral flux 60 Hz – 5 kHz
    let flux = 0;
    let onset = false;
    if (prev) {
      const df = this.sr / NFFT;
      const k0 = Math.floor(60 / df), k1 = Math.min(mag.length - 1, Math.floor(5000 / df));
      let pos = 0, tot = 0, ptot = 0;
      for (let k = k0; k <= k1; k++) {
        const dlt = mag[k] - prev[k];
        if (dlt > 0) pos += dlt;
        tot += mag[k];
        ptot += prev[k];
      }
      flux = tot > 0 ? pos / tot : 0;
      const sorted = [...this.fluxHist].sort((a, b) => a - b);
      const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
      const thr = Math.max(0.22, med * 1.8 + 0.08);
      if (!gated && flux > thr && tot > ptot * 1.12 && this.frame - this.lastOnsetFrame > 4) {
        onset = true;
        this.lastOnsetFrame = this.frame;
        // reference = the quietest of the spectra just before this onset
        const before = this.hist.slice(0, Math.max(1, this.hist.length - 2));
        this.ref = before[0];
        this.dmax = new Float32Array(mag.length);
        this.evalLeft = EVAL_FRAMES;
        this.matchedThisOnset = new Set();
        this.onsetDb = db;
        this.yinHits = {};
        this.hits = {};
        this.decided = false;
      }
      this.fluxHist.push(flux);
      if (this.fluxHist.length > 25) this.fluxHist.shift();
    }

    const info: FrameInfo = { db, yin: y, onset };
    let event: DetectorEvent | null = null;

    if (this.evalLeft > 0 && this.dmax && this.ref && !this.decided) {
      this.evalLeft--;
      this.curPeak = 0;
      this.curMag = mag;
      for (let k = 0; k < mag.length; k++) if (mag[k] > this.curPeak) this.curPeak = mag[k];
      const ref = this.ref, dmax = this.dmax;
      for (let k = 0; k < mag.length; k++) {
        const v = mag[k] - ref[k];
        if (v > dmax[k]) dmax[k] = v;
      }
      if (y && y.clarity > 0.8) {
        const m = Math.round(freqToMidi(y.freq, this.settings.a4));
        const cents = Math.abs((freqToMidi(y.freq, this.settings.a4) - m) * 100);
        if (cents <= this.settings.tolCents) this.yinHits[m] = (this.yinHits[m] ?? 0) + 1;
      }
      // let ~40 ms of the new note into the window before judging (skips the hammer/pluck transient)
      if (EVAL_FRAMES - this.evalLeft > 2) event = this.evaluate(this.evalLeft === 0);
    }
    return { info, event };
  }

  private finish(target: number[]): DetectorEvent | null {
    this.decided = true;
    if (this.matchedThisOnset.size && target.length)
      return { type: "match", pitches: [...this.matchedThisOnset], complete: false };
    return null;
  }

  private evaluate(final: boolean): DetectorEvent | null {
    const target = this.target;
    if (!target.length || !this.dmax) return null;
    const d = this.dmax;
    let peak = 0;
    for (let k = 0; k < d.length; k++) if (d[k] > peak) peak = d[k];
    if (peak <= 0.25 * this.curPeak) return final ? this.finish(target) : null; // nothing new of substance
    // salience profile across the range
    const sal = new Float32Array(MIDI_HI + 1);
    const fund = new Float32Array(MIDI_HI + 1);
    let maxSal = 0;
    for (let m = MIDI_LO; m <= MIDI_HI; m++) {
      const r = this.salience(d, m);
      sal[m] = r.s;
      fund[m] = r.fund;
      if (r.s > maxSal) maxSal = r.s;
    }
    const heard = (m: number) => {
      if (m < MIDI_LO || m > MIDI_HI) return false;
      if ((this.yinHits[m] ?? 0) >= 2 && target.length === 1) return true;
      // low notes often have a weak fundamental; rely more on harmonics there
      const relS = m < 48 ? 0.22 : 0.3;
      return sal[m] >= relS * maxSal && fund[m] >= 0.12 * peak;
    };
    // Notes that share partials with what was already ringing (a repeated note, or an octave /
    // twelfth of the last notes) can cancel out in the difference spectrum, so check those in the
    // plain spectrum instead; the onset itself proves something was played.
    const shadowed = (m: number) => this.prevTarget.some((p) => [0, 12, -12, 19, -19, 24, -24].includes(m - p));
    let curMaxSal = 0;
    const cur = this.curMag;
    const curSal = new Map<number, { s: number; fund: number }>();
    if (cur) {
      for (const m of target) if (shadowed(m)) curSal.set(m, this.salience(cur, m));
      if (curSal.size) for (let m = MIDI_LO; m <= MIDI_HI; m++) curMaxSal = Math.max(curMaxSal, this.salience(cur, m).s);
    }
    const heardCur = (m: number) => {
      const r = curSal.get(m);
      return !!r && r.s >= 0.3 * curMaxSal && r.fund >= 0.2 * this.curPeak;
    };
    for (const m of target) {
      if (heard(m) || heardCur(m)) this.hits[m] = (this.hits[m] ?? 0) + 1;
      if ((this.hits[m] ?? 0) >= 2) this.matchedThisOnset.add(m);
    }
    this.lastEval = { peak, maxSal, t: target.map((m) => [m, +(sal[m] / maxSal).toFixed(2), +(fund[m] / peak).toFixed(2), this.yinHits[m] ?? 0]) };
    const complete = target.every((m) => this.matchedThisOnset.has(m));
    if (complete) {
      this.decided = true;
      return { type: "match", pitches: [...this.matchedThisOnset], complete: true };
    }
    if (!final) return null;
    this.decided = true;
    if (this.matchedThisOnset.size) return { type: "match", pitches: [...this.matchedThisOnset], complete: false };
    // Nothing expected was heard. Only call it a wrong note if something clearly pitched and
    // unrelated (not an octave / twelfth of an expected note) dominated the attack.
    let best = -1;
    for (let m = MIDI_LO; m <= MIDI_HI; m++) if (best < 0 || sal[m] > sal[best]) best = m;
    const related = (m: number) =>
      target.some((t) => [0, 12, -12, 19, -19, 24, -24, 28, -28].includes(m - t)) ||
      this.prevTarget.includes(m);
    const yinBest = Object.entries(this.yinHits).sort((a, b) => b[1] - a[1])[0];
    const yinNote = yinBest && yinBest[1] >= 3 ? Number(yinBest[0]) : null;
    const cand = yinNote ?? best;
    if (cand >= 0 && !related(cand) && this.onsetDb > this.settings.gateDb + 6) return { type: "wrong", heard: cand };
    return null;
  }
}
