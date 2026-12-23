import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isPublicDemoHost } from "@/lib/env";
import { requestLoginCode } from "@/lib/login/email-code";
import { sendLoginCode } from "@/lib/login/send-code";

const schema = z.object({ email: z.string().trim().email().max(254) });

export async function POST(request: NextRequest) {
  if (await isPublicDemoHost()) {
    return NextResponse.json({ success: false }, { status: 403 });
  }
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { success: false, error: "invalid_email" },
      { status: 400 }
    );
  }
  try {
    const result = await requestLoginCode(body.data.email, sendLoginCode);
    if (result === "rate_limited") {
      return NextResponse.json(
        { success: false, error: "rate_limited" },
        { status: 429 }
      );
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[Login] Could not send code:", error);
    return NextResponse.json(
      { success: false, error: "send_failed" },
      { status: 502 }
    );
  }
}
