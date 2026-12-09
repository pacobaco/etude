import Link from "next/link";
import { EtudeScholaButton } from "./EtudeScholaButton";

export function SiteHeader() {
  return (
    <div className="site-bar">
      <Link href="/" className="site-brand" aria-label="Etude home">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/emblem.svg" alt="" width={40} height={40} className="site-emblem" />
        <span className="site-wordmark">Etude</span>
      </Link>
      <span style={{ display: "flex", alignItems: "center", gap: "0.9rem" }}>
        <style>{"@media (max-width: 560px) { .site-bar .site-credit { display: none; } }"}</style>
        <EtudeScholaButton />
        <a className="site-credit" href="https://sagadoglabs.com" rel="noopener">
          by Saga Dog Labs
        </a>
      </span>
    </div>
  );
}
