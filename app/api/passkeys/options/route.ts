import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { startPasskeyRegistration } from "@/lib/login/passkey";

export async function POST() {
  const user = (await auth())?.user;
  if (!user?.id) {
    return NextResponse.json({ success: false }, { status: 401 });
  }
  const options = await startPasskeyRegistration({
    id: user.id,
    email: user.email ?? null,
  });
  if (!options) {
    return NextResponse.json(
      { success: false, error: "limit_reached" },
      { status: 400 }
    );
  }
  return NextResponse.json({ success: true, data: options });
}
