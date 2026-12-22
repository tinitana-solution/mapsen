BEGIN;
ALTER TABLE "edit_requests" ADD COLUMN IF NOT EXISTS "revokedAt" TIMESTAMP(3);
ALTER TABLE "edit_requests" ADD COLUMN IF NOT EXISTS "revokedById" TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'edit_requests_revokedById_fkey' AND conrelid = 'edit_requests'::regclass) THEN
    ALTER TABLE "edit_requests" ADD CONSTRAINT "edit_requests_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
COMMIT;
