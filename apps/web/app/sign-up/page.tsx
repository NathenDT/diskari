import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth/auth-form";
import { AuthPanel } from "../auth/auth-panel";

export const metadata: Metadata = { title: "sign up" };

export default function SignUpPage() {
  return (
    <AuthPanel title="Create an account" description="Save your strategies and share them with the Diskari community" accountPrompt={<>Already have an account? <Link href="/sign-in">Sign in</Link></>}>
      <AuthForm mode="signUp" />
    </AuthPanel>
  );
}
