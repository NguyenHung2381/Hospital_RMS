const { hashPassword } = require('../../auth/credentialService');
const {
	getPool,
	sql,
	withActorTransaction,
	withActor,
	jsonValues,
	nowSql,
	likeCi,
} = require('../../../config/db');
const { broadcast } = require('../../events/eventService');
const { ROLE, requireRoleId } = require('../../access/roleCodes');
const { traineeUsernamePrefix, nextTraineeUsername } = require('./traineeUsername');
const userService = require('../../users/userService');
const personService = require('../../persons/personService');
const { httpError, publicMessage } = require('../../../utils/httpError');
const { isUniqueViolation, constraintName } = require('../../../utils/dbErrors');
const logger = require('../../../config/logger');
const { nextId } = require('../../../utils/idGenerator');
const userStatusCache = require('../../../permissions/userStatusCache');
const permCache = require('../../../permissions/permissionCache');
const tempPasswordPolicy = require('../../../permissions/tempPasswordPolicy');
const { norm } = require('../../../utils/vietnameseText');
// Gọi qua module (không destructure) để test thay được khóa
const dbModule = require('../../../config/db');

// ─── Cấp tài khoản đăng nhập cho học viên (D0) ──────────────────────────────
// Tài khoản học viên CẤP RIÊNG, không gộp vào tài khoản nội viện: mã 'HV' +
// NNNNNN (không theo mã khoa như nhân viên 'NV<khoa>NNNN'), không gắn khoa/phòng,
// vai trò Học viên, và bị loại khỏi trang Quản lý người dùng — quản lý (khóa,
// đặt lại mật khẩu) ngay tại hồ sơ học viên.
// Học viên NỘI VIỆN (quyết định 2026-12-04) KHÔNG được cấp tài khoản học viên: đăng nhập bằng
// tài khoản nhân viên, cổng "Khóa học của tôi" nhận hồ sơ qua staff_user_id (traineeOfUser.js).
// Hồ sơ đã gắn nhân viên ⇒ trả trong staff_accounts; hồ sơ đánh dấu "Là nhân viên bệnh viện"
// chưa gắn ⇒ tìm tài khoản nhân viên (linkStaffAccount) rồi gắn, không tìm được thì bỏ qua có
// lý do. Tài khoản học viên riêng cấp cho người nội viện trước ngày đó giữ nguyên.
// Mỗi học viên xử lý trong 1 transaction ngắn riêng (khóa dải mã 'HV' giữ tới
// khi commit — gộp nhiều học viên vào 1 transaction lớn sẽ giữ khóa quá lâu).
// Tên đăng nhập = SỐ CCCD của học viên, mật khẩu mặc định "CDT@2026" (quyết định 2026-12-04,
// đổi từ "12345" cùng ngày;
// trước đây "NVA_0001" + mật khẩu tạm ngẫu nhiên). Mật khẩu chỉ lưu dạng băm bcrypt, vẫn là
// mật khẩu tạm: bắt đổi ở lần đăng nhập đầu (users.must_change_password) và tính hạn dùng
// TEMP_PASSWORD_TTL_DAYS như mọi mật khẩu tạm — nhưng còn kéo tới NGÀY KẾT THÚC LỚP (+TTL) của lượt
// ghi danh muộn nhất (defaultPasswordAnchor, quyết định 2026-12-08): tài khoản cấp lúc duyệt, vài
// tuần sau mới học thì đếm 7 ngày từ lúc cấp là hết hạn trước khi học viên kịp dùng — trước đây
// học viên phải nhờ đặt lại mật khẩu mới vào được. Học viên chưa có / sai định dạng CCCD, hoặc
// CCCD đã là tên đăng nhập của tài khoản khác ⇒ không cấp, trả lý do trong skipped.
// Đặt lại mật khẩu (resetAccountPassword) cũng về "CDT@2026" (không về mật khẩu = tên đăng nhập
// như tài khoản nhân viên: tên đăng nhập là số CCCD, ai biết CCCD cũng đoán được).

const TRAINEE_USER_PREFIX = 'HV';
const DEFAULT_TRAINEE_PASSWORD = 'CDT@2026';

