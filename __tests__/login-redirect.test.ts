import { describe, expect, it } from "vitest";
import { safeCallbackPath } from "../lib/login/redirect";

describe("safeCallbackPath", () => {
  it("keeps paths on this site", () => {
    expect(safeCallbackPath("/campaigns/new?template=x#a")).toBe("/campaigns/new?template=x#a");
  });
  it.each([
    null,
    "",
    "https://evil.example/x",
    "//evil.example",
    "/\\evil.example",
    "/x/..//evil.example",
    "/\t/evil.example",
    "javascript:alert(1)",
    "dashboard",
  ])("falls back for %s", (value) => {
    expect(safeCallbackPath(value)).toBe("/dashboard");
  });
});
