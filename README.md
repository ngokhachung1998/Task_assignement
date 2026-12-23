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
- Loại công việc cấu hình được: trường thông tin riêng, tài liệu bắt buộc phải nộp trước khi gửi duyệt, quy trình phê duyệt, lịch nhắc hạn.
- Tài liệu đính kèm có phiên bản, xem trước, kiểm tra định dạng thật của tệp, phân quyền tải xuống.
- Báo cáo tiến độ 0 đến 100% có lịch sử, trao đổi và trả lời bình luận, ghi chú nội bộ chỉ người giao thấy.
- Thông báo trong ứng dụng theo thời gian thực, qua email và Telegram; nhắc trước hạn 1, 3, 5 ngày hoặc tùy chọn, nhắc quá hạn hằng ngày.
- Dashboard theo vai trò, lịch công việc, sơ đồ tổ chức, khối lượng công việc, báo cáo lọc nhiều chiều và xuất Excel, PDF.
- Ảnh đại diện: mỗi người tự đổi ảnh tại Tài khoản của tôi (người quản lý tài khoản đổi được cho nhân viên). Ảnh được cắt vuông 256px trên trình duyệt, lưu trong thư mục `storage/avatars` và hiện ở mọi nơi có tên người.
- Đơn hàng theo khách hàng: danh mục khách hàng (tên, đại diện, địa chỉ, mã số thuế, email, mã viết tắt) trong Cấu hình hệ thống > Khách hàng; chọn khách hàng khi giao việc thì tự điền tên "Đơn hàng HTV 10/12/2026", loại công việc và người phụ trách. Danh sách công việc có cột, bộ lọc khách hàng và thanh lọc nhanh theo loại công việc kèm số lượng.
- Quy trình đơn hàng: Đang sản xuất → Hoàn thành sản xuất → Chờ xuất hóa đơn → Đã xuất hóa đơn. Đơn được duyệt hoàn thành chuyển sang "Sản xuất xong, chưa chuyển kế toán"; người phụ trách bấm "Sản xuất xong, chuyển kế toán" khi cần (khách gộp nhiều đơn thì chờ đủ đơn), lúc đó phòng kế toán (Cấu hình hệ thống > Thông tin chung > Đơn hàng và xuất hóa đơn; mặc định phòng có tên "Kế toán"; có thể bật tự chuyển khi duyệt) được báo và thấy đơn ở mục Chờ xuất hóa đơn.
- Hàng hóa và phụ kiện (Cấu hình hệ thống > Hàng hóa và phụ kiện): hàng chính chọn loại công việc sẽ hiện; khi giao việc thuộc loại đó, tích chọn hàng chính, phụ kiện đi kèm và điền số lượng.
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

### Bật HTTPS với tên miền (khuyến nghị)

HTTPS giúp bảo vệ mật khẩu trên đường truyền và là điều kiện để trình duyệt cho **cài trang thành ứng dụng** và hiện số chưa đọc trên biểu tượng ứng dụng. Hệ thống có sẵn dịch vụ Caddy tự xin và gia hạn chứng chỉ Let's Encrypt.

1. Tạo bản ghi DNS loại A cho tên miền (ví dụ `noibo.example.com`) trỏ về IP công khai của máy chủ, rồi kiểm tra: `dig +short noibo.example.com` phải ra đúng IP đó.
2. Mở cổng 80 và 443 trên tường lửa và modem/router (chuyển tiếp về máy chủ). Với ufw: `sudo ufw allow 80,443/tcp`. Không chương trình nào khác được chiếm cổng 80, 443 (`sudo ss -ltnp | grep -E ':(80|443) '`).
3. Sửa `.env`:
   ```
   SITE_ADDRESS=noibo.example.com
   APP_URL=https://noibo.example.com
   COOKIE_SECURE=true
   WEB_PORT=127.0.0.1:8080
   ```
   (`WEB_PORT=127.0.0.1:8080` để chỉ truy cập qua HTTPS; bỏ dòng này nếu vẫn muốn vào bằng cổng 8080.)
4. Chạy `docker compose --profile https up -d --build`. Xem chứng chỉ được cấp: `docker compose logs -f caddy` (thấy "certificate obtained successfully" là xong).
5. Mở `https://noibo.example.com`. Từ nay luôn thêm `--profile https` khi chạy `docker compose up`.

### Cài thành ứng dụng và nhận thông báo

Khi mở trang qua HTTPS:
- **Cài ứng dụng**: Chrome/Edge bấm biểu tượng cài đặt ở thanh địa chỉ hoặc menu tài khoản > **Cài ứng dụng**; iPhone dùng Safari > Chia sẻ > Thêm vào MH chính. Biểu tượng ứng dụng lấy từ logo đơn vị (Cấu hình hệ thống > Logo). Đổi logo xong cần gỡ và cài lại ứng dụng để Windows/điện thoại cập nhật biểu tượng.
- **Thông báo đẩy**: lần đầu vào trang, bấm **Bật thông báo** ở dải thông báo phía trên (hoặc Thông báo > Tùy chọn nhận thông báo). Sau đó thiết bị nhận thông báo việc mới, phê duyệt, nhắc hạn và tin nhắn kể cả khi đã đóng ứng dụng, và biểu tượng ứng dụng hiện số chưa đọc. Có nút **Gửi thông báo thử** để kiểm tra. Đăng xuất thì thiết bị ngừng nhận thông báo của tài khoản đó.
- Máy chủ cần ra được Internet (tới dịch vụ đẩy của Google, Microsoft, Apple, Mozilla). Khóa gửi thông báo (VAPID) tự tạo lần đầu và lưu trong CSDL; muốn cố định thì đặt `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.
- Windows: nếu bấm thử mà không thấy, kiểm tra Settings > System > Notifications đã bật cho Chrome/Edge và tắt chế độ Focus/Do not disturb.
- Nếu dùng nginx trên máy chủ (certbot) thay cho Caddy, khối `location /` chuyển tiếp tới cổng 8080 cần có `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";` để thông báo tức thời hoạt động.