/** Số CCCD (12 số) / CMND cũ (9 số) dùng làm tên đăng nhập; không hợp lệ ⇒ null. */
const traineeLoginOf = (nationalId) => {
	const id = String(nationalId ?? '').replace(/\s+/g, '');
	return /^(\d{9}|\d{12})$/.test(id) ? id : null;
};

// Ngày bắt đầu / kết thúc học: hồ sơ (GPHN) → lớp của hồ sơ → khóa (chỉ lớp 1 / không có lớp),
// như thư trúng tuyển (admissionEmail.ADMISSION_SQL).
const enrollmentDateSql = (col) => `COALESCE(e.${col}, cp.${col},
  CASE WHEN cp.id IS NULL OR cp.class_no = 1 THEN c.${col} END)`;

/**
 * Mốc tính thêm hạn mật khẩu mặc định của tài khoản học viên `userId` (tempPasswordPolicy.isExpired):
 * ngày kết thúc (chưa có thì ngày khai giảng) muộn nhất trong các lượt ghi danh còn hiệu lực.
 * Không phải tài khoản học viên / không có lượt ghi danh ⇒ null (giữ hạn tính từ lúc cấp).
 * @param {string} userId
 * @returns {Promise<Date | null>} cột DATE (00:00 UTC)
 */
const defaultPasswordAnchor = async (userId) => {
	// require muộn: programClassService → admissionEmail → file này (vòng require)
	const { CLASS_JOIN_SQL } = require('../courses/programClassService');
	const pool = await getPool();
	const row = (
		await pool
			.request()
			.input('uid', sql.VarChar(20), userId)
			.input('role', sql.VarChar(50), ROLE.TRAINEE).query(`
        SELECT MAX(COALESCE(${enrollmentDateSql('end_date')}, ${enrollmentDateSql('start_date')})) AS anchor
        FROM trainees t
        JOIN users u ON u.id = t.user_id
        JOIN roles r ON r.id = u.role_id AND r.code = @role
        JOIN course_enrollments e ON e.trainee_id = t.id
         AND e.status IN ('pending', 'approved', 'waitlisted')
        JOIN courses c ON c.id = e.course_id AND c.status <> 'cancelled'
        LEFT JOIN course_programs cp ON e.program_id IS NOT NULL AND ${CLASS_JOIN_SQL('cp', 'e')}
        WHERE t.user_id = @uid AND t.hidden_at IS NULL`)
	).recordset[0];
	return row?.anchor ?? null;
};
// Hạ tầng (tempPasswordPolicy) không require ngược module nghiệp vụ ⇒ đăng ký từ đây; file này
// được nạp qua route học viên lúc khởi động app.
tempPasswordPolicy.setAnchorLookup(defaultPasswordAnchor);

// Tên đăng nhập đã thuộc tài khoản nào chưa (users.username so không phân biệt hoa thường)
const usernameTakenInTx = async (tx, username) =>
	(
		await new sql.Request(tx)
			.input('username', sql.VarChar(100), username)
			.query('SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM users WHERE username = @username)')
	).recordset.length > 0;

// Email đã là email của tài khoản khác chưa
const emailTakenInTx = async (tx, email) =>
	(
		await new sql.Request(tx)
			.input('email', sql.VarChar(255), email)
			.query('SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM users WHERE email = @email)')
	).recordset.length > 0;

// `email` đã được xác minh (mã OTP gửi tới email, lúc đăng ký công khai) trên đơn đăng ký của
// chính hồ sơ `traineeId` chưa — so không phân biệt hoa thường.
const verifiedEmailInTx = async (tx, traineeId, email) =>
	(
		await new sql.Request(tx)
			.input('tid', sql.VarChar(20), traineeId)
			.input('email', sql.VarChar(255), email).query(`
				SELECT 1 AS x WHERE EXISTS (
					SELECT 1 FROM course_registrations cr
					JOIN course_enrollments e ON e.id = cr.enrollment_id
					WHERE e.trainee_id = @tid AND cr.email_verified_at IS NOT NULL
					  AND LOWER(TRIM(cr.verified_email)) = LOWER(@email)
				)`)
	).recordset.length > 0;

