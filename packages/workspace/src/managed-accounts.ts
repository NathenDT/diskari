import { managedAccount, managedAccountCredentials, managedAccountGrant, type ManagedAccountCommand } from "@diskari/core";
import { useEffect, useRef, useState } from "react";

async function managedAccountRequest(
  url: string,
  getToken?: () => Promise<string>,
  options?: { command?: ManagedAccountCommand; signal?: AbortSignal },
) {
  const headers = new Headers();
  if (getToken) headers.set("Authorization", `Bearer ${await getToken()}`);
  if (options?.command) headers.set("Content-Type", "application/json");

  const response = await fetch(url, {
    method: options?.command ? "POST" : "GET",
    headers,
    body: options?.command ? JSON.stringify(options.command) : undefined,
    signal: options?.signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof data?.error === "string" ? data.error : "Couldn’t connect to managed accounts.");
  }
  return data as unknown;
}

export function useManagedAccounts(url: string, getToken?: () => Promise<string>) {
  const [accounts, setAccounts] = useState<ReturnType<typeof managedAccount.parse>[]>([]);
  const [credential, setCredential] = useState<{ email: string; token: string } | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const activeCommand = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    managedAccountRequest(url, getToken, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setAccounts(managedAccount.array().parse(data));
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [url, getToken, refresh]);

  function reload() {
    setError("");
    setLoading(true);
    setRefresh((current) => current + 1);
  }

  async function run(operation: () => Promise<void>) {
    if (activeCommand.current) return false;
    activeCommand.current = true;
    setPending(true);
    setError("");
    try {
      await operation();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t update managed accounts.");
      return false;
    } finally {
      activeCommand.current = false;
      setPending(false);
    }
  }

  async function create(email: string, password: string) {
    const credentials = managedAccountCredentials.safeParse({ email, password });
    if (!credentials.success) {
      setError("Enter a valid account email and a password of 12 to 72 characters.");
      return false;
    }
    return run(async () => {
      const data = await managedAccountRequest(url, getToken, { command: { action: "create", ...credentials.data } });
      const account = managedAccount.parse(data);
      setAccounts((current) => [account, ...current.filter((item) => item.id !== account.id)]);
    });
  }

  async function setGrant(account: ReturnType<typeof managedAccount.parse>, enabled: boolean) {
    return run(async () => {
      setCredential(null);
      const data = await managedAccountRequest(url, getToken, {
        command: { action: enabled ? "grant" : "revoke", accountId: account.id },
      });
      const { token, grantedAt } = managedAccountGrant.parse(data);
      setAccounts((current) => current.map((item) => item.id === account.id ? { ...item, grantedAt } : item));
      if (token) setCredential({ email: account.email, token });
    });
  }

  return { accounts, create, setGrant, credential, hideCredential: () => setCredential(null), error, pending, loading, reload };
}
