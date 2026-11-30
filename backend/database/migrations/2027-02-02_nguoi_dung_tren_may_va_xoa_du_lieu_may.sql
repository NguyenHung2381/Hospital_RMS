/* ============================================================================
 * 2027-02-02_nguoi_dung_tren_may_va_xoa_du_lieu_may
 * ----------------------------------------------------------------------------
 *   Màn "Người dùng trên máy" + xoá dữ liệu trên máy chấm công (deviceDataService.js):
 *
 *   attendance_device_people  (tên người dùng máy gửi lên — 2027-01-25)
 *     finger_indexes  các ngón (0–9) máy đã gửi mẫu vân tay của mã này — CHỈ chỉ số ngón,
 *                     không lưu mẫu (mẫu vân tay học viên vẫn ở trainee_fingerprints)
 *     privilege       quyền trên máy (Pri: 0 = người dùng, 14 = quản trị máy)
 *
 *   attendance_device_blocks  học viên đã bị xoá tay khỏi 1 máy ⇒ đồng bộ (deviceSyncService)
 *                             KHÔNG đẩy lại xuống máy đó cho tới khi quản trị bấm "Đẩy lại"
 *                             (hoặc đẩy tay ở trang Tất cả học viên).
 *
 *   attendance_devices
 *     att_count        số lượt chấm máy đang giữ trong bộ nhớ (INFO của /getrequest)
 *     log_cleared_at   lần cuối máy báo đã xoá lượt chấm trong bộ nhớ (lệnh CLEAR LOG)
 *     data_cleared_at  lần cuối máy báo đã xoá sạch dữ liệu (lệnh CLEAR DATA)
 *
 *   attendance_device_commands.kind thêm clear_log, clear_data.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE attendance_device_people ADD COLUMN IF NOT EXISTS finger_indexes smallint[] DEFAULT '{}' NOT NULL;
ALTER TABLE attendance_device_people ADD COLUMN IF NOT EXISTS privilege smallint;
COMMENT ON COLUMN attendance_device_people.finger_indexes IS
	'Các ngón (0–9) máy đã gửi mẫu vân tay của mã này — chỉ chỉ số ngón, không lưu mẫu';
COMMENT ON COLUMN attendance_device_people.privilege IS
	'Quyền trên máy (Pri): 0 = người dùng, 14 = quản trị máy; NULL = máy chưa gửi';

CREATE TABLE IF NOT EXISTS attendance_device_blocks (
	device_id integer NOT NULL,
	trainee_id varchar(20) NOT NULL,
	created_at timestamp(3) DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
	created_by varchar(20),
	CONSTRAINT attendance_device_blocks_pkey PRIMARY KEY (device_id, trainee_id)
);
ALTER TABLE attendance_device_blocks DROP CONSTRAINT IF EXISTS fk_attdevblocks_device;
ALTER TABLE attendance_device_blocks ADD CONSTRAINT fk_attdevblocks_device
	FOREIGN KEY (device_id) REFERENCES attendance_devices (id) ON DELETE CASCADE;
ALTER TABLE attendance_device_blocks DROP CONSTRAINT IF EXISTS fk_attdevblocks_trainee;
ALTER TABLE attendance_device_blocks ADD CONSTRAINT fk_attdevblocks_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS ix_attdevblocks_trainee ON attendance_device_blocks (trainee_id);
COMMENT ON TABLE attendance_device_blocks IS
	'Học viên bị xoá tay khỏi máy chấm công — đồng bộ không đẩy lại xuống máy đó tới khi bấm "Đẩy lại"';

ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS att_count integer;
ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS log_cleared_at timestamp(3);
ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS data_cleared_at timestamp(3);
COMMENT ON COLUMN attendance_devices.att_count IS 'Số lượt chấm máy đang giữ trong bộ nhớ (máy tự báo)';
COMMENT ON COLUMN attendance_devices.log_cleared_at IS 'Lần cuối máy báo đã xoá lượt chấm trong bộ nhớ (UTC)';
COMMENT ON COLUMN attendance_devices.data_cleared_at IS 'Lần cuối máy báo đã xoá sạch dữ liệu (UTC)';

ALTER TABLE attendance_device_commands DROP CONSTRAINT IF EXISTS chk_attcmd_kind;
ALTER TABLE attendance_device_commands ADD CONSTRAINT chk_attcmd_kind
	CHECK (kind IN ('user_upsert', 'user_delete', 'fp_upsert', 'query_attlog', 'info', 'other',
	                'clear_log', 'clear_data'));