// Tên đăng nhập kế tiếp cho viết tắt của fullName. Gọi SAU genTraineeUserIdInTx
// trong cùng tx: khóa dải mã 'HV' đã tuần tự hóa các lần cấp song song nên hai
// học viên cùng viết tắt không nhận trùng số thứ tự.
const genTraineeUsernameInTx = async (tx, fullName, traineeRoleId) => {
	const prefix = traineeUsernamePrefix(fullName);
	const rows = (
		await new sql.Request(tx)
			// `_` ở đây là ký tự đại diện của LIKE ⇒ lấy rộng hơn "<prefix>_…" một chút;
			// nextTraineeUsername lọc đúng dạng bằng JS (prefix chỉ có chữ cái)
			.input('pattern', sql.VarChar(110), `${prefix}_%`)
			.input('role_id', sql.VarChar(6), traineeRoleId)
			.query(
				`SELECT username, CASE WHEN role_id = @role_id THEN 1 ELSE 0 END AS is_trainee
				 FROM users WHERE ${likeCi('username', '@pattern')}`,
			)
	).recordset;
	return nextTraineeUsername(
		prefix,
		rows.filter((r) => r.is_trainee).map((r) => r.username),
		new Set(rows.map((r) => String(r.username).toUpperCase())),
	);
};

// Sinh mã tài khoản học viên 'HV' + 6 số trong transaction: khoá sinh mã giữ tới khi tx
// commit nên chạy song song vẫn không trùng (idGenerator.nextId — chạy cả SQL Server và PG).
const genTraineeUserIdInTx = (tx) =>
	nextId(tx, {
		table: 'users',
		prefix: TRAINEE_USER_PREFIX,
		digits: 6,
		what: 'mã tài khoản học viên',
		lockKey: 'gen_trainee_user_id',
	});

// traineeIds BẮT BUỘC (route đã kiểm tra) — trước đây bỏ trống = cấp cho mọi học
// viên chưa có tài khoản, kể cả hồ sơ đã xóa. Hồ sơ đã xóa / ngừng hoạt động /
// đã có tài khoản / không tồn tại được trả về trong skipped kèm lý do.
const isTrue = (v) => v === true || v === 1 || v === 'true';

// Lý do cố định (danh sách học viên gom thông báo theo lý do — không chèn tên / mã vào đây)
const STAFF_NO_DOB =
	'Nội viện: hồ sơ chưa có ngày sinh nên chưa tìm được tài khoản nhân viên — bổ sung ngày sinh rồi bấm lại';
const STAFF_NOT_FOUND =
	'Nội viện: không tìm thấy tài khoản nhân viên cùng họ tên + ngày sinh — sửa hồ sơ cho khớp; người không còn là nhân viên thì bỏ đánh dấu "Là nhân viên bệnh viện" để cấp tài khoản học viên';
const STAFF_AMBIGUOUS =
	'Nội viện: nhiều tài khoản nhân viên cùng họ tên + ngày sinh, chưa xác định được người — liên hệ quản trị';
const STAFF_HAS_OTHER =
	'Nội viện: nhân viên này đã có hồ sơ học viên khác — chọn 2 hồ sơ ở trang Học viên rồi bấm Gộp học viên';

// Tài khoản nhân viên (có Mã NV, đang hoạt động) của hồ sơ nội viện chưa gắn: cùng danh tính
// (person_id) trước, không có thì cùng ngày sinh + họ tên (so không dấu, như nhập Excel).
const staffCandidatesOf = async (pool, trainee) => {
	const base = `SELECT u.id, u.username, u.full_name FROM users u
                WHERE u.is_active = @yes AND u.staff_number IS NOT NULL`;
	if (trainee.person_id) {
		const byPerson = (
			await pool
				.request()
				.input('yes', sql.Bit, true)
				.input('pid', sql.VarChar(20), trainee.person_id)
				.query(`${base} AND u.person_id = @pid`)
		).recordset;
		if (byPerson.length) return { users: byPerson };
	}
	if (!trainee.dob) return { users: [], noDob: true };
	const sameDob = (
		await pool
			.request()
			.input('yes', sql.Bit, true)
			.input('tid', sql.VarChar(20), trainee.id)
			.query(`${base} AND u.date_of_birth = (SELECT dob FROM trainees WHERE id = @tid)`)
	).recordset;
	const key = norm(trainee.full_name);
	return { users: sameDob.filter((u) => norm(u.full_name) === key) };
};

