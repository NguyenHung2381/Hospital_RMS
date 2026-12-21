const {
	getPool,
	sql,
	withActorTransaction,
	actorRequest,
	utcNowSql,
	nowSql,
	queryBatch,
	outerApply,
} = require('../../config/db');
const { genUserId, genMemberId } = require('../../utils/idGenerator');
const { dateKey, todayKeyVN } = require('../../utils/vnDate');
const { hashPassword } = require('../auth/credentialService');
const notifSvc = require('../notifications/notificationService');
const { broadcast } = require('../events/eventService');
const personService = require('../persons/personService');
const { ROLE, requireRoleId } = require('../access/roleCodes');
const { defaultPassword } = require('../../utils/passwordPolicy');
const userStatusCache = require('../../permissions/userStatusCache');
const { stripDiacritics, stripQualification } = require('../../utils/vietnameseText');
const logger = require('../../config/logger');
const { httpError, publicMessage } = require('../../utils/httpError');
const { isMaskedEmail } = require('./memberEmailMask');
const { addSets } = require('../../utils/sqlUpdate');
const { sameName } = require('./memberIdentity');
const { accountPhone } = require('../../utils/phone');

// Tài khoản có sẵn mà grant-accounts SẼ khớp cho một thành viên — CÙNG thứ tự ưu tiên với
// truy vấn trong grantAccountsNoEmail: đã gắn với chính dòng thành viên (topic_member_id),
// rồi mã NV, rồi email. `match_kind` cho biết khớp theo gì.
const MATCH_KIND_SQL = (u, memberId, staffNumber) => `CASE
          WHEN ${u}.topic_member_id = ${memberId} THEN 'member'
          WHEN ${staffNumber} IS NOT NULL AND ${u}.staff_number = ${staffNumber} THEN 'staff_number'
          ELSE 'email' END`;
const MATCH_WHERE_SQL = (u, memberId, staffNumber, email) => `(${u}.topic_member_id = ${memberId}
             OR (${staffNumber} IS NOT NULL AND ${u}.staff_number = ${staffNumber})
             OR (${email} IS NOT NULL AND ${u}.email = ${email}))`;
const MATCH_ORDER_SQL = (
	u,
	memberId,
	staffNumber,
) => `CASE WHEN ${u}.topic_member_id = ${memberId} THEN 0
                    WHEN ${staffNumber} IS NOT NULL AND ${u}.staff_number = ${staffNumber} THEN 1
                    ELSE 2 END, ${u}.id`;

// Khớp theo mã NV / email (người thêm thành viên tự nhập) mà họ tên tài khoản khác họ tên
// thành viên ⇒ KHÔNG phải cùng người: grant-accounts không liên kết (H076/H084).
const isNameMismatch = (memberName, matchKind, accountName) =>
	matchKind !== 'member' && !sameName(memberName, accountName);

const getMembers = async (topicId) => {
	const pool = await getPool();

	const result = await pool.request().input('topic_id', sql.VarChar(15), topicId).query(`
      SELECT
        tm.id, tm.topic_id, tm.role, tm.department_id,
        tm.staff_number, tm.user_id,
        tm.account_granted, tm.account_granted_at,
        tm.created_at, tm.created_by, tm.updated_at, tm.updated_by,
        tm.name          AS ho_ten,
        tm.email,
        tm.phone_number  AS so_dien_thoai,
        tm.position      AS chuc_vu,
        u.username,
        u.is_active      AS account_is_active,
        u.account_expires_at,
        ex.full_name     AS existing_full_name,
        ex.match_kind    AS existing_match_kind
      FROM topic_members tm
      LEFT JOIN users u ON u.id = tm.user_id
      -- Chưa liên kết: tài khoản có sẵn mà cấp tài khoản sẽ khớp (mã NV HOẶC email — H078)
      ${outerApply(
				`SELECT ux.full_name,
               ${MATCH_KIND_SQL('ux', 'tm.id', 'tm.staff_number')} AS match_kind
        FROM users ux
        WHERE tm.user_id IS NULL
          AND ${MATCH_WHERE_SQL('ux', 'tm.id', 'tm.staff_number', 'tm.email')}
        ORDER BY ${MATCH_ORDER_SQL('ux', 'tm.id', 'tm.staff_number')}
        OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`,
				'ex',
			)}
      WHERE tm.topic_id = @topic_id
    `);
	return result.recordset.map(({ existing_full_name, existing_match_kind, ...m }) => {
		const hasExisting = !m.user_id && !!existing_match_kind;
		return {
			...m,
			has_existing_account: hasExisting ? 1 : 0,
			// Cách khớp + cờ "khác họ tên" cho người cấp biết TRƯỚC khi bấm cấp (H076/H078)
			existing_account_match: hasExisting ? existing_match_kind : null,
			existing_account_name_mismatch:
				hasExisting && isNameMismatch(m.ho_ten, existing_match_kind, existing_full_name),
		};
	});
};

