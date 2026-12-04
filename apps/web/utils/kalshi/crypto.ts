import { constants, createPrivateKey, sign } from "node:crypto";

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
