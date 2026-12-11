# ---------- Build ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build

# ---------- Runtime ----------
# Dựa trên ảnh postgres:16-alpine để có sẵn pg_dump/pg_restore đúng phiên bản 16
# (cùng phiên bản với CSDL) mà không phụ thuộc vào kho gói apk. Node.js được chép từ ảnh node.
FROM postgres:16-alpine
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && node --version && pg_dump --version \
 && adduser -D -u 1001 app \
 && mkdir -p /data/storage /data/backups && chown -R app:app /data
ENV NODE_ENV=production TZ=Asia/Ho_Chi_Minh STORAGE_DIR=/data/storage BACKUP_DIR=/data/backups
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json ./
COPY scripts ./scripts
USER app
EXPOSE 3000
# Bỏ entrypoint khởi động PostgreSQL của ảnh gốc; ảnh này chỉ chạy API
ENTRYPOINT []
# Áp dụng migration, tạo dữ liệu nền (idempotent) rồi khởi động
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && node dist/prisma/seed.js && node dist/src/main.js"]