/**
 * Gắn hồ sơ nội viện (is_employee, chưa có staff_user_id) vào tài khoản nhân viên của chính
 * người đó — thay cho cấp tài khoản học viên riêng. Khóa theo nhân viên như nhập Excel /
 * ghi danh nhân viên (staff_trainee:<uid>) để không gắn 1 nhân viên vào 2 hồ sơ.
 * @returns {Promise<{ user?: { id: string, username: string }, reason?: string }>}
 */
const linkStaffAccount = async (pool, trainee, actorId) => {
	const { users, noDob } = await staffCandidatesOf(pool, trainee);
	if (users.length === 0) return { reason: noDob ? STAFF_NO_DOB : STAFF_NOT_FOUND };
	if (users.length > 1) return { reason: STAFF_AMBIGUOUS };
	const user = users[0];
	const tx = new sql.Transaction(pool);
	let began = false;
	try {
		await tx.begin();
		began = true;
		await withActor(tx, actorId);
		if (!(await dbModule.lockResource(tx, `staff_trainee:${user.id}`, 15000)))
			throw httpError(503, 'Hệ thống đang bận, vui lòng thử lại.');
		const other = (
			await new sql.Request(tx)
				.input('uid', sql.VarChar(20), user.id)
				.input('tid', sql.VarChar(20), trainee.id)
				.query(
					'SELECT id FROM trainees WHERE staff_user_id = @uid AND hidden_at IS NULL AND id <> @tid',
				)
		).recordset[0];
		if (other) {
			await tx.rollback();
			return { reason: STAFF_HAS_OTHER };
		}
		const upd = await new sql.Request(tx)
			.input('uid', sql.VarChar(20), user.id)
			.input('tid', sql.VarChar(20), trainee.id)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        UPDATE trainees SET staff_user_id = @uid, updated_at = ${nowSql}, updated_by = @actor_id
        WHERE id = @tid AND staff_user_id IS NULL AND hidden_at IS NULL`);
		if (!upd.rowsAffected?.[0])
			throw httpError(409, 'Hồ sơ vừa được gắn tài khoản khác — tải lại trang');
		await tx.commit();
		return { user: { id: user.id, username: user.username } };
	} catch (err) {
		if (began) {
			try {
				await tx.rollback();
			} catch {
				// transaction đã kết thúc
			}
		}
		logger.error(`linkStaffAccount: không gắn hồ sơ ${trainee.id}:`, err?.message);
		return { reason: publicMessage(err) };
	}
};

const grantAccounts = async (traineeIds, actorId) => {
	const ids = [...new Set((traineeIds || []).map(String))];
	if (ids.length === 0) throw httpError(400, 'Chưa chọn học viên cần cấp tài khoản');

	const pool = await getPool();
	const traineesResult = await pool
		.request()
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
		// Cột BIT: so / mặc định qua tham số (PG là boolean, COALESCE với số 0 không chạy)
		.input('no', sql.Bit, false).query(`
    SELECT t.id, t.full_name, t.email, t.phone, t.national_id, t.is_active, t.hidden_at,
           COALESCE(t.account_granted, @no) AS account_granted,
           t.is_employee, t.staff_user_id, t.dob, t.person_id, su.username AS staff_username
    FROM trainees t
    LEFT JOIN users su ON su.id = t.staff_user_id
    WHERE t.id IN ${jsonValues('@ids')}
  `);
	const byId = new Map(traineesResult.recordset.map((row) => [row.id, row]));

	const credentials = [];
	const skipped = [];
	const staffAccounts = [];
	const traineesToProcess = [];
	const internalToLink = [];
	for (const id of ids) {
		const row = byId.get(id);
		const blocked = !row
			? 'Không tìm thấy học viên'
			: row.hidden_at
				? 'Hồ sơ học viên đã bị xóa'
				: !row.is_active
					? 'Học viên đang ngừng hoạt động'
					: row.account_granted
						? 'Học viên đã có tài khoản'
						: null;
		if (!blocked && row.staff_user_id) {
			staffAccounts.push({
				trainee_id: id,
				full_name: row.full_name,
				user_id: row.staff_user_id,
				username: row.staff_username ?? null,
				newly_linked: false,
			});
			continue;
		}
		if (!blocked && isTrue(row.is_employee)) {
			internalToLink.push(row);
			continue;
		}
		const reason =
			blocked ??
			(!String(row.national_id ?? '').trim()
				? 'Học viên chưa có số CCCD (tên đăng nhập là số CCCD) — bổ sung CCCD vào hồ sơ rồi cấp lại'
				: !traineeLoginOf(row.national_id)
					? `Số CCCD "${String(row.national_id).trim()}" không hợp lệ (cần 12 chữ số, hoặc 9 chữ số với CMND cũ)`
					: null);
		if (reason) skipped.push({ trainee_id: id, full_name: row?.full_name ?? null, reason });
		else traineesToProcess.push(row);
	}

	for (const trainee of internalToLink) {
		const r = await linkStaffAccount(pool, trainee, actorId);
		if (r.user)
			staffAccounts.push({
				trainee_id: trainee.id,
				full_name: trainee.full_name,
				user_id: r.user.id,
				username: r.user.username,
				newly_linked: true,
			});
		else skipped.push({ trainee_id: trainee.id, full_name: trainee.full_name, reason: r.reason });
	}

	const traineeRoleId = traineesToProcess.length > 0 ? await requireRoleId(ROLE.TRAINEE) : null;

	for (const trainee of traineesToProcess) {
		const tx = new sql.Transaction(pool);
		let began = false;
		try {
			await tx.begin();
			began = true;

			await withActor(tx, actorId);

			const userId = await genTraineeUserIdInTx(tx);
			if (!userId) {
				throw new Error('Không sinh được mã tài khoản mới');
			}

			// Tên đăng nhập = số CCCD. Khóa dải mã 'HV' (genTraineeUserIdInTx) tuần tự hóa các lần
			// cấp song song; UNIQUE uq_users_username vẫn chặn trùng nếu lọt.
			const username = traineeLoginOf(trainee.national_id);
			if (await usernameTakenInTx(tx, username))
				throw httpError(
					409,
					`Số CCCD ${username} đã là tên đăng nhập của một tài khoản khác — kiểm tra hồ sơ trùng trước khi cấp`,
				);
			const tempPassword = DEFAULT_TRAINEE_PASSWORD;
			const passwordHash = await hashPassword(tempPassword);
			// Email hồ sơ học viên do người đăng ký TỰ KHAI (hoặc phòng Đào tạo nhập hộ), chưa ai
			// xác minh. users.email là kênh nhận mã OTP đặt lại mật khẩu (passwordResetService tra
			// tài khoản theo email) ⇒ gắn thẳng thì ai khai email của mình vào hồ sơ đứng tên người
			// khác sẽ đặt lại được mật khẩu và chiếm tài khoản vừa cấp. Cùng cách luồng thành viên đề
			// tài (H040, topicMemberService.grantAccounts): chỉ gắn email đã xác minh — trùng email đã
			// xác minh bằng mã OTP trên đơn đăng ký của chính hồ sơ (course_registrations.verified_email,
			// đơn trước 2026-12); còn lại email giả `<mã>@trainee.local` (không nhận được thư). Thư
			// thông báo vẫn tới email hồ sơ (notificationService.queueEmails), email vẫn lưu ở hồ sơ.
			// Email đã thuộc tài khoản khác (thường là tài khoản nhân viên của chính học viên) ⇒
			// vẫn cấp tài khoản riêng, dùng email giả.
			const email = trainee.email?.trim() || null;
			const usable =
				email &&
				(await verifiedEmailInTx(tx, trainee.id, email)) &&
				!(await emailTakenInTx(tx, email));
			const storedEmail = usable ? email : `${userId.toLowerCase()}@trainee.local`;
			// Hạn mật khẩu mặc định còn kéo tới hết lớp — tính lúc đăng nhập (defaultPasswordAnchor)
			const issuedAt = new Date();

			await new sql.Request(tx)
				.input('uid', sql.VarChar(20), userId)
				.input('username', sql.VarChar(100), username)
				.input('password', sql.VarChar(255), passwordHash)
				.input('full_name', sql.NVarChar(255), trainee.full_name)
				.input('email', sql.VarChar(255), storedEmail)
				.input('phone_number', sql.VarChar(10), trainee.phone || null)
				.input('role_id', sql.VarChar(6), traineeRoleId)
				.input('issued_at', sql.DateTime2, issuedAt)
				.input('actor_id', sql.VarChar(20), actorId).query(`
          INSERT INTO users (
            id, username, password, full_name, email,
            phone_number, role_id, created_by, must_change_password, temp_password_issued_at
          )
          VALUES (
            @uid, @username, @password, @full_name, @email,
            @phone_number, @role_id, @actor_id, 'true', @issued_at
          )
        `);

			const linked = await new sql.Request(tx)
				.input('trainee_id', sql.VarChar(20), trainee.id)
				.input('uid', sql.VarChar(20), userId)
				.input('actor_id', sql.VarChar(20), actorId)
				.input('no', sql.Bit, false).query(`
          UPDATE trainees
          SET user_id = @uid, account_granted = 'true', account_granted_at = ${nowSql},
              updated_at = ${nowSql}, updated_by = @actor_id
          WHERE id = @trainee_id AND COALESCE(account_granted, @no) = @no
        `);
			// Người khác vừa cấp cho cùng học viên (bấm 2 lần / 2 tab) ⇒ rollback tài khoản thừa
			if (linked.rowsAffected[0] === 0) throw new Error('Học viên đã có tài khoản');

			// Tài khoản mới là của chính người trong hồ sơ ⇒ cùng person với học viên. Bỏ qua khi
			// person đó đã gắn với tài khoản khác (1 người 1 tài khoản, vd tài khoản nhân viên):
			// khi đó tài khoản học viên để job đêm / syncPerson('users') tự khớp như trước.
			const personId = await personService.syncPersonInTx(tx, 'trainees', trainee.id, { actorId });
			const userLinked =
				personId &&
				(
					await new sql.Request(tx)
						.input('uid', sql.VarChar(20), userId)
						.input('pid', sql.VarChar(20), personId).query(`
            UPDATE users SET person_id = @pid
            WHERE id = @uid AND person_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM users u2 WHERE u2.person_id = @pid AND u2.id <> @uid)
          `)
				).rowsAffected[0] > 0;

			await tx.commit();
			if (!userLinked) await personService.syncPerson('users', userId, { actorId });

			credentials.push({
				trainee_id: trainee.id,
				user_id: userId,
				username,
				full_name: trainee.full_name,
				password_plain: tempPassword,
			});
		} catch (err) {
			if (began) {
				try {
					await tx.rollback();
				} catch {
					// bỏ qua nếu transaction đã bị abort
				}
			}
			logger.error(`grantAccounts: bỏ qua học viên ${trainee.id}:`, err?.message);
			skipped.push({
				trainee_id: trainee.id,
				full_name: trainee.full_name,
				// Lỗi CSDL / lỗi code không trả nguyên văn (đã ghi log ở trên)
				reason:
					isUniqueViolation(err) && /username/i.test(constraintName(err) || '')
						? 'Số CCCD đã là tên đăng nhập của một tài khoản khác — kiểm tra hồ sơ trùng trước khi cấp'
						: publicMessage(err),
			});
		}
	}

	if (credentials.length > 0 || staffAccounts.some((s) => s.newly_linked))
		broadcast('update', { entity: 'trainee' });
	return { credentials, skipped, staff_accounts: staffAccounts };
};

// Duyệt ghi danh xong thì cấp tài khoản luôn (courseController: duyệt / ghi danh hộ).
// Hồ sơ đã gắn nhân viên (staff_user_id) bỏ qua — đăng nhập bằng tài khoản nhân viên, dùng
// cổng học viên qua traineeOfUser. Hồ sơ "Là nhân viên bệnh viện" chưa gắn ⇒ grantAccounts
// gắn tài khoản nhân viên thay vì cấp tài khoản học viên; ngoại viện ⇒ cấp như cũ.
// Lỗi cấp không làm hỏng lượt duyệt (đã commit) — ghi log, trả danh sách rỗng.
// → credentials của grantAccounts (mật khẩu tạm chỉ trả 1 lần cho người duyệt).
const grantAfterApproval = async (traineeIds, actorId) => {
	const ids = [...new Set((traineeIds || []).filter(Boolean).map(String))];
	if (ids.length === 0) return [];
	try {
		const pool = await getPool();
		const eligible = (
			await pool
				.request()
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
				.input('no', sql.Bit, false)
				.input('yes', sql.Bit, true).query(`
      SELECT t.id FROM trainees t
      WHERE t.id IN ${jsonValues('@ids')}
        AND t.staff_user_id IS NULL AND t.user_id IS NULL AND t.hidden_at IS NULL
        AND t.is_active = @yes AND COALESCE(t.account_granted, @no) = @no
    `)
		).recordset.map((r) => r.id);
		if (eligible.length === 0) return [];
		const { credentials, skipped } = await grantAccounts(eligible, actorId);
		for (const s of skipped)
			logger.warn(`grantAfterApproval: không cấp tài khoản cho ${s.trainee_id}: ${s.reason}`);
		return credentials;
	} catch (err) {
		logger.error('grantAfterApproval: cấp tài khoản sau khi duyệt thất bại:', err?.message);
		return [];
	}
};

// Người thực hiện có quyền cấp tài khoản (trainees:manage) không — tra theo vai trò hiện tại
// của tài khoản, cho các đường không có req.user trong tay (service chạy sau thao tác khác).
const actorCanGrant = async (actorId) => {
	if (!actorId) return false;
	const pool = await getPool();
	const u = (
		await pool
			.request()
			.input('id', sql.VarChar(20), String(actorId))
			.query('SELECT role_id, is_active FROM users WHERE id = @id')
	).recordset[0];
	if (!u?.role_id || !u.is_active) return false;
	const { keys } = await permCache.load(u.role_id);
	return keys.has('system:manage') || keys.has('trainees:manage');
};

// Hồ sơ ghi danh vào lớp KHÔNG qua courseController (nhập Excel có duyệt, kéo từ danh sách chờ
// vào lớp, chuyển khóa / lớp) ⇒ cấp tài khoản như duyệt tay (grantAfterApproval). Cùng luật:
// người thực hiện thiếu trainees:manage thì không cấp, cấp tay sau. Không ném lỗi — thao tác
// chính đã ghi xong. Mật khẩu mặc định không trả cho ai (thư trúng tuyển ghi cho học viên).
const grantForEnrollments = async (enrollmentIds, actorId) => {
	const ids = [...new Set((enrollmentIds || []).filter(Boolean).map(String))];
	if (ids.length === 0) return [];
	try {
		if (!(await actorCanGrant(actorId))) return [];
		const pool = await getPool();
		const traineeIds = (
			await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
      SELECT DISTINCT e.trainee_id FROM course_enrollments e
      WHERE e.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
        AND e.status = 'approved' AND e.trainee_id IS NOT NULL
    `)
		).recordset.map((r) => r.trainee_id);
		return await grantAfterApproval(traineeIds, actorId);
	} catch (err) {
		logger.error('grantForEnrollments: cấp tài khoản thất bại:', err?.message);
		return [];
	}
};

