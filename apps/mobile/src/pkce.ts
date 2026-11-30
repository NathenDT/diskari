import { fromByteArray } from "base64-js";
import { type CryptoDigestAlgorithm, digest, getRandomValues } from "expo-crypto";

type CryptoScope = {
  crypto?: { getRandomValues?: Crypto["getRandomValues"]; subtle?: { digest?: SubtleCrypto["digest"] } };
  btoa?: typeof globalThis.btoa;
};

export function installNativePkce(scope: CryptoScope) {
  // Supabase uses these Web Crypto APIs to generate its SHA-256 PKCE challenge.
  const crypto = scope.crypto ?? {};
  if (!scope.crypto) Object.defineProperty(scope, "crypto", { value: crypto });
  if (!crypto.getRandomValues) {
    Object.defineProperty(crypto, "getRandomValues", { value: getRandomValues });
  }
  if (!crypto.subtle?.digest) {
    Object.defineProperty(crypto, "subtle", {
      value: {
        digest: (algorithm: CryptoDigestAlgorithm | { name: CryptoDigestAlgorithm }, data: BufferSource) =>
          digest(typeof algorithm === "string" ? algorithm : algorithm.name, data),
      },
    });
  }
  scope.btoa ??= (binary) => fromByteArray(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}