// Thêm 1 thành viên trên transaction có sẵn (đã ghi người thao tác). Người gọi tự đồng bộ
// persons + broadcast sau khi commit (afterMembersAdded) — nhập Excel gộp đề tài và cả danh
// sách thành viên vào 1 transaction, lỗi ở người nào thì hoàn tác cả.
const insertMember = async (tx, topicId, memberData, actorId) => {
	const result = await queryBatch(
		tx
			.request()
			.input('new_id', sql.VarChar(22), await genMemberId(tx, topicId))
			.input('actor_id', sql.VarChar(20), actorId)
			.input('topic_id', sql.VarChar(15), topicId)
			.input('ho_ten', sql.NVarChar(200), memberData.ho_ten)
			.input(
				'email',
				sql.VarChar(100),
				// không lưu email đã che (client gửi lại giá trị nhận từ API)
				memberData.email && !isMaskedEmail(memberData.email) ? memberData.email : null,
			)
			.input('so_dien_thoai', sql.VarChar(20), memberData.so_dien_thoai || null)
			.input('chuc_vu', sql.NVarChar(200), memberData.chuc_vu || null)
			.input(
				'staff_number',
				sql.Int,
				memberData.staff_number != null && memberData.staff_number !== ''
					? parseInt(String(memberData.staff_number), 10)
					: null,
			)
			.input('department_id', sql.VarChar(20), memberData.department_id || null)
			.input('role', sql.VarChar(20), memberData.role || 'member'),
		[
			// Người thao tác tự thêm CHÍNH MÌNH (mã NV trùng tài khoản đang đăng nhập — vd chủ
			// nhiệm đăng ký đề tài ở cổng) ⇒ gắn luôn tài khoản, không chờ bước "cấp tài khoản"
			// (bước đó dành cho khớp tài khoản người KHÁC, cần xác nhận họ tên — H076/H078).
			`INSERT INTO topic_members (id, topic_id, name, email, phone_number, position, staff_number, department_id, role, created_by,
                                  user_id, account_granted, account_granted_at)
      SELECT @new_id, @topic_id, @ho_ten, @email, @so_dien_thoai, @chuc_vu, @staff_number, @department_id, @role, @actor_id,
             me.id, me.id IS NOT NULL, CASE WHEN me.id IS NOT NULL THEN ${nowSql} END
      FROM (SELECT 1) one
      LEFT JOIN users me ON me.id = @actor_id AND me.staff_number = @staff_number`,
			`SELECT @new_id AS id`,
		],
	);
	return result.recordset[0];
};

// Sau khi transaction thêm thành viên đã commit: gắn persons (lỗi chỉ ghi log) + báo client
const afterMembersAdded = async (ids, actorId) => {
	if (!ids.length) return;
	await personService.syncPersons('topic_members', ids, { actorId });
	broadcast('update', { entity: 'topic' });
};

const addMember = async (topicId, memberData, actorId) => {
	const { row, personId } = await withActorTransaction(actorId, async (tx) => {
		const row = await insertMember(tx, topicId, memberData, actorId);
		return {
			row,
			personId: await personService.syncPersonInTx(tx, 'topic_members', row.id, { actorId }),
		};
	});
	await personService.syncPersonIfMissing('topic_members', row.id, personId, { actorId });
	broadcast('update', { entity: 'topic' });
	return row;
};

