// Ghi 1 hồ sơ thực hành GPHN từ sổ đã đọc (practiceBookImportService): ghi danh + vòng thực hành,
// bổ sung danh mục lĩnh vực / hình thức / đơn vị cử đi mới gặp.
const { sql, withTransaction, nowSql } = require('../../../config/db');
const { genCourseEnrollmentId, randomId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const { invalidate } = require('../../../utils/cache');
const { httpError } = require('../../../utils/httpError');
const { norm } = require('../../../utils/vietnameseText');

const ymd = (v) => (v ? String(v).slice(0, 10) : null);

const ENROLLMENT_FIELDS = {
	practice_code: sql.NVarChar(30),
	professional_field: sql.NVarChar(200),
	practice_form: sql.NVarChar(300),
	start_date: sql.Date,
	end_date: sql.Date,
	total_duration: sql.NVarChar(50),
	practice_location: sql.NVarChar(500),
	sending_unit: sql.NVarChar(200),
	vehicle_plate: sql.NVarChar(20),
	main_mentor_user_id: sql.VarChar(20),
	progress_status: sql.VarChar(15),
	progress_reason: sql.NVarChar(500),
};

const ROTATION_TYPES = {
	lesson_id: sql.VarChar(20),
	round_title: sql.NVarChar(255),
	seq: sql.Int,
	department_id: sql.VarChar(20),
	department_name: sql.NVarChar(200),
	start_date: sql.Date,
	end_date: sql.Date,
	duration_text: sql.NVarChar(50),
	mentor_user_id: sql.VarChar(20),
	mentor_name: sql.NVarChar(150),
	mentor_salutation: sql.NVarChar(10),
	mentor_staff_no: sql.NVarChar(20),
	mentor_dob: sql.Date,
	mentor_qualification: sql.NVarChar(200),
	mentor_license_no: sql.NVarChar(50),
	mentor_license_date: sql.Date,
	mentor_phone: sql.NVarChar(30),
	mentor_scope: sql.NVarChar(1000),
};
// Cập nhật hồ sơ cũ: ô trống / tệp không có cột ⇒ giữ giá trị đang lưu (sổ thiếu cột "Đơn vị
// cử đi" / nhóm NHD chính không được xóa trắng dữ liệu đã có).
const KEEP_IF_BLANK = new Set([
	'practice_code',
	'professional_field',
	'practice_form',
	'start_date',
	'end_date',
	'total_duration',
	'practice_location',
	'sending_unit',
	'vehicle_plate',
	'main_mentor_user_id',
	// null = sổ không đánh dấu "Đã hoàn thành" / "Nghỉ học" ⇒ giữ trạng thái (không mở lại hồ
	// sơ đã hoàn thành); hồ sơ mới thì 'in_progress' (xem câu INSERT)
	'progress_status',
	'progress_reason',
]);
const cut = (v, n) => (v == null ? null : String(v).slice(0, n));

// Lĩnh vực / hình thức / đơn vị cử đi mới gặp trong sổ ⇒ thêm vào danh mục để chọn
// lại được ở hồ sơ (2026-12-03_danh_muc_thuc_hanh_gphn). Hồ sơ vẫn lưu chữ.
/** @type {Record<string, [string, number]>} field → [bảng danh mục, độ dài cột name] */
const CATALOG_OF = {
	professional_field: ['professional_fields', 200],
	practice_form: ['practice_forms', 300],
	sending_unit: ['sending_units', 200],
};
const addToCatalogs = async (pool, records, actorId) => {
	for (const [field, [table, len]] of Object.entries(CATALOG_OF)) {
		const names = [...new Set(records.map((r) => cut(r[field]?.trim(), len)).filter(Boolean))];
		for (const name of names) {
			const req = () => pool.request().input('name', sql.NVarChar(len), name);
			if ((await req().query(`SELECT 1 AS x FROM ${table} WHERE name = @name`)).recordset.length)
				continue;
			await req()
				.input('id', sql.VarChar(20), randomId('', 20))
				.input('actor_id', sql.VarChar(20), actorId)
				.query(`INSERT INTO ${table} (id, name, created_by) VALUES (@id, @name, @actor_id)`);
		}
		if (names.length) {
			await invalidate(`lookup:${table}:`);
			broadcast('update', { entity: table.slice(0, -1) });
		}
	}
};

// Vòng trong sổ → giá trị cột enrollment_rotations (đã cắt độ dài)
const rotationRow = (rot) => ({
	...rot,
	mentor_user_id: rot.user_id ?? null,
	start_date: ymd(rot.start_date),
	end_date: ymd(rot.end_date),
	mentor_dob: ymd(rot.mentor_dob),
	mentor_license_date: ymd(rot.mentor_license_date),
	round_title: cut(rot.round_title, 255),
	department_name: cut(rot.department_name, 200),
	duration_text: cut(rot.duration_text, 50),
	mentor_name: cut(rot.mentor_name, 150),
	mentor_salutation: cut(rot.mentor_salutation, 10),
	mentor_staff_no: cut(rot.mentor_staff_no, 20),
	mentor_qualification: cut(rot.mentor_qualification, 200),
	mentor_license_no: cut(rot.mentor_license_no, 50),
	mentor_phone: cut(rot.mentor_phone, 30),
	mentor_scope: cut(rot.mentor_scope, 1000),
});

// Vòng đã có kết quả / nhận xét đánh giá — chỉ được ghép khi cùng khoa
const evaluated = (e) =>
	(e.result && e.result !== 'pending') || !!e.result_at || !!e.result_comment;
// Cột DATE đọc từ DB là Date (00:00 UTC) — so với chuỗi YYYY-MM-DD của sổ
const dayOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : ymd(v));
const deptKey = (x) => x.department_id || norm(x.department_name ?? '') || null;