// Tài khoản học viên quản lý tại đây (không qua trang Quản lý người dùng).
// Trả user_id của tài khoản học viên, 404 nếu học viên chưa được cấp tài khoản.
//
// Tài khoản liên kết PHẢI mang vai trò học viên: quyền ở đây (trainees:*) hẹp hơn
// users:update và không qua privilegeGuard. Hiện chỉ grantAccounts / gộp / hoàn tác
// gộp ghi trainees.user_id, nhưng dòng sửa tay hoặc lỗi gộp trỏ sang tài khoản nhân
// viên / quản trị thì "đặt lại mật khẩu học viên" thành đặt lại mật khẩu tài khoản đó
// (và lấy được mật khẩu tạm) ⇒ từ chối, không dựa vào việc ghi cột luôn đúng.
const NOT_TRAINEE_ACCOUNT =
	'Tài khoản liên kết với hồ sơ này không phải tài khoản học viên — quản lý tại trang Quản lý người dùng';

const accountOf = async (traineeId) => {
	const pool = await getPool();
	const row = (
		await pool.request().input('id', sql.VarChar(20), traineeId).query(`
      SELECT t.user_id, t.is_active AS trainee_active, t.hidden_at, r.code AS role_code FROM trainees t
      JOIN users u ON u.id = t.user_id
      LEFT JOIN roles r ON r.id = u.role_id
      WHERE t.id = @id
    `)
	).recordset[0];
	if (!row) throw httpError(404, 'Học viên chưa được cấp tài khoản');
	if (row.role_code !== ROLE.TRAINEE) throw httpError(409, NOT_TRAINEE_ACCOUNT);
	return row;
};

