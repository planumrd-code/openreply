import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../app/generated/prisma/client";

const state = vi.hoisted(() => ({
  db: undefined as unknown as import("../app/generated/prisma/client").PrismaClient,
  send: vi.fn(),
  follows: vi.fn(),
  privateReply: vi.fn(),
  workspaceId: "ws" as string | null,
}));
vi.mock("@/lib/db/client", () => ({ get prisma() { return state.db; } }));
vi.mock("@/lib/auth", () => ({ getCurrentWorkspaceId: async () => state.workspaceId }));
vi.mock("web-push", async (original) => ({
  ...(await original<typeof import("web-push")>()),
  sendNotification: state.send,
}));
vi.mock("@/lib/instagram/provider", async (original) => ({
  ...(await original<typeof import("@/lib/instagram/provider")>()),
  createInstagramContext: async () => ({ provider: "META" }),
  getUserFollowStatus: state.follows,
  resolveRecipientName: async () => "ana",
  sendPrivateReply: state.privateReply,
}));

import { COMMENT_BURST_LIMIT, deliverAlert } from "../lib/alerts/deliver";
import { getPushKeys } from "../lib/alerts/push";
import { POST as reply } from "../app/api/alerts/[id]/reply/route";
import { GET as details } from "../app/api/alerts/[id]/route";
import { MetaApiError } from "../lib/instagram/provider";

const databaseUrl = process.env.TEST_DATABASE_URL;
const schema = `alerts_${randomBytes(4).toString("hex")}`;
let sql: Client;
let n = 0;