// Username = chữ cái đầu của họ tên (bỏ học vị, bỏ dấu) + "_" + MNV đệm 4 số.
// "Nguyễn Văn An" + 123 → "NVA_0123"; không có MNV → "NVA". Trùng thì ensureUniqueUsername thêm _1, _2...
const buildMemberUsername = (fullName, staffNumber) => {
	const initials =
		stripDiacritics(stripQualification(fullName))
			.split(/\s+/)
			.map((w) => w.charAt(0))
			.join('')
			.toUpperCase()
			.replace(/[^A-Z0-9]/g, '') || 'NV';
	const code = staffNumber == null ? '' : String(staffNumber).trim();
	return code ? `${initials}_${code.padStart(4, '0')}` : initials;
};

// executor có thể là pool hoặc sql.Transaction — cả hai đều expose .request().
// Khi truyền transaction, việc kiểm tra trùng username chạy cùng ngữ cảnh với
// INSERT/UPDATE users nên nhất quán hơn.
const ensureUniqueUsername = async (executor, baseUsername, userId) => {
	let username = baseUsername;
	let suffix = 1;
	while (true) {
		// Tạo request mới mỗi lần để tránh lỗi "parameter already set"
		const existing = await executor
			.request()
			.input('username_check', sql.VarChar(100), username)
			.query(
				`SELECT id FROM users WHERE username = @username_check ORDER BY id OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`,
			);
		if (!existing.recordset[0] || existing.recordset[0].id === userId) {
			return username;
		}
		username = `${baseUsername}_${suffix}`;
		suffix += 1;
	}
};

// Mã NV mới cho thành viên. genUserId giữ khoá sinh mã theo khoa tới khi
// transaction bao ngoài commit ⇒ transaction gọi hàm này PHẢI NGẮN: sinh mã ->
// INSERT users -> commit ngay (xem grantAccountsNoEmail).
const genUserIdInTx = (tx, deptCode) => genUserId(tx, deptCode);

