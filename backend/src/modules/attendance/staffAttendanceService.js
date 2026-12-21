const { getPool, sql, boolExpr } = require('../../config/db');
const leavePolicy = require('../../utils/leavePolicy');
const shiftLogic = require('../../utils/attendanceShift');
const shiftService = require('./shiftService');
const leaveRequestService = require('./leaveRequestService');
const { normalizeIp } = require('../../utils/activityDescribe');
const { todayKeyVN, dateKey } = require('../../utils/vnDate');
const attendanceMethods = require('../../utils/attendanceMethods');
const { TRAINEE_OF_USER_SQL } = require('../training/trainees/traineeOfUser');
const { INTERNAL_TRAINEE_SQL } = require('../training/trainees/traineeInternal');

// Điểm danh HỌC VIÊN theo khóa đào tạo (2026-10-29_staff_attendance.sql +
// 2026-10-30_attendance_shifts.sql + 2026-11-30_trainee_attendance.sql). Tên bảng
// staff_attendance giữ từ thời điểm danh nhân viên.
// Chỉ ghi từ MÁY CHẤM CÔNG (deviceShiftService) — học viên không bấm điểm danh trên web nữa, không
// cần tài khoản: mọi học viên đã duyệt vào khóa chấm bằng máy, trong những ngày đang học
// (shiftService.traineePeriods), tự có trong bảng điểm danh. Chỉ học viên NGOẠI viện — nội viện
// (traineeInternal: gắn tài khoản nhân viên / là nhân viên bệnh viện) không chấm công ca. Ngày học = ngày có ca trong mẫu ca
// tuần của khóa (không xếp lịch / phân ca). 1 dòng / HỒ SƠ học viên / ca / ngày bắt đầu ca
// (trainee_id — 2027-03-12_cham_cong_theo_ho_so_hoc_vien). Ở lại sau giờ nhận trực = 1 dòng ca trực
// (is_duty — 2027-03-13_ca_truc_sau_19h); ngày trực không báo vắng ca phải có mặt.

const WEEK_AHEAD = 7;

// Ca để hiển thị / gửi về client (bỏ trường nội bộ)
const publicOption = (o) => ({
	shift_id: o.shift_id,
	work_date: o.work_date,
	course_id: o.course_id ?? null,
	course_name: o.course_name ?? null,
	name: o.name ?? null,
	code: o.code ?? null,
	color: o.color ?? null,
	start_time: o.start_time ?? null,
	end_time: o.end_time ?? null,
	start_at: o.start_at ?? null,
	end_at: o.end_at ?? null,
});

// Hồ sơ học viên + khóa đang học + ca + bản ghi gần đây của 1 tài khoản
const loadContext = async (userId) => {
	const today = todayKeyVN();
	const from = shiftLogic.addDays(today, -2);
	const to = shiftLogic.addDays(today, WEEK_AHEAD);
	const pool = await getPool();
	const trainee =
		(
			await pool
				.request()
				.input('user_id', sql.VarChar(20), userId)
				.query(
					`SELECT id, full_name, ${boolExpr(INTERNAL_TRAINEE_SQL('trainees'))} AS is_internal FROM trainees WHERE ${TRAINEE_OF_USER_SQL('trainees', '@user_id')} ORDER BY created_at DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`,
				)
		).recordset[0] ?? null;
	const traineeId = trainee?.id ?? null;
	const [periods, patterns, shiftsById, records] = await Promise.all([
		traineeId ? shiftService.traineePeriods({ from, to, traineeId, externalOnly: true }) : [],
		shiftService.listPatterns(),
		shiftService.shiftsMap(),
		traineeId
			? pool
					.request()
					.input('trainee_id', sql.VarChar(20), traineeId)
					.query(
						'SELECT * FROM staff_attendance WHERE trainee_id = @trainee_id AND course_id IS NOT NULL ORDER BY work_date DESC, check_in_at DESC OFFSET 0 ROWS FETCH NEXT 60 ROWS ONLY',
					)
			: { recordset: [] },
	]);
	return {
		today,
		trainee,
		courseOn: shiftService.courseResolver(periods, patterns),
		shiftsById,
		records: records.recordset.map((r) => ({
			...r,
			work_date: dateKey(r.work_date),
			is_duty: r.is_duty === true || r.is_duty === 'true',
		})),
	};
};

