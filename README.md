# Hệ thống quản lý và giao việc nội bộ (TMS)

Ứng dụng web giao việc, theo dõi tiến độ, nghiệm thu và báo cáo cho doanh nghiệp. Dữ liệu lưu trong PostgreSQL, mọi quyền được kiểm tra trên máy chủ.

| Thành phần | Công nghệ | Thư mục |
|---|---|---|
| Giao diện | React 19, Vite, Tailwind CSS 4, TanStack Query, Recharts | `apps/web` |
| Máy chủ API | NestJS 11, Prisma 6, Socket.IO, ExcelJS, pdfmake | `apps/api` |
| Cơ sở dữ liệu | PostgreSQL 16 | `apps/api/prisma` |

## Chức năng chính

- Đăng nhập, ghi nhớ phiên, đổi mật khẩu, quên mật khẩu (qua email nếu đã cấu hình SMTP, nếu chưa thì gửi yêu cầu tới quản trị viên). Tạm khóa sau nhiều lần sai, lịch sử đăng nhập, quản lý phiên.
- Ba vai trò mặc định (Quản trị viên, Lãnh đạo/Quản lý, Nhân viên); có thể tạo vai trò mới và phân quyền chi tiết. Trưởng phòng quản lý cả các phòng trực thuộc.
- Giao việc cho cá nhân, nhiều người, phòng ban hoặc nhóm (giao chung hoặc tách thành công việc riêng cho từng người). Người chịu trách nhiệm chính, phối hợp, giám sát, phê duyệt, theo dõi. Chuyển giao có lý do.
- Quy trình trạng thái: Việc cần làm → Đang thực hiện → Chờ phê duyệt → Hoàn thành; từ chối nghiệm thu bắt buộc ghi lý do và đưa về Đang thực hiện; tạm dừng, hủy, mở lại. Chỉ người phê duyệt được hoàn thành công việc. Hỗ trợ phê duyệt nhiều cấp.
- Phân loại công việc 2 cấp: nhóm (Sản xuất, Mua sắm, Chứng từ – Hồ sơ, Họp – Làm việc, Hỗ trợ khách hàng, Kỹ thuật – Công nghệ, Hành chính – Nhân sự, Tài chính – Kế toán, Kinh doanh, Kế hoạch – Báo cáo) và loại chi tiết trong từng nhóm, có sẵn khi cài mới và sửa được trong Cấu hình hệ thống. Mã không đổi được sau khi tạo; loại đã dùng chỉ ngừng sử dụng, không xóa. Lọc và báo cáo theo nhóm gồm cả loại con; loại gắn với phòng ban được gợi ý đầu tiên khi giao việc.
- Loại công việc cấu hình được: trường thông tin riêng, tài liệu bắt buộc phải nộp trước khi gửi duyệt, quy trình phê duyệt, lịch nhắc hạn.
- Tài liệu đính kèm có phiên bản, xem trước, kiểm tra định dạng thật của tệp, phân quyền tải xuống.
- Báo cáo tiến độ 0 đến 100% có lịch sử, trao đổi và trả lời bình luận, ghi chú nội bộ chỉ người giao thấy.
- Thông báo trong ứng dụng theo thời gian thực và qua email; nhắc trước hạn 1, 3, 5 ngày hoặc tùy chọn, nhắc quá hạn hằng ngày.
- Dashboard theo vai trò, lịch công việc, sơ đồ tổ chức, khối lượng công việc, báo cáo lọc nhiều chiều và xuất Excel, PDF.
- Ảnh đại diện: mỗi người tự đổi ảnh tại Tài khoản của tôi (người quản lý tài khoản đổi được cho nhân viên). Ảnh được cắt vuông 256px trên trình duyệt, lưu trong thư mục `storage/avatars` và hiện ở mọi nơi có tên người.
- Nhật ký hệ thống chỉ ghi thêm (cơ sở dữ liệu chặn sửa, xóa), sao lưu tự động hằng đêm và script khôi phục.

## Chạy bằng Docker (khuyến nghị cho máy chủ)

Yêu cầu: Docker và Docker Compose.

```bash
cp .env.example .env
# Sửa DB_PASSWORD, JWT_SECRET (openssl rand -hex 32), APP_URL
docker compose up -d --build
```

Mở `http://<máy-chủ>:8080`. Đăng nhập `admin` / `Admin@123` (hoặc mật khẩu đặt trong `ADMIN_PASSWORD`), hệ thống yêu cầu đổi mật khẩu ở lần đầu.

Muốn có dữ liệu dùng thử, đặt `SEED_DEMO=true` trong `.env` trước lần chạy đầu tiên. Các tài khoản mẫu có mật khẩu `Demo@123`: `giamdoc`, `tp.hcns`, `tp.ketoan`, `tp.kinhdoanh`, `nv.hoa`, `nv.minh`, `nv.lan`, `nv.tuan`, `nv.nam`, `nv.linh`, `nv.duc`.

Khi đặt sau HTTPS (khuyến nghị), đặt `COOKIE_SECURE=true` và `APP_URL=https://ten-mien-cua-ban`.

## Chạy trên máy phát triển

Yêu cầu: Node.js 22, PostgreSQL 16 (có `pg_dump`, `pg_restore` để dùng chức năng sao lưu).

