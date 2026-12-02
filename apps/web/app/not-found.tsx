import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Brand } from "./brand";

export default function NotFound() {
  return <main className="not-found">
    <Brand />
    <section className="panel missing-bot">
      <h1>Page not found</h1>
      <p>This link may have moved or expired</p>
      <Link className="secondary-button" href="/"><ArrowLeft size={16} aria-hidden="true" /> Back to Diskari</Link>
    </section>
  </main>;
}
