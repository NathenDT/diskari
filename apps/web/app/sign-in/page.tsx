import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth/auth-form";
import { AuthPanel } from "../auth/auth-panel";

export const metadata: Metadata = { title: "sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { confirmation } = await searchParams;

  return (
    <AuthPanel title="Sign in" description="Open your saved bots and strategy revisions" accountPrompt={<>New to Diskari? <Link href="/sign-up">Create an account</Link></>}>
      {confirmation === "failed" && (
        <p className="notice error" role="alert">
          The confirmation link couldn’t sign you in. If your email is confirmed, sign in with your password.
        </p>
      )}
      <AuthForm mode="signIn" />
    </AuthPanel>
  );
}
