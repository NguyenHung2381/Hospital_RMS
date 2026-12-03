# Bản hoàn tác migration

`<tên file migration>.sql` ở đây hoàn tác đúng file cùng tên trong `../migrations/`. Chỉ viết cho
migration **đổi kiểu / đổi nghĩa dữ liệu** mà image cũ không chạy được (vd đổi cột sang
`timestamptz`). Migration chỉ thêm cột/bảng thì không cần: image cũ bỏ qua cột mới.

- Hoàn tác phải **không mất dữ liệu** ghi sau khi migration chạy (kể cả dòng do code mới ghi).
- Không dùng `@no-transaction`: mọi bản hoàn tác của một lần quay lại chạy chung 1 transaction.
- Ai chạy: `scripts/deploy.sh` khi tự quay lại (sau khi vừa chạy migration) và khi deploy một bản
  cũ hơn; `.github/workflows/deploy.yml` khi deploy tay bản cũ chưa có `deploy.sh` mới. Tay:
  `npm run migrate down <file>`.
- Gộp migration theo tháng: đổi tên bản hoàn tác theo file gộp nếu file gộp còn cần hoàn tác.