// Đặt lại về mật khẩu mặc định "CDT@2026" (bắt đổi ở lần đăng nhập tới, hạn dùng tính lại từ
// bây giờ), thu hồi mọi phiên đang mở. Không để userService tự sinh: mặc định ở đó là mật khẩu =
// tên đăng nhập, mà tên đăng nhập học viên là số CCCD.
// Trả { temporary_password } để người cấp gửi lại cho học viên.
const resetAccountPassword = async (traineeId, actorId, ip = null) => {
	const { user_id: userId } = await accountOf(traineeId);
	await userService.resetPassword(userId, DEFAULT_TRAINEE_PASSWORD, actorId, ip);
	broadcast('update', { entity: 'trainee' });
	return { temporary_password: DEFAULT_TRAINEE_PASSWORD };
};

// Khóa tài khoản học viên (nếu có) — dùng khi xóa / ngừng hồ sơ học viên.
const lockAccountOf = async (traineeId, actorId) => {
	// Không dùng OUTPUT: bảng users có trigger audit (trg_users_audit)
	const userId = await withActorTransaction(actorId, async (tx) => {
		const uid = (
			await tx
				.request()
				.input('id', sql.VarChar(20), traineeId)
				// Chỉ khóa tài khoản vai trò học viên (xem accountOf) — liên kết lệch sang
				// tài khoản nhân viên thì không khóa nhầm người đó khi xóa hồ sơ học viên.
				.input('role', sql.VarChar(50), ROLE.TRAINEE).query(`
          SELECT t.user_id FROM trainees t
          JOIN users u ON u.id = t.user_id
          JOIN roles r ON r.id = u.role_id AND r.code = @role
          WHERE t.id = @id`)
		).recordset[0]?.user_id;
		if (uid) {
			await tx
				.request()
				.input('uid', sql.VarChar(20), uid)
				.input('actor_id', sql.VarChar(20), actorId).query(`
          UPDATE users SET is_active = 'false', deactivated_reason = 'admin', updated_at = ${nowSql}, updated_by = @actor_id
          WHERE id = @uid AND is_active = 'true'`);
		}
		return uid;
	});
	// middlewares/auth.js đọc is_active qua cache — xóa để khóa có hiệu lực ngay
	if (userId) userStatusCache.clear(userId);
};

