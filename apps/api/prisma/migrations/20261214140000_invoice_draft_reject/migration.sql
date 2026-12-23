-- Yêu cầu kế toán sửa hóa đơn nháp
ALTER TABLE "tasks" ADD COLUMN "draft_rejected_at" TIMESTAMPTZ;
ALTER TABLE "tasks" ADD COLUMN "draft_rejected_by" UUID;
ALTER TABLE "tasks" ADD COLUMN "draft_reject_reason" TEXT;
