// Thống kê / sổ đăng ký CME của Hội thảo — tách khỏi seminarService.js cho gọn
// (seminarService vẫn re-export các hàm này).
// Gọi db.lockResource lúc chạy để test thay được
const db = require('../../config/db');
const { getPool, sql, queryAll, nowSql, upsert, ilike, withTransaction } = db;
const { broadcast } = require('../events/eventService');
const { paging } = require('../../utils/paging');
const { httpError } = require('../../utils/httpError');
const { vnWall } = require('../../utils/dbTime');

// Số đã thu hồi (r = seminar_cme_revocations) xoá được khỏi sổ: lúc thu hồi CHƯA trao giấy (chưa
// "Đã ký nhận"). Đã ký nhận ⇒ chỉ thu hồi, giữ trong sổ. cme_status NULL (thu hồi trước migration
// 2027-03-19, không ghi trạng thái) ⇒ xoá được — quyết định 16/12/2026. Dùng cho danh sách (deletable) và
// seminarCmeService.deleteRevocations.
const REVOCATION_DELETABLE_SQL = "(r.cme_status IS NULL OR r.cme_status <> 'signed')";

// Lượt tham dự ĐÃ CẤP CME (p = seminar_participants): đã có số trong sổ CME (cme_seq). Không xét
// cme_status — issued / signed chỉ là đã trao giấy hay chưa; số đã vào sổ là đã cấp (sổ, thu hồi,
// giờ tín chỉ cá nhân ở cme/cmeCreditSource.js cùng dựa vào cme_seq). Dùng cho sổ, thống kê
// CME theo năm và mọi dashboard.
const cmeIssuedSql = (alias = 'p') => `${alias}.cme_seq IS NOT NULL`;

// Số người dự / đã cấp CME của 1 hội thảo (alias s) dùng cho báo cáo (bảng 1.4) VÀ dashboard: ưu
// tiên số nhập tay (manual_*: hội nghị không nhập đủ danh sách chi tiết, chỉ có tổng — đếm dòng
// sẽ thiếu), không có thì đếm danh sách chi tiết. Nội / ngoại viện không gồm người nước ngoài.
// Số theo khoa/phòng hay theo tháng-người không tách được từ số nhập tay ⇒ vẫn đếm dòng.
// Riêng `cme` là số theo HỘI THẢO (bảng 1.4); số "đã cấp CME trong năm" của dashboard / thống kê
// CME đếm theo sổ năm cấp (cme_year + cmeIssuedSql) — số nhập tay không có năm cấp, không cộng.
const effectiveCountSql = {
	participant: `COALESCE(s.manual_participant_count,
                    (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id))`,
	internal: `COALESCE(s.manual_internal_count,
                    (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND p.source = 'internal' AND p.is_foreign = 'false'))`,
	external: `COALESCE(s.manual_external_count,
                    (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND p.source = 'external' AND p.is_foreign = 'false'))`,
	foreign: `COALESCE(s.manual_foreign_count,
                    (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND p.is_foreign = 'true'))`,
	cme: `COALESCE(s.manual_cme_count,
                    (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND ${cmeIssuedSql('p')}))`,
};

// Số người tham dự theo nhóm (dùng chung cho danh sách / chi tiết hội thảo ở seminarService).
const countSelect = `
  (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id) AS participant_count,
  (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND ${cmeIssuedSql('p')}) AS cme_issued_count,
  (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND p.source = 'internal') AS internal_count,
  (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND p.source = 'external' AND p.is_foreign = 'false') AS external_count,
  (SELECT COUNT(*) FROM seminar_participants p WHERE p.seminar_id = s.id AND p.is_foreign = 'true') AS foreign_count
`;

// File 1.4 — bảng tổng hợp hội thảo BV tổ chức
const statsHosted = async ({ year = undefined, from = undefined, to = undefined } = {}) => {
	const pool = await getPool();
	const req = pool.request();
	const clauses = ["s.scope = 'hosted'"];
	if (year) {
		req.input('year', sql.Int, parseInt(year, 10));
		clauses.push('s.event_year = @year');
	}
	if (from) {
		req.input('from', sql.Date, from);
		clauses.push('s.start_date >= @from');
	}
	if (to) {
		req.input('to', sql.Date, to);
		clauses.push('s.start_date <= @to');
	}
	const r = await req.query(`
    SELECT s.id, s.title, s.start_date, s.end_date, s.date_text, s.location,
           s.host_chair, s.speakers, s.permit_doc_no, s.co_organizers, s.notes,
           ${countSelect},
           -- số hiển thị: ưu tiên số nhập tay, fallback về đếm từ danh sách chi tiết
           ${effectiveCountSql.internal} AS eff_internal_count,
           ${effectiveCountSql.external} AS eff_external_count,
           ${effectiveCountSql.foreign} AS eff_foreign_count,
           ${effectiveCountSql.participant} AS eff_participant_count,
           ${effectiveCountSql.cme} AS eff_cme_count
    FROM seminars s
    WHERE ${clauses.join(' AND ')}
    ORDER BY COALESCE(s.start_date, s.created_at);
  `);
	return r.recordset;
};

