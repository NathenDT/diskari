import { z } from "zod";
import { assertPrivateKey } from "./crypto";

export function readAppKey() {
  const keyId = process.env.KALSHI_ACCESS_KEY_ID?.trim() ?? "";
  const pem = (process.env.KALSHI_PRIVATE_KEY ?? "").trim().replace(/\\n/g, "\n");
  if (!keyId || !pem || !z.uuid().safeParse(keyId).success) return null;
  try {
    return { keyId, privateKey: assertPrivateKey(pem) };
  } catch {
    throw new Error("The app Kalshi key could not be read.");
  }
}
