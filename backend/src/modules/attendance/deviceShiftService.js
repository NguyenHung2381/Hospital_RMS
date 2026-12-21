// Lượt chấm vân tay (attendanceDevices) → điểm danh theo ca của học viên (staff_attendance).
//   Mọi hồ sơ học viên NGOẠI viện (không cần tài khoản; nội viện không chấm công ca —
//   traineeInternal) đang học 1 khóa chấm bằng máy vào ngày đó;
//   phân hệ "Ca & điểm danh" (ATTENDANCE) tắt, phương thức máy chấm công tắt (toàn hệ thống hoặc ở
//   loại hình của khóa — utils/attendanceMethods) thì không ghi. Lượt ở máy chỉ dành cho hội
//   nghị (match_status 'not_training' — attendanceDevices/punchMatcher) không tính.
//   Gán lần ca + giờ vào/ra: utils/attendanceShift.assignPunches / mergeCheckTimes.
//   Mỗi ngày 1 ca: dấu 2 rơi vào khung giờ ca trực (chỉnh ở trang Ca, utils/dutySettings; không xếp
//   lịch) thì ngày đó chỉ là ca trực — utils/attendanceShift.assignDuty, dòng is_duty, shift_id NULL
//   (2027-03-13_ca_truc_sau_19h).
// Tính lại từ MỌI lượt chấm của học viên quanh những ngày vừa có lượt mới: lượt kéo lại từ máy
// về muộn, sai thứ tự vẫn ra đúng giờ vào (sớm nhất) / giờ ra (muộn nhất). Chỉ thêm / nới giờ —
// chạy lại bao nhiêu lần cũng vậy. Ngoại lệ:
//   - dòng tự do (chưa có lịch ca) mà lượt chấm nay đã vào ca vì khóa được gán mẫu ca sau ⇒ xoá
//     (attendanceShift.supersededFreeRows);
//   - ca trực luôn theo đúng khung giờ trực hiện tại ⇒ sửa giờ, xoá ca trực không còn đúng / ca học
//     của ngày hóa ra là ngày trực (attendanceShift.exactCheckTimes / staleRows).
const { getPool, sql, jsonValues } = require('../../config/db');
const logger = require('../../config/logger');
const { broadcast } = require('../events/eventService');
const systemSettingService = require('../settings/systemSettingService');
const shiftLogic = require('../../utils/attendanceShift');
const shiftService = require('./shiftService');
const attendanceMethods = require('../../utils/attendanceMethods');
const { TRAINEE_ACCOUNT_SQL } = require('../training/trainees/traineeOfUser');
const { dateKey } = require('../../utils/vnDate');
const { getDutyRule } = require('../../utils/dutySettings');
const { utcColInVnDaysSql, utcColVnWallSql, utcNowSql } = require('../../utils/dbTime');

// Tên / ký hiệu chụp vào dòng ca trực (bảng công, cổng học viên hiện như tên ca)
const DUTY_NAME = 'Ca trực';
const DUTY_CODE = 'TRỰC';

// Lần ca dài nhất 24h + ra muộn tối đa 12h ⇒ lượt chấm thuộc lần ca bắt đầu tối đa 2 ngày trước
const BACK_DAYS = 2;

