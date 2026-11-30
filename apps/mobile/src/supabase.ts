import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { fromByteArray } from "base64-js";
import { type CryptoDigestAlgorithm, digest, getRandomValues } from "expo-crypto";
import { Platform } from "react-native";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (Platform.OS !== "web") {
  // Supabase uses these Web Crypto APIs to generate its SHA-256 PKCE challenge.
  if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: {} });
  if (!globalThis.crypto.getRandomValues) {
    Object.defineProperty(globalThis.crypto, "getRandomValues", { value: getRandomValues });
  }
  if (!globalThis.crypto.subtle?.digest) {
    Object.defineProperty(globalThis.crypto, "subtle", {
      value: {
        digest: (algorithm: CryptoDigestAlgorithm | { name: CryptoDigestAlgorithm }, data: BufferSource) =>
          digest(typeof algorithm === "string" ? algorithm : algorithm.name, data),
      },
    });
  }
  globalThis.btoa ??= (binary) => fromByteArray(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}

export const nativeConfirmationUrl = "diskari://auth/callback";

export const supabase = url && publishableKey ? createClient(url, publishableKey, {
  auth: {
    ...(Platform.OS !== "web" ? { storage: AsyncStorage } : {}),
    flowType: "pkce",
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
}) : null;
