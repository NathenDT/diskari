"use client";

import { useActionState } from "react";
import { signOut } from "./auth/actions";

export function SignOutButton({ disabled, className = "secondary-button", menuitem = false }: { disabled: boolean; className?: string; menuitem?: boolean }) {
  const [error, submit, pending] = useActionState(signOut, null);

  return (
    <form action={submit} className="sign-out-form" role={menuitem ? "none" : undefined}>
      <button className={className} type="submit" role={menuitem ? "menuitem" : undefined} disabled={pending || disabled}>
        {pending ? "Signing out…" : "Sign out"}
      </button>
      {error && <p className="notice error" role="alert">{error}</p>}
    </form>
  );
}