// Cấp tài khoản cho thành viên đề tài (luồng không dùng email).
//
// QUAN TRỌNG: mỗi thành viên được xử lý trong MỘT transaction riêng, ngắn gọn
// (sinh mã -> INSERT/UPDATE users -> gắn user_id vào topic_members -> commit).
// genUserId giữ khoá "sinh mã" tới khi transaction commit, nên nếu gộp
// cả vòng lặp + bcrypt + notification vào một transaction lớn (như trước đây) thì
// khóa bị giữ quá lâu -> thao tác cấp tài khoản chạy song song trên cùng khoa sẽ
// timeout và văng lỗi "Không lấy được khóa sinh mã nhân viên".
//
// Đổi lại: mất tính "all-or-nothing" của cả batch. Thành viên nào lỗi sẽ được
// đưa vào `skipped` kèm lý do, các thành viên còn lại vẫn được cấp bình thường.
const grantAccountsNoEmail = async (topicId, memberIds, actorId) => {
	const pool = await getPool();

	// --- 1. Kiểm tra đề tài + mã khoa (chỉ đọc, không cần transaction) ---
	const topicResult = await pool.request().input('topic_id', sql.VarChar(15), topicId).query(`
			SELECT t.id, t.status, t.is_legacy, d.code
			FROM topics t
			LEFT JOIN departments d ON d.id = t.department_id
			WHERE t.id = @topic_id
		`);
	const topic = topicResult.recordset[0];
	if (!topic) {
		throw httpError(404, 'Không tìm thấy đề tài');
	}
	// Đề tài nhập bổ sung: hạn tài khoản theo ngày kết thúc đợt cũ (đã qua) — không cấp
	if (topic.is_legacy) {
		throw httpError(400, 'Đề tài nhập bổ sung (đã hoàn thành) không cấp tài khoản thành viên.');
	}
	if (topic.status !== 'approved') {
		throw httpError(400, 'Đề tài chưa được phê duyệt nên chưa thể cấp tài khoản thành viên');
	}
	const deptCode = topic.code;
	if (!deptCode) {
		throw httpError(400, 'Không xác định được khoa/phòng để tạo tài khoản');
	}

	// --- 2. Lấy danh sách thành viên cần cấp (chỉ đọc) ---
	const membersResult = await pool.request().input('topic_id', sql.VarChar(15), topicId).query(`
			SELECT tm.id, tm.name AS ho_ten, tm.email, tm.staff_number,
			       tm.phone_number, tm.position, tm.role,
			       tm.department_id AS member_department_id,
			       t.department_id AS topic_department_id, rr.end_date
			FROM topic_members tm
			INNER JOIN topics t ON t.id = tm.topic_id
			INNER JOIN research_rounds rr ON rr.id = t.round_id
			WHERE tm.topic_id = @topic_id
			  AND tm.account_granted = 'false'
		`);

	const filterIds = Array.isArray(memberIds) && memberIds.length > 0 ? new Set(memberIds) : null;
	const membersToProcess = filterIds
		? membersResult.recordset.filter((row) => filterIds.has(row.id))
		: membersResult.recordset;

	const credentials = [];
	const skipped = [];

	// --- 3. Mỗi thành viên = 1 transaction ngắn ---
	for (const member of membersToProcess) {
		const staffNumber = member.staff_number != null ? Number(member.staff_number) : null;
		const baseUsername = buildMemberUsername(member.ho_ten, staffNumber);
		const deptId = member.member_department_id || member.topic_department_id;
		const roleId = await requireRoleId(member.role === 'leader' ? ROLE.TOPIC_LEADER : ROLE.MEMBER);

		try {
			// Transaction có người thao tác (trigger audit trg_users_audit đọc ra); lỗi ⇒ rollback
			const granted = await withActorTransaction(actorId, async (tx) => {
				// Tài khoản đã tồn tại (theo topic_member_id / mã NV / email)?
				const existingUserResult = await new sql.Request(tx)
					.input('member_id', sql.VarChar(22), member.id)
					.input('staff_number', sql.Int, staffNumber)
					.input('email', sql.VarChar(255), member.email || null).query(`
					SELECT u.id, u.username, u.full_name, u.role_id, u.is_active, u.account_expires_at,
					       u.deactivated_reason, r.code AS role_code,
					       ${MATCH_KIND_SQL('u', '@member_id', '@staff_number')} AS match_kind
					FROM users u
					LEFT JOIN roles r ON r.id = u.role_id
					WHERE ${MATCH_WHERE_SQL('u', '@member_id', '@staff_number', '@email')}
					ORDER BY ${MATCH_ORDER_SQL('u', '@member_id', '@staff_number')}
					OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY
				`);
				const existingUser = existingUserResult.recordset[0];

				// Mã NV / email do người thêm thành viên tự nhập ⇒ chỉ liên kết khi họ tên tài khoản khớp
				// họ tên thành viên (bỏ dấu, bỏ học vị). Khác tên: không liên kết, không tạo tài khoản mới
				// trùng mã NV / email — báo người cấp kiểm tra lại (H076/H084). Trước đây khớp mã NV hay
				// email là liên kết luôn: người khai thành viên gắn được tài khoản của bất kỳ ai vào đề
				// tài, rồi lần cấp nâng quyền / gia hạn / mở lại tài khoản đó.
				if (
					existingUser &&
					isNameMismatch(member.ho_ten, existingUser.match_kind, existingUser.full_name)
				) {
					const by = existingUser.match_kind === 'email' ? 'email' : 'mã NV';
					throw httpError(
						409,
						`Họ tên "${member.ho_ten}" không khớp tài khoản ${existingUser.username} (${existingUser.full_name}) có cùng ${by} — chưa liên kết. Kiểm tra lại họ tên / ${by} của thành viên rồi cấp lại.`,
						{ code: 'ACCOUNT_NAME_MISMATCH' },
					);
				}

				let userId = existingUser?.id;
				let username = existingUser?.username;
				let tempPassword = null;
				let note = null;

				if (!existingUser) {
					// Khóa "sinh mã" chỉ được giữ tới khi tx ngắn này commit (vài ms sau).
					userId = await genUserIdInTx(tx, deptCode);
					if (!userId) {
						throw httpError(500, 'Không sinh được mã tài khoản mới');
					}
					username = await ensureUniqueUsername(tx, baseUsername, userId);
					// H040: email trên dòng thành viên do NGƯỜI KHÁC nhập (chủ nhiệm / người đăng ký),
					// chưa ai xác minh. users.email là kênh nhận mã OTP đặt lại mật khẩu (passwordResetService
					// tra tài khoản theo email) ⇒ ghi email đó vào tài khoản mới thì ai gõ email của mình vào
					// dòng thành viên người khác sẽ đặt lại được mật khẩu và chiếm tài khoản vừa cấp.
					// Cơ chế gọn nhất: tài khoản mới luôn nhận email giả `<mã>@member.local` (như thành viên
					// không có email — địa chỉ .local không nhận được thư nên không thành kênh nhận OTP). Email
					// thật chỉ gắn khi quản trị cập nhật trong Quản lý người dùng sau khi xác nhận với chính
					// người dùng (lúc giao mật khẩu tạm) — đó là bước xác minh. Email vẫn lưu ở dòng thành viên.
					const storedEmail = `${String(userId).toLowerCase()}@member.local`;
					if (member.email && String(member.email).trim())
						note =
							'Email thành viên chưa được xác minh nên chưa gắn vào tài khoản (chưa dùng được để đặt lại mật khẩu) — xác nhận với người dùng rồi cập nhật email trong Quản lý người dùng.';

					// Mật khẩu = tên đăng nhập — trả cho người cấp (password_plain), bắt đổi ở lần đăng nhập đầu.
					tempPassword = defaultPassword(username);
					await new sql.Request(tx)
						.input('uid', sql.VarChar(20), userId)
						.input('username', sql.VarChar(100), username)
						.input('password', sql.VarChar(255), await hashPassword(tempPassword))
						.input('full_name', sql.NVarChar(255), member.ho_ten)
						.input('staff_number', sql.Int, staffNumber)
						.input('email', sql.VarChar(255), storedEmail)
						.input('phone_number', sql.VarChar(10), accountPhone(member.phone_number))
						.input('position_detail', sql.NVarChar(255), member.position || null)
						.input('department_id', sql.VarChar(20), deptId)
						.input('role_id', sql.VarChar(6), roleId)
						.input('topic_member_id', sql.VarChar(22), member.id)
						.input('expires_at', sql.Date, member.end_date)
						.input('actor_id', sql.VarChar(20), actorId).query(`
					INSERT INTO users (
						id, username, password, full_name, staff_number, email,
						phone_number, position_detail, department_id, role_id,
						topic_member_id, account_expires_at, created_by, must_change_password,
						temp_password_issued_at
					)
					VALUES (
						@uid, @username, @password, @full_name, @staff_number, @email,
						@phone_number, @position_detail, @department_id, @role_id,
						@topic_member_id, @expires_at, @actor_id, 'true', ${utcNowSql}
					)
				`);
				} else {
					// Tài khoản ĐÃ CÓ (khớp mã NV / email — dữ liệu người thêm thành viên tự
					// nhập): trước đây bị ghi đè mật khẩu, vai trò, khoa, username, hạn dùng
					// và bật lại is_active ⇒ người cấp tài khoản chiếm / hạ quyền / đặt hạn
					// hết hiệu lực được cho BẤT KỲ tài khoản nào, kể cả quản trị. Giờ:
					//   - Không bao giờ đổi mật khẩu, username, khoa, họ tên, email.
					//   - Chỉ tài khoản đề tài (member / topic_leader) mới được nâng lên chủ
					//     nhiệm (không hạ), gia hạn (chỉ kéo dài) và mở lại khi bị khóa vì HẾT HẠN
					//     (users.deactivated_reason = 'expired', do job đặt) và nay đã quá hạn.
					//     Tài khoản bị quản trị khóa tay (lý do khác / không có) thì giữ nguyên —
					//     cần quản trị mở; trước đây chỉ xét "đang khóa + quá hạn" nên khóa tay
					//     của quản trị cũng bị mở lại.
					//   - Vai trò khác (quản trị, trưởng khoa, hội đồng...): chỉ liên kết.
					const isTopicAccount = [ROLE.MEMBER, ROLE.TOPIC_LEADER].includes(existingUser.role_code);
					const expired =
						!!existingUser.account_expires_at &&
						dateKey(existingUser.account_expires_at) < todayKeyVN();
					const reopenable = expired && existingUser.deactivated_reason === 'expired';
					// H077: chỉ khớp qua EMAIL (mã NV không khớp / thành viên không có mã NV) ⇒ không
					// điền mã NV, SĐT, chức vụ do người khai nhập vào các ô đang trống của tài khoản —
					// mã NV là yếu tố định danh ở cổng hội nghị / khóa học. Khớp theo mã NV hoặc tài
					// khoản đã gắn với chính dòng này (và họ tên đã khớp ở trên) thì điền như cũ.
					const fillIdentity = existingUser.match_kind !== 'email';
					const req = new sql.Request(tx)
						.input('uid', sql.VarChar(20), userId)
						.input('topic_member_id', sql.VarChar(22), member.id)
						.input('staff_number', sql.Int, fillIdentity ? staffNumber : null)
						.input(
							'phone_number',
							sql.VarChar(10),
							fillIdentity ? accountPhone(member.phone_number) : null,
						)
						.input(
							'position_detail',
							sql.NVarChar(255),
							fillIdentity ? member.position || null : null,
						)
						.input('actor_id', sql.VarChar(20), actorId);

					if (isTopicAccount) {
						const nextRoleId = member.role === 'leader' ? roleId : existingUser.role_id;
						await req
							.input('role_id', sql.VarChar(6), nextRoleId)
							.input('expires_at', sql.Date, member.end_date).query(`
						UPDATE users
						SET role_id = @role_id,
						    is_active = CASE
						        WHEN is_active = 'false' AND deactivated_reason = 'expired'
						             AND account_expires_at < CAST(${nowSql} AS DATE) THEN 'true'
						        ELSE is_active END,
						    deactivated_reason = CASE
						        WHEN is_active = 'false' AND deactivated_reason = 'expired'
						             AND account_expires_at < CAST(${nowSql} AS DATE) THEN NULL
						        ELSE deactivated_reason END,
						    account_expires_at = CASE
						        WHEN account_expires_at IS NULL OR @expires_at IS NULL THEN account_expires_at
						        WHEN @expires_at > account_expires_at THEN @expires_at
						        ELSE account_expires_at END,
						    topic_member_id = @topic_member_id,
						    staff_number = COALESCE(staff_number, @staff_number),
						    phone_number = COALESCE(phone_number, @phone_number),
						    position_detail = COALESCE(position_detail, @position_detail),
						    updated_at = ${nowSql},
						    updated_by = @actor_id
						WHERE id = @uid
					`);
						if (!existingUser.is_active && !reopenable)
							note = 'Tài khoản đang bị khóa — cần quản trị kích hoạt lại';
					} else {
						await req.query(`
						UPDATE users
						SET topic_member_id = @topic_member_id,
						    updated_at = ${nowSql},
						    updated_by = @actor_id
						WHERE id = @uid
					`);
						note = 'Dùng tài khoản có sẵn — giữ nguyên vai trò, khoa và trạng thái';
					}
				}

				await new sql.Request(tx)
					.input('member_id', sql.VarChar(22), member.id)
					.input('uid', sql.VarChar(20), userId)
					.input('actor_id', sql.VarChar(20), actorId).query(`
					UPDATE topic_members
					SET user_id = @uid,
					    account_granted = 'true',
					    account_granted_at = ${nowSql},
					    updated_at = ${nowSql},
					    updated_by = @actor_id
					WHERE id = @member_id
				`);
				return { existingUser, userId, username, tempPassword, note };
			});
			const { existingUser, userId, username, tempPassword, note } = granted;
			// Vai trò / trạng thái có thể vừa đổi — middleware auth đọc lại ngay
			if (existingUser) userStatusCache.clear(userId);

			// thành viên và tài khoản vừa cấp phải trỏ cùng 1 person (không ném lỗi)
			await personService.linkTopicMemberToUser(member.id, userId, { actorId });

			credentials.push({
				member_id: member.id,
				user_id: userId,
				username,
				full_name: member.ho_ten,
				// null = tài khoản đã có từ trước, giữ nguyên mật khẩu hiện tại
				password_plain: tempPassword,
				note,
			});
		} catch (err) {
			logger.error(`grantAccountsNoEmail: bỏ qua thành viên ${member.id}:`, err.message);
			skipped.push({
				member_id: member.id,
				ho_ten: member.ho_ten,
				// Lỗi CSDL / lỗi code không trả nguyên văn (đã ghi log đầy đủ ở trên)
				reason: publicMessage(err),
				// ACCOUNT_NAME_MISMATCH: khớp tài khoản khác họ tên — người cấp cần sửa dữ liệu thành viên
				...(err.code === 'ACCOUNT_NAME_MISMATCH' && { code: err.code }),
			});
		}
	}

	if (credentials.length === 0) {
		if (skipped.length > 0) {
			// Mọi thành viên đều bị từ chối vì khớp tài khoản khác tên ⇒ lỗi dữ liệu (409), không phải lỗi hệ thống
			const allMismatch = skipped.every((x) => x.code === 'ACCOUNT_NAME_MISMATCH');
			throw httpError(
				allMismatch ? 409 : 500,
				skipped.length === 1
					? skipped[0].reason
					: `Không cấp được tài khoản cho ${skipped.length} thành viên`,
			);
		}
		return { credentials, skipped };
	}

	broadcast('update', { entity: 'topic' });

	// --- 4. Thông báo (ngoài transaction; lỗi ở đây không ảnh hưởng việc cấp) ---
	try {
		const newUserIds = credentials.map((c) => c.user_id);
		await notifSvc.pushWithEmail('account_granted', 'Tài khoản hệ thống đã được cấp', newUserIds, {
			message: `Tài khoản đã được cấp để tham gia đề tài ${topicId}. Vui lòng đăng nhập bằng mật khẩu tạm do khoa/phòng cung cấp — hệ thống sẽ yêu cầu đổi mật khẩu ở lần đăng nhập đầu.`,
			refId: topicId,
			refType: 'topic',
			mailEvent: 'ACCOUNT_GRANTED',
		});

		// Thông báo cho khoa và chủ nhiệm đề tài
		const excludeReq = pool.request().input('topic_id', sql.VarChar(15), topicId);
		const excludeParams = newUserIds
			.map((id, i) => {
				const name = `excl${i}`;
				excludeReq.input(name, sql.VarChar(20), id);
				return `@${name}`;
			})
			.join(',');
		const deptResult = await excludeReq.query(`
				SELECT DISTINCT u.id
				FROM users u
				INNER JOIN topics t ON t.department_id = u.department_id
				WHERE t.id = @topic_id
				  AND u.is_active = 'true'
				  AND u.id NOT IN (${excludeParams})
				UNION
				SELECT tm.user_id
				FROM topic_members tm
				WHERE tm.topic_id = @topic_id
				  AND tm.role = 'leader'
				  AND tm.user_id IS NOT NULL
				  AND tm.user_id NOT IN (${excludeParams})
			`);
		const deptUserIds = deptResult.recordset.map((r) => r.id);
		if (deptUserIds.length > 0) {
			await notifSvc.pushWithEmail(
				'account_granted',
				'Cấp tài khoản thành viên đề tài',
				deptUserIds,
				{
					message: `Đã cấp ${credentials.length} tài khoản cho thành viên đề tài ${topicId}. Thành viên mới có thể đăng nhập hệ thống.`,
					refId: topicId,
					refType: 'topic',
					mailEvent: 'ACCOUNT_GRANTED',
				},
			);
		}
	} catch (err) {
		logger.error('grantAccountsNoEmail: gửi thông báo thất bại:', err.message);
	}

	return { credentials, skipped };
};

