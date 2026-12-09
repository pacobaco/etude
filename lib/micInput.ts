"use client";

import { Detector, WINDOW, type DetectorEvent, type FrameInfo, type MicSettings } from "./mic";

export type MicHandle = {
  detector: Detector;
  stop: () => void;
  sampleRate: number;
};

/**
 * Open the microphone and run the detector about every 20 ms.
 * Echo cancellation, noise suppression and auto gain are switched off: they smear piano tone.
 */
export async function startMic(
  settings: MicSettings,
  onFrame: (info: FrameInfo, event: DetectorEvent | null) => void,
): Promise<MicHandle> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx({ latencyHint: "interactive" });
  if (ctx.state === "suspended") await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = WINDOW;
  analyser.smoothingTimeConstant = 0;
  src.connect(analyser);
  const detector = new Detector(ctx.sampleRate, settings);
  const buf = new Float32Array(WINDOW);
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    const { info, event } = detector.push(buf);
    onFrame(info, event);
  }, 20);
  return {
    detector,
    sampleRate: ctx.sampleRate,
    stop: () => {
      window.clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}
