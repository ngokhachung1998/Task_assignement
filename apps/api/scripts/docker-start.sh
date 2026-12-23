#!/bin/sh
# Khởi động API trong Docker: chờ PostgreSQL nhận kết nối (tối đa 5 phút), migrate, seed, chạy.
set -e
DB_URL="${DATABASE_URL%%\?*}"
i=0
until pg_isready -q -d "$DB_URL"; do
  i=$((i + 1))
  if [ "$i" -ge 150 ]; then echo "Không kết nối được CSDL sau 5 phút"; exit 1; fi
  echo "Đang chờ CSDL sẵn sàng... ($i)"
  sleep 2
done
node node_modules/prisma/build/index.js migrate deploy
node dist/prisma/seed.js
exec node dist/src/main.js
