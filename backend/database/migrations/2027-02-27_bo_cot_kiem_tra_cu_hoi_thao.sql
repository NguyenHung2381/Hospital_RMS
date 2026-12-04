/* ============================================================================
 * 2027-02-27_bo_cot_kiem_tra_cu_hoi_thao
 * ----------------------------------------------------------------------------
 *   Bước thu gọn của 2027-01-11_nhieu_de_kiem_tra_hoi_thao (trong file gộp
 *   2027-01-31): cấu hình bài kiểm tra đã chuyển sang seminar_tests, bài làm sang
 *   seminar_test_submissions; dữ liệu cũ đã chép sang từ migration đó. Code thôi đọc
 *   seminars.test_* / seminar_participants.test_* (seminarService chỉ còn lọc bỏ khỏi
 *   SELECT *). Kế hoạch CSDL 2027–2030, giai đoạn 3.
 *
 *   Không mất dữ liệu: dòng nào còn giá trị ở các cột cũ được chép nguyên văn (jsonb) vào
 *   seminar_legacy_test_archive / seminar_participant_legacy_test_archive trước khi bỏ cột.
 *   Hoàn tác (database/rollback/ cùng tên) thêm lại cột đúng kiểu và đổ dữ liệu về.
 *   Hai bảng lưu trữ bỏ được ở một bản phát hành sau, khi chắc không cần quay lại.
 *
 * -- ci:cho-phep-pha-huy: cột test_* cũ của seminars / seminar_participants, code đã thôi đọc từ 2027-01-11, dữ liệu chép vào bảng lưu trữ
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS seminar_legacy_test_archive (
	seminar_id  varchar(20) NOT NULL,
	data        jsonb NOT NULL,
	archived_at timestamptz(3) NOT NULL DEFAULT now(),
	CONSTRAINT seminar_legacy_test_archive_pkey PRIMARY KEY (seminar_id)
);
COMMENT ON TABLE seminar_legacy_test_archive IS
	'Giá trị cột test_* cũ của seminars lúc bỏ cột (migration 2027-02-27) — chỉ để hoàn tác / tra cứu';

CREATE TABLE IF NOT EXISTS seminar_participant_legacy_test_archive (
	participant_id varchar(24) NOT NULL,
	data           jsonb NOT NULL,
	archived_at    timestamptz(3) NOT NULL DEFAULT now(),
	CONSTRAINT seminar_participant_legacy_test_archive_pkey PRIMARY KEY (participant_id)
);
COMMENT ON TABLE seminar_participant_legacy_test_archive IS
	'Giá trị cột test_* cũ của seminar_participants lúc bỏ cột (migration 2027-02-27) — chỉ để hoàn tác / tra cứu';

-- Chép rồi bỏ cột, chỉ khi cột còn (chạy lại không làm gì)
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'seminars'::regclass
	           AND attname = 'test_questions' AND NOT attisdropped) THEN
		EXECUTE $q$
			INSERT INTO seminar_legacy_test_archive (seminar_id, data)
			SELECT id, jsonb_strip_nulls(jsonb_build_object(
				'test_questions', test_questions, 'test_open', test_open, 'test_date', test_date,
				'test_start_time', test_start_time, 'test_end_date', test_end_date,
				'test_end_time', test_end_time, 'test_duration_minutes', test_duration_minutes,
				'test_pass_score', test_pass_score, 'test_score_scale', test_score_scale,
				'test_shuffle_questions', test_shuffle_questions,
				'test_shuffle_options', test_shuffle_options))
			FROM seminars
			WHERE test_questions IS NOT NULL OR test_open OR test_date IS NOT NULL
			   OR test_start_time IS NOT NULL OR test_end_date IS NOT NULL
			   OR test_end_time IS NOT NULL OR test_duration_minutes IS NOT NULL
			   OR test_pass_score IS NOT NULL OR test_score_scale IS NOT NULL
			   OR test_shuffle_questions OR test_shuffle_options
			ON CONFLICT (seminar_id) DO NOTHING
		$q$;
		EXECUTE $q$
			ALTER TABLE seminars
				DROP COLUMN test_questions, DROP COLUMN test_open, DROP COLUMN test_date,
				DROP COLUMN test_start_time, DROP COLUMN test_end_date, DROP COLUMN test_end_time,
				DROP COLUMN test_duration_minutes, DROP COLUMN test_pass_score,
				DROP COLUMN test_score_scale, DROP COLUMN test_shuffle_questions,
				DROP COLUMN test_shuffle_options
		$q$;
	END IF;

	IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'seminar_participants'::regclass
	           AND attname = 'test_answers' AND NOT attisdropped) THEN
		EXECUTE $q$
			INSERT INTO seminar_participant_legacy_test_archive (participant_id, data)
			SELECT id, jsonb_strip_nulls(jsonb_build_object(
				'test_answers', test_answers, 'test_correct', test_correct,
				'test_total', test_total, 'test_score', test_score,
				'test_max_score', test_max_score, 'test_started_at', test_started_at,
				'test_submitted_at', test_submitted_at))
			FROM seminar_participants
			WHERE test_answers IS NOT NULL OR test_correct IS NOT NULL OR test_total IS NOT NULL
			   OR test_score IS NOT NULL OR test_max_score IS NOT NULL
			   OR test_started_at IS NOT NULL OR test_submitted_at IS NOT NULL
			ON CONFLICT (participant_id) DO NOTHING
		$q$;
		EXECUTE $q$
			ALTER TABLE seminar_participants
				DROP COLUMN test_answers, DROP COLUMN test_correct, DROP COLUMN test_total,
				DROP COLUMN test_score, DROP COLUMN test_max_score,
				DROP COLUMN test_started_at, DROP COLUMN test_submitted_at
		$q$;
	END IF;
END $$;
