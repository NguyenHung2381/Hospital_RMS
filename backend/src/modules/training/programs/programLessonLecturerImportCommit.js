/**
 * programLessonLecturerImportCommit.js — phần GHI của nhập giảng viên theo bài học
 * (programLessonLecturerImportService): mỗi bài 1 transaction gồm tạo giảng viên mới + đặt lại
 * giảng viên của bài + cập nhật mục tiêu bài học.
 */
const { withActorTransaction } = require('../../../config/db');
const { norm } = require('../../../utils/vietnameseText');
const logger = require('../../../config/logger');
const { broadcast } = require('../../events/eventService');
const personService = require('../../persons/personService');
const lecturerService = require('../lecturers/lecturerService');
const lessonService = require('./programLessonService');

const personLabel = (p) => p.full_name || p.name;
// Cùng 1 người (đã có → theo mã giảng viên; sắp tạo → theo họ tên)
const personKey = (p) => p.lecturer_id || `new:${norm(p.name)}`;

// Tài khoản học viên đã bị loại khỏi danh sách nhân sự lúc đọc dữ liệu (loadLookups của service
// nhập); lecturerService.create vẫn kiểm tra lại.
const createLecturer = async (tx, person, actorId) => {
	const u = person.user;
	// Email giữ chỗ (*.local) của tài khoản tạo tự động không phải email thật
	const email = u?.email && !/\.local$/i.test(u.email) && u.email.length <= 100 ? u.email : null;
	const created = await lecturerService.create(
		{
			user_id: u?.id || null,
			full_name: (u?.full_name || person.name).slice(0, 150),
			is_external: false,
			phone: u?.phone_number || null,
			email,
			academic_degree: person.degree,
			dob: u?.date_of_birth || null,
			gender: u?.gender || null,
		},
		actorId,
		{ tx },
	);
	return created.id;
};

// Mỗi bài 1 transaction: tạo các giảng viên mới bài cần (chưa tạo ở bài trước) + đặt lại giảng
// viên của bài — cùng thành / cùng hỏng, nên bài báo "chưa lưu" thì không để lại hồ sơ giảng
// viên mới nào. 1 bài lỗi không làm cả lượt nhập "thất bại" khi các bài trước đã lưu; trả
// `failed` theo từng bài để nhập lại đúng phần còn thiếu — bài đã lưu khi nhập lại sẽ "không đổi".
const commit = async (programId, preview, actorId) => {
	// personKey → mã giảng viên mới, chỉ ghi khi transaction của bài đã commit
	const newIds = new Map();
	const failed = [];
	for (const item of preview.items) {
		const setLecturers = item.status === 'set' || item.status === 'clear';
		if (!setLecturers && !item.objectives) continue;
		const people = [item.main, ...item.assistants].filter(Boolean);
		const toCreate = new Map(
			people
				.filter((p) => p.status === 'new' && !newIds.has(personKey(p)))
				.map((p) => [personKey(p), p]),
		);
		/** @type {any} giảng viên đang tạo khi lỗi (null: lỗi ở bước ghi giảng viên của bài) */
		let creating = null;
		try {
			const made = await withActorTransaction(actorId, async (tx) => {
				const ids = new Map();
				for (const [key, person] of toCreate) {
					creating = person;
					ids.set(key, await createLecturer(tx, person, actorId));
				}
				creating = null;
				const idOf = (p) => p.lecturer_id || newIds.get(personKey(p)) || ids.get(personKey(p));
				if (setLecturers)
					await lessonService.setLessonLecturers(
						programId,
						item.lesson_id,
						{ main: item.main ? idOf(item.main) : null, assistants: item.assistants.map(idOf) },
						actorId,
						tx,
					);
				if (item.objectives)
					await lessonService.updateLesson(
						item.lesson_id,
						{ description: item.objectives },
						actorId,
						tx,
					);
				return ids;
			});
			for (const [key, id] of made) newIds.set(key, id);
		} catch (err) {
			logger.warn(
				`[lesson_lecturer_import] bài ${item.lesson_id}${creating ? ` (tạo giảng viên "${creating.name}")` : ''} lỗi — ${err?.message ?? err}`,
			);
			failed.push({
				row: item.row,
				lesson_id: item.lesson_id,
				code: item.code,
				title: item.title,
				status: item.status,
				objectives: !!item.objectives,
				reason: creating
					? `chưa tạo được giảng viên "${personLabel(creating)}"`
					: 'lỗi hệ thống khi lưu',
			});
		}
	}
	if (newIds.size) {
		// lecturerService.create trong tx không tự gắn hồ sơ người (persons) / broadcast — làm sau
		// commit, 1 lượt cho cả file (syncPersons không ném lỗi)
		await personService.syncPersons('lecturers', [...newIds.values()], { actorId });
		broadcast('update', { entity: 'lecturer' });
	}
	broadcast('update', { entity: 'program_lesson' });
	return { lecturers_created: newIds.size, failed };
};

module.exports = { commit, personKey, personLabel };
