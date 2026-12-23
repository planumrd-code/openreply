import { NextResponse } from "next/server";
import { isPublicDemoHost } from "@/lib/env";
import { startPasskeyLogin } from "@/lib/login/passkey";

export async function POST() {
  if (await isPublicDemoHost()) {
    return NextResponse.json({ success: false }, { status: 403 });
  }
  return NextResponse.json({ success: true, data: await startPasskeyLogin() });
}
