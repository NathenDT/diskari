import { parseFeedPostId, sharedPostQuery } from "@diskari/core";
import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth/auth-form";
import { AuthPanel } from "../auth/auth-panel";
import styles from "../auth/auth.module.css";

export const metadata: Metadata = { title: "sign up" };

export default async function SignUpPage({ searchParams }: PageProps<"/sign-up">) {
  const sharedPost = parseFeedPostId((await searchParams).sharedPost);
  return (
    <AuthPanel title="Create an account" description="Save your bots and strategy revisions to your Diskari account" sharedPost={sharedPost}
      accountPrompt={<>Already have an account? <Link href={`/sign-in${sharedPostQuery(sharedPost)}`}>Sign in</Link></>}>
      <AuthForm mode="signUp" sharedPost={sharedPost} />
      <p className={styles.policies}>Read the <Link href="/terms">Terms of Service</Link> and <Link href="/privacy">Privacy Policy</Link>.</p>
    </AuthPanel>
  );
}
