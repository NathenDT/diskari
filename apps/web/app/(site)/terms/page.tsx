import type { Metadata } from "next";
import Link from "next/link";
import styles from "../../site.module.css";
import { Contact } from "../contact";

export const metadata: Metadata = {
  title: "Terms of Service | Diskari",
  description: "Read the terms for using Diskari, saving and sharing strategies, and evaluating replay results.",
};

export default function TermsPage() {
  return <article>
    <header className={styles.title}>
      <h1>Terms of Service</h1>
      <p>These terms cover your use of Diskari and its strategy tools.</p>
    </header>
    <div className={styles.sections}>
      <section>
        <h2>Your account</h2>
        <p>Use an email address you control and keep your sign-in credentials secure. You’re responsible for the strategies, content, and activity you authorize through your account.</p>
      </section>
      <section>
        <h2>Acceptable use</h2>
        <p>Use Diskari lawfully and respect other people’s rights. Keep other people’s personal information out of posts and prompts. Use only accounts, market data, and files you have permission to access. Harassment, spam, impersonation, and interference with the service are prohibited.</p>
      </section>
      <section>
        <h2>Free trial and plan requests</h2>
        <p>Your free trial starts when you select it and lasts seven days. Saved bots and revisions remain associated with your account when trial access ends. A request for a paid plan records your interest without charging you. The agent is available to admin accounts and to accounts on an active 10-bot plan.</p>
      </section>
      <section>
        <h2>Your strategies and posts</h2>
        <p>You retain the rights you have in the strategies and content you submit. You give Diskari permission to store and process that content to provide the service. When you share a strategy in the community feed, you allow Diskari to show it to other members and allow members to copy the shared strategy into their own workspaces.</p>
      </section>
      <section>
        <h2>Strategy suggestions and results</h2>
        <p>Review proposed rules before you apply them. Replays and market rounds show simulated fills based on the data and assumptions used for the run. Actual prices, available liquidity, and fees can differ. Treat results as historical or hypothetical examples and seek independent advice for trading or investment decisions.</p>
      </section>
      <section>
        <h2>Availability and changes</h2>
        <p>Feature availability depends on the deployment and on services such as market data providers. Diskari may update the service or these terms. The current terms are available on this page.</p>
        <p>Read the <Link href="/privacy">Privacy Policy</Link> for how Diskari handles your information.</p>
      </section>
      <Contact title="Questions about these terms">Email</Contact>
    </div>
  </article>;
}
