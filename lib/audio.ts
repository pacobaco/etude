"use client";

import type * as ToneNS from "tone";

type Tone = typeof ToneNS;

const PIANO_NOTES = [
  "A0", "C1", "Ds1", "Fs1", "A1", "C2", "Ds2", "Fs2", "A2", "C3", "Ds3", "Fs3", "A3", "C4", "Ds4", "Fs4",
  "A4", "C5", "Ds5", "Fs5", "A5", "C6", "Ds6", "Fs6", "A6", "C7", "Ds7", "Fs7", "A7", "C8",
];

/** Small sound engine: Salamander piano samples, a plucked-string guitar, a metronome click. */
export class Engine {
  T!: Tone;
  private piano?: ToneNS.Sampler;
  private guitar: ToneNS.PluckSynth[] = [];
  private gIdx = 0;
  private click?: ToneNS.Synth;
  private ready?: Promise<void>;

  load(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        this.T = await import("tone");
        const T = this.T;
        const reverb = new T.Reverb({ decay: 2.2, wet: 0.18 }).toDestination();
        const urls: Record<string, string> = {};
        for (const n of PIANO_NOTES) urls[n.replace("s", "#")] = `${n}.mp3`;
        this.piano = new T.Sampler({ urls, baseUrl: "/samples/piano/", release: 1.2 }).connect(reverb);
        const gtrBus = new T.Filter(3200, "lowpass").connect(reverb);
        const gtrGain = new T.Gain(0.9).connect(gtrBus);
        for (let i = 0; i < 8; i++) {
          this.guitar.push(
            new T.PluckSynth({ attackNoise: 1.2, dampening: 3600, resonance: 0.97, release: 1.2 }).connect(gtrGain),
          );
        }
        this.click = new T.Synth({
          oscillator: { type: "triangle" },
          envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 },
          volume: -8,
        }).toDestination();
        await T.loaded();
      })();
    }
    return this.ready;
  }

  note(instrument: "piano" | "guitar", midi: number, dur: number, time: number, vel: number) {
    const T = this.T;
    const freq = T.Frequency(midi, "midi").toFrequency();
    if (instrument === "piano") {
      this.piano?.triggerAttackRelease(freq, Math.max(0.08, dur), time, vel);
    } else {
      const s = this.guitar[this.gIdx++ % this.guitar.length];
      s.triggerAttackRelease(freq, Math.max(0.1, dur), time);
    }
  }

  tick(accent: boolean, time: number) {
    this.click?.triggerAttackRelease(accent ? "C7" : "G6", 0.03, time, accent ? 0.9 : 0.5);
  }

  silence() {
    this.piano?.releaseAll();
  }
}

let engine: Engine | null = null;
export function getEngine() {
  if (!engine) engine = new Engine();
  return engine;
}