// Thống kê CME theo năm
const statsCme = async ({ year = undefined } = {}) => {
	const pool = await getPool();
	const req = pool.request();
	const y = year ? parseInt(year, 10) : vnWall().getUTCFullYear();
	req.input('year', sql.Int, y);
	const r = await req.query(`
    SELECT
      (SELECT COALESCE(last_seq, 0) FROM cme_year_register WHERE year = @year) AS last_seq,
      COUNT(*) AS total,
      SUM(CASE WHEN participation_type = 'speaker' THEN 1 ELSE 0 END) AS speakers,
      SUM(CASE WHEN participation_type = 'attendee' THEN 1 ELSE 0 END) AS attendees,
      SUM(CASE WHEN source = 'internal' THEN 1 ELSE 0 END) AS internal_count,
      SUM(CASE WHEN source = 'external' THEN 1 ELSE 0 END) AS external_count,
      SUM(CASE WHEN cme_status = 'signed' THEN 1 ELSE 0 END) AS signed_count,
      COALESCE(SUM(cme_credits), 0) AS total_credits
    FROM seminar_participants p
    WHERE p.cme_year = @year AND ${cmeIssuedSql('p')};
  `);
	return { year: y, ...r.recordset[0] };
};

// Sổ cấp CME của một năm — mọi lượt cấp, sắp theo SQĐ
// limit=0 (mặc định) → lấy hết sổ của năm đó — cần cho luồng "thu hồi tất cả"
// (thu hồi mọi dòng khớp bộ lọc, kể cả trang chưa hiển thị trên UI).
// source = 'internal' | 'external' → chỉ một nhóm (trang Sổ cấp chia 2 tab); source_counts
// đếm từng nhóm theo năm + từ khóa (không theo source) để hiện trên tab.
const cmeRegister = async ({
	year = undefined,
	search = undefined,
	source = undefined,
	page = 1,
	limit = 0,
} = {}) => {
	const pool = await getPool();
	const y = year ? parseInt(year, 10) : vnWall().getUTCFullYear();
	const pg = paging(page, limit, 25);
	const req = pool
		.request()
		.input('year', sql.Int, y)
		.input('offset', sql.Int, pg.offset)
		.input('limit', sql.Int, pg.limit);

	const clauses = ['p.cme_year = @year', 'p.cme_seq IS NOT NULL'];
	if (search) {
		req.input('search', sql.NVarChar, `%${search}%`);
		clauses.push(
			`(${ilike('p.cme_certificate_no', '@search')} OR ${ilike('p.full_name', '@search')} OR ${ilike('p.organization', '@search')} OR ${ilike('d.name', '@search')} OR ${ilike('s.title', '@search')})`,
		);
	}
	const whereAllSources = `WHERE ${clauses.join(' AND ')}`;
	if (source === 'internal' || source === 'external') {
		req.input('source', sql.VarChar(20), source);
		clauses.push('p.source = @source');
	}
	const where = `WHERE ${clauses.join(' AND ')}`;

	const sets = await queryAll(req, [
		`
      SELECT p.id, p.cme_year, p.cme_seq, p.cme_certificate_no, p.title_prefix,
             -- Người nội viện thường không tự khai đơn vị / ngày sinh ⇒ lấy từ tài khoản (khớp sổ toàn viện)
             p.full_name, COALESCE(p.dob, u.date_of_birth) AS dob, p.dob_text, p.gender,
             COALESCE(NULLIF(TRIM(p.organization), ''), d.name) AS organization, p.source,
             p.participation_type, p.cme_credits, p.cme_status, p.cme_issued_date, p.notes,
             -- File xuất tách nội viện (theo khoa/phòng) / ngoại viện (theo đơn vị) — seminarCmeExcel
             p.department_raw, d.name AS user_department_name,
             p.staff_number, u.staff_number AS user_staff_number,
             s.id AS seminar_id, s.title AS seminar_title
      FROM seminar_participants p
      INNER JOIN seminars s ON s.id = p.seminar_id
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN departments d ON d.id = u.department_id
      ${where}
      ORDER BY p.cme_seq
      ${pg.fetchClause}
		`,
		`
      SELECT COUNT(*) AS total
      FROM seminar_participants p
      INNER JOIN seminars s ON s.id = p.seminar_id
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN departments d ON d.id = u.department_id
      ${where}
		`,
		`
      SELECT COALESCE(last_seq, 0) AS last_seq FROM cme_year_register WHERE year = @year
		`,
		// Số đã thu hồi (seminar_cme_revocations) — sổ giữ dấu, không cấp lại; số chưa trao xoá được
		`
      SELECT r.id, r.cme_seq, CASE WHEN r.cme_seq < 10000 THEN RIGHT(CONCAT('0000', r.cme_seq), 4) ELSE CAST(r.cme_seq AS VARCHAR(10)) END AS cme_certificate_no,
             r.full_name, r.organization, r.participation_type, r.cme_credits,
             r.cme_issued_date, r.reason, r.revoked_at, u.full_name AS revoked_by_name,
             r.seminar_id, s.title AS seminar_title,
             -- Chưa trao giấy (chưa ký nhận) ⇒ được xoá khỏi sổ (seminarCmeService.deleteRevocations)
             r.cme_status, ${REVOCATION_DELETABLE_SQL} AS deletable
      FROM seminar_cme_revocations r
      LEFT JOIN seminars s ON s.id = r.seminar_id
      LEFT JOIN users u ON u.id = r.revoked_by
      WHERE r.cme_year = @year
      ORDER BY r.cme_seq
		`,
		`
      SELECT p.source, COUNT(*) AS n
      FROM seminar_participants p
      INNER JOIN seminars s ON s.id = p.seminar_id
      LEFT JOIN users u ON u.id = p.user_id
      LEFT JOIN departments d ON d.id = u.department_id
      ${whereAllSources}
      GROUP BY p.source
		`,
	]);
	const sourceCounts = { internal: 0, external: 0 };
	for (const r of sets[4] ?? []) if (r.source in sourceCounts) sourceCounts[r.source] = Number(r.n);
	return {
		year: y,
		last_seq: sets[2][0]?.last_seq ?? 0,
		entries: sets[0],
		revoked: sets[3],
		source_counts: sourceCounts,
		pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
	};
};

