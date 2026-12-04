import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { Platform } from "react-native";
import { installNativePkce } from "./pkce";
import { mobileTradingProfile } from "./trading-profile";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (Platform.OS !== "web") installNativePkce(globalThis);

export const nativeConfirmationUrl = mobileTradingProfile() === "beta" ? "diskari-beta://auth/callback" : "diskari://auth/callback";

export const supabase = url && publishableKey ? createClient(url, publishableKey, {
  auth: {
    ...(Platform.OS !== "web" ? { storage: AsyncStorage } : {}),
    flowType: "pkce",
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
}) : null;
