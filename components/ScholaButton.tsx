"use client";
import { useEffect, useState } from "react";
import { getScholaUser, scholaDashboardUrl, scholaSignInUrl, type ScholaUser } from "@/lib/schola";

const base: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: ".45rem", textDecoration: "none", whiteSpace: "nowrap",
  fontSize: ".78rem", letterSpacing: ".08em", textTransform: "uppercase", color: "inherit",
  border: "1px solid currentColor", borderRadius: 999, padding: ".28rem .75rem", opacity: 0.92,
};
const avatar: React.CSSProperties = {
  width: "1.6rem", height: "1.6rem", borderRadius: "50%", display: "inline-grid", placeItems: "center",
  background: "#c9a24a", color: "#2a0a10", fontWeight: 700, fontSize: ".85rem", textTransform: "uppercase", letterSpacing: 0,
};

/** Header button: "Sign in" when signed out, avatar linking to the Schola dashboard when signed in. */
export function ScholaButton({ onUser }: { onUser?: (u: ScholaUser) => void }) {
  const [user, setUser] = useState<ScholaUser | null | undefined>(undefined);
  const [href, setHref] = useState("https://schola.sagadoglabs.com/signin");

  useEffect(() => {
    let live = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- needs window.location after hydration
    setHref(scholaSignInUrl());
    void getScholaUser().then((u) => {
      if (!live) return;
      setUser(u);
      if (u && onUser) onUser(u);
    });
    return () => { live = false; };
  }, [onUser]);

  if (user === undefined) return <span style={{ ...base, visibility: "hidden" }} aria-hidden>Sign in</span>;
  if (!user) {
    return (
      <a href={href} style={base} title="Sign in to Schola Saga to save your progress across Cantus, Polyphony and Etude">
        Sign in
      </a>
    );
  }
  return (
    <a href={scholaDashboardUrl} style={{ ...base, padding: ".15rem .7rem .15rem .2rem" }} title={`Signed in as ${user.email} — view your progress`}>
      <span style={avatar} aria-hidden>{user.email[0]}</span>
      My progress
    </a>
  );
}
