import type { ReactNode } from "react";
import { SiteFrame } from "../site-frame";
import styles from "../site.module.css";

export default function SiteLayout({ children }: { children: ReactNode }) {
  return <SiteFrame>
    <main className={styles.page}>{children}</main>
  </SiteFrame>;
}
