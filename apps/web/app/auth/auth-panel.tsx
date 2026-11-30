import { Activity, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { isSupabaseConfigured } from "../../utils/supabase/config";
import { isSignedIn } from "../../utils/supabase/session";
import styles from "./auth.module.css";

export async function AuthPanel({ title, children, accountPrompt }: {
  title: string;
  children: ReactNode;
  accountPrompt: ReactNode;
}) {
  if (await isSignedIn()) redirect("/discover");

  return (
    <main className={styles.page}>
      <div className={styles.content}>
        <Link className={`brand ${styles.brand}`} href="/">
          <span className="brand-mark"><Activity size={24} strokeWidth={2.5} aria-hidden="true" /></span>
          <span>Diskari<span className="brand-period">.</span></span>
        </Link>
        <section className={styles.panel} aria-labelledby="auth-heading">
          <h1 id="auth-heading">{title}</h1>
          {isSupabaseConfigured ? children : <p className="notice error" role="alert">Account access is unavailable. Supabase isn’t configured.</p>}
          <p className={styles.accountPrompt}>{accountPrompt}</p>
        </section>
        <Link className={styles.back} href="/">
          <ArrowLeft size={16} aria-hidden="true" /> Back to home
        </Link>
      </div>
    </main>
  );
}
