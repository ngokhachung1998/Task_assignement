-- Đánh dấu tài liệu thực hiện là hóa đơn nháp (đơn hàng: "Đã có hóa đơn nháp chờ ký")
ALTER TABLE "documents" ADD COLUMN "is_draft_invoice" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "documents_task_id_is_draft_invoice_idx" ON "documents"("task_id", "is_draft_invoice");