// Gọi được với mọi tài khoản (Cấu hình hệ thống dùng client_ip); không phải học viên → is_trainee false
const getMine = async (userId, ip) => {
	const [ctx, leave, system, duty] = await Promise.all([
		loadContext(userId),
		leavePolicy.getPolicy(),
		attendanceMethods.systemTraining(),
		shiftService.getDutyRule(),
	]);
	const { today, trainee, courseOn, shiftsById, records } = ctx;
	const leaveCourses = trainee ? await leaveRequestService.courseWindows(userId, leave) : [];
	// Lịch 7 ngày tới: course_id null = không học khóa nào; shifts null = không có lịch ca (điểm danh tự do)
	const week = Array.from({ length: WEEK_AHEAD }, (_, i) => {
		const date = shiftLogic.addDays(today, i);
		const course = trainee ? courseOn(date) : null;
		const day = course && shiftLogic.shiftIdsForDay(course.pattern, [], date);
		return {
			date,
			course_id: course?.course_id ?? null,
			course_name: course?.course_name ?? null,
			source: day?.source ?? null,
			shifts: day
				? day.shiftIds
						.map((id) => shiftsById.get(id))
						.filter(Boolean)
						.map((s) => shiftLogic.instanceOf(s, date))
						.sort((a, b) => a.start_at - b.start_at)
						.map(publicOption)
				: null,
		};
	});
	const current = trainee ? courseOn(today) : null;
	return {
		is_trainee: !!trainee,
		// Học viên nội viện không chấm công ca (chỉ xem / gửi đơn xin phép)
		is_internal: !!trainee?.is_internal,
		recent: records.filter((r) => r.work_date >= shiftLogic.addDays(today, -1)),
		history: records,
		week,
		current_course: current && {
			course_id: current.course_id,
			course_name: current.course_name,
			pattern_name: current.pattern?.name ?? null,
			// Phương thức của khóa hôm nay (utils/attendanceMethods)
			methods: attendanceMethods.forTypeValue(system, current.attendance_methods),
		},
		// Khung giờ ca trực (hướng dẫn trên cổng học viên)
		duty,
		client_ip: normalizeIp(ip),
		// Giới hạn đơn xin phép (Cấu hình hệ thống) — form gửi đơn hiển thị / chặn ngày theo đây
		leave: leavePolicy.publicPolicy(leave),
		// Thời gian khóa học — chỉ được gửi đơn cho ngày nằm trong các khoảng này
		leave_courses: leaveCourses,
	};
};

// Gắn đơn xin phép (chờ duyệt / đã duyệt) vào từng dòng của bảng điểm danh: đơn cả ngày
// khớp mọi ca, đơn theo ca chỉ khớp đúng ca đó; đơn đã duyệt được ưu tiên. Ca chưa điểm danh
// mà có đơn xin nghỉ đã duyệt → 'excused' (nghỉ có phép). Học viên có đơn nhưng không có dòng
// nào (điểm danh tự do, chưa điểm danh) → thêm 1 dòng để người xem thấy đơn.
const leaveSummary = (l) => ({
	id: l.id,
	type: l.type,
	status: l.status,
	arrive_time: l.arrive_time,
	shift_name: l.shift_name,
	reason: l.reason,
});
const applyLeaves = (rows, leaves, date) => {
	if (!leaves.length) return;
	// Khớp theo hồ sơ học viên: đơn do tài khoản gửi, SELECT_ADMIN đã đổi ra trainee_id
	// Đơn gửi cho 1 khóa chỉ áp vào ca của khóa đó (cùng học viên học 2 khóa cùng ngày, mẫu ca
	// dùng chung ca) — như phía buổi học (sessionLeaveSql lọc lr.course_id)
	const sameCourse = (l, courseId) => !l.course_id || !courseId || l.course_id === courseId;
	const pick = (traineeId, shiftId, courseId = null) =>
		leaves
			.filter(
				(l) =>
					l.trainee_id === traineeId &&
					(l.shift_id == null || l.shift_id === shiftId) &&
					sameCourse(l, courseId),
			)
			.sort((a, b) => (a.status === 'approved' ? -1 : 0) - (b.status === 'approved' ? -1 : 0))[0];
	const users = new Set();
	for (const r of rows) {
		users.add(r.trainee_id);
		const l = pick(r.trainee_id, r.shift_id ?? null, r.course_id ?? null);
		if (!l) continue;
		r.leave = leaveSummary(l);
		if (r.status !== 'checked' && l.type === 'absent' && l.status === 'approved')
			r.status = 'excused';
	}
	for (const l of leaves) {
		if (!l.trainee_id || users.has(l.trainee_id)) continue;
		users.add(l.trainee_id);
		const best = pick(l.trainee_id, null) ?? l;
		rows.push({
			key: `l${best.id}`,
			user_id: best.user_id,
			trainee_id: best.trainee_id,
			full_name: best.full_name,
			department_name: best.department_name,
			course_id: best.course_id,
			course_name: best.course_name,
			work_date: date,
			shift_id: best.shift_id,
			shift_name: best.shift_name,
			shift_code: null,
			shift_start_at: null,
			shift_end_at: null,
			check_in_at: null,
			check_out_at: null,
			status: best.type === 'absent' && best.status === 'approved' ? 'excused' : 'pending',
			leave: leaveSummary(best),
		});
	}
};

