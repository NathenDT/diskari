import type { Metadata } from "next";
import Link from "next/link";
import { webTradingProfile } from "../../../utils/trading-profile";
import styles from "../../site.module.css";
import { Contact } from "../contact";

export const metadata: Metadata = {
  title: "Help | Diskari",
  description: "Get help with account confirmation, building a bot, and reviewing your strategy results.",
};

export default function HelpPage() {
  const beta = webTradingProfile() === "beta";

  return <article>
    <header className={styles.title}>
      <h1>Help</h1>
      <p>Get into your account, save a strategy, and find its results.</p>
    </header>
    <div className={styles.sections}>
      <section>
        <h2>Confirm your email</h2>
        <p>After you <Link href="/sign-up">create an account</Link>, open the confirmation link in the same browser you used to sign up. Check your spam folder if the message is missing. Once your address is confirmed, you can <Link href="/sign-in">sign in</Link>.</p>
      </section>
      <section>
        <h2>Create and save a strategy</h2>
        <p>Open My Bots and create a bot. Describe your entry and exit rules in chat, review the proposal, and apply it to your draft. You can also edit the rules directly in Strategy. Save a revision to keep the rules you want to use.</p>
      </section>
      {beta ? <section>
        <h2>Find your run history</h2>
        <p>Choose a saved revision and start it during an open market round. Open Run history to see the fills, the conditions that triggered them, and the final balance and net P&amp;L after settlement.</p>
      </section> : <section>
        <h2>Replay or compare strategies</h2>
        <p>Open Replay and choose your bot, revision, and quote source. Use Compare with to select a second saved revision and run both on the same settings. To load your own data, open Import CSV and use the template provided there.</p>
      </section>}
      <Contact title="Contact support">For account or product questions, email</Contact>
    </div>
  </article>;
}
