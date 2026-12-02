/* ============================================================================
 * 2027-02-13_nhom_zalo_chuong_trinh
 * ----------------------------------------------------------------------------
 *   Nhóm lớp Zalo theo từng LỚP của chương trình trong khóa (khóa ĐTLT / CTCV): mỗi dòng
 *   course_programs (1 chương trình của khóa, mở thêm lớp thì mỗi lớp 1 dòng) có nhóm Zalo
 *   riêng — cán bộ dán link nhóm và (nếu có) tải ảnh QR ở thanh lớp của tab Học viên. Học viên
 *   đã được duyệt thấy nhóm của lớp mình ở trang khóa học (cổng học viên) — xem
 *   classZaloGroupService.js.
 *     - zalo_group_url: link mời vào nhóm (http/https), NULL = chưa có nhóm;
 *     - zalo_qr_file_id: ảnh QR (training_files, thư mục training/class_zalo_qr/<mã khóa>).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE course_programs ADD COLUMN IF NOT EXISTS zalo_group_url varchar(500);
ALTER TABLE course_programs ADD COLUMN IF NOT EXISTS zalo_qr_file_id varchar(20);

-- ci:da-kiem-du-lieu: zalo_qr_file_id là cột vừa thêm ở trên, mọi dòng đang có đều NULL nên FK không có dòng vi phạm
ALTER TABLE course_programs DROP CONSTRAINT IF EXISTS fk_crsprog_zalo_qr_file;
ALTER TABLE course_programs ADD CONSTRAINT fk_crsprog_zalo_qr_file
	FOREIGN KEY (zalo_qr_file_id) REFERENCES training_files (id);

COMMENT ON COLUMN course_programs.zalo_group_url IS
	'Link nhóm lớp Zalo của lớp (http/https); NULL = chưa có nhóm';
COMMENT ON COLUMN course_programs.zalo_qr_file_id IS
	'Ảnh QR nhóm Zalo của lớp (training_files); NULL = chỉ có link hoặc chưa có nhóm';