const updateMember = async (topicId, memberId, data, actorId) => {
	const pool = await getPool();
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const req = actorRequest(actorId)
		.input('id', sql.VarChar(20), memberId)
		.input('topic_id', sql.VarChar(15), topicId)
		.input('actor_id', sql.VarChar(20), actorId);

	if (data.ho_ten !== undefined) {
		sets.push('name = @ho_ten');
		req.input('ho_ten', sql.NVarChar(200), data.ho_ten);
	}
	// Email đã che (client gửi lại giá trị nhận từ API) ⇒ giữ nguyên email đang lưu
	if (data.email !== undefined && !isMaskedEmail(data.email)) {
		sets.push('email = @email');
		req.input('email', sql.VarChar(100), data.email || null);
	}
	if (data.so_dien_thoai !== undefined) {
		sets.push('phone_number = @sdt');
		req.input('sdt', sql.VarChar(20), data.so_dien_thoai);
	}
	if (data.chuc_vu !== undefined) {
		sets.push('position = @chuc_vu');
		req.input('chuc_vu', sql.NVarChar(200), data.chuc_vu);
	}
	addSets(req, sets, data, {
		role: sql.VarChar(20),
		department_id: sql.VarChar(20),
	});

	const upd = await req.query(
		`UPDATE topic_members SET ${sets.join(', ')} WHERE id = @id AND topic_id = @topic_id`,
	);
	// Thành viên không thuộc đề tài trên URL (quyền sửa xét theo đề tài đó) ⇒ 404,
	// không đồng bộ hồ sơ / không trả dữ liệu thành viên của đề tài khác.
	if (!upd.rowsAffected[0]) return null;
	await personService.syncPerson('topic_members', memberId, { actorId });
	const result = await pool
		.request()
		.input('id', sql.VarChar(20), memberId)
		.input('topic_id', sql.VarChar(15), topicId).query(`
      SELECT
        tm.id, tm.topic_id, tm.role, tm.department_id,
        tm.staff_number, tm.user_id,
        tm.account_granted, tm.account_granted_at,
        tm.created_at, tm.created_by, tm.updated_at, tm.updated_by,
        tm.name         AS ho_ten,
        tm.email,
        tm.phone_number AS so_dien_thoai,
        tm.position     AS chuc_vu
      FROM topic_members tm WHERE tm.id = @id AND tm.topic_id = @topic_id
    `);
	broadcast('update', { entity: 'topic' });
	return result.recordset[0] || null;
};

