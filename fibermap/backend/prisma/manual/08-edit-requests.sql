-- Para bases existentes, antes de iniciar la nueva API. Ejecutar una vez.
BEGIN;

-- CreateEnum
CREATE TYPE "EditRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "edit_requests" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "EditRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewerId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "response" VARCHAR(500),

    CONSTRAINT "edit_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "edit_requests_requesterId_status_idx" ON "edit_requests"("requesterId", "status");

-- CreateIndex
CREATE INDEX "edit_requests_status_createdAt_idx" ON "edit_requests"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
