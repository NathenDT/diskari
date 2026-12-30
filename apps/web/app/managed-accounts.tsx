"use client";

import { authorNameFromEmail } from "@diskari/core";
import { useManagedAccounts } from "@diskari/workspace";
import { Users } from "lucide-react";
import { useState, type FormEvent } from "react";

export function ManagedAccounts() {
  const { accounts, create, setGrant, credential, hideCredential, error, pending, loading, reload } = useManagedAccounts("/api/managed-accounts");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await create(email, password)) {
      setEmail("");
      setPassword("");
    }
  }

  return <section className="panel account-panel managed-accounts">
    <div className="panel-heading">
      <span className="feature-icon"><Users size={16} aria-hidden="true" /></span>
      <div><h2>Managed accounts</h2><p>Create a separate Diskari sign-in and grant Codex access to it.</p></div>
    </div>
    <form className="key-form" onSubmit={submit}>
      <label className="field-label">Account email
        <input type="email" autoComplete="off" required maxLength={254} value={email}
          placeholder="market-lab@example.com" onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label className="field-label">Account password
        <input type="password" autoComplete="new-password" required minLength={12} maxLength={72}
          value={password} onChange={(event) => setPassword(event.target.value)} />
      </label>
      <div><button className="secondary-button" type="submit" disabled={pending || loading}>Create managed account</button></div>
    </form>
    {loading && <p className="key-status" role="status">Loading managed accounts…</p>}
    {error && <div className="key-form">
      <p className="field-error" role="alert">{error}</p>
      <div><button type="button" className="secondary-button" disabled={loading || pending} onClick={reload}>Refresh accounts</button></div>
    </div>}
    {credential && <div className="key-form managed-account-token">
      <p role="status">Copy this Codex token for {credential.email} now. It’s only shown once.</p>
      <label className="field-label">Codex token
        <input className="managed-account-token-input" type="text" readOnly autoComplete="off" spellCheck={false}
          value={credential.token} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <div><button className="secondary-button" type="button" onClick={hideCredential}>Hide token</button></div>
    </div>}
    {accounts.length > 0 && <ul className="managed-account-list">
      {accounts.map((account) => <li key={account.id}>
        <div>
          <strong>{authorNameFromEmail(account.email)}</strong>
          <p>{account.email}</p>
          <p>{account.grantedAt ? "Codex access active" : "Codex access off"}</p>
        </div>
        <div className="button-row">
          <button type="button" className="secondary-button" disabled={pending || loading}
            aria-label={`${account.grantedAt ? "Replace Codex token" : "Grant Codex access"} for ${account.email}`}
            onClick={() => void setGrant(account, true)}>{account.grantedAt ? "Replace token" : "Grant Codex access"}</button>
          {account.grantedAt && <button type="button" className="secondary-button" disabled={pending || loading}
            aria-label={`Revoke Codex access for ${account.email}`}
            onClick={() => void setGrant(account, false)}>Revoke access</button>}
        </div>
      </li>)}
    </ul>}
  </section>;
}
