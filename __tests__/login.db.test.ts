import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../app/generated/prisma/client";

const state = vi.hoisted(() => ({
  db: undefined as unknown as import("../app/generated/prisma/client").PrismaClient,
  jar: new Map<string, string>(),
}));
vi.mock("@/lib/db/client", () => ({ get prisma() { return state.db; } }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => state.jar.has(name) ? { name, value: state.jar.get(name)! } : undefined,
    set: (name: string, value: string) => void state.jar.set(name, value),
  }),
}));

import { requestLoginCode, verifyLoginCode, MAX_CODE_ATTEMPTS, MAX_CODES_PER_DAY, MAX_CODES_PER_HOUR } from "../lib/login/email-code";
import { finishPasskeyLogin, finishPasskeyRegistration, startPasskeyLogin, startPasskeyRegistration } from "../lib/login/passkey";
import { startSession } from "../lib/login/session";

const databaseUrl = process.env.TEST_DATABASE_URL;
const schema = `login_${randomBytes(4).toString("hex")}`;
const EMAIL = "owner@example.test";
let sql: Client;

describe.skipIf(!databaseUrl)("sign-in on real PostgreSQL", () => {
  beforeAll(async () => {
    sql = new Client({ connectionString: databaseUrl });
    await sql.connect();
    await sql.query(`CREATE SCHEMA "${schema}"`);
    await sql.query(`SET search_path TO "${schema}"`);
    const root = path.join(__dirname, "..", "prisma", "migrations");
    for (const dir of readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
      await sql.query(readFileSync(path.join(root, dir, "migration.sql"), "utf8"));
    }
    state.db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }, { schema }) });
  });
  beforeEach(async () => {
    vi.stubEnv("NEXTAUTH_SECRET", "test-secret-test-secret");
    vi.stubEnv("NEXTAUTH_URL", "https://panel.example.test");
    vi.stubEnv("ALLOWED_EMAILS", EMAIL);
    state.jar.clear();
    await state.db.loginChallenge.deleteMany();
    await state.db.user.deleteMany();
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    await state.db?.$disconnect();
    await sql.query(`DROP SCHEMA "${schema}" CASCADE`);
    await sql.end();
  });

  const send = vi.fn<(to: string, code: string) => Promise<void>>(async () => {});
  async function getCode(email = EMAIL) {
    send.mockClear();
    const result = await requestLoginCode(email, send);
    return { result, code: send.mock.calls[0]?.[1] };
  }
  const wrong = (code: string) => (code === "000000" ? "000001" : "000000");
  const age = (ms: number) =>
    sql.query(`UPDATE "LoginChallenge" SET "createdAt" = "createdAt" - $1::interval`, [`${ms} milliseconds`]);

  it("creates the account and workspace on the first sign-in, once", async () => {
    const { code } = await getCode("  Owner@Example.test ");
    expect(code).toMatch(/^\d{6}$/);
    const result = await verifyLoginCode(code!);
    expect(result).toHaveProperty("userId");
    expect(await state.db.workspaceMember.count()).toBe(1);
    expect(await verifyLoginCode(code!)).toEqual({ error: "expired" });
  });

  it("signs an existing user in to the same account", async () => {
    const user = await state.db.user.create({ data: { email: EMAIL } });
    expect(await verifyLoginCode((await getCode()).code!)).toEqual({ userId: user.id });
  });

  it("never stores the code itself", async () => {
    const { code } = await getCode();
    const row = await state.db.loginChallenge.findFirstOrThrow();
    expect(row.secret).not.toContain(code);
  });

  it("answers the same for an address without access, but sends nothing", async () => {
    const { result, code } = await getCode("stranger@example.test");
    expect(result).toBe("sent");
    expect(code).toBeUndefined();
  });

  it("stops accepting the right code after too many wrong ones, even in parallel", async () => {
    const { code } = await getCode();
    const results = await Promise.all(
      Array.from({ length: 12 }, () => verifyLoginCode(wrong(code!)))
    );
    expect(results.every((r) => "error" in r)).toBe(true);
    expect((await state.db.loginChallenge.findFirstOrThrow()).attempts).toBe(MAX_CODE_ATTEMPTS);
    expect(await verifyLoginCode(code!)).toEqual({ error: "expired" });
  });

  it("rejects an expired code and one from another browser", async () => {
    const { code } = await getCode();
    const cookies = new Map(state.jar);
    state.jar.clear();
    expect(await verifyLoginCode(code!)).toEqual({ error: "expired" });
    cookies.forEach((value, name) => state.jar.set(name, value));
    await state.db.loginChallenge.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await verifyLoginCode(code!)).toEqual({ error: "expired" });
  });

  it("lets only one of two simultaneous correct answers in", async () => {
    const { code } = await getCode();
    const results = await Promise.all([verifyLoginCode(code!), verifyLoginCode(code!)]);
    expect(results.filter((r) => "userId" in r)).toHaveLength(1);
  });

  it("limits how many codes are sent, including parallel requests", async () => {
    const burst = await Promise.all(Array.from({ length: 5 }, () => requestLoginCode(EMAIL, send)));
    expect(burst.filter((r) => r === "sent")).toHaveLength(1);
    for (let i = 1; i < MAX_CODES_PER_HOUR; i++) {
      await age(60_000);
      expect((await getCode()).result).toBe("sent");
    }
    await age(60_000);
    expect((await getCode()).result).toBe("rate_limited");
    await age(60 * 60_000);
    expect((await getCode()).result).toBe("sent");
    await state.db.loginChallenge.createMany({
      data: Array.from({ length: MAX_CODES_PER_DAY }, (_, i) => ({
        id: `old-${i}`, kind: "EMAIL_CODE" as const, email: EMAIL, secret: "x",
        expiresAt: new Date(0), createdAt: new Date(Date.now() - 5 * 60 * 60_000),
      })),
    });
    await age(2 * 60 * 60_000);
    expect((await getCode()).result).toBe("rate_limited");
  });

  it("writes the cookie name Auth.js reads on https", async () => {
    const user = await state.db.user.create({ data: { email: EMAIL } });
    await startSession(user.id);
    const token = state.jar.get("__Secure-authjs.session-token");
    expect((await state.db.session.findFirstOrThrow()).sessionToken).toBe(token);
  });

  it("asks for verified passkeys on this deployment's own domain", async () => {
    const user = await state.db.user.create({ data: { email: EMAIL } });
    const registration = await startPasskeyRegistration(user);
    expect(registration?.rp.id).toBe("panel.example.test");
    expect(registration?.authenticatorSelection?.userVerification).toBe("required");
    const login = await startPasskeyLogin();
    expect(login.rpId).toBe("panel.example.test");
    expect(login.allowCredentials ?? []).toEqual([]);
  });

  it("will not finish a passkey registration started by someone else", async () => {
    const user = await state.db.user.create({ data: { email: EMAIL } });
    await startPasskeyRegistration(user);
    expect(await finishPasskeyRegistration("other-user", {} as never, "x")).toBe(false);
    expect(await state.db.passkey.count()).toBe(0);
  });

  it("refuses an unknown passkey and one whose owner lost access", async () => {
    const user = await state.db.user.create({ data: { email: "former@example.test" } });
    await state.db.passkey.create({
      data: { userId: user.id, credentialId: "abc", publicKey: new Uint8Array([1]), name: "Mac" },
    });
    await startPasskeyLogin();
    expect(await finishPasskeyLogin({ id: "missing" } as never)).toBeNull();
    await startPasskeyLogin();
    expect(await finishPasskeyLogin({ id: "abc" } as never)).toBeNull();
  });
});
