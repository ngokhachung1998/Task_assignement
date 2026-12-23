-- Thông báo qua Telegram
ALTER TABLE "users" ADD COLUMN "telegram_chat_id" TEXT,
  ADD COLUMN "telegram_linked_at" TIMESTAMPTZ,
  ADD COLUMN "telegram_link_code" TEXT,
  ADD COLUMN "telegram_link_expires" TIMESTAMPTZ;
CREATE UNIQUE INDEX "users_telegram_chat_id_key" ON "users"("telegram_chat_id");
CREATE UNIQUE INDEX "users_telegram_link_code_key" ON "users"("telegram_link_code");

ALTER TABLE "notification_preferences" ADD COLUMN "telegram" BOOLEAN NOT NULL DEFAULT true;
