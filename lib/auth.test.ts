import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  env: {},
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
}));

import { hashPassword, verifyPassword } from "./auth";

describe("hashPassword and verifyPassword", () => {
  it("hashes a password with pbkdf2_sha256 format and verifies correctly", async () => {
    const hash = await hashPassword("MySecretPass123!");

    expect(hash).toMatch(/^pbkdf2_sha256\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    await expect(verifyPassword("MySecretPass123!", hash)).resolves.toBe(true);
    await expect(verifyPassword("WrongPassword", hash)).resolves.toBe(false);
  });

  it("uses a unique random salt for the same password", async () => {
    const hash1 = await hashPassword("SamePassword!");
    const hash2 = await hashPassword("SamePassword!");

    expect(hash1).not.toBe(hash2);
    await expect(verifyPassword("SamePassword!", hash1)).resolves.toBe(true);
    await expect(verifyPassword("SamePassword!", hash2)).resolves.toBe(true);
  });

  it("returns false instead of throwing for malformed stored hashes", async () => {
    await expect(verifyPassword("anything", "")).resolves.toBe(false);
    await expect(verifyPassword("anything", "plain-text-hash")).resolves.toBe(
      false,
    );
    await expect(
      verifyPassword("anything", "pbkdf2_sha256$500$abcd$1234"),
    ).resolves.toBe(false);
    await expect(
      verifyPassword("anything", "pbkdf2_sha256$100000$abc$1234"),
    ).resolves.toBe(false);
  });
});
