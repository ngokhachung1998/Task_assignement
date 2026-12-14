-- Duyệt hóa đơn nháp (một người duyệt là đủ) và xác nhận "không cần hóa đơn"
ALTER TABLE "tasks" ADD COLUMN "draft_approved_at" TIMESTAMPTZ;
ALTER TABLE "tasks" ADD COLUMN "draft_approved_by" UUID;
ALTER TABLE "tasks" ADD COLUMN "no_invoice" BOOLEAN NOT NULL DEFAULT false;

-- Luồng mới: việc có khách hàng được duyệt hoàn thành thì luôn sang mục Hóa đơn.
-- Việc đã hoàn thành nhưng còn nằm ở "chưa chuyển kế toán" được chuyển sang luôn.
UPDATE "tasks" SET "order_stage" = 'AWAITING_INVOICE', "production_done_at" = COALESCE("completed_at", now())
WHERE "order_stage" = 'PRODUCTION' AND "status" = 'COMPLETED' AND "deleted_at" IS NULL;
