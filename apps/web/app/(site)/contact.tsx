import type { ReactNode } from "react";

export function Contact({ title, children }: { title: string; children: ReactNode }) {
  const email = process.env.DISKARI_SUPPORT_EMAIL?.trim();
  if (!email) return null;

  return <section>
    <h2>{title}</h2>
    <p>{children} <a href={`mailto:${email}`}>{email}</a>.</p>
  </section>;
}
