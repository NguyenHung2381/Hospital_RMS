-- Hoàn tác 2027-02-25_cot_gio_timestamptz: timestamptz → timestamp, cùng quy ước giờ VN / UTC từng cột như
-- trước, khôi phục mặc định cũ, view và trigger audit. Không mất dữ liệu.
-- SINH TỰ ĐỘNG cùng file migration — không sửa tay.

SET LOCAL lock_timeout = '15s';

-- View đọc cột đổi kiểu: lưu định nghĩa, xoá, tạo lại sau khi đổi kiểu (giữ nguyên văn).
CREATE TEMP TABLE _tz_views ON COMMIT DROP AS
SELECT c.relname AS name, pg_get_viewdef(c.oid, true) AS def
FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v'
  AND c.relname IN ('vw_approvals_audit', 'vw_topics_audit');
DROP VIEW IF EXISTS vw_approvals_audit, vw_topics_audit;

DO $$
BEGIN
	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'approvals'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE approvals
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN checked_in_at TYPE timestamp(3) USING checked_in_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_device_blocks'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_device_blocks
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_device_commands'::regclass AND attname = 'sent_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_device_commands
			ALTER COLUMN sent_at TYPE timestamp(3) USING sent_at AT TIME ZONE 'UTC',
			ALTER COLUMN done_at TYPE timestamp(3) USING done_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_device_manual'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_device_manual
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_device_people'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_device_people
			ALTER COLUMN updated_at DROP DEFAULT,
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'UTC',
			ALTER COLUMN updated_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_device_pin_links'::regclass AND attname = 'old_deleted_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_device_pin_links
			ALTER COLUMN old_deleted_at TYPE timestamp(3) USING old_deleted_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_device_users'::regclass AND attname = 'synced_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_device_users
			ALTER COLUMN synced_at TYPE timestamp(3) USING synced_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_devices'::regclass AND attname = 'last_seen_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_devices
			ALTER COLUMN last_seen_at TYPE timestamp(3) USING last_seen_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN ip_changed_at TYPE timestamp(3) USING ip_changed_at AT TIME ZONE 'UTC',
			ALTER COLUMN suspended_at TYPE timestamp(3) USING suspended_at AT TIME ZONE 'UTC',
			ALTER COLUMN log_cleared_at TYPE timestamp(3) USING log_cleared_at AT TIME ZONE 'UTC',
			ALTER COLUMN data_cleared_at TYPE timestamp(3) USING data_cleared_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_leave_requests'::regclass AND attname = 'reviewed_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_leave_requests
			ALTER COLUMN reviewed_at TYPE timestamp(6) USING reviewed_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'attendance_punches'::regclass AND attname = 'punched_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE attendance_punches
			ALTER COLUMN punched_at TYPE timestamp(0) USING punched_at AT TIME ZONE 'UTC',
			ALTER COLUMN matched_at TYPE timestamp(3) USING matched_at AT TIME ZONE 'UTC',
			ALTER COLUMN received_at DROP DEFAULT,
			ALTER COLUMN received_at TYPE timestamp(3) USING received_at AT TIME ZONE 'UTC',
			ALTER COLUMN received_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'categories'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE categories
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'certificates'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE certificates
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN revoked_at TYPE timestamp(3) USING revoked_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'class_sessions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE class_sessions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'cme_credit_categories'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE cme_credit_categories
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'cme_credit_groups'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE cme_credit_groups
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'cme_records'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE cme_records
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN reviewed_at TYPE timestamp(3) USING reviewed_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'cme_requirements'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE cme_requirements
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'cme_year_register'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE cme_year_register
			ALTER COLUMN updated_at DROP DEFAULT,
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'council_members'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE council_members
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'council_progress_reviews'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE council_progress_reviews
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'council_seat_substitutes'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE council_seat_substitutes
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'council_topic_results'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE council_topic_results
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'councils'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE councils
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'course_documents'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE course_documents
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'course_enrollments'::regclass AND attname = 'registered_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE course_enrollments
			ALTER COLUMN registered_at DROP DEFAULT,
			ALTER COLUMN registered_at TYPE timestamp(3) USING registered_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN registered_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN decided_at TYPE timestamp(3) USING decided_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'course_programs'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE course_programs
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN opened_at TYPE timestamp(3) USING opened_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'course_registration_amendments'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE course_registration_amendments
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'course_registration_files'::regclass AND attname = 'uploaded_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE course_registration_files
			ALTER COLUMN uploaded_at DROP DEFAULT,
			ALTER COLUMN uploaded_at TYPE timestamp(3) USING uploaded_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN uploaded_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'course_registrations'::regclass AND attname = 'rules_accepted_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE course_registrations
			ALTER COLUMN rules_accepted_at TYPE timestamp(3) USING rules_accepted_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN declared_true_at TYPE timestamp(3) USING declared_true_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN email_verified_at TYPE timestamp(3) USING email_verified_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN id_checked_at TYPE timestamp(3) USING id_checked_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN degree_checked_at TYPE timestamp(3) USING degree_checked_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN proposal_checked_at TYPE timestamp(3) USING proposal_checked_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN dossier_uploaded_at TYPE timestamp(3) USING dossier_uploaded_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN data_consent_at TYPE timestamp(3) USING data_consent_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN amended_at TYPE timestamp(3) USING amended_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'courses'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE courses
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'deadline_actions'::regclass AND attname = 'executed_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE deadline_actions
			ALTER COLUMN executed_at TYPE timestamp(6) USING executed_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'departments'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE departments
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'enrollment_fees'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE enrollment_fees
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'enrollment_lessons'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE enrollment_lessons
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'enrollment_rotations'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE enrollment_rotations
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN result_at TYPE timestamp(6) USING result_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'ethics_certificates'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE ethics_certificates
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'ethics_decisions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE ethics_decisions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'exam_answers'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE exam_answers
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'exam_attempts'::regclass AND attname = 'started_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE exam_attempts
			ALTER COLUMN started_at DROP DEFAULT,
			ALTER COLUMN started_at TYPE timestamp(3) USING started_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN started_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN submitted_at TYPE timestamp(3) USING submitted_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'exam_paper_graders'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE exam_paper_graders
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'exam_paper_questions'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE exam_paper_questions
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'exam_papers'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE exam_papers
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'external_reviewers'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE external_reviewers
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'file_batches'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE file_batches
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'files'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE files
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'form_configs'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE form_configs
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'form_custom_values'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE form_custom_values
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'grade_history'::regclass AND attname = 'changed_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE grade_history
			ALTER COLUMN changed_at DROP DEFAULT,
			ALTER COLUMN changed_at TYPE timestamp(3) USING changed_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN changed_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'grades'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE grades
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN locked_at TYPE timestamp(3) USING locked_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'hospital_training_topics'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE hospital_training_topics
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'job_execution_log'::regclass AND attname = 'run_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE job_execution_log
			ALTER COLUMN run_at DROP DEFAULT,
			ALTER COLUMN run_at TYPE timestamp(3) USING run_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN run_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'job_titles'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE job_titles
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'lecturer_assignments'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE lecturer_assignments
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'lecturers'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE lecturers
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'lesson_departments'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE lesson_departments
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'lesson_documents'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE lesson_documents
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'lesson_programs'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE lesson_programs
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'levels'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE levels
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'notification_batches'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE notification_batches
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'notifications'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE notifications
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'password_reset_otps'::regclass AND attname = 'expires_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE password_reset_otps
			ALTER COLUMN expires_at TYPE timestamp(6) USING expires_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'permission_groups'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE permission_groups
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'permissions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE permissions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'person_merge_candidates'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE person_merge_candidates
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN reviewed_at TYPE timestamp(6) USING reviewed_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'person_merge_log'::regclass AND attname = 'merged_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE person_merge_log
			ALTER COLUMN merged_at DROP DEFAULT,
			ALTER COLUMN merged_at TYPE timestamp(6) USING merged_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN merged_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'persons'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE persons
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'positions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE positions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'practice_forms'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE practice_forms
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'professional_fields'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE professional_fields
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'program_documents'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE program_documents
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'program_lesson_lecturers'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE program_lesson_lecturers
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'program_lessons'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE program_lessons
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'program_subjects'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE program_subjects
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'program_trainee_types'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE program_trainee_types
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'qualifications'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE qualifications
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'question_bank'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE question_bank
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'refresh_tokens'::regclass AND attname = 'expires_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE refresh_tokens
			ALTER COLUMN expires_at TYPE timestamp(6) USING expires_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN revoked_at TYPE timestamp(6) USING revoked_at AT TIME ZONE 'UTC',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'registration_email_otps'::regclass AND attname = 'expires_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE registration_email_otps
			ALTER COLUMN expires_at TYPE timestamp(6) USING expires_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'registration_file_checks'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE registration_file_checks
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN started_at TYPE timestamp(3) USING started_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN checked_at TYPE timestamp(3) USING checked_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'research_round_levels'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE research_round_levels
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'research_rounds'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE research_rounds
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'role_permissions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE role_permissions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'roles'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE roles
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'round_deadlines'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE round_deadlines
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'round_type_levels'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE round_type_levels
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'round_types'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE round_types
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'schema_migrations'::regclass AND attname = 'applied_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE schema_migrations
			ALTER COLUMN applied_at DROP DEFAULT,
			ALTER COLUMN applied_at TYPE timestamp(6) USING applied_at AT TIME ZONE 'UTC',
			ALTER COLUMN applied_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'seminar_participants'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE seminar_participants
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN checked_in_at TYPE timestamp(3) USING checked_in_at AT TIME ZONE 'UTC',
			ALTER COLUMN test_submitted_at TYPE timestamp(3) USING test_submitted_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN test_started_at TYPE timestamp(3) USING test_started_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN guest_approved_at TYPE timestamp(3) USING guest_approved_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'seminar_required_departments'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE seminar_required_departments
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'seminar_test_qr_sessions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE seminar_test_qr_sessions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'seminar_test_submissions'::regclass AND attname = 'test_started_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE seminar_test_submissions
			ALTER COLUMN test_started_at TYPE timestamp(3) USING test_started_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN test_submitted_at TYPE timestamp(3) USING test_submitted_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'seminar_tests'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE seminar_tests
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'seminars'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE seminars
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'sending_units'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE sending_units
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'session_lecturers'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE session_lecturers
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'shift_assignments'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE shift_assignments
			ALTER COLUMN updated_at DROP DEFAULT,
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'UTC',
			ALTER COLUMN updated_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'shift_patterns'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE shift_patterns
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'sign_request_documents'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE sign_request_documents
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'sign_request_events'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE sign_request_events
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'sign_request_signers'::regclass AND attname = 'acted_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE sign_request_signers
			ALTER COLUMN acted_at TYPE timestamp(3) USING acted_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'sign_request_versions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE sign_request_versions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'sign_requests'::regclass AND attname = 'completed_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE sign_requests
			ALTER COLUMN completed_at TYPE timestamp(3) USING completed_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'signing_accounts'::regclass AND attname = 'cert_valid_from') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE signing_accounts
			ALTER COLUMN cert_valid_from TYPE timestamp(0) USING cert_valid_from AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN cert_valid_to TYPE timestamp(0) USING cert_valid_to AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN checked_at TYPE timestamp(3) USING checked_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'signing_logs'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE signing_logs
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'staff_attendance'::regclass AND attname = 'check_in_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE staff_attendance
			ALTER COLUMN check_in_at TYPE timestamp(6) USING check_in_at AT TIME ZONE 'UTC',
			ALTER COLUMN check_out_at TYPE timestamp(6) USING check_out_at AT TIME ZONE 'UTC',
			ALTER COLUMN shift_start_at TYPE timestamp(6) USING shift_start_at AT TIME ZONE 'UTC',
			ALTER COLUMN shift_end_at TYPE timestamp(6) USING shift_end_at AT TIME ZONE 'UTC',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'staff_practice_licenses'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE staff_practice_licenses
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'subjects'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE subjects
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'survey_answers'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE survey_answers
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'survey_questions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE survey_questions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'survey_responses'::regclass AND attname = 'submitted_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE survey_responses
			ALTER COLUMN submitted_at DROP DEFAULT,
			ALTER COLUMN submitted_at TYPE timestamp(3) USING submitted_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN submitted_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'surveys'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE surveys
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'system_settings'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE system_settings
			ALTER COLUMN updated_at DROP DEFAULT,
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'topic_authors'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE topic_authors
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'topic_members'::regclass AND attname = 'account_granted_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE topic_members
			ALTER COLUMN account_granted_at TYPE timestamp(6) USING account_granted_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'topic_progress'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE topic_progress
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'topic_related_departments'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE topic_related_departments
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'topics'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE topics
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainee_document_types'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainee_document_types
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainee_documents'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainee_documents
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN reviewed_at TYPE timestamp(3) USING reviewed_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainee_duplicate_dismissals'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainee_duplicate_dismissals
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainee_fingerprints'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainee_fingerprints
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainee_merge_log'::regclass AND attname = 'merged_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainee_merge_log
			ALTER COLUMN merged_at DROP DEFAULT,
			ALTER COLUMN merged_at TYPE timestamp(3) USING merged_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN merged_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN undone_at TYPE timestamp(3) USING undone_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainee_types'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainee_types
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainee_year_register'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainee_year_register
			ALTER COLUMN updated_at DROP DEFAULT,
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text)$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'trainees'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE trainees
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN account_granted_at TYPE timestamp(3) USING account_granted_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN hidden_at TYPE timestamp(6) USING hidden_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'training_files'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE training_files
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'training_forms'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE training_forms
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'training_plan_items'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE training_plan_items
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'training_plans'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE training_plans
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'training_programs'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE training_programs
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'training_types'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE training_types
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'tuition_bank_transactions'::regclass AND attname = 'txn_time') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE tuition_bank_transactions
			ALTER COLUMN txn_time TYPE timestamp(3) USING txn_time AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN received_at DROP DEFAULT,
			ALTER COLUMN received_at TYPE timestamp(3) USING received_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN received_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN handled_at TYPE timestamp(3) USING handled_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'tuition_payments'::regclass AND attname = 'reviewed_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE tuition_payments
			ALTER COLUMN reviewed_at TYPE timestamp(3) USING reviewed_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN hidden_at TYPE timestamp(3) USING hidden_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'user_backup_codes'::regclass AND attname = 'used_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE user_backup_codes
			ALTER COLUMN used_at TYPE timestamp(6) USING used_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'users'::regclass AND attname = 'password_changed_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE users
			ALTER COLUMN password_changed_at TYPE timestamp(6) USING password_changed_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN locked_until TYPE timestamp(3) USING locked_until AT TIME ZONE 'UTC',
			ALTER COLUMN totp_verified_at TYPE timestamp(3) USING totp_verified_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN twofa_required_since TYPE timestamp(6) USING twofa_required_since AT TIME ZONE 'UTC',
			ALTER COLUMN temp_password_issued_at TYPE timestamp(6) USING temp_password_issued_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'venues'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE venues
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'work_shifts'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE work_shifts
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(6) USING created_at AT TIME ZONE 'UTC',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC'::text),
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'UTC'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'workflow_definitions'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE workflow_definitions
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'workflow_instances'::regclass AND attname = 'created_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE workflow_instances
			ALTER COLUMN created_at DROP DEFAULT,
			ALTER COLUMN created_at TYPE timestamp(3) USING created_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'Asia/Ho_Chi_Minh'::text),
			ALTER COLUMN updated_at TYPE timestamp(3) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'workflow_steps'::regclass AND attname = 'updated_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE workflow_steps
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;

	IF (SELECT atttypid FROM pg_attribute WHERE attrelid = 'workflow_tasks'::regclass AND attname = 'decided_at') = 'timestamptz'::regtype THEN
		EXECUTE $a$ALTER TABLE workflow_tasks
			ALTER COLUMN decided_at TYPE timestamp(3) USING decided_at AT TIME ZONE 'Asia/Ho_Chi_Minh',
			ALTER COLUMN updated_at TYPE timestamp(6) USING updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh'$a$;
	END IF;
END $$;

DO $$
DECLARE
	v record;
BEGIN
	FOR v IN SELECT name, def FROM _tz_views LOOP
		EXECUTE format('CREATE VIEW %I AS %s', v.name, v.def);
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rms_app') THEN
			EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO rms_app', v.name);
		END IF;
	END LOOP;
END $$;

DO $$
DECLARE
	f regprocedure;
	def text;
BEGIN
	FOR f IN
		SELECT p.oid::regprocedure FROM pg_proc p
		WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
		  AND p.proname = 'rms_audit_updated'
	LOOP
		def := replace(pg_get_functiondef(f), $q$now()$q$, $q$(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')$q$);
		EXECUTE def;
	END LOOP;
END $$;