// Trả true nếu đã xóa 1 dòng thuộc ĐÚNG đề tài trên URL, false nếu member_id không thuộc đề tài đó.
const deleteMember = async (topicId, memberId, actorId) => {
	const deleted = await withActorTransaction(actorId, async (tx) => {
		const req = () =>
			tx
				.request()
				.input('id', sql.VarChar(20), memberId)
				.input('topic_id', sql.VarChar(15), topicId)
				.input('actor_id', sql.VarChar(20), actorId);
		// Phải NULL hóa FK trên users trước khi xóa topic_members — chỉ khi thành viên
		// thuộc đúng đề tài trên URL (không gỡ liên kết tài khoản của đề tài khác).
		await req().query(`UPDATE users SET topic_member_id = NULL WHERE topic_member_id = @id
          AND EXISTS (SELECT 1 FROM topic_members WHERE id = @id AND topic_id = @topic_id)`);
		const del = await req().query(
			`DELETE FROM topic_members WHERE id = @id AND topic_id = @topic_id`,
		);
		return del.rowsAffected[0] > 0;
	});
	if (deleted) broadcast('update', { entity: 'topic' });
	return deleted;
};

module.exports = {
	getMembers,
	addMember,
	insertMember,
	afterMembersAdded,
	updateMember,
	deleteMember,
	grantAccounts: grantAccountsNoEmail,
	// Helper sinh username dùng chung — export để users/userService.js tái dùng
	// thay vì chép lại logic sinh username/mã NV.
	buildMemberUsername,
	ensureUniqueUsername,
	genUserIdInTx,
};