```bash
# API
cd apps/api
cp .env.example .env          # sửa DATABASE_URL, JWT_SECRET
npm install
npx prisma migrate deploy
npm run build
SEED_DEMO=true npm run seed
npm start                     # http://localhost:3000/api/v1

# Tạo thêm 10 công việc mẫu ở nhiều trạng thái (khi API đang chạy)
node scripts/demo-tasks.mjs

# Giao diện (cửa sổ khác)
cd apps/web
npm install
npm run dev                   # http://localhost:5173, tự chuyển /api sang cổng 3000
```

Kiểm thử tích hợp API (tạo cơ sở dữ liệu `tms_test` riêng, 33 kịch bản về phân quyền, quy trình, tài liệu, báo cáo):

```bash
cd apps/api && npm run test:e2e
```

## Tin nhắn (mã hóa đầu-cuối)

Mục **Tin nhắn** cho phép nhắn riêng 1-1 và tạo nhóm chat (thêm/mời ra thành viên, đổi tên nhóm, thu hồi tin trong 24 giờ, báo chưa đọc, nhận tin tức thời).

- Nội dung được mã hóa ngay trên trình duyệt (ECDH P-256 + AES-256-GCM). Máy chủ, cơ sở dữ liệu và bản sao lưu chỉ chứa dữ liệu đã mã hóa; không có API hay màn hình nào cho quản trị xem nội dung, phòng chat trả 404 với người không phải thành viên. Nhật ký hệ thống chỉ ghi việc tạo phòng, không ghi nội dung.
- Khóa riêng của mỗi người được bọc bằng mật khẩu đăng nhập (PBKDF2), nên đăng nhập ở máy khác vẫn đọc được tin cũ. Đổi mật khẩu sẽ tự bọc lại khóa.
- Khi quản trị đặt lại mật khẩu cho ai đó, người đó nhận khóa mới; tin cũ chỉ đọc lại được khi một thành viên khác trong phòng mở ứng dụng (khóa phòng được chia sẻ lại tự động).
- Gửi ảnh và tệp: bấm biểu tượng kẹp giấy, kéo thả hoặc dán ảnh vào ô soạn tin (tối đa 10 tệp, mỗi tệp 25 MB, đổi bằng `CHAT_MAX_FILE_MB`). Mỗi tệp được mã hóa bằng khóa riêng trước khi tải lên; máy chủ chỉ lưu dữ liệu đã mã hóa trong `storage/chat`, không biết tên hay loại tệp. Ảnh lớn được thu nhỏ còn cạnh dài 2048px. Thu hồi tin nhắn thì tệp bị xóa khỏi máy chủ.
- Khi có người rời hoặc bị mời ra khỏi nhóm, khóa nhóm được đổi để người đó không đọc được tin mới.
- Chạy được cả khi mở trang qua http, nhưng nên bật HTTPS để mật khẩu đăng nhập và mã ứng dụng không bị đọc hoặc sửa trên đường truyền.
- Giới hạn: người kiểm soát mã nguồn máy chủ vẫn có thể sửa ứng dụng để lấy mật khẩu hoặc khóa; mã hóa này chặn việc đọc qua giao diện quản trị, cơ sở dữ liệu và bản sao lưu. 

## Sao lưu và khôi phục

- Hệ thống tự sao lưu lúc 2 giờ sáng (giờ Việt Nam), giữ 14 ngày. Quản trị viên có thể bấm "Sao lưu ngay" trong Cấu hình hệ thống.
- Mỗi bản sao lưu là một thư mục gồm `database.dump` và `storage.tar.gz` (tệp đính kèm).
- Với Docker, bản sao lưu nằm trong volume `backups`. Chép ra ngoài máy chủ định kỳ:

```bash
docker compose cp api:/data/backups ./backups-copy
```

- Khôi phục (ghi đè toàn bộ dữ liệu hiện tại):

```bash
docker compose exec api sh scripts/restore.sh /data/backups/<thời-điểm>
docker compose restart api
```

Khôi phục không được cung cấp trên giao diện web để tránh thao tác nhầm.

## Bảo mật

- Mật khẩu băm bằng Argon2id. Access token 15 phút giữ trong bộ nhớ trình duyệt, refresh token xoay vòng trong cookie httpOnly, thu hồi được.
- Ba lớp kiểm soát: xác thực, quyền theo vai trò, quyền trên từng công việc. Công việc ngoài phạm vi trả về "không tìm thấy" để không lộ thông tin.
- Giới hạn tốc độ đăng nhập và gọi API, kiểm tra dữ liệu đầu vào, kiểm tra nội dung thật của tệp tải lên, khóa lạc quan chống ghi đè khi nhiều người cùng sửa.
- Mật khẩu SMTP được mã hóa AES-256-GCM khi lưu.

## Cấu trúc thư mục

```
apps/api/
  prisma/schema.prisma      mô hình dữ liệu (hơn 40 bảng)
  prisma/migrations/        migration, ràng buộc và trigger chống sửa nhật ký
  prisma/seed.ts            dữ liệu nền và dữ liệu mẫu
  src/auth, users, org, roles, task-config, tasks, files,
      notifications, dashboard, reports, audit, settings, backup
  scripts/restore.sh        khôi phục bản sao lưu
  test/app.e2e.spec.ts      kiểm thử tích hợp
apps/web/
  src/pages/                các màn hình
  src/components/           khung giao diện và thành phần dùng chung
  nginx.conf                cấu hình phục vụ giao diện và chuyển tiếp API
docker-compose.yml
```