// Ghi theo HỒ SƠ học viên (lượt chấm đã ghép trainee_id) — không cần tài khoản đăng nhập
// (2027-03-12_cham_cong_theo_ho_so_hoc_vien). staff_attendance.user_id = tài khoản của hồ sơ nếu có.
// Lượt chấm [from, to + 2 ngày] (lần ca bắt đầu trong [from, to] có thể kéo sang 2 ngày sau),
// bản ghi / lượt học từ 2 ngày trước from
const loadTrainee = async (pool, traineeId, from, to) => {
	const lo = shiftLogic.addDays(from, -BACK_DAYS);
	const hi = shiftLogic.addDays(to, BACK_DAYS);
	const [punches, existing, periods] = await Promise.all([
		pool
			.request()
			.input('trainee_id', sql.VarChar(20), traineeId)
			.input('from', sql.Date, lo)
			.input('to', sql.Date, hi).query(`
        SELECT p.punched_at, p.device_id
        FROM attendance_punches p
        WHERE p.trainee_id = @trainee_id AND p.match_status <> 'not_training'
          AND ${utcColInVnDaysSql('p.punched_at', '@from', '@to').join(' AND ')}`),
		pool
			.request()
			.input('trainee_id', sql.VarChar(20), traineeId)
			.input('from', sql.Date, lo)
			.input('to', sql.Date, hi)
			.query(
				'SELECT * FROM staff_attendance WHERE trainee_id = @trainee_id AND work_date BETWEEN @from AND @to',
			),
		// Chỉ khóa có loại hình cho chấm bằng máy (utils/attendanceMethods)
		shiftService.traineePeriods({
			from: lo,
			to: hi,
			traineeId,
			method: 'device',
			externalOnly: true,
		}),
	]);
	return {
		punches: punches.recordset.map((p) => ({ at: new Date(p.punched_at), device_id: p.device_id })),
		existing: existing.recordset.map((r) => ({
			...r,
			work_date: dateKey(r.work_date),
			is_duty: r.is_duty === true || r.is_duty === 'true',
		})),
		periods,
	};
};

const writeGroup = async (pool, traineeId, g, record) => {
	const merged = g.is_duty
		? shiftLogic.exactCheckTimes(record, g.punches)
		: shiftLogic.mergeCheckTimes(record, g.punches);
	const lateChanged = g.is_duty && record && (record.late_min ?? null) !== g.late_min;
	if (!merged || !(merged.changed || lateChanged)) return false;
	// Giờ ca chụp lúc tạo dòng (như web) — sửa ca về sau không đổi lịch sử đã ghi
	const inst = record?.shift_start_at
		? {
				start_at: new Date(record.shift_start_at),
				end_at: new Date(record.shift_end_at),
				grace_min: g.inst?.grace_min ?? 0,
			}
		: g.inst;
	const isShift = g.shift_id != null && !!inst;
	const req = pool
		.request()
		.input('in_at', sql.DateTime2, merged.in.at)
		.input('in_ip', sql.VarChar(45), merged.in.ip)
		.input('in_dist', sql.Int, merged.in.distance_m)
		.input('in_dev', sql.Int, merged.in.device_id)
		.input('out_at', sql.DateTime2, merged.out?.at ?? null)
		.input('out_ip', sql.VarChar(45), merged.out?.ip ?? null)
		.input('out_dist', sql.Int, merged.out?.distance_m ?? null)
		.input('out_dev', sql.Int, merged.out?.device_id ?? null)
		.input('late', sql.Int, isShift ? shiftLogic.lateMin(inst, merged.in.at) : (g.late_min ?? null))
		.input(
			'early',
			sql.Int,
			isShift && merged.out ? shiftLogic.earlyMin(inst, merged.out.at) : null,
		);
	if (record) {
		await req.input('id', sql.Int, record.id).query(`
      UPDATE staff_attendance SET
        check_in_at = @in_at, check_in_ip = CAST(@in_ip AS inet), check_in_distance_m = @in_dist,
        check_in_device_id = @in_dev,
        check_out_at = @out_at, check_out_ip = CAST(@out_ip AS inet), check_out_distance_m = @out_dist,
        check_out_device_id = @out_dev,
        late_min = @late, early_min = @early, updated_at = ${utcNowSql}
      WHERE id = @id`);
		return true;
	}
	const r = await req
		.input('trainee_id', sql.VarChar(20), traineeId)
		.input('work_date', sql.Date, g.work_date)
		.input('shift_id', sql.Int, g.shift_id)
		.input('is_duty', sql.Bit, !!g.is_duty)
		.input('shift_name', sql.NVarChar(100), g.is_duty ? DUTY_NAME : (g.inst?.name ?? null))
		.input('shift_code', sql.NVarChar(10), g.is_duty ? DUTY_CODE : (g.inst?.code ?? null))
		.input('shift_start_at', sql.DateTime2, g.inst?.start_at ?? null)
		.input('shift_end_at', sql.DateTime2, g.inst?.end_at ?? null)
		.input('course_id', sql.VarChar(20), g.course.course_id)
		.input('course_name', sql.NVarChar(255), g.course.course_name ?? null).query(`
      INSERT INTO staff_attendance (trainee_id, user_id, work_date, shift_id, is_duty, shift_name, shift_code,
        shift_start_at, shift_end_at, course_id, course_name,
        check_in_at, check_in_ip, check_in_distance_m, check_in_device_id,
        check_out_at, check_out_ip, check_out_distance_m, check_out_device_id, late_min, early_min)
      VALUES (CAST(@trainee_id AS varchar(20)),
        (SELECT ${TRAINEE_ACCOUNT_SQL('t')} FROM trainees t WHERE t.id = CAST(@trainee_id AS varchar(20))),
        @work_date, @shift_id, @is_duty, @shift_name, @shift_code,
        @shift_start_at, @shift_end_at, @course_id, @course_name,
        @in_at, CAST(@in_ip AS inet), @in_dist, @in_dev,
        @out_at, CAST(@out_ip AS inet), @out_dist, @out_dev, @late, @early)
      ON CONFLICT (trainee_id, work_date, shift_id, is_duty) WHERE trainee_id IS NOT NULL DO NOTHING
      RETURNING id`);
	// Vừa có người bấm trên web / máy khác ghi cùng lúc ⇒ đọc lại rồi gộp vào dòng đó
	if (!r.recordset.length) {
		const again = (
			await pool
				.request()
				.input('trainee_id', sql.VarChar(20), traineeId)
				.input('work_date', sql.Date, g.work_date)
				.input('shift_id', sql.Int, g.shift_id)
				.input('is_duty', sql.Bit, !!g.is_duty)
				.query(
					'SELECT * FROM staff_attendance WHERE trainee_id = @trainee_id AND work_date = @work_date AND shift_id IS NOT DISTINCT FROM @shift_id AND is_duty = @is_duty',
				)
		).recordset[0];
		return again ? writeGroup(pool, traineeId, g, again) : false;
	}
	return true;
};

