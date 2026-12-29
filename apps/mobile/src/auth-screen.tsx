import type { AuthError } from "@supabase/supabase-js";
import { createURL } from "expo-linking";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { SessionLoading, useSession } from "./session";
import { storeAuthSharedPost } from "./shared-post-auth";
import { nativeConfirmationUrl, supabase } from "./supabase";
import { mobileTradingProfile } from "./trading-profile";
import { Button, Field, Heading, InlineMessage, Label, layout, Page } from "./ui";

function authErrorMessage(error: AuthError, signingUp: boolean) {
  if (error.status === 429) return "Too many attempts. Wait a moment and try again.";
  if (error.code === "email_address_not_authorized") return "This email address can’t receive a confirmation from Diskari yet.";
  if (error.code === "email_not_confirmed") return "Check your email and confirm your address before signing in.";
  if (error.code === "weak_password") return "Choose a stronger password and try again.";
  if (error.code === "invalid_credentials") return "Couldn’t sign in. Check your email address and password.";
  return signingUp ? "Couldn’t create your account. Try again shortly." : "Sign-in is temporarily unavailable. Try again shortly.";
}

export function AuthScreen({ mode, confirmationFailed = false, preview }: {
  mode: "sign-up" | "sign-in";
  confirmationFailed?: boolean;
  preview?: { postId: string; switchMode: () => void; goBack: () => void };
}) {
  const { loading } = useSession();
  const router = useRouter();
  const signingUp = mode === "sign-up";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState(false);

  async function submit() {
    if (!supabase || pending) return;
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || password.length < (signingUp ? 8 : 1)) {
      setError(signingUp ? "Enter a valid email address and a password of at least 8 characters." : "Enter a valid email address and password.");
      return;
    }

    setError("");
    setPending(true);
    try {
      if (signingUp) {
        const emailRedirectTo = Platform.OS === "web" ? createURL("auth/callback") : nativeConfirmationUrl;
        const { data, error: authError } = await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo } });
        if (authError && authError.code !== "user_already_exists" && authError.code !== "email_exists") {
          setError(authErrorMessage(authError, true));
        } else if (!data.session) {
          if (!authError) await storeAuthSharedPost(preview?.postId).catch(() => {});
          setPassword("");
          setConfirmation(true);
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: address, password });
        if (authError) setError(authErrorMessage(authError, false));
      }
    } catch {
      setError("Couldn’t reach Diskari. Try again shortly.");
    } finally {
      setPending(false);
    }
  }

  if (loading) return <SessionLoading />;

  return <Page brand standalone>
    <View style={[layout.panel, styles.panel]}>
      <Heading title={signingUp ? "Create an account" : "Sign in"}
        subtitle={signingUp && mobileTradingProfile() === "public" ? "Save your strategies and share them with the Diskari community" : "Open your saved bots and strategy revisions"} />
      {confirmationFailed && <InlineMessage error>The confirmation link couldn’t sign you in. If your email is confirmed, sign in with your password.</InlineMessage>}
      {!supabase ? <InlineMessage error>Account access is unavailable. Supabase isn’t configured.</InlineMessage> : confirmation ? (
        <InlineMessage>Check your email. Open the confirmation link on this device to finish creating your account.</InlineMessage>
      ) : (
        <View style={layout.stack}>
          <Field label="Email address" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none"
            autoComplete="email" editable={!pending} />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none"
            autoComplete={signingUp ? "new-password" : "current-password"} editable={!pending} />
          {signingUp && <Label muted>Use at least 8 characters.</Label>}
          {error !== "" && <InlineMessage error>{error}</InlineMessage>}
          <Button variant="primary" disabled={pending} onPress={submit}>
            {signingUp ? (pending ? "Creating account…" : "Create account") : (pending ? "Signing in…" : "Sign in")}
          </Button>
        </View>
      )}
      <View style={layout.row}>
        <Label muted>{signingUp ? "Already have an account?" : "New to Diskari?"}</Label>
        <Button variant="text" onPress={preview?.switchMode ?? (() => router.replace(signingUp ? "/sign-in" : "/sign-up"))}>
          {signingUp ? "Sign in" : "Create an account"}
        </Button>
      </View>
    </View>
    <Button variant="text" icon="arrow-back" style={styles.back} onPress={preview?.goBack ?? (() => router.dismissTo("/"))}>
      {preview ? "Back to shared bot" : "Back to home"}
    </Button>
  </Page>;
}

const styles = StyleSheet.create({
  panel: { padding: 16, gap: 16 },
  back: { alignSelf: "flex-start" },
});
