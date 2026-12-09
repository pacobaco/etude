"use client";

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
  return store[slug];
}

export function resetPiece(slug: string) {
  const store = read();
  delete store[slug];
  window.localStorage.setItem(KEY, JSON.stringify(store));
  window.dispatchEvent(new Event("etude-progress"));
}