// Khóa / mở khóa tài khoản học viên. Không qua userService.update: hàm đó đồng
// bộ users → persons (danh tính nhân viên), tài khoản học viên không thuộc đó.
const setAccountActive = async (traineeId, isActive, actorId) => {
	const {
		user_id: userId,
		trainee_active: traineeActive,
		hidden_at: hiddenAt,
	} = await accountOf(traineeId);
	if (isActive && hiddenAt)
		throw httpError(400, 'Hồ sơ học viên đã bị xóa, không mở khóa tài khoản');
	if (isActive && !traineeActive)
		throw httpError(
			400,
			'Học viên đang ngừng hoạt động — bật lại hồ sơ trước khi mở khóa tài khoản',
		);
	await withActorTransaction(actorId, (tx) =>
		tx
			.request()
			.input('id', sql.VarChar(20), userId)
			.input('is_active', sql.Bit, !!isActive)
			// L-08: khóa tay ⇒ 'admin', mở ⇒ NULL — chỉ 'expired' (job) được mở lại tự động
			.input('deactivated_reason', sql.VarChar(20), isActive ? null : 'admin')
			.input('actor_id', sql.VarChar(20), actorId).query(`
      UPDATE users SET is_active = @is_active, deactivated_reason = @deactivated_reason, updated_at = ${nowSql}, updated_by = @actor_id
      WHERE id = @id
    `),
	);
	// middlewares/auth.js đọc is_active qua cache — xóa để khóa có hiệu lực ngay
	userStatusCache.clear(userId);
	broadcast('update', { entity: 'trainee' });
};

module.exports = {
	DEFAULT_TRAINEE_PASSWORD,
	traineeLoginOf,
	defaultPasswordAnchor,
	grantAccounts,
	grantAfterApproval,
	grantForEnrollments,
	resetAccountPassword,
	setAccountActive,
	lockAccountOf,
	// Cho test-integration (chạy trong transaction rollback của test)
	genTraineeUserIdInTx,
	genTraineeUsernameInTx,
};
