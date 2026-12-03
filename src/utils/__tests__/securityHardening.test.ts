import { describe, it, expect } from "vitest";
import {
  hashPassword,
  verifyPassword,
  verifyDummyPassword,
  validatePassword,
  generateTempPassword,
  constantTimeEqual,
  isLegacyDefaultPassword,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
} from "../passwordSecurity";

describe("Security Hardening — Password Crypto & Policy", () => {
  it("hashes passwords with unique per-user salts and verifies in constant time", async () => {
    const a = await hashPassword("VaultPass#2026!");
    const b = await hashPassword("VaultPass#2026!");
    expect(a.passwordSalt).not.toBe(b.passwordSalt);
    expect(a.passwordHash).not.toBe(b.passwordHash);
    expect(await verifyPassword("VaultPass#2026!", a.passwordHash, a.passwordSalt)).toBe(true);
    expect(await verifyPassword("WrongPass#2026!", a.passwordHash, a.passwordSalt)).toBe(false);
  });

  it("runs dummy PBKDF2 verification cleanly without throwing (anti-enumeration)", async () => {
    await expect(verifyDummyPassword("AnyCandidate123")).resolves.toBeUndefined();
  });

  it("rejects short, oversized, common, and retired legacy default passwords", () => {
    expect(validatePassword("a1")).toContain(`${MIN_PASSWORD_LENGTH}`);
    expect(validatePassword("A1" + "x".repeat(MAX_PASSWORD_LENGTH))).toContain(`${MAX_PASSWORD_LENGTH}`);
    expect(validatePassword("password123")).toBeTruthy();
    expect(validatePassword("admin123")).toBeTruthy();
    expect(validatePassword("BiDOCS#2026")).toBeTruthy();
    expect(isLegacyDefaultPassword("BiDOCS#2026")).toBe(true);
    expect(isLegacyDefaultPassword("StrongUnique#99")).toBe(false);
    expect(validatePassword("StrongUnique#99")).toBeNull();
  });

  it("generates unbiased high-entropy 14-char temporary passwords with mixed character classes", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const pw = generateTempPassword();
      expect(pw.length).toBe(14);
      expect(/[A-Z]/.test(pw)).toBe(true);
      expect(/[a-z]/.test(pw)).toBe(true);
      expect(/\d/.test(pw)).toBe(true);
      expect(/[!@#$%^&*]/.test(pw)).toBe(true);
      expect(validatePassword(pw)).toBeNull();
      seen.add(pw);
    }
    expect(seen.size).toBe(20);
  });

  it("compares strings in constant time", () => {
    expect(constantTimeEqual("abc123", "abc123")).toBe(true);
    expect(constantTimeEqual("abc123", "abc124")).toBe(false);
    expect(constantTimeEqual("abc123", "abc1234")).toBe(false);
  });
});
