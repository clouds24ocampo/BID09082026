// Password hashing (PBKDF2-SHA256, per-user salt) and policy helpers. Plaintext passwords are never stored.
import { sha256Hex } from "./auditStore";

const ITERATIONS = 210_000;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

// Irreversible SHA-256 digest of the retired legacy default password (never stored in plaintext).
const LEGACY_DEFAULT_PASSWORD_HASH =
  "81e03d7dfed87f3f622fe962aeecfacbc16687239372a4ea948b57beb57c4fe9";

// Fixed dummy salt used to equalize PBKDF2 timing when an email does not exist (anti-enumeration).
const DUMMY_SALT = new Uint8Array([
  0x42, 0x69, 0x44, 0x4f, 0x43, 0x53, 0x2d, 0x54,
  0x69, 0x6d, 0x69, 0x6e, 0x67, 0x2d, 0x50, 0x72,
]);

const COMMON_WEAK_PASSWORDS = new Set([
  "password1",
  "password12",
  "password123",
  "12345678a",
  "123456789a",
  "qwerty123",
  "admin123",
  "admin1234",
  "welcome1",
  "welcome123",
  "letmein1",
  "abc12345",
  "abcd1234",
]);

/** Constant-time string equality to avoid timing side channels. */
export const constantTimeEqual = (a: string, b: string): boolean => {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
};

/** Checks whether a candidate matches the retired legacy default password without storing it in plaintext. */
export const isLegacyDefaultPassword = (password: string): boolean =>
  constantTimeEqual(sha256Hex(password), LEGACY_DEFAULT_PASSWORD_HASH);

const toB64 = (buf: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(buf)));

const fromB64 = (b64: string): Uint8Array =>
  Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const derive = async (password: string, salt: Uint8Array): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: ITERATIONS },
    key,
    256,
  );
  return toB64(bits);
};

export const hashPassword = async (
  password: string,
): Promise<{ passwordHash: string; passwordSalt: string }> => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { passwordHash: await derive(password, salt), passwordSalt: toB64(salt) };
};

export const verifyPassword = async (
  password: string,
  passwordHash: string,
  passwordSalt: string,
): Promise<boolean> => {
  if (!password || password.length > MAX_PASSWORD_LENGTH) return false;
  try {
    const candidate = await derive(password, fromB64(passwordSalt));
    return constantTimeEqual(candidate, passwordHash);
  } catch {
    return false;
  }
};

/** Runs an identical PBKDF2 derivation on unknown emails so login timing never leaks account existence. */
export const verifyDummyPassword = async (password: string): Promise<void> => {
  const bounded = (password || "dummy").slice(0, MAX_PASSWORD_LENGTH);
  try {
    await derive(bounded, DUMMY_SALT);
  } catch {
    /* ignore */
  }
};

/** Returns an error message, or null when the password is acceptable. */
export const validatePassword = (password: string): string | null => {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must not exceed ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (isLegacyDefaultPassword(password) || COMMON_WEAK_PASSWORDS.has(password.toLowerCase())) {
    return "That password is too common or publicly known. Choose a stronger one.";
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must contain at least one letter and one number.";
  }
  return null;
};

/** Unbiased CSPRNG integer in [0, max) using rejection sampling. */
const randomInt = (max: number): number => {
  const limit = Math.floor(256 / max) * max;
  const buf = new Uint8Array(1);
  let val = 256;
  while (val >= limit) {
    crypto.getRandomValues(buf);
    val = buf[0];
  }
  return val % max;
};

const pickChar = (charset: string): string => charset[randomInt(charset.length)];

/** One-time high-entropy temporary password shown to the approver who resets or creates an account. */
export const generateTempPassword = (): string => {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*";
  const all = upper + lower + digits + symbols;

  const chars = [
    pickChar(upper),
    pickChar(lower),
    pickChar(digits),
    pickChar(symbols),
  ];
  while (chars.length < 14) {
    chars.push(pickChar(all));
  }
  // Fisher-Yates shuffle with unbiased CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
};