/**
 * Ghép vòng trong sổ (rows, theo thứ tự cột "Khoa thực hành n") với vòng đang lưu (existing,
 * theo seq) ⇒ Map(chỉ số dòng → id vòng đang lưu). Mỗi vòng đang lưu ghép tối đa 1 lần:
 *   1. cùng khoa + cùng ngày bắt đầu;  2. cùng khoa (vòng sớm nhất còn trống);
 *   3. cùng vị trí (seq) với vòng CHƯA đánh giá — sổ sửa khoa / ngày thì cập nhật tại chỗ.
 * Không ghép được ⇒ vòng mới. Vòng đang lưu không ghép giữ nguyên (không xóa).
 */
const matchRotations = (existing, rows) => {
	const out = new Map();
	const used = new Set();
	const pass = (ok) =>
		rows.forEach((row, i) => {
			if (out.has(i)) return;
			const e = existing.find((x) => !used.has(x.id) && ok(x, row));
			if (e) {
				out.set(i, e.id);
				used.add(e.id);
			}
		});
	const sameDept = (x, row) => !!deptKey(row) && deptKey(x) === deptKey(row);
	pass((x, row) => sameDept(x, row) && !!row.start_date && dayOf(x.start_date) === row.start_date);
	pass(sameDept);
	pass((x, row) => !evaluated(x) && Number(x.seq) === Number(row.seq));
	return out;
};

