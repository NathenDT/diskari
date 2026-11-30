import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "../auth/auth-form";
import { AuthPanel } from "../auth/auth-panel";

export const metadata: Metadata = { title: "Create an account | Diskari" };

export default function SignUpPage() {
  return (
    <AuthPanel title="Create an account" accountPrompt={<>Already have an account? <Link href="/sign-in">Sign in</Link></>}>
      <AuthForm mode="signUp" />
    </AuthPanel>
  );
}
