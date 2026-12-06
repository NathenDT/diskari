import { planFeatures, type plans } from "@diskari/core";
import type { ReactNode } from "react";
import styles from "./site.module.css";

export function PlanCard({ plan, children }: { plan: (typeof plans)[number]; children?: ReactNode }) {
  return <section className={styles.offer}>
    <div>
      <h2>{plan.name}</h2>
      <p className={styles.price}><span>${plan.price}</span></p>
    </div>
    <ul>{planFeatures(plan).map((feature) => <li key={feature}>{feature}</li>)}</ul>
    {children}
  </section>;
}
