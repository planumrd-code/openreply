import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  RegistrationResponseJSON,
} from "@simplewebauthn/types";
import { prisma } from "@/lib/db/client";
import { getBaseUrl, isEmailAllowedToSignIn } from "@/lib/env";
import {
  consumeChallenge,
  newChallengeId,
  saveChallenge,
} from "@/lib/login/challenge";

const TTL_MS = 5 * 60 * 1000;
export const MAX_PASSKEYS_PER_USER = 20;

// Taken from NEXTAUTH_URL, never from the request: a passkey must only ever
// verify against this deployment's own address.
function relyingParty() {
  const url = new URL(getBaseUrl());
  return { rpID: url.hostname, origin: url.origin };
}

const fromBase64Url = (value: string) =>
  new Uint8Array(Buffer.from(value, "base64url"));

export async function startPasskeyRegistration(user: {
  id: string;
  email: string | null;
}) {
  const existing = await prisma.passkey.findMany({ where: { userId: user.id } });
  if (existing.length >= MAX_PASSKEYS_PER_USER) return null;
  const options = await generateRegistrationOptions({
    rpName: "OpenReply",
    rpID: relyingParty().rpID,
    userID: user.id,
    userName: user.email ?? "OpenReply",
    attestationType: "none",
    // Stops the same device from being added twice.
    excludeCredentials: existing.map((key) => ({
      id: fromBase64Url(key.credentialId),
      type: "public-key" as const,
      transports: key.transports as AuthenticatorTransportFuture[],
    })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
  await saveChallenge(
    {
      id: newChallengeId(),
      kind: "PASSKEY_REGISTER",
      secret: options.challenge,
      userId: user.id,
    },
    TTL_MS
  );
  return options;
}

export async function finishPasskeyRegistration(
  userId: string,
  response: RegistrationResponseJSON,
  name: string
): Promise<boolean> {
  const challenge = await consumeChallenge("PASSKEY_REGISTER");
  if (!challenge || challenge.userId !== userId) return false;
  const { rpID, origin } = relyingParty();
  const { verified, registrationInfo } = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge.secret,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
  if (!verified || !registrationInfo) return false;
  await prisma.passkey.create({
    data: {
      userId,
      credentialId: Buffer.from(registrationInfo.credentialID).toString(
        "base64url"
      ),
      publicKey: new Uint8Array(registrationInfo.credentialPublicKey),
      counter: registrationInfo.counter,
      transports: response.response.transports ?? [],
      name,
    },
  });
  return true;
}

export async function startPasskeyLogin() {
  // No allowCredentials: the device offers its own passkeys, so nobody has to
  // type an email and the server reveals nothing about who has an account.
  const options = await generateAuthenticationOptions({
    rpID: relyingParty().rpID,
    userVerification: "required",
  });
  await saveChallenge(
    { id: newChallengeId(), kind: "PASSKEY_LOGIN", secret: options.challenge },
    TTL_MS
  );
  return options;
}

export async function finishPasskeyLogin(
  response: AuthenticationResponseJSON
): Promise<{ userId: string } | null> {
  const challenge = await consumeChallenge("PASSKEY_LOGIN");
  if (!challenge) return null;
  const key = await prisma.passkey.findUnique({
    where: { credentialId: response.id },
    include: { user: { select: { email: true } } },
  });
  // Checked again here so removing someone from ALLOWED_EMAILS also ends their
  // passkey access.
  if (!key || !isEmailAllowedToSignIn(key.user.email)) return null;

  const { rpID, origin } = relyingParty();
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge.secret,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
    authenticator: {
      credentialID: fromBase64Url(key.credentialId),
      credentialPublicKey: new Uint8Array(key.publicKey),
      counter: Number(key.counter),
      transports: key.transports as AuthenticatorTransportFuture[],
    },
  });
  if (!verified) return null;
  await prisma.passkey.update({
    where: { id: key.id },
    data: { counter: authenticationInfo.newCounter, lastUsedAt: new Date() },
  });
  return { userId: key.userId };
}
