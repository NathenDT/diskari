import { plans, trialDays } from "@diskari/core";
import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PlanCard } from "../../plan-card";
import styles from "../../site.module.css";

export const metadata: Metadata = {
  title: "Pricing | Diskari",
  description: "Compare the Diskari free trial and paid plans for event-market trading bots.",
};

export default function PricingPage() {
  return <>
    <header className={styles.title}>
      <h1>Pricing</h1>
      <p>Start with a {trialDays}-day free trial or register interest in a paid plan.</p>
    </header>
    <div className={styles.planGrid}>{plans.map((plan) => <PlanCard key={plan.id} plan={plan} />)}</div>
    <div className={styles.planActions}>
      <Link className="primary-button" href="/sign-up">Create an account <ArrowRight size={16} aria-hidden="true" /></Link>
      <p>The agent is included with the 10-bot plan. Billing for paid plans opens later.</p>
    </div>
  </>;
}
