import { authorNameFromEmail } from "@diskari/core";
import { useManagedAccounts } from "@diskari/workspace";
import { useState } from "react";
import { Text, View } from "react-native";
import { apiOrigin, mobileAccessToken } from "./context";
import { Button, Card, colors, Field, fonts, InlineMessage, Label } from "./ui";

export function ManagedAccountSettings() {
  if (!apiOrigin) return <Card title="Managed accounts" icon="people-outline">
    <InlineMessage error>Configure the Diskari API URL to manage accounts.</InlineMessage>
  </Card>;
  return <ManagedAccounts url={`${apiOrigin}/api/managed-accounts`} />;
}

function ManagedAccounts({ url }: { url: string }) {
  const { accounts, create, setGrant, credential, hideCredential, error, pending, loading, reload } = useManagedAccounts(url, mobileAccessToken);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function submit() {
    if (await create(email, password)) {
      setEmail("");
      setPassword("");
    }
  }

  return <Card title="Managed accounts" note="Create a separate Diskari sign-in and grant Codex access to it." icon="people-outline">
    <Field label="Account email" keyboardType="email-address" autoCapitalize="none" autoComplete="off"
      maxLength={254} value={email} onChangeText={setEmail} placeholder="market-lab@example.com" />
    <Field label="Account password" secureTextEntry autoComplete="new-password" maxLength={72}
      value={password} onChangeText={setPassword} />
    <Button onPress={() => void submit()} disabled={pending || loading}>Create managed account</Button>
    {loading && <Label muted>Loading managed accounts…</Label>}
    {error ? <><InlineMessage error>{error}</InlineMessage>
      <Button onPress={reload} disabled={pending || loading}>Refresh accounts</Button>
    </> : null}
    {credential && <View style={{ gap: 8 }}>
      <InlineMessage>Copy this Codex token for {credential.email} now. It’s only shown once.</InlineMessage>
      <Text selectable style={{ color: colors.ink, fontFamily: fonts.medium }} accessibilityLabel={`Codex token ${credential.token}`}>{credential.token}</Text>
      <Button onPress={hideCredential}>Hide token</Button>
    </View>}
    {accounts.map((account) => <View key={account.id} style={{ gap: 8, borderTopWidth: 1, borderColor: colors.line, paddingTop: 12 }}>
      <Label>{authorNameFromEmail(account.email)}</Label>
      <Label muted>{account.email}</Label>
      <Label muted>{account.grantedAt ? "Codex access active" : "Codex access off"}</Label>
      <Button disabled={pending || loading} onPress={() => void setGrant(account, true)}>
        {account.grantedAt ? "Replace token" : "Grant Codex access"}
      </Button>
      {account.grantedAt && <Button disabled={pending || loading} onPress={() => void setGrant(account, false)}>Revoke access</Button>}
    </View>)}
  </Card>;
}
