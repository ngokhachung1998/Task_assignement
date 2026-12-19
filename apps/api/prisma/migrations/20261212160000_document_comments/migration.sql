-- Góp ý theo từng tài liệu và hồ sơ bổ sung nằm dưới tài liệu gốc
ALTER TABLE "documents" ADD COLUMN "parent_id" UUID;
ALTER TABLE "task_comments" ADD COLUMN "document_id" UUID;

CREATE INDEX "documents_parent_id_idx" ON "documents"("parent_id");
CREATE INDEX "task_comments_document_id_idx" ON "task_comments"("document_id");

ALTER TABLE "documents" ADD CONSTRAINT "documents_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
