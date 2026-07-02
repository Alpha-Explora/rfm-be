-- CreateTable
CREATE TABLE "ClientEmail" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "purpose" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "toEmail" TEXT,
    "decisionId" TEXT,
    "createdBy" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientEmail_clientId_status_idx" ON "ClientEmail"("clientId", "status");

-- CreateIndex
CREATE INDEX "ClientEmail_createdAt_idx" ON "ClientEmail"("createdAt");
