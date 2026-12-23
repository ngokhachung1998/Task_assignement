-- Hóa đơn đã ký: tài liệu riêng, gắn vào việc khi xác nhận xuất hóa đơn
ALTER TABLE "documents" ADD COLUMN "is_signed_invoice" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tasks" ADD COLUMN "invoice_document_id" UUID;
