import Link from "next/link";

export default function NotFound() {
  return (
    <main className="piece">
      <h1>Not found</h1>
      <p>
        That piece isn&apos;t on the stand. <Link href="/">See all pieces</Link>.
      </p>
    </main>
  );
}
