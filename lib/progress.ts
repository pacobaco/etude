"use client";

import { getPiece } from "./pieces";
import { postScholaEvents, trackSchola, type ScholaEvent } from "./schola";

const KEY = "etude:progress:v1";
type Store = Record<string, number[]>;

function read(): Store {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(KEY) || "{}") as Store;
  } catch {
    return {};
  }
}

export function getMastered(slug: string): number[] {
  return read()[slug] ?? [];
}

export function setMastered(slug: string, seg: number, mastered: boolean): number[] {
  const store = read();
  const set = new Set(store[slug] ?? []);
  if (mastered) set.add(seg);
  else set.delete(seg);
  store[slug] = [...set].sort((a, b) => a - b);
  window.localStorage.setItem(KEY, JSON.stringify(store));
  window.dispatchEvent(new Event("etude-progress"));
  if (mastered) trackSchola("etude", masteredEvent(slug, seg));
  return store[slug];
}

export function resetPiece(slug: string) {
  const store = read();
  delete store[slug];
  window.localStorage.setItem(KEY, JSON.stringify(store));
  window.dispatchEvent(new Event("etude-progress"));
}

// ---- Schola Saga sync (only does anything when signed in to schola.sagadoglabs.com)

function masteredEvent(slug: string, seg: number): ScholaEvent {
  const meta = getPiece(slug);
  return {
    kind: "mastered",
    piece: slug,
    pieceTitle: meta?.title,
    segment: seg,
    mastered: true,
    meta: { total: meta?.segments, instrument: meta?.instrument },
    clientId: `etude:${slug}:${seg}`, // stored once per segment
  };
}

let synced = false;

/**
 * When signed in, merge this browser's saved mastered segments into the Schola account.
 * Safe to repeat: each segment has a fixed clientId, so the server stores it only once.
 */
export function syncProgressToSchola() {
  if (synced) return;
  synced = true;
  const events = Object.entries(read()).flatMap(([slug, segs]) => segs.map((n) => masteredEvent(slug, n)));
  void postScholaEvents("etude", events);
}
