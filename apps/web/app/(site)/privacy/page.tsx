import type { Metadata } from "next";
import styles from "../../site.module.css";
import { Contact } from "../contact";

export const metadata: Metadata = {
  title: "Privacy Policy | Diskari",
  description: "Learn how Diskari handles account information, strategy data, voice input, and web analytics.",
};

export default function PrivacyPage() {
  return <article>
    <header className={styles.title}>
      <h1>Privacy Policy</h1>
      <p>This policy explains what information Diskari handles when you visit the website or use the strategy workspace.</p>
      <p>Last updated <time dateTime="2026-12-06">December 6, 2026</time></p>
    </header>
    <div className={styles.sections}>
      <section>
        <h2>Account and workspace</h2>
        <p>Supabase handles account authentication and processes your email address and password when you sign up or sign in. Diskari uses your account to sync bots, drafts, saved revisions, and saved strategy conversations. Diskari stores the activity and results of bot runs managed by the service, along with plan choices and trial dates.</p>
      </section>
      <section>
        <h2>Strategy chat and voice input</h2>
        <p>When you ask for a strategy suggestion, Diskari sends your prompt and relevant strategy details to OpenAI to generate a response. When you use voice input, Diskari sends the recording to OpenAI for transcription. Keep passwords, API keys, and other sensitive details out of prompts and recordings.</p>
      </section>
      <section>
        <h2>What you share with other members</h2>
        <p>When you post a strategy or comment in the community feed, other members can see the content you share and the display name derived from the part of your email address before the @ symbol. Members can copy shared strategies into their own workspaces.</p>
      </section>
      <section>
        <h2>Cookies, local storage, and analytics</h2>
        <p>The website uses cookies to maintain your signed-in session. Recent replay summaries are stored on your device. Imported quote files are processed locally and their quotes are kept for the current session.</p>
        <p>Where enabled, Vercel Web Analytics measures visits using data such as the page viewed, referrer, and device type. Vercel describes how it processes this information in its <a href="https://vercel.com/docs/analytics/privacy-policy">Web Analytics privacy documentation</a>.</p>
      </section>
      <section>
        <h2>Your choices</h2>
        <p>You can delete bots from your workspace and remove your own posts and comments from the feed. You can clear stored replay summaries through your browser’s site data controls. Clearing site data can also sign you out of the website.</p>
      </section>
      <Contact title="Privacy requests">For privacy questions or to request access, correction, or deletion of your information, email</Contact>
    </div>
  </article>;
}