// Bảng điểm danh học viên 1 ngày (theo ngày bắt đầu ca) cho quản trị: các lượt đã điểm danh +
// các ca được xếp mà chưa điểm danh. Lọc khóa / khoa / tìm tên làm ở client.
// Xem phạm vi khoa (staff_attendance:read@department): chỉ học viên thuộc khoa của actor.
const getByDate = async (dateArg, actor) => {
	const date = dateArg || todayKeyVN();
	const dept = shiftService.deptLimit(actor, 'read');
	if (dept === null) return [];
	const pool = await getPool();
	const req = pool.request().input('date', sql.Date, date);
	if (dept !== undefined) req.input('dept', sql.VarChar(20), String(dept));
	const [records, plan, leaves] = await Promise.all([
		req.query(`
      SELECT a.*, t.id AS trainee_id, t.full_name, d.name AS department_name,
             COALESCE(dvi.name, dvi.serial_no) AS check_in_device,
             COALESCE(dvo.name, dvo.serial_no) AS check_out_device,
             tt.name AS training_type_name
      FROM staff_attendance a
      JOIN trainees t ON t.id = a.trainee_id
      LEFT JOIN departments d ON d.id = t.department_id
      LEFT JOIN courses c ON c.id = a.course_id
      LEFT JOIN training_types tt ON tt.id = c.training_type_id
      LEFT JOIN attendance_devices dvi ON dvi.id = a.check_in_device_id
      LEFT JOIN attendance_devices dvo ON dvo.id = a.check_out_device_id
      WHERE a.work_date = @date AND a.course_id IS NOT NULL${dept !== undefined ? ' AND t.department_id = @dept' : ''}
    `),
		shiftService.planForDate(date, dept),
		leaveRequestService.coveringDate(date, dept),
	]);
	return buildDayRows(date, records.recordset, plan, leaves);
};

// Dòng điểm danh của 1 ngày (hàm thuần): lượt đã điểm danh (staff_attendance + trainee_id,
// full_name) + ca được xếp mà chưa điểm danh (vắng / chưa tới giờ) + đơn xin phép phủ ngày.
// Dùng cho bảng điểm danh 1 ngày và bảng chấm công của khóa (courseTimesheetService).
const buildDayRows = (date, recordRows, plan, leaves) => {
	const rows = recordRows.map((r) => ({
		...r,
		is_duty: r.is_duty === true || r.is_duty === 'true',
		key: `r${r.id}`,
		work_date: date,
		status: 'checked',
	}));
	const done = new Set(
		rows.filter((r) => !r.is_duty).map((r) => `${r.trainee_id}|${r.shift_id ?? ''}`),
	);
	// Ngày có ca trực (attendanceShift.assignDuty) không báo vắng ca phải có mặt
	const onDuty = new Set(rows.filter((r) => r.is_duty).map((r) => r.trainee_id));
	// Ca đã chấm (vd. trực 24h — không cần xếp lịch) trùm giờ ca phải có mặt ⇒ không báo vắng ca đó
	const covered = (traineeId, inst) =>
		rows.some(
			(r) =>
				r.trainee_id === traineeId &&
				r.shift_start_at &&
				new Date(r.shift_start_at) < inst.end_at &&
				new Date(r.shift_end_at) > inst.start_at,
		);
	for (const u of plan.trainees) {
		const course = shiftService.courseResolver(u.periods, plan.patterns)(date);
		if (!course) continue;
		const day = shiftLogic.shiftIdsForDay(course.pattern, [], date);
		for (const id of day?.shiftIds ?? []) {
			const shift = plan.shifts.get(id);
			if (!shift || done.has(`${u.id}|${id}`) || onDuty.has(u.id)) continue;
			const inst = shiftLogic.instanceOf(shift, date);
			if (covered(u.id, inst)) continue;
			rows.push({
				key: `p${u.id}|${id}`,
				user_id: u.user_id,
				trainee_id: u.trainee_id,
				full_name: u.full_name,
				department_name: u.department_name,
				course_id: course.course_id,
				course_name: course.course_name,
				training_type_name: course.training_type_name ?? null,
				work_date: date,
				shift_id: id,
				shift_name: shift.name,
				shift_code: shift.code,
				shift_start_at: inst.start_at,
				shift_end_at: inst.end_at,
				check_in_at: null,
				check_out_at: null,
				// Hết ca mà chưa điểm danh vào = vắng; chưa hết ca = chưa điểm danh
				status: Date.now() > inst.end_at.getTime() ? 'absent' : 'pending',
			});
		}
	}
	applyLeaves(rows, leaves, date);
	const t = (r) => {
		const at = r.shift_start_at ?? r.check_in_at;
		return at ? new Date(at).getTime() : Number.MAX_SAFE_INTEGER;
	};
	return rows.sort((a, b) => t(a) - t(b) || a.full_name.localeCompare(b.full_name, 'vi'));
};

module.exports = { getMine, getByDate, buildDayRows };
