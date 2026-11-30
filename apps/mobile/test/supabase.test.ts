import { beforeEach, expect, it, vi } from "vitest";
import { installNativePkce } from "../src/pkce";

const mocks = vi.hoisted(() => ({
  digest: vi.fn(),
  random: vi.fn(),
  createClient: vi.fn(),
  storage: { getItem: vi.fn(), setItem: vi.fn() },
  platform: "web",
}));

vi.mock("expo-crypto", () => ({ digest: mocks.digest, getRandomValues: mocks.random }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: mocks.storage }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("react-native", () => ({ Platform: { get OS() { return mocks.platform; } } }));

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
});

it("installs the PKCE crypto fallbacks into an isolated native scope", async () => {
  const scope: Parameters<typeof installNativePkce>[0] = {};
  const message = new Uint8Array([104, 105]);
  const hash = new ArrayBuffer(32);
  mocks.digest.mockResolvedValue(hash);
  installNativePkce(scope);
  expect(scope.crypto?.getRandomValues).toBe(mocks.random);
  expect(scope.btoa?.("hi")).toBe("aGk=");
  expect(await scope.crypto?.subtle?.digest?.("SHA-256", message)).toBe(hash);
  expect(await scope.crypto?.subtle?.digest?.({ name: "SHA-256" }, message)).toBe(hash);
  expect(mocks.digest.mock.calls).toEqual([["SHA-256", message], ["SHA-256", message]]);
});

it("preserves existing platform crypto functions", () => {
  const scope = { crypto: { getRandomValues: vi.fn(), subtle: { digest: vi.fn() } }, btoa: vi.fn() };
  const initial = { ...scope, crypto: { ...scope.crypto } };
  installNativePkce(scope);
  expect(scope).toEqual(initial);
  expect(scope.crypto.getRandomValues).not.toBe(mocks.random);
});

it.each(["web", "android"])("uses PKCE and configures the appropriate storage on %s", async (platform) => {
  mocks.platform = platform;
  vi.stubEnv("EXPO_PUBLIC_SUPABASE_URL", "https://diskari.test");
  vi.stubEnv("EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
  const client = { auth: {} };
  mocks.createClient.mockReturnValue(client);
  const { supabase, nativeConfirmationUrl } = await import("../src/supabase");
  expect(supabase).toBe(client);
  expect(nativeConfirmationUrl).toBe("diskari://auth/callback");
  expect(mocks.createClient).toHaveBeenCalledWith("https://diskari.test", "test-publishable-key", {
    auth: {
      ...(platform === "android" ? { storage: mocks.storage } : {}),
      flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false,
    },
  });
});

it("leaves Supabase unavailable when either configuration value is missing", async () => {
  mocks.platform = "web";
  vi.stubEnv("EXPO_PUBLIC_SUPABASE_URL", "https://diskari.test");
  vi.stubEnv("EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY", undefined);
  expect((await import("../src/supabase")).supabase).toBeNull();
  expect(mocks.createClient).not.toHaveBeenCalled();
});
