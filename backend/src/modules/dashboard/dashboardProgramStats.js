// Thống kê "Chương trình & tài liệu" của dashboard Đào tạo: chương trình đào tạo (theo loại hình,
// trạng thái hồ sơ TT 32), bài học, số giờ lý thuyết / thực hành, tài liệu và lượt tải.
//   - Tài liệu = tài liệu của chương trình (program_documents, tab Tài liệu của chương trình) +
//     tài liệu riêng của khóa (course_documents). Bảng lesson_documents cũ không còn dùng.
//   - Giờ của chương trình: số tiết khai ở chương trình; chưa khai thì cộng từ bài học đã gắn.
//   - Khóa / học viên của chương trình: khóa chưa hủy có mở chương trình; ghi danh đã duyệt.
const { getPool, queryAll, nowSql } = require('../../config/db');
const { remember } = require('../../utils/cache');

const TOP_DOCS = 10;

const num = (v) => (v == null ? 0 : Number(v));

/** Gộp dữ liệu thô thành số liệu tổng (hàm thuần — test riêng) */
const summarize = ({ programs, lessons, courseDocs, topDocs }) => {
	const items = programs.map((p) => ({
		id: p.id,
		code: p.code ?? null,
		name: p.name,
		version: p.version ?? null,
		training_type_id: p.training_type_id ?? null,
		training_type_name: p.training_type_name ?? null,
		dossier_status: p.dossier_status ?? 'draft',
		lessons: num(p.lessons),
		theory_hours: num(p.theory_hours),
		practice_hours: num(p.practice_hours),
		courses: num(p.courses),
		open_courses: num(p.open_courses),
		trainees: num(p.trainees),
		documents: num(p.documents),
		downloads: num(p.downloads),
	}));
	const sum = (k) => items.reduce((s, p) => s + p[k], 0);

	const byType = new Map();
	const byStatus = new Map();
	for (const p of items) {
		const key = p.training_type_id ?? '';
		if (!byType.has(key))
			byType.set(key, {
				id: p.training_type_id,
				name: p.training_type_name ?? 'Chưa phân loại',
				programs: 0,
				courses: 0,
				trainees: 0,
			});
		const t = byType.get(key);
		t.programs += 1;
		t.courses += p.courses;
		t.trainees += p.trainees;
		byStatus.set(p.dossier_status, (byStatus.get(p.dossier_status) ?? 0) + 1);
	}

	const l = lessons[0] ?? {};
	const cd = courseDocs[0] ?? {};
	return {
		kpi: {
			programs: items.length,
			programs_in_use: items.filter((p) => p.courses > 0).length,
			programs_open: items.filter((p) => p.open_courses > 0).length,
			programs_without_docs: items.filter((p) => !p.documents).length,
			programs_without_lessons: items.filter((p) => !p.lessons).length,
			lessons: num(l.total),
			lessons_active: num(l.active),
			lessons_unlinked: num(l.unlinked),
			theory_hours: sum('theory_hours'),
			practice_hours: sum('practice_hours'),
			program_documents: sum('documents'),
			course_documents: num(cd.docs),
			documents: sum('documents') + num(cd.docs),
			downloads: sum('downloads') + num(cd.downloads),
		},
		by_type: [...byType.values()].sort((a, b) => b.programs - a.programs),
		by_status: [...byStatus.entries()].map(([status, cnt]) => ({ status, cnt })),
		programs: items,
		top_documents: topDocs.map((d) => ({
			kind: d.kind,
			id: d.id,
			title: d.title,
			downloads: num(d.download_count),
			owner_id: d.owner_id,
			owner_name: d.owner_name,
		})),
	};
};

const getProgramStats = async () =>
	remember('dash:program-stats', 90, async () => {
		const pool = await getPool();
		const [programs, lessons, courseDocs, topDocs] = await queryAll(pool.request(), [
			`
    -- Từng chương trình
    SELECT tp.id, tp.code, tp.name, tp.version, tp.dossier_status, tp.training_type_id,
           tt.name AS training_type_name,
           COALESCE(ls.lessons, 0) AS lessons,
           COALESCE(tp.theory_hours, ls.theory, 0) AS theory_hours,
           COALESCE(tp.practice_hours, ls.practice, 0) AS practice_hours,
           COALESCE(cs.courses, 0) AS courses, COALESCE(cs.open_courses, 0) AS open_courses,
           (SELECT COUNT(*) FROM course_enrollments e
              JOIN courses c ON c.id = e.course_id AND c.status <> 'cancelled'
             WHERE e.program_id = tp.id AND e.status = 'approved') AS trainees,
           COALESCE(pd.docs, 0) AS documents, COALESCE(pd.downloads, 0) AS downloads
    FROM training_programs tp
    LEFT JOIN training_types tt ON tt.id = tp.training_type_id
    LEFT JOIN (
      SELECT lp.program_id, COUNT(*) AS lessons,
             SUM(pl.theory_hours) AS theory, SUM(pl.practice_hours) AS practice
      FROM lesson_programs lp JOIN program_lessons pl ON pl.id = lp.lesson_id
      GROUP BY lp.program_id
    ) ls ON ls.program_id = tp.id
    LEFT JOIN (
      SELECT cp.program_id, COUNT(DISTINCT c.id) AS courses,
             COUNT(DISTINCT c.id) FILTER (WHERE c.end_date IS NULL OR c.end_date >= CAST(${nowSql} AS DATE)) AS open_courses
      FROM course_programs cp JOIN courses c ON c.id = cp.course_id AND c.status <> 'cancelled'
      GROUP BY cp.program_id
    ) cs ON cs.program_id = tp.id
    LEFT JOIN (
      SELECT program_id, COUNT(*) AS docs, COALESCE(SUM(download_count), 0) AS downloads
      FROM program_documents GROUP BY program_id
    ) pd ON pd.program_id = tp.id
    ORDER BY tt.name NULLS LAST, tp.display_order NULLS LAST, tp.name
			`,
			`
    -- Bài học
    SELECT COUNT(*) AS total,
           COUNT(*) FILTER (WHERE is_active = 'true') AS active,
           COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM lesson_programs lp WHERE lp.lesson_id = pl.id)) AS unlinked
    FROM program_lessons pl
			`,
			`
    -- Tài liệu riêng của khóa
    SELECT COUNT(*) AS docs, COALESCE(SUM(download_count), 0) AS downloads FROM course_documents
			`,
			`
    -- Tài liệu được tải nhiều nhất (của chương trình và của khóa)
    SELECT x.* FROM (
      SELECT 'program' AS kind, d.id, d.title, d.download_count, tp.id AS owner_id, tp.name AS owner_name
      FROM program_documents d JOIN training_programs tp ON tp.id = d.program_id
      UNION ALL
      SELECT 'course' AS kind, d.id, d.title, d.download_count, c.id AS owner_id, c.name AS owner_name
      FROM course_documents d JOIN courses c ON c.id = d.course_id
    ) x
    WHERE x.download_count > 0
    ORDER BY x.download_count DESC, x.title
    OFFSET 0 ROWS FETCH NEXT ${TOP_DOCS} ROWS ONLY
			`,
		]);
		return summarize({ programs, lessons, courseDocs, topDocs });
	});

module.exports = { getProgramStats, summarize };
