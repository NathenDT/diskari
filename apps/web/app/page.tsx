import { Activity, ArrowRight, Compass, FlaskConical, LayoutGrid } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { isSignedIn } from "../utils/supabase/session";
import styles from "./landing.module.css";

export const metadata: Metadata = { title: "diskari" };

const features = [
  { title: "Discover bots", text: "Browse bots shared in the feed and try one as your starting point.", icon: Compass },
  { title: "Build your own", text: "Choose when your bot enters and exits a trade, then save and refine your rules.", icon: LayoutGrid },
  { title: "Replay a strategy", text: "Test a bot on quote history and compare how two revisions would have performed.", icon: FlaskConical },
];

export default async function Home() {
  if (await isSignedIn()) redirect("/feed");

  return (
    <div className={styles.landing}>
      <header className={styles.header}>
        <Link className={`brand ${styles.brand}`} href="/" aria-label="Diskari home">
          <span className="brand-mark"><Activity size={24} strokeWidth={2.5} aria-hidden="true" /></span>
          <span>Diskari<span className="brand-period">.</span></span>
        </Link>
      </header>
      <main>
        <section className={styles.hero} aria-labelledby="landing-title">
          <h1 id="landing-title">A community for building trading bots</h1>
          <p>Discover trading strategies for event markets, build a bot of your own, and replay it against quote history.</p>
          <Link className={`primary-button ${styles.cta}`} href="/sign-up">
            Sign up <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </section>
        <ul className={styles.features}>
          {features.map(({ title, text, icon: Icon }) => (
            <li key={title} className={styles.feature}>
              <Icon size={22} aria-hidden="true" />
              <h2>{title}</h2>
              <p>{text}</p>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