const writeRecord = async (pool, it, traineeId, courseId, actorId) => {
	const rec = it.record;
	const values = {
		practice_code: rec.practice_code || null,
		professional_field: cut(rec.professional_field, 200),
		practice_form: cut(rec.practice_form, 300),
		start_date: ymd(rec.start_date),
		end_date: ymd(rec.end_date),
		total_duration: cut(rec.total_duration, 50),
		practice_location: cut(rec.practice_location, 500),
		sending_unit: cut(rec.sending_unit, 200),
		vehicle_plate: cut(rec.vehicle_plate, 20),
		main_mentor_user_id: it.main_mentor?.user_id ?? null,
		progress_status: rec.dropped ? 'dropped' : rec.completed ? 'completed' : null,
		// Lý do nghỉ = nguyên văn ô "đã hoàn thành" của sổ 2026 ("Nghỉ học 25/3", "K làm GXN"…)
		progress_reason: rec.dropped ? cut(rec.progress_reason, 500) : null,
	};
	// Đăng ký mới cần mã sinh trong transaction (khoá sinh mã giữ tới khi commit)
	const upsertEnrollment = async (tx) => {
		const bind = (id) => {
			const req = tx
				.request()
				.input('id', sql.VarChar(20), id)
				.input('course_id', sql.VarChar(20), courseId)
				.input('trainee_id', sql.VarChar(20), traineeId)
				.input('program_id', sql.VarChar(20), it.program_id)
				.input('actor_id', sql.VarChar(20), actorId);
			for (const [f, t] of Object.entries(ENROLLMENT_FIELDS)) req.input(f, t, values[f]);
			return req;
		};
		const found =
			it.enrollment_id ??
			(
				await bind(null).query(`
        SELECT id FROM course_enrollments
        WHERE course_id = @course_id AND trainee_id = @trainee_id
          AND COALESCE(program_id, '') = COALESCE(@program_id, '')
        ORDER BY id OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`)
			).recordset[0]?.id;
		if (found) {
			// Không đổi chủ ghi danh: chứng chỉ, điểm, kết quả luân khoa gắn theo ghi danh nên chuyển
			// trainee_id là chuyển cả giấy chứng nhận sang người khác (việc của courses:approve, không
			// qua import). Chỉ cập nhật khi CCCD của dòng khớp đúng chủ ghi danh.
			const r = await bind(found).query(`
      UPDATE course_enrollments
      SET program_id = COALESCE(@program_id, program_id),
          ${Object.keys(ENROLLMENT_FIELDS)
						// Dòng chưa có mã / chưa có ngày: giữ giá trị đã tự điền lần trước
						.map((f) => (KEEP_IF_BLANK.has(f) ? `${f} = COALESCE(@${f}, ${f})` : `${f} = @${f}`))
						.join(', ')},
          updated_at = ${nowSql}, updated_by = @actor_id
      WHERE id = @id AND course_id = @course_id AND trainee_id = @trainee_id`);
			if (!r.rowsAffected?.[0])
				throw httpError(409, 'Mã thực hành thuộc học viên khác (CCCD không khớp) — bỏ qua hồ sơ');
			return found;
		}
		// Ghi danh mới luôn 'pending': duyệt là việc của courses:approve và phải qua
		// courseEnrollmentService.decideEnrollment (chặn khóa đã hủy, học viên là giảng viên của
		// khóa) — importBook gọi sau khi transaction này commit nếu người nhập có quyền duyệt.
		const newId = await genCourseEnrollmentId(tx);
		created = true;
		await bind(newId).query(`
      INSERT INTO course_enrollments (id, course_id, trainee_id, program_id, status, created_by,
        ${Object.keys(ENROLLMENT_FIELDS).join(', ')})
      VALUES (@id, @course_id, @trainee_id, @program_id, 'pending', @actor_id,
        ${Object.keys(ENROLLMENT_FIELDS)
					.map((f) =>
						f === 'progress_status' ? `COALESCE(@progress_status, 'in_progress')` : `@${f}`,
					)
					.join(', ')})`);
		return newId;
	};

	// Gộp lịch luân khoa trong sổ vào các vòng đang có (matchRotations) thay vì xóa hết rồi tạo
	// lại: vòng khớp giữ nguyên id, kết quả đạt / trượt, người & lúc đánh giá, ghi chú, lần học;
	// vòng thêm tay không có trong sổ được giữ; vòng mới trong sổ thì thêm.
	const writeRotations = async (tx, enrollmentId) => {
		if (!it.rotations.length) return;
		const existing = (
			await tx.request().input('enrollment_id', sql.VarChar(20), enrollmentId).query(`
        SELECT id, seq, department_id, department_name, start_date, result, result_at, result_comment
        FROM enrollment_rotations WHERE enrollment_id = @enrollment_id ORDER BY seq, id`)
		).recordset;
		const rows = it.rotations.map(rotationRow);
		const matchOf = matchRotations(existing, rows);
		const base = () =>
			tx
				.request()
				.input('enrollment_id', sql.VarChar(20), enrollmentId)
				.input('actor_id', sql.VarChar(20), actorId);
		const fields = Object.keys(ROTATION_TYPES).filter((f) => f !== 'seq');
		const fresh = [];
		for (const [i, row] of rows.entries()) {
			const id = matchOf.get(i);
			if (!id) {
				fresh.push(row);
				continue;
			}
			// Ô trống trong sổ ⇒ giữ giá trị đang lưu; giữ thứ tự (seq) đã sắp ở hồ sơ
			const req = base().input('id', sql.VarChar(20), id);
			for (const f of fields) req.input(f, ROTATION_TYPES[f], row[f] ?? null);
			await req.query(`
        UPDATE enrollment_rotations
        SET ${fields.map((f) => `${f} = COALESCE(@${f}, ${f})`).join(', ')},
            updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id = @id AND enrollment_id = @enrollment_id`);
		}
		if (!fresh.length) return;
		// Vòng mới: đã có vòng thì xếp sau cùng (không chen vào thứ tự đang có)
		let seq = existing.length ? Math.max(...existing.map((e) => Number(e.seq) || 0)) : 0;
		const ins = base();
		const valuesSql = fresh.map((row, i) => {
			seq = existing.length ? seq + 10 : row.seq;
			for (const [f, t] of Object.entries(ROTATION_TYPES))
				ins.input(`${f}_${i}`, t, f === 'seq' ? seq : (row[f] ?? null));
			ins.input(`id_${i}`, sql.VarChar(20), randomId('VR', 18));
			return `(@id_${i}, @enrollment_id, ${Object.keys(ROTATION_TYPES)
				.map((f) => `@${f}_${i}`)
				.join(', ')}, @actor_id)`;
		});
		await ins.query(`
      INSERT INTO enrollment_rotations (id, enrollment_id, ${Object.keys(ROTATION_TYPES).join(', ')}, created_by)
      VALUES ${valuesSql.join(',\n')}`);
	};

	// Ghi danh + thay lịch luân khoa trong 1 transaction: DELETE vòng cũ rồi INSERT vòng mới mà
	// INSERT lỗi thì quay lui cả hai — không còn cảnh ghi danh đã đổi mà học viên mất lịch cũ
	// created: ghi danh vừa tạo (đang 'pending') — importBook quyết định có duyệt luôn hay không.
	let created = false;
	const id = await withTransaction(async (tx) => {
		created = false; // withTransaction có thể chạy lại khi xung đột
		const enrollmentId = await upsertEnrollment(tx);
		await writeRotations(tx, enrollmentId);
		return enrollmentId;
	});
	return { id, created };
};

module.exports = {
	addToCatalogs,
	writeRecord,
	matchRotations,
};
