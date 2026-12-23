-- Bỏ mã hóa đầu-cuối: tin nhắn được máy chủ mã hóa khi lưu (cột body).
-- Tin nhắn cũ mã hóa đầu-cuối không giải mã được trên máy chủ: đánh dấu legacy, xóa bản mã.

ALTER TABLE "chat_messages" ADD COLUMN "body" TEXT;
ALTER TABLE "chat_messages" ADD COLUMN "legacy" BOOLEAN NOT NULL DEFAULT false;
UPDATE "chat_messages" SET "legacy" = true WHERE "ciphertext" IS NOT NULL;

-- Tệp đính kèm của tin nhắn cũ đã mã hóa bằng khóa riêng của người dùng, không mở được nữa
DELETE FROM "chat_attachments";

ALTER TABLE "chat_messages" DROP COLUMN "key_version", DROP COLUMN "iv", DROP COLUMN "ciphertext";
ALTER TABLE "chat_rooms" DROP COLUMN "current_key_version", DROP COLUMN "needs_rotation";
ALTER TABLE "chat_members" DROP COLUMN "from_key_version";

DROP TABLE "chat_room_keys";
DROP TABLE "chat_user_keys";
