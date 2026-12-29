"use client";

import { sharedPostQuery } from "@diskari/core";
import { ArrowRight } from "lucide-react";
import { useActionState, useState } from "react";
import { signIn, signUp } from "./actions";
import styles from "./auth.module.css";

const formModes = {
  signIn: { title: "Sign in", pending: "Signing in…", action: signIn, path: "/sign-in" },
  signUp: { title: "Create account", pending: "Creating account…", action: signUp, path: "/sign-up" },
};

export function AuthForm({ mode, sharedPost }: { mode: keyof typeof formModes; sharedPost?: string }) {
  const { title, pending: pendingLabel, action, path } = formModes[mode];
  const [state, submit, pending] = useActionState(action, null, path + sharedPostQuery(sharedPost));
  const [email, setEmail] = useState("");
  const creatingAccount = mode === "signUp";

  if (state && "confirmation" in state) {
    return (
      <div className={styles.confirmation} role="status">
        <h2>Check your email</h2>
        <p>Open the confirmation link in this browser to finish creating your account. If you already have an account, sign in instead.</p>
      </div>
    );
  }

  return (
    <form action={submit} className={styles.form} aria-busy={pending}>
      {sharedPost && <input type="hidden" name="sharedPost" value={sharedPost} />}
      <label className="field-label">
        Email address
        <input name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
          value={email} onChange={(event) => setEmail(event.target.value)} required />
      </label>
      <div className="field-label">
        <label htmlFor="auth-password">Password</label>
        <input id="auth-password" name="password" type="password" autoComplete={creatingAccount ? "new-password" : "current-password"}
          minLength={creatingAccount ? 8 : undefined} aria-describedby={creatingAccount ? "password-hint" : undefined} required />
        {creatingAccount && <span id="password-hint" className={styles.passwordHint}>Use at least 8 characters.</span>}
      </div>
      {state && <p className="notice error" role="alert">{state.error}</p>}
      <button className="primary-button" disabled={pending}>
        {pending ? pendingLabel : title}
        <ArrowRight size={17} aria-hidden="true" />
      </button>
    </form>
  );
}
