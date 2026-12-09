"use client";
// Schola Saga client: shared sign-in + progress tracking for *.sagadoglabs.com.
// Everything here is best-effort: when signed out or offline, nothing changes.

export const SCHOLA_URL = process.env.NEXT_PUBLIC_SCHOLA_URL || "https://schola.sagadoglabs.com";

export type ScholaUser = { email: string; name: string | null };
export type ScholaEvent = {
  kind: "practice" | "sing" | "singback" | "mastered" | "listen";
  piece: string;
  pieceTitle?: string;
  segment?: string | number | null;
  score?: number | null; // 0..1
  mastered?: boolean;
  meta?: Record<string, unknown>;
  clientId?: string; // idempotency key (same key is only stored once)
  at?: string;
};

let me: Promise<ScholaUser | null> | null = null;

function enabled() {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname;
  return h === "sagadoglabs.com" || h.endsWith(".sagadoglabs.com") || !!process.env.NEXT_PUBLIC_SCHOLA_URL;
}

export function getScholaUser(): Promise<ScholaUser | null> {
  if (!enabled()) return Promise.resolve(null);
  if (!me) {
    me = fetch(`${SCHOLA_URL}/api/me`, { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { user: null }))
      .then((d: { user: ScholaUser | null }) => d.user ?? null)
      .catch(() => null);
  }
  return me;
}

export function scholaSignInUrl(): string {
  const back = typeof window !== "undefined" ? window.location.href : "";
  return `${SCHOLA_URL}/signin?returnTo=${encodeURIComponent(back)}`;
}

export const scholaDashboardUrl = `${SCHOLA_URL}/dashboard`;

export async function postScholaEvents(site: string, events: ScholaEvent[]): Promise<boolean> {
  if (!events.length) return true;
  const user = await getScholaUser();
  if (!user) return false;
  try {
    const res = await fetch(`${SCHOLA_URL}/api/progress`, {
      method: "POST",
      credentials: "include",
      keepalive: events.length < 50,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site, events }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Fire-and-forget progress event. Never throws, never blocks the UI. */
export function trackSchola(site: string, event: ScholaEvent) {
  void postScholaEvents(site, [event]);
}
