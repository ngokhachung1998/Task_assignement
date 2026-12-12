#!/bin/sh
# Khôi phục dữ liệu từ một bản sao lưu do hệ thống tạo ra.
# Cách dùng:  sh scripts/restore.sh <thư-mục-sao-lưu>
#   Docker:   docker compose exec api sh scripts/restore.sh /data/backups/<thời-điểm>
# Thư mục sao lưu gồm database.dump (pg_dump định dạng custom) và storage.tar.gz (tệp đính kèm).
# CẢNH BÁO: dữ liệu hiện tại sẽ bị thay thế hoàn toàn.
set -eu

DIR="${1:-}"
if [ -z "$DIR" ] || [ ! -f "$DIR/database.dump" ]; then
  echo "Không tìm thấy $DIR/database.dump"
  echo "Các bản sao lưu hiện có:"
  ls -1 "${BACKUP_DIR:-./backups}" 2>/dev/null || true
  exit 1
fi
: "${DATABASE_URL:?Cần biến môi trường DATABASE_URL}"
STORAGE="${STORAGE_DIR:-./storage}"
DB_URL="${DATABASE_URL%%\?*}"

if [ "${FORCE:-}" != "1" ]; then
  printf "Khôi phục từ %s sẽ GHI ĐÈ toàn bộ dữ liệu hiện tại. Gõ 'dong y' để tiếp tục: " "$DIR"
  read -r ans
  [ "$ans" = "dong y" ] || { echo "Đã hủy."; exit 1; }
fi

echo "1/3 Khôi phục cơ sở dữ liệu..."
pg_restore --clean --if-exists --no-owner --single-transaction --dbname="$DB_URL" "$DIR/database.dump"

echo "2/3 Khôi phục tệp đính kèm..."
if [ -f "$DIR/storage.tar.gz" ]; then
  mkdir -p "$STORAGE"
  find "$STORAGE" -mindepth 1 -delete
  tar -xzf "$DIR/storage.tar.gz" -C "$STORAGE"
fi

echo "3/3 Hoàn tất. Hãy khởi động lại API (docker compose restart api) để xóa bộ nhớ đệm cấu hình."