const comment = (over = {}) => ({
  accountId: "acc", kind: "COMMENT" as const, externalId: `c${++n}`, senderId: "p1",
  senderName: "ana", text: "me interesa", mediaId: "post", ...over,
});
const message = (over = {}) => ({
  accountId: "acc", kind: "MESSAGE" as const, externalId: `m${++n}`, senderId: "p1", text: "hola", ...over,
});
const sent = () => state.send.mock.calls.map(([sub, body]) => ({ to: sub.endpoint, ...JSON.parse(body) }));
const device = (id: string, level: "ALL" | "CAMPAIGN" | "MESSAGES", userId = "u") =>
  state.db.pushSubscription.create({ data: { userId, endpoint: id, p256dh: "k", auth: "a", level, locale: "es" } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (text: string) => ({ json: async () => ({ text }) }) as never;

describe.skipIf(!databaseUrl)("phone alerts on real PostgreSQL", () => {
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
    vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
    vi.stubEnv("ALLOWED_EMAILS", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.send.mockReset().mockResolvedValue({});
    state.follows.mockReset().mockResolvedValue(null);
    state.privateReply.mockReset().mockResolvedValue({ message_id: "x" });
    state.workspaceId = "ws";
    await state.db.user.deleteMany();
    for (const [user, ws] of [["u", "ws"], ["stranger", "other"]]) {
      await state.db.user.create({ data: { id: user, email: `${user}@example.test` } });
      await state.db.workspace.create({ data: { id: ws, name: ws, ownerId: user, members: { create: { userId: user } } } });
    }
    await state.db.instagramAccount.create({ data: { id: "acc", workspaceId: "ws", instagramId: "ig", username: "tienda", accessToken: "x" } });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  afterAll(async () => {
    await state.db?.$disconnect();
    await sql.query(`DROP SCHEMA "${schema}" CASCADE`);
    await sql.end();
  });

  it("tells who wrote, in the device's language, and links to the alert", async () => {
    await device("d", "ALL");
    state.follows.mockResolvedValue(false);
    await deliverAlert(message());
    const alert = await state.db.instagramAlert.findFirstOrThrow();
    expect(sent()).toEqual([{ to: "d", title: "@ana · No te sigue", body: "hola", url: `/inbox?alert=${alert.id}`, tag: "MESSAGE-acc-p1" }]);
  });

  it("does not claim someone is not a follower when Instagram does not say", async () => {
    await device("d", "ALL");
    await deliverAlert(comment());
    expect(sent()[0].title).toBe("@ana comentó");
  });

  it("notifies once when the same event arrives twice, even at the same time", async () => {
    await device("d", "ALL");
    const job = comment();
    await Promise.all([deliverAlert(job), deliverAlert(job), deliverAlert(job)]);
    await deliverAlert(job);
    expect(state.send).toHaveBeenCalledTimes(1);
  });

  it("respects what each device asked for", async () => {
    await Promise.all([device("all", "ALL"), device("campaign", "CAMPAIGN"), device("messages", "MESSAGES")]);
    await state.db.automation.create({ data: { workspaceId: "ws", instagramAccountId: "acc", name: "x", postId: "post", keywords: ["info"], dmMessage: "x" } });
    const recipients = async (job: Parameters<typeof deliverAlert>[0]) => {
      state.send.mockClear();
      await deliverAlert(job);
      return sent().map((s) => s.to).sort();
    };
    expect(await recipients(comment())).toEqual(["all"]);
    expect(await recipients(comment({ text: "info" }))).toEqual(["all", "campaign"]);
    expect(await recipients(comment({ text: "info", mediaId: "ad", originalMediaId: "post" }))).toEqual(["all", "campaign"]);
    expect(await recipients(comment({ text: "info", mediaId: "another" }))).toEqual(["all"]);
    expect(await recipients(message())).toEqual(["all", "campaign", "messages"]);
    await state.db.automation.updateMany({ data: { isActive: false } });
    expect(await recipients(comment({ text: "info" }))).toEqual(["all"]);
  });

  it("never reaches another workspace or someone who lost access", async () => {
    await device("stranger", "ALL", "stranger");
    await deliverAlert(message());
    expect(state.send).not.toHaveBeenCalled();
    expect(await state.db.instagramAlert.count()).toBe(0);
    await device("d", "ALL");
    vi.stubEnv("ALLOWED_EMAILS", "somebody@example.test");
    await deliverAlert(message());
    expect(state.send).not.toHaveBeenCalled();
  });

  it("pauses comments in a burst, says so once, and keeps messages coming", async () => {
    await device("d", "ALL");
    for (let i = 0; i < COMMENT_BURST_LIMIT + 5; i++) await deliverAlert(comment());
    expect(state.send).toHaveBeenCalledTimes(COMMENT_BURST_LIMIT + 1);
    expect(sent().at(-1).title).toBe("Muchos comentarios nuevos en @tienda");
    await deliverAlert(message());
    expect(sent().at(-1).body).toBe("hola");
  });

  it("forgets a device that is gone, and keeps one after a temporary failure", async () => {
    await Promise.all([device("gone", "ALL"), device("busy", "ALL")]);
    state.send.mockImplementation(async (sub) => { throw Object.assign(new Error("x"), { statusCode: sub.endpoint === "gone" ? 410 : 503 }); });
    await deliverAlert(message());
    expect((await state.db.pushSubscription.findMany()).map((d) => d.endpoint)).toEqual(["busy"]);
  });

  it("keeps a single key pair, with the private key encrypted", async () => {
    await state.db.pushKey.deleteMany();
    const keys = await Promise.all([getPushKeys(), getPushKeys(), getPushKeys()]);
    expect(new Set(keys.map((k) => k.publicKey)).size).toBe(1);
    expect(keys[0].encryptedPrivateKey.length).toBeGreaterThan(43);
  });

  async function newAlert() {
    await device("d", "ALL");
    await deliverAlert(comment());
    return (await state.db.instagramAlert.findFirstOrThrow()).id;
  }

  it("sends only one private reply per comment, even on a double tap", async () => {
    const id = await newAlert();
    const results = await Promise.all([reply(post("hola"), params(id)), reply(post("hola"), params(id))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(state.privateReply).toHaveBeenCalledTimes(1);
  });

  it("allows another try only when Instagram clearly refused", async () => {
    const id = await newAlert();
    state.privateReply.mockRejectedValueOnce(new MetaApiError(10, undefined, undefined, "window closed"));
    expect(await (await reply(post("hola"), params(id))).json()).toMatchObject({ code: "rejected", error: "window closed" });
    state.privateReply.mockRejectedValueOnce(new Error("network"));
    expect(await (await reply(post("hola"), params(id))).json()).toMatchObject({ code: "unconfirmed" });
    expect((await reply(post("hola"), params(id))).status).toBe(409);
  });

  it("hides alerts from other workspaces", async () => {
    const id = await newAlert();
    state.workspaceId = "other";
    expect((await details({} as never, params(id))).status).toBe(404);
    expect((await reply(post("hola"), params(id))).status).toBe(404);
    expect(state.privateReply).not.toHaveBeenCalled();
  });

  it("knows when a campaign already used the private reply", async () => {
    const id = await newAlert();
    expect((await (await details({} as never, params(id))).json()).data.replied).toBe(false);
    const { externalId } = await state.db.instagramAlert.findFirstOrThrow();
    await state.db.automation.create({ data: { id: "a", workspaceId: "ws", instagramAccountId: "acc", name: "x", keywords: [], dmMessage: "x" } });
    await state.db.dmLog.create({ data: { workspaceId: "ws", automationId: "a", instagramAccountId: "acc", commenterId: "p1", commentText: "x", commentId: externalId, status: "SENT" } });
    expect((await (await details({} as never, params(id))).json()).data.replied).toBe(true);
  });
});