const updateRegisterSeq = async (year, lastSeq, actorId) => {
	const y = parseInt(year, 10);
	const seq = parseInt(lastSeq, 10);
	if (!y || Number.isNaN(seq) || seq < 0) {
		throw httpError(400, 'Năm hoặc số thứ tự không hợp lệ.');
	}
	await withTransaction(async (tx) => {
		// Cùng khóa với genCmeNo: số vừa cấp xong không bị kéo lùi
		if (!(await db.lockResource(tx, `gen_cme_no_${y}`, 15000)))
			throw httpError(409, 'Hệ thống đang cấp số CME, vui lòng thử lại.');
		const maxRes = await tx
			.request()
			.input('year', sql.Int, y)
			.query(
				// Tính cả số đã thu hồi: hạ số cuối xuống dưới số đã thu hồi sẽ cấp lại số đó cho người khác
				`SELECT GREATEST(
         (SELECT COALESCE(MAX(cme_seq), 0) FROM seminar_participants WHERE cme_year = @year),
         (SELECT COALESCE(MAX(cme_seq), 0) FROM seminar_cme_revocations WHERE cme_year = @year)
       ) AS max_seq`,
			);
		if (seq < maxRes.recordset[0].max_seq) {
			throw httpError(
				409,
				`Số cuối phải ≥ ${maxRes.recordset[0].max_seq} (số CME lớn nhất đã cấp hoặc đã thu hồi trong năm ${y}).`,
			);
		}
		await tx
			.request()
			.input('year', sql.Int, y)
			.input('seq', sql.Int, seq)
			.input('actor_id', sql.VarChar(20), actorId)
			.query(
				upsert({
					table: 'cme_year_register',
					key: ['year'],
					values: {
						year: '@year',
						last_seq: '@seq',
						created_by: '@actor_id',
						updated_by: '@actor_id',
					},
					update: { last_seq: '@seq', updated_at: nowSql, updated_by: '@actor_id' },
				}),
			);
	});
	broadcast('update', { entity: 'seminar' });
	return { year: y, last_seq: seq };
};

module.exports = {
	countSelect,
	cmeIssuedSql,
	effectiveCountSql,
	statsHosted,
	statsCme,
	cmeRegister,
	updateRegisterSeq,
	REVOCATION_DELETABLE_SQL,
};
