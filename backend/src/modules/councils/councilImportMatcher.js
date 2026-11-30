/**
 * councilImportMatcher.js — Đối chiếu ghế / đề tài trong file Excel lịch bảo vệ với DB
 * (dùng cho councilImportService). `db` là kết quả loadDb: usersByName,
 * externalsByName (Map tên chuẩn hóa → danh sách), topics (kèm norm_title).
 */
const { norm, normDept, stripQualification, dice } = require('../../utils/vietnameseText');

const toMatched = (u) => ({
	type: 'user',
	id: u.id,
	full_name: u.full_name,
	department_name: u.department_name,
	specialty_group: u.specialty_group,
});

const toMatchedExternal = (e) => ({
	type: 'external',
	id: e.id,
	full_name: e.full_name,
	department_name: e.organization,
});

// Đơn vị trong file khớp khoa / đơn vị trong DB (fuzzy để chịu lỗi chính tả "Phẩu thuật")
const sameUnit = (dKey, unit) => {
	const u = normDept(unit || '');
	return !!u && (u === dKey || dice(u, dKey) >= 0.75);
};

// Không có khoa (layout 5 cột ghế) — thử phân xử bằng học vị trước tên
// ("ThS. X" khớp cả ThS/ThS ĐD/ThS Dược; nhiều người cùng học vị thì chịu)
const pickByQualification = (seat, users) => {
	const lastDot = seat.raw_name.trim().lastIndexOf('.');
	const qKey = lastDot >= 0 ? norm(seat.raw_name.trim().slice(0, lastDot)) : '';
	if (!qKey) return null;
	const byQual = users.filter((u) => {
		const uq = norm(u.qualification || '');
		return uq === qKey || uq.startsWith(qKey + ' ');
	});
	return byQual.length === 1 ? byQual[0] : null;
};

const deptList = (users) =>
	[...new Set(users.map((u) => u.department_name || 'chưa có khoa'))].join(', ');

