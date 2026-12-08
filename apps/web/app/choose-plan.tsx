"use client";

import { plans, trialDays, trialEndLabel, type AccountPlan } from "@diskari/core";
import { useActionState } from "react";
import { savePlanChoice } from "./account-plan-action";
import { Brand } from "./brand";
import { PlanCard } from "./plan-card";
import { SignOutButton } from "./sign-out-button";
import styles from "./site.module.css";

export function ChoosePlan({ account }: { account: AccountPlan }) {
  const [error, submit, pending] = useActionState(savePlanChoice, null);
  const expired = Boolean(account.trialEndsAt);
  const requested = plans.find((plan) => plan.id === account.requestedPlan);

  return <div className={styles.planGate}>
    <header className={styles.header}><Brand /><SignOutButton disabled={pending} /></header>
    <main>
      <header className={styles.title}>
        <h1>{expired ? "Your free trial ended" : "Choose a plan"}</h1>
        <p>{expired ? `Your access ended on ${trialEndLabel(account)}. Your saved bots and revisions are still in your account.`
          : `Your ${trialDays}-day trial starts when you select it. You can also register interest in a paid plan.`}</p>
      </header>
      {requested && <p className={styles.planStatus} role="status">Interest saved for the {requested.name}. Billing will open later.</p>}
      <form action={submit} aria-busy={pending}>
        {error && <p className="notice error" role="alert">{error}</p>}
        <div className={styles.planGrid}>
          {plans.map((plan) => <PlanCard key={plan.id} plan={plan}>
            <button type="submit" name="plan" value={plan.id} disabled={pending || (plan.id === "trial" ? expired : plan.id === account.requestedPlan)}
              className={plan.id === "trial" ? "primary-button" : "secondary-button"}>
              {plan.id === "trial" ? (expired ? "Trial ended" : "Start free trial")
                : plan.id === account.requestedPlan ? "Interest saved" : `Request ${plan.name}`}
            </button>
          </PlanCard>)}
        </div>
      </form>
    </main>
  </div>;
}
