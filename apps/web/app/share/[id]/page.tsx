import { describeFeedFollowUp, parseFeedPostId, sharedPostPath, sharedPostQuery, strategyFields } from "@diskari/core";
import { readPublicFeedPreview } from "@diskari/workspace/public-preview";
import { createClient } from "@supabase/supabase-js";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { supabaseKey, supabaseUrl } from "../../../utils/supabase/config";
import { isSignedIn } from "../../../utils/supabase/session";
import { webTradingProfile } from "../../../utils/trading-profile";
import { PaperReturnMini } from "../../chart";
import { SiteFrame } from "../../site-frame";
import site from "../../site.module.css";
import styles from "./preview.module.css";

export const dynamic = "force-dynamic";

const readPreview = cache(async (id: string) => {
  const postId = parseFeedPostId(id);
  if (!postId || !supabaseUrl || !supabaseKey || webTradingProfile() === "beta") return null;
  const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return readPublicFeedPreview(supabase, postId, AbortSignal.timeout(5000));
});

export async function generateMetadata({ params }: PageProps<"/share/[id]">): Promise<Metadata> {
  const post = await readPreview((await params).id);
  const robots = { index: false, follow: false };
  if (!post) return { title: "Shared bot unavailable", robots };
  const title = `${post.strategy.name} by ${post.authorName} · Diskari`;
  const description = post.body || post.strategy.description || "View the published strategy on Diskari.";
  return { title, description, robots, openGraph: { title, description, type: "website" } };
}

export default async function SharedBotPage({ params }: PageProps<"/share/[id]">) {
  const [post, signedIn] = await Promise.all([readPreview((await params).id), isSignedIn()]);
  if (!post) notFound();

  const followUp = post.followUp && describeFeedFollowUp(post.followUp, post.strategy);
  const useUrl = signedIn ? `/feed?post=${post.id}` : `/sign-in${sharedPostQuery(post.id)}`;
  return <SiteFrame>
    <main className={site.page}>
      <article className={styles.preview}>
        <header className={site.title}>
          <h1>{post.strategy.name}</h1>
          <p>Published by {post.authorName}{post.revisionNumber && <> · Revision {post.revisionNumber}</>}</p>
          {followUp && <p>{followUp.credit}</p>}
          {post.body && <p className={styles.caption}>{post.body}</p>}
        </header>
        <div className="button-row">
          <Link className="primary-button" href={useUrl} prefetch={false}>Use this bot</Link>
          <a className={`secondary-button ${styles.appLink}`} href={`diskari://${sharedPostPath(post.id).slice(1)}`}>Open in Diskari</a>
        </div>
        <div className={site.sections}>
          <section>
            <h2>Published rules</h2>
            {post.strategy.description && <p>{post.strategy.description}</p>}
            {post.kalshiTarget && <p>{post.kalshiTarget.title} · {post.kalshiTarget.ticker}</p>}
            <dl className="changes">{strategyFields(post.strategy).slice(2).map(({ label, value }) => <div key={label}>
              <dt>{label}</dt><dd>{value}</dd>
            </div>)}</dl>
          </section>
          {post.paperReturn && <section>
            <h2>Shared paper returns</h2>
            <PaperReturnMini snapshot={post.paperReturn} wide />
          </section>}
          {followUp?.evidence && <section>
            <h2>Historical replay comparison</h2>
            <p>{followUp.evidence.dataset}</p><p>{followUp.evidence.dates}</p><p>{followUp.evidence.assumptions}</p>
            <dl className="changes">
              <div><dt>Original</dt><dd>{followUp.evidence.original}</dd></div>
              <div><dt>Tested revision</dt><dd>{followUp.evidence.tested}</dd></div>
            </dl>
          </section>}
        </div>
      </article>
    </main>
  </SiteFrame>;
}