### Thông báo qua Telegram

1. Trên Telegram, mở **@BotFather** (có dấu tích xanh), gửi `/newbot`, đặt tên hiển thị và tên bot kết thúc bằng `bot`. BotFather trả về mã bot dạng `123456789:AAE...`.
2. Quản trị viên vào **Cấu hình hệ thống > Telegram**, dán mã bot, tích **Bật** và bấm **Lưu**. Hệ thống kiểm tra mã và hiện tên bot. Mã được mã hóa khi lưu trong CSDL, không cần đặt trong `.env`.
3. Mỗi nhân viên vào **Thông báo > Tùy chọn nhận thông báo**, bấm **Liên kết Telegram** rồi bấm **Start** trong bot (đường dẫn dùng một lần, hết hạn sau 15 phút). Có thể bật/tắt Telegram theo từng loại thông báo; gõ `/stop` trong bot để ngừng nhận.
4. Nhóm phòng ban (tùy chọn): thêm bot vào nhóm Telegram, gõ `/id` trong nhóm để lấy mã nhóm, dán vào phòng ban tương ứng ở Cấu hình > Telegram và chọn loại thông báo gửi vào nhóm.

Mỗi tin có nút **Mở công việc** mở thẳng công việc (cần đặt `APP_URL` là địa chỉ người dùng truy cập được, không phải localhost). Trên Android đã cài ứng dụng (PWA) bằng Chrome, tắt trình duyệt trong Telegram (Cài đặt > Cài đặt trò chuyện > Trình duyệt trong ứng dụng) để nút mở bằng ứng dụng đã cài. iPhone luôn mở bằng Safari, không mở được ứng dụng đã thêm vào màn hình chính.

API tự nhận lệnh từ bot bằng long polling nên không cần mở cổng hay webhook; máy chủ chỉ cần ra được `api.telegram.org`. Mỗi bot chỉ chạy với một bản API (đặt `TELEGRAM_POLLING=false` ở các bản khác nếu chạy nhiều bản).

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

## Tin nhắn

Mục **Tin nhắn** cho phép nhắn riêng 1-1 và tạo nhóm chat (thêm/mời ra thành viên, đổi tên nhóm, thu hồi tin trong 24 giờ, báo chưa đọc, nhận tin tức thời). Người nhận đọc được tin ngay, không cần mở khóa.

- Quyền riêng tư: chỉ thành viên của cuộc trò chuyện xem được nội dung. Không có API hay màn hình nào cho quản trị viên xem tin nhắn; phòng chat trả 404 với người không phải thành viên. Nhật ký hệ thống chỉ ghi việc tạo phòng và thay đổi thành viên, không ghi nội dung. Thành viên mới vào nhóm chỉ thấy tin từ lúc được thêm.
- Mã hóa khi lưu: nội dung tin nhắn và tệp đính kèm được máy chủ mã hóa (AES-256-GCM) trước khi ghi vào cơ sở dữ liệu và thư mục `storage/chat`, nên bản sao lưu hoặc ổ đĩa bị lộ riêng lẻ không đọc được. Khóa lấy từ biến `CHAT_ENCRYPTION_KEY` trong `.env`:
  ```bash
  openssl rand -hex 32   # dán kết quả vào CHAT_ENCRYPTION_KEY=
  ```
  Hãy sao lưu khóa này riêng (không để chung với bản sao lưu dữ liệu). Mất khóa hoặc đổi khóa thì tin nhắn và tệp cũ không đọc được nữa. Nếu để trống, hệ thống dùng khóa suy ra từ `JWT_SECRET` (khi đó đừng đổi `JWT_SECRET`).
- Giới hạn: người có quyền quản trị máy chủ và nắm khóa trong `.env` về kỹ thuật vẫn giải mã được dữ liệu; mã hóa này chặn việc đọc qua giao diện, cơ sở dữ liệu và bản sao lưu. Nên bật HTTPS để nội dung không bị đọc trên đường truyền.
- Gửi ảnh và tệp: bấm biểu tượng kẹp giấy, kéo thả hoặc dán ảnh vào ô soạn tin (tối đa 10 tệp, mỗi tệp 25 MB, đổi bằng `CHAT_MAX_FILE_MB`). Ảnh lớn được thu nhỏ còn cạnh dài 2048px. Thu hồi tin nhắn thì nội dung và tệp bị xóa khỏi máy chủ.
- Gửi công việc vào tin nhắn: trong trang chi tiết công việc, bấm **Gửi vào tin nhắn**, chọn cuộc trò chuyện hoặc người nhận. Người nhận bấm vào thẻ công việc để mở; ai không có quyền xem công việc đó vẫn bị chặn như bình thường.
- Nâng cấp từ bản mã hóa đầu-cuối cũ: tin nhắn và tệp gửi trước khi nâng cấp được mã hóa bằng khóa riêng trên trình duyệt nên máy chủ không giải mã được; chúng hiển thị là "Tin nhắn cũ (mã hóa đầu-cuối) không còn xem được". Các cuộc trò chuyện, thành viên và tin hệ thống vẫn giữ nguyên.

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
- Mật khẩu SMTP và mã bot Telegram được mã hóa AES-256-GCM khi lưu.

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