// Gỡ dòng đã thừa (supersededFreeRows / staleRows). Điều kiện lặp lại trong câu xoá: dòng vừa đổi ở tiến trình khác thì thôi
const removeRows = async (pool, rows) => {
	if (!rows.length) return 0;
	const r = await pool
		.request()
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(rows.map((x) => x.id))).query(`
      DELETE FROM staff_attendance
      WHERE id IN ${jsonValues('@ids', { type: 'INT' })}
        AND check_in_ip IS NULL AND check_out_ip IS NULL`);
	return r.rowsAffected?.[0] ?? 0;
};

/**
 * Tính lại điểm danh ca của 1 học viên cho các lần ca có lượt chấm trong [from, to] (ngày VN).
 * @returns {Promise<number>} số dòng thêm / sửa / gỡ
 */
const syncTrainee = async (pool, traineeId, from, to, shared) => {
	const data = await loadTrainee(pool, traineeId, from, to);
	if (!data.punches.length || !data.periods.length) return 0;
	const courseOn = shiftService.courseResolver(data.periods, shared.patterns);
	const shiftRows = data.existing.filter((r) => !r.is_duty);
	const duty = shiftLogic.assignDuty({
		punches: data.punches,
		courseOn,
		groups: shiftLogic.assignPunches({
			punches: data.punches,
			courseOn,
			assignments: [],
			shiftsById: shared.shiftsById,
			existing: shiftRows,
		}),
		rule: shared.dutyRule,
	});
	// Lượt chấm tải đủ từ 2 ngày trước `from`; ngoài khoảng này chưa tải bản ghi / chưa đủ lượt
	const lo = shiftLogic.addDays(from, -BACK_DAYS);
	const loaded = (g) => g.work_date >= lo && g.work_date <= to;
	const duties = duty.duties
		.filter(loaded)
		.map((d) => ({ ...d, shift_id: null, inst: null, is_duty: true }));
	const shiftGroups = duty.groups.filter(loaded).map((g) => ({ ...g, is_duty: false }));
	let n = 0;
	for (const g of [...shiftGroups, ...duties]) {
		if (shiftLogic.coveredByShiftRow(g, data.existing)) continue;
		const record = data.existing.find(
			(r) =>
				r.work_date === g.work_date &&
				(r.shift_id ?? null) === g.shift_id &&
				r.is_duty === g.is_duty,
		);
		if (await writeGroup(pool, traineeId, g, record ?? null)) n += 1;
	}
	// Ghi xong dòng của ca rồi mới gỡ dòng tự do: lỗi giữa chừng thì lần chạy sau gỡ tiếp, không mất công
	const free = shiftLogic.supersededFreeRows({
		existing: data.existing,
		courseOn,
		groups: [...shiftGroups, ...duties],
		from,
		to,
	});
	const stale = shiftLogic.staleRows({
		existing: data.existing,
		duties,
		courseOn,
		from: lo,
		to,
	});
	return n + (await removeRows(pool, [...new Set([...free, ...stale])]));
};

