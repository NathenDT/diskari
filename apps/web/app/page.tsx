import {
  conditionLabel, defaultReplay, formatMoney, marketRange, markets, priceUnits, runReplay, sideLabel, starterStrategy,
} from "@diskari/core";
import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { isSignedIn } from "../utils/supabase/session";
import { webTradingProfile, workspaceHome } from "../utils/trading-profile";
import { Brand } from "./brand";
import { EquityChart } from "./chart";
import styles from "./landing.module.css";

export const metadata: Metadata = { title: "diskari" };

const features = [
  { title: "Discover bots", text: "Browse strategies in the feed and use a shared bot as your starting point" },
  { title: "Build your own", text: "Set entry and exit rules, then save revisions as your strategy changes" },
  { title: "Replay a strategy", text: "Run two revisions on the same quote history and compare their results" },
];

function SampleReplay() {
  const market = markets[0];
  const result = runReplay(starterStrategy, market, {
    ...marketRange(market), cash: priceUnits(defaultReplay.cash), fee: priceUnits(defaultReplay.fee),
  });

  return <figure className={styles.sample} aria-labelledby="sample-name">
    <figcaption className={styles.sampleHeader}>
      <div>
        <p className={styles.sampleLabel}>Sample replay</p>
        <h2 id="sample-name">{starterStrategy.name}</h2>
        <p>{market.label} · Synthetic quotes</p>
      </div>
      <span className="side-tag yes"><span aria-hidden="true" />{sideLabel(starterStrategy.side)}</span>
    </figcaption>
    <div className={styles.chart}>
      <p className={styles.chartLabel}>Simulated net P&amp;L</p>
      <p className={styles.profit}>{formatMoney(result.netPnl, true)}</p>
      <EquityChart points={result.equity} />
      <dl className={styles.metrics}>
        <div><dt>Max drawdown</dt><dd>{formatMoney(result.drawdown)}</dd></div>
        <div><dt>Simulated fills</dt><dd>{result.fillCount}</dd></div>
      </dl>
    </div>
    <div className={styles.rules}>
      <h3>Entry rules</h3>
      <ul>{starterStrategy.entry.conditions.map((condition) => <li key={condition.signal}>{conditionLabel(condition)}</li>)}</ul>
    </div>
  </figure>;
}

export default async function Home() {
  if (await isSignedIn()) redirect(workspaceHome());
  const beta = webTradingProfile() === "beta";

  return (
    <div className={styles.landing}>
      <header className={styles.header}>
        <Brand />
        <Link className={styles.signIn} href="/sign-in">Sign in</Link>
      </header>
      <main>
        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.intro}>
            <h1 id="landing-title">{beta ? "Paper trading" : "Build and replay event trading strategies"}</h1>
            <p>{beta ? "Describe a strategy, run it with simulated cash on a shared market, and see why each trade happened."
              : "Find a bot in the community feed or write your own rules. See when it would have traded and how it would have performed on historical quotes."}</p>
            <Link className={`primary-button ${styles.cta}`} href="/sign-up">
              Sign up <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          {!beta && <SampleReplay />}
        </section>
        {!beta && <ul className={styles.features}>
          {features.map(({ title, text: description }) => (
            <li key={title} className={styles.feature}>
              <h2>{title}</h2>
              <p>{description}</p>
            </li>
          ))}
        </ul>}
      </main>
    </div>
  );
}
