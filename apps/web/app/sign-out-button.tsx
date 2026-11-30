"use client";

import { useActionState } from "react";
import { signOut } from "./auth/actions";

export function SignOutButton({ disabled }: { disabled: boolean }) {
  const [error, submit, pending] = useActionState(signOut, null);

  return (
    <form action={submit} className="sign-out-form">
      <button className="secondary-button account-button" disabled={pending || disabled}>
        {pending ? "Signing out…" : "Sign out"}
      </button>
      {error && <p className="notice error" role="alert">{error}</p>}
    </form>
  );
}
