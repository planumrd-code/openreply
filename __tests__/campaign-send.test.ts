import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  workspaceId: "ws" as string | null,
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  reserve: vi.fn(),
  release: vi.fn(),
  sendLink: vi.fn(),
  add: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentWorkspaceId: async () => m.workspaceId }));
vi.mock("@/lib/db/client", () => ({
  prisma: {
    automation: { findFirst: m.findFirst },
    dmLog: { create: m.create, update: m.update },
  },
}));
vi.mock("@/lib/billing/usage", () => ({
  reserveWorkspaceDMSend: m.reserve,
  releaseWorkspaceDMReservation: m.release,
}));
vi.mock("@/lib/queue/client", () => ({
  FOLLOWUP_JOB_NAME: "process-followup",
  getDMQueue: () => ({ add: m.add }),
}));
vi.mock("@/lib/instagram/provider", async (original) => ({
  ...(await original<typeof import("@/lib/instagram/provider")>()),
  createInstagramContext: async () => ({ provider: "META" }),
  sendDirectMessageWithLinkButton: m.sendLink,
}));

import { POST } from "../app/api/automations/send/route";
import { Prisma } from "../app/generated/prisma/client";
import { MetaApiError } from "../lib/instagram/provider";

const body = {
  automationId: "auto",
  recipientId: "p1",
  recipientName: "ana",
  requestId: "3f0e8f0e-6f0a-4b1f-9a55-0c8f5a6d7e10",
};
const post = (over = {}) => POST({ json: async () => ({ ...body, ...over }) } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.workspaceId = "ws";
  m.findFirst.mockResolvedValue({
    id: "auto",
    instagramAccountId: "acc",
    dmMessage: "Aquí tienes",
    linkButtonLabel: "Ver la guía",
    followUpEnabled: true,
    followUpMessage: "Sin prisa",
    followUpDelayMinutes: 240,
    instagramAccount: { instagramId: "ig1" },
    trackedLinks: [{ slug: "abc", label: null, destinationUrl: "https://x.test" }],
  });
  m.create.mockResolvedValue({ id: "log" });
  m.update.mockResolvedValue({});
  m.reserve.mockResolvedValue({ allowed: true, periodStart: null });
  m.release.mockResolvedValue({});
  m.sendLink.mockResolvedValue({});
  m.add.mockResolvedValue({});
});

describe("sending a campaign from the inbox", () => {
  it("sends the link button, logs it and schedules the follow-up", async () => {
    expect((await post()).status).toBe(200);
    expect(m.sendLink).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "p1",
        text: "Aquí tienes",
        buttons: [{ title: "Ver la guía", url: expect.stringMatching(/\/r\/abc\?r=/) }],
      })
    );
    expect(m.update.mock.calls[0][0].data).toMatchObject({ status: "SENT", dmDeliveryUnconfirmed: false });
    expect(m.add).toHaveBeenCalledWith(
      "process-followup",
      expect.objectContaining({ userId: "p1", automationId: "auto" }),
      { delay: 240 * 60_000, jobId: "followup_auto_p1" }
    );
  });

  it("only looks up active campaigns of the signed-in workspace", async () => {
    m.findFirst.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
    expect(m.findFirst.mock.calls[0][0].where).toEqual({ id: "auto", workspaceId: "ws", isActive: true });
    m.workspaceId = null;
    expect((await post()).status).toBe(401);
    m.workspaceId = "ws";
    expect((await post({ requestId: "x" })).status).toBe(400);
    expect(m.sendLink).not.toHaveBeenCalled();
  });

  it("does not send a repeated request twice", async () => {
    m.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "7" })
    );
    expect((await post()).status).toBe(409);
    expect(m.sendLink).not.toHaveBeenCalled();
    expect(m.release).toHaveBeenCalledTimes(1);
  });

  it("explains a closed 24-hour window and schedules nothing", async () => {
    m.sendLink.mockRejectedValue(
      new MetaApiError(10, 2534022, "t", "This message is sent outside of allowed window.")
    );
    const res = await post();
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("window_closed");
    expect(m.update.mock.calls[0][0].data).toMatchObject({ status: "FAILED", dmDeliveryUnconfirmed: false });
    expect(m.release).toHaveBeenCalledTimes(1);
    expect(m.add).not.toHaveBeenCalled();
  });

  it("keeps the claim when delivery is uncertain", async () => {
    m.sendLink.mockRejectedValue(new Error("socket hang up"));
    expect((await (await post()).json()).code).toBe("unconfirmed");
    expect(m.update.mock.calls[0][0].data).toMatchObject({ dmDeliveryUnconfirmed: true });
    expect(m.release).not.toHaveBeenCalled();
  });

  it("still reports success when only the follow-up fails to queue", async () => {
    m.add.mockRejectedValue(new Error("redis down"));
    expect((await post()).status).toBe(200);
  });
});
