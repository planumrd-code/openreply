-- Additive only: existing campaigns keep sending every follow-up.
ALTER TABLE "Automation" ADD COLUMN "followUpOnlyIfNotOpened" BOOLEAN NOT NULL DEFAULT false;
