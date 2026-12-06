import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const SECRET_PREFIX = "secret:v1.";

function encryptionKey(): Buffer {
  const raw = process.env["USER_SECRETS_ENCRYPTION_KEY"]?.trim();
  if (!raw) {
    throw new Error("USER_SECRETS_ENCRYPTION_KEY is required to save or use encrypted user keys.");
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("USER_SECRETS_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }
  return key;
}

export function isEncryptedUserSecret(value: string): boolean {
  return value.startsWith(SECRET_PREFIX);
}

export function encryptUserSecret(value: string): string {
  const key = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `${SECRET_PREFIX}${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function protectStoredUserSecret(value: string): string {
  return isEncryptedUserSecret(value) ? value : encryptUserSecret(value);
}

export function decryptUserSecret(value: string): string {
  if (!isEncryptedUserSecret(value)) return value;
  const [ivText, tagText, encryptedText, extra] = value.slice(SECRET_PREFIX.length).split(".");
  if (!ivText || !tagText || !encryptedText || extra) {
    throw new Error("Saved user key has an invalid encrypted format.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(ivText, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  try {
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedText, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Saved user key could not be decrypted. Verify USER_SECRETS_ENCRYPTION_KEY.");
  }
}
