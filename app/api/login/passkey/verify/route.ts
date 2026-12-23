import { NextRequest, NextResponse } from "next/server";
import { credentialSchema } from "@/lib/login/credential-schema";
import { finishPasskeyLogin } from "@/lib/login/passkey";
import { startSession } from "@/lib/login/session";
import type { AuthenticationResponseJSON } from "@simplewebauthn/types";

export async function POST(request: NextRequest) {
  const body = credentialSchema.safeParse(
    await request.json().catch(() => null)
  );
  const result = body.success
    ? await finishPasskeyLogin(
        body.data as unknown as AuthenticationResponseJSON
      ).catch((error) => {
        // The library throws on a wrong origin, challenge or signature.
        console.warn("[Login] Passkey rejected:", error);
        return null;
      })
    : null;
  if (!result) {
    return NextResponse.json(
      { success: false, error: "passkey_failed" },
      { status: 401 }
    );
  }
  await startSession(result.userId);
  return NextResponse.json({ success: true });
}
