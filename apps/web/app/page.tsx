import {
  betaPromptExample, conditionLabel, defaultReplay, formatMoney, marketRange, markets, priceUnits, runReplay, starterStrategy,
} from "@diskari/core";
import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { isSignedIn } from "../utils/supabase/session";
import { webTradingProfile, workspaceHome } from "../utils/trading-profile";
import { EquityChart } from "./chart";
import { SiteFrame } from "./site-frame";
import styles from "./landing.module.css";

export const metadata: Metadata = {
  title: "diskari",
  description: "Describe a trading strategy in plain language or set your own rules. Save revisions and review how your bot responds to event market prices.",
};

const publicFeatures = [
  { title: "Start with a shared bot", text: "Browse the community feed to see how others set up their bots. Copy a strategy into your workspace and make it your own." },
  { title: "Define your trading rules", text: "Choose when to enter and exit, how many contracts to buy, and how much to spend per entry. Save a revision when you want to keep those settings." },
  { title: "Replay and compare revisions", text: "Use historical Kalshi quotes or import your own quote CSV. Compare two revisions on the same data and inspect fills, net P&L, and drawdown." },
];

const betaFeatures = [
  { title: "Describe your strategy", text: "Tell Diskari when to buy or sell and how much to spend per entry. Review the proposed rules and make any edits before you save." },
  { title: "Run a saved revision", text: "Pick a saved revision and start it in a 15-minute market round. Your bot evaluates its rules as YES and NO prices change." },
  { title: "Review each fill", text: "Open run history to see the rule and observed value behind each fill. After settlement, review the outcome, final balance, and net P&L." },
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
      <span className={styles.sampleSide}>Buy {starterStrategy.side.toUpperCase()}</span>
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

function SampleStrategyPrompt() {
  return <figure className={styles.sample} aria-labelledby="sample-name">
    <figcaption className={styles.sampleHeader}>
      <div>
        <p className={styles.sampleLabel}>Example strategy prompt</p>
        <h2 id="sample-name">{betaPromptExample.label}</h2>
      </div>
    </figcaption>
    <blockquote className={styles.prompt}>{betaPromptExample.text}</blockquote>
  </figure>;
}

export default async function Home() {
  if (await isSignedIn()) redirect(workspaceHome());
  const beta = webTradingProfile() === "beta";
  const features = beta ? betaFeatures : publicFeatures;

  return (
    <SiteFrame>
      <main className={styles.landing}>
        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.intro}>
            <h1 id="landing-title">Build trading bots for event markets</h1>
            <p>Describe a strategy in plain language or set your own entry and exit rules. {beta
              ? "Run a saved revision through a market round and see what triggered each trade."
              : "Replay your bot on historical quotes to see when it would have traded and how changes to your rules affect the result."}</p>
            <div className={styles.actions}>
              <Link className={`primary-button ${styles.cta}`} href="/sign-up">
                Sign up <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <a className={styles.workflowLink} href="#how-it-works">How it works</a>
            </div>
          </div>
          {beta ? <SampleStrategyPrompt /> : <SampleReplay />}
        </section>
        <section className={styles.workflow} aria-labelledby="how-it-works">
          <h2 id="how-it-works" tabIndex={-1}>How Diskari works</h2>
          <ul className={styles.features} role="list">
            {features.map(({ title, text }) => (
              <li key={title} className={styles.feature}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </SiteFrame>
  );
}
