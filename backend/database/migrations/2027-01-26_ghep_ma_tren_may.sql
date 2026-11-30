/* ============================================================================
 * 2027-01-26_ghep_ma_tren_may
 * ----------------------------------------------------------------------------
 *   Ghép mã người dùng có sẵn trên máy chấm công (PIN không theo dạng mã học viên HV + 8 số —
 *   vd người đã đăng ký vân tay trên máy từ trước khi nối với hệ thống) với học viên trên hệ
 *   thống (attendanceDevices/devicePinLinkService.js):
 *     - lượt chấm của mã đó ở máy đó tính cho học viên (punchMatcher / seminarPunchMatcher),
 *       kể cả lượt cũ chưa khớp (ghép lại lúc tạo);
 *     - copy_fp: vân tay của mã cũ được lưu thành vân tay của học viên, chép xuống máy này theo
 *       mã học viên và sang các máy khác như vân tay thường; delete_old thì xoá mã cũ khỏi máy
 *       sau khi chép xong (khỏi 1 ngón tay nằm ở 2 người trên cùng máy).
 *   status: waiting  = chờ máy gửi vân tay của mã cũ (lệnh CHECK)
 *           copying  = đã nhận vân tay, đang chép xuống mã học viên trên máy này
 *           deleting = đã chép xong, đang xoá mã cũ khỏi máy
 *           done     = xong (hoặc chỉ ghép lượt chấm — copy_fp = false)
 *   fingers: JSON { "<ngón>": "<hash mẫu>" } các ngón nhận từ mã cũ — gỡ ghép thì xoá đúng các
 *   mẫu này khỏi trainee_fingerprints.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

CREATE TABLE IF NOT EXISTS attendance_device_pin_links (
	device_id integer NOT NULL,
	pin varchar(24) NOT NULL,
	trainee_id varchar(20) NOT NULL,
	copy_fp boolean DEFAULT true NOT NULL,
	delete_old boolean DEFAULT false NOT NULL,
	status varchar(10) DEFAULT 'waiting' NOT NULL,
	fingers text,
	old_deleted_at timestamp(3),
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	created_by varchar(20),
	updated_at timestamp(3),
	CONSTRAINT attendance_device_pin_links_pkey PRIMARY KEY (device_id, pin)
);

ALTER TABLE attendance_device_pin_links DROP CONSTRAINT IF EXISTS fk_attpinlink_device;
ALTER TABLE attendance_device_pin_links ADD CONSTRAINT fk_attpinlink_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;
ALTER TABLE attendance_device_pin_links DROP CONSTRAINT IF EXISTS fk_attpinlink_trainee;
ALTER TABLE attendance_device_pin_links ADD CONSTRAINT fk_attpinlink_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;
ALTER TABLE attendance_device_pin_links DROP CONSTRAINT IF EXISTS chk_attpinlink_status;
ALTER TABLE attendance_device_pin_links ADD CONSTRAINT chk_attpinlink_status
	CHECK (status IN ('waiting', 'copying', 'deleting', 'done'));

CREATE INDEX IF NOT EXISTS ix_attpinlink_trainee ON attendance_device_pin_links (trainee_id);

COMMENT ON TABLE attendance_device_pin_links IS
	'Mã người dùng có sẵn trên máy chấm công được ghép với học viên (lượt chấm + chép vân tay sang mã học viên)';
