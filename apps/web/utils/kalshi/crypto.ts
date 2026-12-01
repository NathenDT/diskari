import {
  constants, createCipheriv, createDecipheriv, createHash, createPrivateKey, randomBytes, sign,
} from "node:crypto";

const configured = "Kalshi credential storage is not configured.";

function secretKey() {
  const secret = process.env.KALSHI_SECRETS_KEY;
  if (!secret) return null;
  return createHash("sha256").update(secret).digest();
}

export function assertPrivateKey(pem: string) {
  const text = pem.trim();
  let key;
  try {
    key = createPrivateKey(text);
  } catch {
    throw new Error("Paste a Kalshi private key in PEM format.");
  }
  if (key.asymmetricKeyType !== "ed25519" && key.asymmetricKeyType !== "rsa") {
    throw new Error("Use an Ed25519 or RSA Kalshi private key.");
  }
  return text;
}

export function encryptPrivateKey(pem: string) {
  const key = secretKey();
  if (!key) throw new Error(configured);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(pem, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

export function decryptPrivateKey(encoded: string) {
  const key = secretKey();
  if (!key) throw new Error(configured);
  const raw = Buffer.from(encoded, "base64");
  if (raw.length < 29) throw new Error("The stored Kalshi key could not be read.");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

export function signKalshiRequest(privateKeyPem: string, timestamp: string, method: string, path: string) {
  const key = createPrivateKey(privateKeyPem);
  const message = Buffer.from(`${timestamp}${method}${path}`);
  const signature = key.asymmetricKeyType === "ed25519"
    ? sign(null, message, key)
    : sign("sha256", message, {
      key,
      padding: constants.RSA_PKCS1_PSS_PADDING,
      saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
    });
  return signature.toString("base64");
}