// Phân hệ Ca & điểm danh mặc định TẮT: chỉ bật khi MODULE_ATTENDANCE = 'true'
// (như middlewares/moduleGuard — service không require middlewares)
const attendanceModuleOn = async () =>
	(await systemSettingService.getValue('MODULE_ATTENDANCE')) === 'true';

// [{ trainee_id, from, to }] → ghi lại; lỗi 1 người không chặn người khác
const syncTrainees = async (pool, users) => {
	if (!users.length || !(await attendanceModuleOn())) return 0;
	// Phương thức máy chấm công tắt trên toàn hệ thống ⇒ không ghi ca từ lượt chấm
	if (!(await attendanceMethods.systemTraining()).device) return 0;
	const [patterns, shiftsById, dutyRule] = await Promise.all([
		shiftService.listPatterns(),
		shiftService.shiftsMap(),
		getDutyRule(),
	]);
	let changed = 0;
	for (const u of users) {
		try {
			changed += await syncTrainee(pool, u.trainee_id, dateKey(u.from), dateKey(u.to), {
				patterns,
				shiftsById,
				dutyRule,
			});
		} catch (e) {
			logger.error(
				`[attendance] Ghi điểm danh ca từ máy chấm công (${u.trainee_id}) lỗi: ${e.message}`,
			);
		}
	}
	if (changed) broadcast('update', { entity: 'staff_attendance' });
	return changed;
};

// Hồ sơ học viên (có tài khoản hay chưa) + khoảng ngày VN của các lượt chấm, mở rộng 2 ngày trước
const TRAINEES_SQL = (where) => `
  SELECT p.trainee_id,
         MIN(CAST(${utcColVnWallSql('p.punched_at')} AS date)) - ${BACK_DAYS} AS "from",
         MAX(CAST(${utcColVnWallSql('p.punched_at')} AS date)) AS "to"
  FROM attendance_punches p
  WHERE p.trainee_id IS NOT NULL AND p.match_status <> 'not_training' AND ${where}
  GROUP BY p.trainee_id`;

/** Sau khi ghép lượt chấm mới (punchMatcher đã điền trainee_id). */
const recordPunches = async (punchIds) => {
	if (!punchIds.length) return 0;
	const pool = await getPool();
	const users = (
		await pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(punchIds))
			.query(TRAINEES_SQL(`p.id IN ${jsonValues('@ids', { type: 'BIGINT' })}`))
	).recordset;
	return syncTrainees(pool, users);
};

/** Ghi lại N ngày gần nhất — ca / ghi danh có thể được tạo sau khi học viên đã chấm. */
const syncRecent = async (days) => {
	const pool = await getPool();
	const users = (
		await pool
			.request()
			.input('days', sql.Int, days)
			.query(TRAINEES_SQL(`p.punched_at >= ${utcNowSql} - make_interval(days => @days)`))
	).recordset;
	return syncTrainees(pool, users);
};

module.exports = { recordPunches, syncRecent };
