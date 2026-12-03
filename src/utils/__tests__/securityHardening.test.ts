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
import {
  isSafeRasterImageDataUrl,
  isSafeLocalFetchUrl,
  isSafeExternalHttpsUrl,
  isSafeRasterImageFile,
} from "../safeUrl";
import { isForbiddenSecretKey, validateConfig } from "../../sync/supabaseRemote";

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

describe("Security Hardening — Online Deployment Guards (XSS, Fetch, Supabase Keys)", () => {
  it("blocks SVG and scriptable URLs while permitting safe raster data URLs", () => {
    expect(isSafeRasterImageDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isSafeRasterImageDataUrl("data:image/jpeg;base64,/9j/4AAQ=")).toBe(true);
    expect(isSafeRasterImageDataUrl("data:image/webp;base64,UklGRh4=")).toBe(true);
    expect(isSafeRasterImageDataUrl("data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4=")).toBe(false);
    expect(isSafeRasterImageDataUrl("data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==")).toBe(false);
    expect(isSafeRasterImageDataUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeRasterImageDataUrl("https://evil.example/a.png")).toBe(false);
  });

  it("blocks external URLs in local PDF/image fetch helpers (SSRF/exfiltration defense)", () => {
    expect(isSafeLocalFetchUrl("blob:https://app.example/1234-5678")).toBe(true);
    expect(isSafeLocalFetchUrl("data:application/pdf;base64,JVBERi0xLjQK")).toBe(true);
    expect(isSafeLocalFetchUrl("/assets/sample.pdf")).toBe(true);
    expect(isSafeLocalFetchUrl("//evil.example/payload.pdf")).toBe(false);
    expect(isSafeLocalFetchUrl("https://evil.example/track.pdf")).toBe(false);
    expect(isSafeLocalFetchUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeLocalFetchUrl("javascript:alert(1)")).toBe(false);
  });

  it("blocks SVG image file uploads and validates external HTTPS links", () => {
    expect(isSafeRasterImageFile({ type: "image/png", name: "logo.png" })).toBe(true);
    expect(isSafeRasterImageFile({ type: "image/jpeg", name: "photo.jpg" })).toBe(true);
    expect(isSafeRasterImageFile({ type: "image/svg+xml", name: "evil.svg" })).toBe(false);
    expect(isSafeRasterImageFile({ type: "", name: "evil.svg" })).toBe(false);
    expect(isSafeRasterImageFile({ type: "text/html", name: "fake.png" })).toBe(false);

    expect(isSafeExternalHttpsUrl("https://www.gppb.gov.ph/")).toBe(true);
    expect(isSafeExternalHttpsUrl("http://insecure.example/")).toBe(false);
    expect(isSafeExternalHttpsUrl("javascript:alert(1)")).toBe(false);
  });

  it("refuses Supabase service_role and sb_secret_ keys in browser config", () => {
    const mkJwt = (role: string) =>
      `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${btoa(JSON.stringify({ role, iss: "supabase" })).replace(/=+$/, "")}.sig1234567890`;

    const serviceJwt = mkJwt("service_role");
    const anonJwt = mkJwt("anon");

    expect(isForbiddenSecretKey(serviceJwt)).toBe(true);
    expect(isForbiddenSecretKey("sb_secret_abc12345678901234567890")).toBe(true);
    expect(isForbiddenSecretKey(anonJwt)).toBe(false);
    expect(isForbiddenSecretKey("sb_publishable_abc12345678901234567890")).toBe(false);

    expect(validateConfig({ url: "https://abcd1234.supabase.co", anonKey: serviceJwt })).toMatch(/service_role/i);
    expect(validateConfig({ url: "https://abcd1234.supabase.co", anonKey: "sb_secret_12345678901234567890" })).toMatch(/service_role/i);
    expect(validateConfig({ url: "https://evil.example", anonKey: anonJwt })).toMatch(/Supabase project URLs/i);
    expect(validateConfig({ url: "https://abcd1234.supabase.co", anonKey: anonJwt })).toBeNull();
  });
});