const matchPerson = (seat, db) => {
	const nameKey = norm(stripQualification(seat.raw_name));
	if (!nameKey) return { error: 'Ô ghế trống.' };

	const users = db.usersByName.get(nameKey) || [];
	const externals = db.externalsByName.get(nameKey) || [];
	const dKey = normDept(seat.raw_dept);

	if (dKey) {
		// File có ghi đơn vị — chỉ chọn người có khoa / đơn vị khớp. Chuyên gia ngoài
		// viện trùng tên nhân viên KHÔNG được thay bằng tài khoản nội viện chỉ vì tên.
		const userHits = users.filter((u) => sameUnit(dKey, u.department_name));
		const extHits = externals.filter((e) => sameUnit(dKey, e.organization));
		if (userHits.length + extHits.length === 1) {
			return userHits.length
				? { matched: toMatched(userHits[0]) }
				: { matched: toMatchedExternal(extHits[0]) };
		}
		if (userHits.length > 1 && !extHits.length) {
			const byQual = pickByQualification(seat, userHits);
			if (byQual) return { matched: toMatched(byQual) };
		}
		if (userHits.length + extHits.length > 1) {
			return {
				error: `Trùng tên "${seat.raw_name}" (${userHits.length + extHits.length} người cùng đơn vị "${seat.raw_dept}") — không phân xử được, cần chọn tay.`,
			};
		}

		// Đơn vị trong file không khớp ai. Nhân viên trùng tên mà chưa có khoa trong
		// hệ thống thì không đối chiếu được — coi như chưa biết, không phải lệch.
		const knownDept = users.filter((u) => normDept(u.department_name || ''));
		if (externals.length === 1) {
			return {
				matched: toMatchedExternal(externals[0]),
				...(users.length && {
					warning: `"${seat.raw_name}" trùng tên nhân viên (khoa ${deptList(users)}) nhưng đơn vị trong file "${seat.raw_dept}" không khớp — đã chọn chuyên gia ngoài viện "${externals[0].full_name}"${externals[0].organization ? ` (${externals[0].organization})` : ''}, cần kiểm tra lại.`,
				}),
			};
		}
		if (externals.length > 1) {
			return {
				error: `"${seat.raw_name}": đơn vị "${seat.raw_dept}" không khớp nhân viên lẫn ${externals.length} chuyên gia ngoài viện cùng tên — không phân xử được, cần chọn tay.`,
			};
		}
		if (users.length === 1 && !knownDept.length) return { matched: toMatched(users[0]) };
		if (users.length) {
			return {
				error: `"${seat.raw_name}" có trong nhân viên (khoa ${deptList(users)}) nhưng đơn vị trong file "${seat.raw_dept}" không khớp, cũng không có trong danh bạ ngoài viện — không tự chọn, cần bổ sung tay.`,
			};
		}
		return {
			error: `Không tìm thấy "${seat.raw_name}" (khoa "${seat.raw_dept}") trong nhân viên lẫn danh bạ ngoài viện.`,
		};
	}

	// File không ghi đơn vị — chỉ dựa vào tên (và học vị khi trùng tên)
	const ambiguousExt = externals.length
		? {
				warning: `"${seat.raw_name}" trùng tên ${externals.length} chuyên gia ngoài viện — file không ghi đơn vị nên đã chọn nhân viên trong viện, cần kiểm tra lại.`,
			}
		: {};
	if (users.length === 1) return { matched: toMatched(users[0]), ...ambiguousExt };
	if (users.length > 1) {
		const byQual = pickByQualification(seat, users);
		if (byQual) return { matched: toMatched(byQual), ...ambiguousExt };
		return {
			error: `Trùng tên "${seat.raw_name}" (${users.length} người) — file không ghi khoa để phân xử.`,
		};
	}
	if (externals.length === 1) return { matched: toMatchedExternal(externals[0]) };
	if (externals.length > 1) {
		return {
			error: `Trùng tên "${seat.raw_name}" (${externals.length} chuyên gia ngoài viện) — file không ghi đơn vị để phân xử.`,
		};
	}
	return {
		error: `Không tìm thấy "${seat.raw_name}" trong nhân viên lẫn danh bạ ngoài viện.`,
	};
};

// usedTopicIds: Map id đề tài → số dòng file đã khớp đề tài đó (cả file, mọi hội đồng)
const matchTopic = (rawTitle, row, db, usedTopicIds) => {
	const key = norm(rawTitle);
	const exact = db.topics.filter((t) => t.norm_title === key);
	let found = exact.find((t) => !usedTopicIds.has(t.id));
	if (!found && exact.length) {
		// Dòng lặp nguyên tên đề tài đã khớp ở dòng trước: là dòng trùng, KHÔNG
		// chuyển sang tìm gần đúng (dễ vớ nhầm một đề tài khác chưa gán).
		const first = exact[0];
		return {
			matched: { id: first.id, title: first.title },
			warning: `Dòng lặp — đề tài này đã có ở dòng ${usedTopicIds.get(first.id)}, bỏ qua dòng này.`,
			skip_assign: true,
		};
	}
	if (!found) {
		// fallback fuzzy — tên gõ lệch nhẹ giữa file và DB
		let best = null;
		let bestScore = 0;
		for (const t of db.topics) {
			if (usedTopicIds.has(t.id)) continue;
			const score = dice(t.norm_title, key);
			if (score > bestScore) {
				bestScore = score;
				best = t;
			}
		}
		if (best && bestScore >= 0.85) found = best;
	}
	if (!found) return { warning: 'Không tìm thấy đề tài trùng tên trong đợt này.' };
	if (found.council_id) {
		return {
			matched: { id: found.id, title: found.title },
			warning: `Đề tài đã gán cho hội đồng ${found.council_id} — bỏ qua, không gán lại.`,
			skip_assign: true,
		};
	}
	usedTopicIds.set(found.id, row);
	return { matched: { id: found.id, title: found.title } };
};

module.exports = { matchPerson, matchTopic };
