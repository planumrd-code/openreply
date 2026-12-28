import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db/client", () => ({ prisma: {} }));
import { parseAlertEvents } from "../lib/alerts/events";
import { isPushEndpoint } from "../lib/alerts/push";

describe("isPushEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://web.push.apple.com/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-by3p.notify.windows.com/w/?token=abc",
  ])("accepts %s", (url) => expect(isPushEndpoint(url)).toBe(true));
  it.each([
    "http://fcm.googleapis.com/x",
    "https://localhost/x",
    "https://169.254.169.254/latest",
    "https://fcm.googleapis.com.evil.example/x",
    "https://evilpush.apple.com/x",
    "https://fcm.googleapis.com@evil.example/x",
    "https://fcm.googleapis.com:8443/x",
    "nonsense",
  ])("refuses %s", (url) => expect(isPushEndpoint(url)).toBe(false));
});

describe("parseAlertEvents", () => {
  const entry = (messaging: object[]) => ({
    object: "instagram",
    entry: [{ id: "ig", time: 1, messaging }],
  }) as Parameters<typeof parseAlertEvents>[0];
  const from = { sender: { id: "p1" }, recipient: { id: "ig" } };

  it("includes photos, which have no text", () => {
    expect(parseAlertEvents(entry([{ ...from, message: { mid: "m1", attachments: [{ type: "image" }] } }])))
      .toEqual([{ instagramId: "ig", kind: "MESSAGE", externalId: "m1", senderId: "p1", text: "" }]);
  });
  it("ignores our own messages, deletions, reads and button taps", () => {
    expect(parseAlertEvents(entry([
      { sender: { id: "ig" }, message: { mid: "m1", text: "x", is_echo: true } },
      { sender: { id: "ig" }, message: { mid: "m2", text: "x" } },
      { ...from, message: { mid: "m3", is_deleted: true } },
      { ...from, read: { watermark: 1 } },
      { ...from, postback: { mid: "m4", payload: "x" } },
    ]))).toEqual([]);
  });
  it("ignores the account's own comments", () => {
    const change = (id: string) => ({ field: "comments", value: { id: "c1", text: "hola", from: { id, username: "ana" }, media: { id: "post" } } });
    const payload = (id: string) => ({ object: "instagram", entry: [{ id: "ig", time: 1, changes: [change(id)] }] });
    expect(parseAlertEvents(payload("ig"))).toEqual([]);
    expect(parseAlertEvents(payload("p1"))).toMatchObject([{ kind: "COMMENT", externalId: "c1", senderName: "ana", mediaId: "post" }]);
  });
});
