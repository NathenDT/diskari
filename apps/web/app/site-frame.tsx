import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "./brand";
import styles from "./site.module.css";

export function SiteFrame({ children }: { children: ReactNode }) {
  return <div className={styles.site}>
    <header className={styles.header}>
      <Brand />
      <nav className={styles.links} aria-label="Main navigation">
        <Link href="/pricing">Pricing</Link>
        <Link href="/sign-in">Sign in</Link>
      </nav>
    </header>
    {children}
    <footer className={styles.footer}>
      <Brand />
      <nav className={styles.links} aria-label="Footer navigation">
        <Link href="/pricing">Pricing</Link>
        <Link href="/help">Help</Link>
        <Link href="/terms">Terms of Service</Link>
        <Link href="/privacy">Privacy Policy</Link>
      </nav>
    </footer>
  </div>;
}
