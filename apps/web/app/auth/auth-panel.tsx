import { sharedPostPath } from "@diskari/core";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { isSupabaseConfigured } from "../../utils/supabase/config";
import { isSignedIn } from "../../utils/supabase/session";
import { workspaceHome } from "../../utils/trading-profile";
import { Brand } from "../brand";
import styles from "./auth.module.css";

export async function AuthPanel({ title, description, children, accountPrompt, sharedPost }: {
  title: string;
  description?: string;
  children: ReactNode;
  accountPrompt: ReactNode;
  sharedPost?: string;
}) {
  if (await isSignedIn()) redirect(sharedPost ? sharedPostPath(sharedPost) : workspaceHome());

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Brand />
      </header>
      <div className={styles.content}>
        <section className={styles.panel} aria-labelledby="auth-heading">
          <div className={styles.heading}>
            <h1 id="auth-heading">{title}</h1>
            {description && <p>{description}</p>}
          </div>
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
