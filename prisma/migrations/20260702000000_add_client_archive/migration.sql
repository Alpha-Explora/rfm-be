-- AlterTable: soft-delete / archive support for Client
ALTER TABLE "Client" ADD COLUMN     "isArchived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Client_userId_isArchived_idx" ON "Client"("userId", "isArchived");
