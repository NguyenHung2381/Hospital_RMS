/* ============================================================================
 * 2027-03-02_chuan_hoa_don_vi_cu_di
 * ----------------------------------------------------------------------------
 *   Danh mục "Đơn vị cử đi" (sending_units) được nhập sổ thực hành GPHN tự thêm
 *   từ cột "Ghi chú" ⇒ còn tên viết tắt trùng nhau ("BV HNĐK NA" / "BV HNĐK Nghệ
 *   An", "TT HHTM NA" / "Trung tâm Huyết học truyền máu tỉnh Nghệ An"...) và ghi
 *   chú không phải đơn vị ("Bảo lưu", "Khoa Hồi sức tích cực Ngoại khoa").
 *
 *   Gộp về tên đầy đủ của cơ sở:
 *     - cập nhật course_enrollments.sending_unit (hồ sơ lưu chữ, không lưu id);
 *     - thêm tên chuẩn vào danh mục nếu chưa có, xoá tên cũ.
 *   "Khoa Hồi sức tích cực Ngoại khoa" là khoa của BV HNĐK Nghệ An ⇒ đơn vị cử
 *   đi là bệnh viện. "Bảo lưu" là ghi chú trạng thái ⇒ bỏ trống đơn vị.
 *   Nhập sổ lần sau tự đổi tên cũ sang tên chuẩn (practiceBookImportService,
 *   SENDING_UNIT_ALIASES) — sửa danh sách ở đó thì sửa cả ở đây.
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TEMP TABLE _unit_map (old_name text PRIMARY KEY, new_name text) ON COMMIT DROP;

INSERT INTO _unit_map (old_name, new_name) VALUES
	('BV HNĐK NA', 'Bệnh viện Hữu nghị Đa khoa Nghệ An'),
	('BV HNĐK Nghệ An', 'Bệnh viện Hữu nghị Đa khoa Nghệ An'),
	('Khoa Hồi sức tích cực Ngoại khoa', 'Bệnh viện Hữu nghị Đa khoa Nghệ An'),
	('BV YHCT NA', 'Bệnh viện Y học cổ truyền Nghệ An'),
	('BV YHCT Nghệ An', 'Bệnh viện Y học cổ truyền Nghệ An'),
	('BV Nội tiết Nghệ An', 'Bệnh viện Nội tiết Nghệ An'),
	('BV Ngoại khoa 115 Nghệ An', 'Bệnh viện Ngoại khoa 115 Nghệ An'),
	('TT HHTM NA', 'Trung tâm Huyết học - Truyền máu Nghệ An'),
	('Trung tâm Huyết học truyền máu tỉnh Nghệ An', 'Trung tâm Huyết học - Truyền máu Nghệ An'),
	('Bảo lưu', NULL);

UPDATE course_enrollments e
SET sending_unit = m.new_name
FROM _unit_map m
WHERE e.sending_unit = m.old_name;

INSERT INTO sending_units (id, name)
SELECT DISTINCT ON (m.new_name) upper(substr(md5(random()::text || m.new_name), 1, 20)), m.new_name
FROM _unit_map m
WHERE m.new_name IS NOT NULL
	AND NOT EXISTS (SELECT 1 FROM sending_units u WHERE u.name = m.new_name);

DELETE FROM sending_units u
USING _unit_map m
WHERE u.name = m.old_name;
