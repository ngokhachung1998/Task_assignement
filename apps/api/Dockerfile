# ---------- Build ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build

# ---------- Runtime ----------
FROM node:22-alpine
# pg_dump/pg_restore cùng phiên bản với PostgreSQL 16 để sao lưu, khôi phục
RUN apk add --no-cache postgresql16-client tar openssl tzdata
ENV NODE_ENV=production TZ=Asia/Ho_Chi_Minh STORAGE_DIR=/data/storage BACKUP_DIR=/data/backups
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY package.json ./
COPY scripts ./scripts
RUN mkdir -p /data/storage /data/backups && chown -R node:node /data
USER node
EXPOSE 3000
# Áp dụng migration, tạo dữ liệu nền (idempotent) rồi khởi động
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/prisma/seed.js && node dist/src/main.js"]
