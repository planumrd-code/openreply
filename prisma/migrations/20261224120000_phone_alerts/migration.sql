-- Additive only: no campaign, account or sending state changes.
CREATE TYPE "AlertLevel" AS ENUM ('ALL', 'CAMPAIGN', 'MESSAGES');
CREATE TYPE "AlertKind" AS ENUM ('COMMENT', 'MESSAGE');

CREATE TABLE "PushSubscription" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "level" "AlertLevel" NOT NULL DEFAULT 'ALL',
  "locale" TEXT NOT NULL DEFAULT 'en',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

CREATE TABLE "PushKey" (
  "id" TEXT NOT NULL,
  "publicKey" TEXT NOT NULL,
  "privateKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PushKey_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "InstagramAlert" (
  "id" TEXT NOT NULL,
  "instagramAccountId" TEXT NOT NULL,
  "kind" "AlertKind" NOT NULL,
  "externalId" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "senderName" TEXT,
  "followsAccount" BOOLEAN,
  "mediaId" TEXT,
  "text" TEXT NOT NULL,
  "repliedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InstagramAlert_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InstagramAlert_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "InstagramAlert_instagramAccountId_externalId_key" ON "InstagramAlert"("instagramAccountId", "externalId");
CREATE INDEX "InstagramAlert_createdAt_idx" ON "InstagramAlert"("createdAt");
