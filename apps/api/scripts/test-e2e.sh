#!/usr/bin/env bash
# Tạo lại database kiểm thử rồi chạy toàn bộ kiểm thử API
set -euo pipefail
cd "$(dirname "$0")/.."
BASE_URL="${TEST_DATABASE_ADMIN_URL:-postgresql://tms:tms@localhost:5432/postgres}"
DB="${TEST_DB_NAME:-tms_test}"
psql "$BASE_URL" -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE);" -c "CREATE DATABASE $DB;"
export DATABASE_URL="${BASE_URL%/*}/$DB"
export JWT_SECRET="test-secret-0123456789abcdef"
export DISABLE_SCHEDULER=true
export RATE_LIMIT=100000
export LOGIN_RATE_LIMIT=1000
npx prisma migrate deploy >/dev/null
npx jest --runInBand "$@"
