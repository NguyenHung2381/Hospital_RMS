/**
 * seminarCertificateService.js — giấy chứng nhận CME theo mẫu PDF của từng hội nghị.
 *
 *  - Mẫu: ban tổ chức tải lên PDF thiết kế sẵn (có các dãy "....." để điền). Hệ
 *    thống làm sạch + dò vị trí ô 1 lần (certificate/certificateTemplate.js) rồi
 *    lưu vào uploads/seminars/<id>/certificate/: template.json (cấu hình) trỏ tới
 *    template-<hex>.pdf (bản in), base-<hex>.pdf (bản gốc), preview-<hex>.jpg.
 *  - Lưu mẫu: mọi thao tác ghi giữ 1 khoá theo hội nghị (withTemplateLock). Tệp PDF mới
 *    ghi dưới TÊN MỚI, rồi mới thay template.json (rename = điểm chốt) — bộ xuất đọc
 *    template.json trước nên luôn được cặp cấu hình + PDF khớp nhau; tệp cũ xoá sau.
 *    meta.rev tăng mỗi lần lưu: màn chỉnh mẫu gửi rev lúc tải, lệch = 409 (không ghi đè
 *    thay đổi của người khác).
 *  - Xuất: mỗi người 1 file PDF, gói thành ZIP ghi thẳng ra response. Danh sách
 *    lấy từ người tham dự đã được cấp số CME, hoặc từ file Excel tải lên (mẫu
 *    "Danh sách cấp CME" — cùng bộ đọc với nhập người tham dự).
 */
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { getPool, sql, withTransaction, lockResource } = require('../../config/db');
const { UPLOADS_ROOT, SAFE_ID } = require('../../utils/uploadPaths');
const { httpError } = require('../../utils/httpError');
const { norm } = require('../../utils/vietnameseText');
const { ZipStoreWriter } = require('../../utils/zipStoreWriter');
const {
	prepareTemplate,
	renderPreview,
	extractTexts,
	removeTexts,
	patchRegions,
	extractVectorTexts,
	SLOT_LABELS,
	SLOT_KEYS,
} = require('./certificate/certificateTemplate');
const {
	applyEdits,
	toEditable,
	applyTextEdits,
	textEditable,
	findInfoLines,
	INFO_FIELDS,
} = require('./certificate/certificateLayout');
const { createRenderer, fieldValues } = require('./certificate/certificateRender');
const {
	VECTOR_GUESS_VERSION,
	eraseRects,
	rectsSig,
	applyVectorGuess,
	vectorInfoOf,
	vectorInfoEdits,
	vectorTextHints,
} = require('./certificate/certificateVectorMeta');
const {
	fontCharsets,
	hasFullFont,
	hasSerifFont,
	normFontName,
} = require('./certificate/certificateFonts');
const participantService = require('./seminarParticipantService');
const importService = require('./seminarImportService');
const signingService = require('../signing/signingService');
const signingRepo = require('../signing/signingRepository');
const logger = require('../../config/logger');
const { hasPermission } = require('../../permissions/authz');

const ROLE_LABELS = {
	attendee: 'Đại biểu',
	speaker: 'Báo cáo viên',
	chair: 'Chủ tọa',
	organizer: 'Ban tổ chức',
	trainee: 'Học viên',
};

const certDir = (seminarId) => {
	if (!SAFE_ID.test(seminarId || '')) throw httpError(400, 'Mã hội nghị không hợp lệ');
	return path.join(UPLOADS_ROOT, 'seminars', seminarId, 'certificate');
};
const fileIn = (id, name) => path.join(certDir(id), name);
const metaPath = (id) => fileIn(id, 'template.json');
// PDF đang dùng để in — mẫu lưu trước khi có tên theo phiên bản: tên cố định cũ
const pdfFileOf = (meta) => meta.pdf_file || 'template.pdf';
// Bản đã làm sạch CHƯA xoá dòng chữ nào — gốc để dựng lại bản in khi sửa chữ
const baseFileOf = (meta) => meta.base_file || 'template-base.pdf';
// Tệp do hệ thống sinh trong thư mục mẫu (để dọn tệp không còn được trỏ tới)
const OWNED_FILE =
	/^(?:(?:template|base)-[a-f0-9]{16}\.pdf|preview-[a-f0-9]+\.jpg|template\.pdf|template-base\.pdf)$/;

const readMeta = async (seminarId) => {
	try {
		return JSON.parse(await fs.readFile(metaPath(seminarId), 'utf8'));
	} catch (err) {
		if (err.code === 'ENOENT') return null;
		throw err;
	}
};

// Thông tin mẫu trả cho giao diện (không lộ toạ độ chi tiết). found = ô sẽ được in
// (dò thấy hoặc người dùng tự thêm, và không bị tắt).
const publicInfo = (meta) =>
	meta && {
		file_name: meta.file_name,
		uploaded_at: meta.uploaded_at,
		uploaded_by: meta.uploaded_by,
		size: meta.size,
		fields: SLOT_KEYS.map((key) => ({
			key,
			label: SLOT_LABELS[key],
			found: !!meta.slots[key] && !meta.slots[key].hidden,
		})),
		unknown: meta.unknown || [],
		// Mẫu không có lớp chữ (chữ là nét vẽ): đặt ô / sửa chữ ở màn chỉnh mẫu
		vector: !!meta.vector,
		edited:
			Object.values(meta.slots).some((s) => s.edited) ||
			Object.keys(meta.text_overrides || {}).length > 0,
	};

// Dữ liệu mẫu cho bản xem thử + chữ minh hoạ trên màn chỉnh vị trí
const SAMPLE_PERSON = {
	so: '0001',
	title_prefix: 'Ông',
	full_name: 'Nguyễn Văn Mẫu',
	dob: '01/01/1990',
	organization: 'Bệnh viện Hữu nghị Đa khoa Nghệ An',
	role: 'Đại biểu',
	credits: 3,
};

const getTemplate = async (seminarId) => {
	await participantService.ensureSeminar(await getPool(), seminarId);
	return publicInfo(await readMeta(seminarId));
};

// Ghi file qua file tạm + rename để không ai đọc phải file ghi dở
const writeAtomic = async (file, data) => {
	const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
	await fs.writeFile(tmp, data);
	await fs.rename(tmp, file);
};

// PDF ghi dưới tên mới mỗi lần — không đè tệp mà template.json hiện tại đang trỏ tới
const writeVersionedPdf = async (seminarId, kind, pdf) => {
	const name = `${kind}-${crypto.randomBytes(8).toString('hex')}.pdf`;
	await writeAtomic(fileIn(seminarId, name), pdf);
	return name;
};

// Xoá tệp của các phiên bản cũ (và tệp dở của lượt lưu lỗi) — chỉ gọi trong khoá
const pruneFiles = async (seminarId, meta) => {
	const keep = new Set([pdfFileOf(meta), baseFileOf(meta), meta.preview_file]);
	const names = await fs.readdir(certDir(seminarId)).catch(() => []);
	for (const name of names) {
		if (OWNED_FILE.test(name) && !keep.has(name))
			await fs.rm(fileIn(seminarId, name), { force: true });
	}
};

// Chốt 1 lần lưu: thay template.json (đã trỏ sẵn tới tệp mới) rồi dọn tệp cũ
const commitMeta = async (seminarId, meta) => {
	meta.rev = (meta.rev ?? 0) + 1;
	await writeAtomic(metaPath(seminarId), JSON.stringify(meta));
	await pruneFiles(seminarId, meta);
};

// Mọi thao tác GHI mẫu của 1 hội nghị chạy lần lượt (khoá CSDL — đúng cả khi chạy nhiều
// tiến trình): không lượt nào đọc phải mẫu lưu dở, không ghi chồng lên nhau.
const withTemplateLock = (seminarId, fn) => {
	certDir(seminarId); // kiểm mã hội nghị trước khi dùng làm khoá
	return withTransaction(async (tx) => {
		if (!(await lockResource(tx, `seminar-cert-template:${seminarId}`, 30000)))
			throw httpError(503, 'Mẫu giấy đang được lưu ở thao tác khác, vui lòng thử lại.');
		return fn();
	});
};

/**
 * @param {string} seminarId
 * @param {{ buffer: Buffer, originalname: string }} file
 * @param {string} actorId
 */
const saveTemplate = async (seminarId, file, actorId) => {
	await participantService.ensureSeminar(await getPool(), seminarId);
	const out = await prepareTemplate(file.buffer);
	const fontChars = await fontCharsets(out.pdf);
	await fs.mkdir(certDir(seminarId), { recursive: true });
	return withTemplateLock(seminarId, async () => {
		const old = await readMeta(seminarId);
		const meta = {
			file_name: Buffer.from(file.originalname, 'latin1').toString('utf8'),
			uploaded_at: new Date().toISOString(),
			uploaded_by: actorId,
			size: out.pdf.length,
			page: out.page,
			slots: out.slots,
			// Bản dò tự động — để "Khôi phục vị trí tự dò" sau khi chỉnh tay
			auto_slots: out.slots,
			unknown: out.unknown,
			preview_file: await writePreview(seminarId, out.preview),
			base_file: await writeVersionedPdf(seminarId, 'base', out.pdf),
			pdf_file: await writeVersionedPdf(seminarId, 'template', out.pdf),
			vector: !!out.vector,
			// Dòng chữ in sẵn (tên hội nghị, ngày...) + bản sửa của người dùng
			texts: out.texts,
			text_overrides: {},
			font_chars: fontChars,
			// Tiếp số phiên bản của mẫu cũ: màn chỉnh đang mở mẫu cũ mà lưu sẽ bị 409
			rev: old?.rev ?? 0,
		};
		if (meta.vector) {
			// Mẫu nét vẽ: tự đặt các ô sau nhãn + xoá chữ mẫu dưới ô
			applyVectorGuess(meta, { keepSlots: false });
			if (eraseRects(meta).length) await rebuildFromBase(seminarId, meta);
		}
		await commitMeta(seminarId, meta);
		return publicInfo(meta);
	});
};

// Ảnh nền màn chỉnh vị trí: tên ngẫu nhiên mỗi lần (đổi mẫu thì trình duyệt không
// dùng nhầm ảnh cũ trong cache), phục vụ qua link /uploads có chữ ký.
const writePreview = async (seminarId, jpeg) => {
	const name = `preview-${crypto.randomBytes(8).toString('hex')}.jpg`;
	await fs.mkdir(certDir(seminarId), { recursive: true });
	await writeAtomic(fileIn(seminarId, name), jpeg);
	return name;
};

const deleteTemplate = (seminarId) =>
	withTemplateLock(seminarId, () => fs.rm(certDir(seminarId), { recursive: true, force: true }));

// ─── Chỉnh vị trí các ô ─────────────────────────────────────────────────────

// Ký tự in được bằng font của dòng (font đầy đủ đặt sẵn → null = mọi ký tự); giao
// diện dùng để báo ký tự phải in bằng font thay thế
const charsetFor = (meta, t) => {
	const key = normFontName(t.font);
	if (!key || hasFullFont(key)) return null;
	return meta.font_chars?.[key] ?? '';
};

const imageUrlOf = (seminarId, meta) =>
	`/uploads/seminars/${seminarId}/certificate/${meta.preview_file}`;

const layoutOf = (seminarId, meta) => {
	const sample = fieldValues(SAMPLE_PERSON);
	return {
		// Phiên bản mẫu lúc đọc — gửi lại khi lưu để phát hiện người khác vừa lưu
		rev: meta.rev ?? 0,
		page: meta.page,
		vector: !!meta.vector,
		// Máy chủ có font có chân (Times...) để in chữ kiểu có chân
		serif_font: hasSerifFont(),
		image_url: imageUrlOf(seminarId, meta),
		fields: SLOT_KEYS.map((key) => ({
			key,
			label: SLOT_LABELS[key],
			// Chữ minh hoạ — giao diện tự ghép chữ in kèm sau (slot.suffix) như khi in
			sample: sample[key],
			auto: !!meta.auto_slots?.[key],
			slot: meta.slots[key] ? toEditable(key, meta.slots[key]) : null,
		})),
		texts: (meta.texts || []).map((t) =>
			vectorTextHints(meta, t, {
				...textEditable(t, meta.text_overrides?.[t.id]),
				charset: charsetFor(meta, t),
			}),
		),
	};
};

// Mẫu lưu trước khi có các tính năng mới: tạo bù ảnh nền / bản gốc / dòng chữ 1 lần.
// Lúc đó chưa có dòng nào bị sửa nên template.pdf hiện tại chính là bản gốc.
const backfill = async (seminarId, meta, pdf) => {
	let changed = false;
	if (!meta.preview_file) {
		meta.preview_file = await writePreview(seminarId, await renderPreview(pdf));
		changed = true;
	}
	if (!meta.texts) {
		meta.texts = await extractTexts(pdf);
		meta.text_overrides = {};
		meta.base_file = await writeVersionedPdf(seminarId, 'base', pdf);
		changed = true;
	} else if (meta.texts.length && !meta.texts.some((t) => 'outline' in t)) {
		// Dòng chữ trích trước khi lưu font / lớp viền: trích lại từ bản gốc (cùng thứ tự → cùng id)
		const fresh = await extractTexts(await fs.readFile(fileIn(seminarId, baseFileOf(meta))));
		const byId = new Map(fresh.map((t) => [t.id, t]));
		for (const t of meta.texts) {
			const f = byId.get(t.id);
			if (f && f.text === t.text) Object.assign(t, { font: f.font, outline: f.outline });
		}
		changed = true;
	}
	if (!meta.font_chars) {
		meta.font_chars = await fontCharsets(await fs.readFile(fileIn(seminarId, baseFileOf(meta))));
		changed = true;
	}
	if (!meta.auto_slots) {
		meta.auto_slots = meta.slots;
		changed = true;
	}
	if (meta.vector && meta.vector_guess !== VECTOR_GUESS_VERSION) {
		// Mẫu nét vẽ lưu trước khi tự nhận chỗ sửa: dò lại dòng (cùng cách gom → cùng id,
		// bản sửa dòng giữ nguyên). Ô người dùng đã đặt thì giữ, chưa có thì tự đặt.
		meta.texts = await extractVectorTexts(await fs.readFile(fileIn(seminarId, baseFileOf(meta))));
		const keep = Object.keys(meta.slots || {}).length > 0;
		applyVectorGuess(meta, { keepSlots: keep });
		if (!keep && rectsSig(meta) !== (meta.patch_sig ?? '[]'))
			await rebuildFromBase(seminarId, meta);
		changed = true;
	}
	return changed;
};

// Dựng lại bản in từ bản gốc, xoá các dòng chữ đang bị sửa (bản in viết dòng mới).
// Mẫu nét vẽ: dán miếng vá nền lên các vùng cần xoá. Ghi tệp MỚI và trỏ meta sang —
// có hiệu lực khi commitMeta; tệp cũ được dọn lúc đó.
const rebuildFromBase = async (seminarId, meta) => {
	const base = await fs.readFile(fileIn(seminarId, baseFileOf(meta)));
	let out;
	if (meta.vector) {
		out = await patchRegions(base, eraseRects(meta));
		meta.patch_sig = rectsSig(meta);
	} else {
		const boxes = Object.keys(meta.text_overrides || {})
			.map((id) => meta.texts.find((t) => t.id === id))
			.filter(Boolean);
		out = await removeTexts(base, boxes);
	}
	meta.preview_file = await writePreview(seminarId, out.preview);
	meta.size = out.pdf.length;
	meta.pdf_file = await writeVersionedPdf(seminarId, 'template', out.pdf);
};

// Đọc mẫu + tạo bù phần còn thiếu (mẫu cũ) — dùng trong khoá, trước khi sửa và chốt
const loadForWrite = async (seminarId) => {
	const { meta, pdf } = await loadTemplate(seminarId);
	return { meta, changed: await backfill(seminarId, meta, pdf) };
};

const getLayout = async (seminarId) => {
	await participantService.ensureSeminar(await getPool(), seminarId);
	return withTemplateLock(seminarId, async () => {
		const { meta, changed } = await loadForWrite(seminarId);
		if (changed) await commitMeta(seminarId, meta);
		return layoutOf(seminarId, meta);
	});
};

const overrideIds = (o) =>
	Object.keys(o || {})
		.sort()
		.join(',');

// Áp bản sửa vị trí ô / dòng chữ lên meta (chưa chốt) — gọi trong khoá
const applyLayout = async (seminarId, meta, { slots = undefined, texts = undefined }) => {
	if (slots) meta.slots = applyEdits(meta, slots);
	if (texts) {
		const next = applyTextEdits(meta, texts);
		const changedSet = overrideIds(next) !== overrideIds(meta.text_overrides);
		meta.text_overrides = next;
		// Chỉ dựng lại PDF khi tập dòng bị xoá thay đổi; sửa chữ/vị trí dòng đã sửa thì không cần
		if (changedSet && !meta.vector) await rebuildFromBase(seminarId, meta);
	}
	// Mẫu nét vẽ: vùng xoá đổi theo cả vị trí ô lẫn đoạn dòng đã sửa
	if (meta.vector && rectsSig(meta) !== (meta.patch_sig ?? '[]')) {
		await rebuildFromBase(seminarId, meta);
	}
};

/**
 * @param {string} seminarId
 * @param {{ slots?: Record<string, any>, texts?: Record<string, any>, rev?: number }} edits
 *   texts: TOÀN BỘ các dòng đang sửa (dòng không gửi lên = giữ chữ gốc).
 *   rev: phiên bản mẫu lúc màn chỉnh tải (getLayout) — lệch thì 409, không ghi đè.
 */
const saveLayout = async (seminarId, { slots, texts, rev } = {}) => {
	await participantService.ensureSeminar(await getPool(), seminarId);
	return withTemplateLock(seminarId, async () => {
		const { meta } = await loadForWrite(seminarId);
		if (rev != null && Number(rev) !== (meta.rev ?? 0)) {
			throw httpError(
				409,
				'Mẫu giấy vừa được người khác lưu. Hãy tải lại mẫu để xem bản mới rồi chỉnh tiếp.',
			);
		}
		await applyLayout(seminarId, meta, { slots, texts });
		await commitMeta(seminarId, meta);
		return layoutOf(seminarId, meta);
	});
};

const resetLayout = async (seminarId) => {
	await participantService.ensureSeminar(await getPool(), seminarId);
	return withTemplateLock(seminarId, async () => {
		const { meta } = await loadForWrite(seminarId);
		meta.slots = meta.auto_slots;
		if (meta.vector) {
			meta.text_overrides = {};
			if (rectsSig(meta) !== (meta.patch_sig ?? '[]')) await rebuildFromBase(seminarId, meta);
		} else if (Object.keys(meta.text_overrides || {}).length) {
			meta.text_overrides = {};
			await rebuildFromBase(seminarId, meta);
		}
		await commitMeta(seminarId, meta);
		return layoutOf(seminarId, meta);
	});
};

// ─── Thông tin hội nghị trên giấy (4 dòng hay đổi giữa các hội nghị) ──────────

const infoOf = (meta, imageUrl) => {
	if (meta.vector) return vectorInfoOf(meta, imageUrl);
	const lines = findInfoLines(meta.texts);
	return INFO_FIELDS.map(({ key, label }) => {
		const line = lines[key];
		const t = line && meta.texts.find((x) => x.id === line.id);
		if (!t) return { key, label, found: false, value: '', original: '', prefix: '' };
		const cur = meta.text_overrides?.[t.id]?.text ?? t.text;
		const strip = (s) =>
			line.prefix && s.startsWith(line.prefix) ? s.slice(line.prefix.length) : s;
		return {
			key,
			label,
			found: true,
			value: strip(cur),
			original: strip(t.text),
			prefix: line.prefix,
			charset: charsetFor(meta, t),
		};
	});
};

const getInfo = async (seminarId) => {
	await participantService.ensureSeminar(await getPool(), seminarId);
	return withTemplateLock(seminarId, async () => {
		const { meta, changed } = await loadForWrite(seminarId);
		if (changed) await commitMeta(seminarId, meta);
		return infoOf(meta, imageUrlOf(seminarId, meta));
	});
};

/**
 * Sửa nhanh các dòng thông tin — quy về bản sửa dòng chữ (saveLayout) để dùng chung
 * cơ chế xoá dòng gốc + in dòng mới. Giá trị trùng chữ gốc = bỏ bản sửa.
 * @param {string} seminarId
 * @param {Record<string, string>} values  { content?, organizer?, time?, sign_date? }
 */
const saveInfo = async (seminarId, values) => {
	await participantService.ensureSeminar(await getPool(), seminarId);
	// Đọc + sửa + ghi trong CÙNG 1 khoá: bản sửa dựa trên đúng phiên bản đang lưu, không
	// đưa phần người khác vừa sửa về giá trị cũ
	return withTemplateLock(seminarId, async () => {
		const { meta } = await loadForWrite(seminarId);
		await applyLayout(seminarId, meta, { texts: infoEdits(meta, values) });
		await commitMeta(seminarId, meta);
		return infoOf(meta, imageUrlOf(seminarId, meta));
	});
};

// Bản sửa dòng chữ (toàn bộ, như saveLayout nhận) sau khi đổi các dòng thông tin
const infoEdits = (meta, values) => {
	const lines = findInfoLines(meta.texts);
	// Giữ nguyên các dòng đang sửa khác (từ màn chỉnh mẫu)
	const edits = Object.fromEntries(
		Object.entries(meta.text_overrides || {}).map(([id, o]) => [id, { ...o }]),
	);
	if (meta.vector) {
		vectorInfoEdits(meta, values, edits);
		return edits;
	}
	for (const [key, raw] of Object.entries(values || {})) {
		const line = lines[key];
		if (!line) throw httpError(400, `Không tìm thấy dòng "${key}" trên mẫu.`);
		const t = meta.texts.find((x) => x.id === line.id);
		const text = `${line.prefix}${String(raw ?? '')
			.replace(/\s+/g, ' ')
			.trim()}`.trim();
		if (text === t.text) {
			delete edits[t.id];
			continue;
		}
		const g = textEditable(t, meta.text_overrides?.[t.id]);
		edits[t.id] = { text, x0: g.x0, x1: g.x1, baseline: g.baseline, size: g.size, align: g.align };
	}
	return edits;
};

// Cấu hình + PDF của CÙNG 1 phiên bản: đọc template.json trước rồi PDF nó trỏ tới. PDF đã
// bị dọn (lượt lưu mới vừa chốt) thì đọc lại từ đầu.
const loadTemplate = async (seminarId) => {
	for (let attempt = 0; ; attempt++) {
		const meta = await readMeta(seminarId);
		if (!meta) {
			throw httpError(400, 'Hội nghị chưa có mẫu giấy chứng nhận. Hãy tải mẫu PDF lên trước.');
		}
		try {
			return { meta, pdf: await fs.readFile(fileIn(seminarId, pdfFileOf(meta))) };
		} catch (err) {
			if (err.code !== 'ENOENT' || attempt >= 2) throw err;
		}
	}
};

// ─── Chuẩn hoá dữ liệu 1 người ──────────────────────────────────────────────
const pad2 = (n) => String(n).padStart(2, '0');
// date cột DB (pg trả Date 00:00 UTC) / 'YYYY-MM-DD' từ Excel → dd/mm/yyyy
const fmtDob = (dob, dobText) => {
	if (dob) {
		const d = dob instanceof Date ? dob : new Date(`${String(dob).slice(0, 10)}T00:00:00Z`);
		if (!Number.isNaN(d.getTime()))
			return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
	}
	return dobText ? String(dobText).trim() : '';
};

// "Ông/Bà": theo cột danh xưng, thiếu thì suy từ giới tính
const prefixOf = (titlePrefix, gender) =>
	titlePrefix || (gender === 'male' ? 'Ông' : gender === 'female' ? 'Bà' : '');

// SQĐ "261" → "0261" (sổ CME đánh 4 chữ số)
const fmtSo = (v) => {
	const s = String(v ?? '').trim();
	return /^\d{1,3}$/.test(s) ? s.padStart(4, '0') : s;
};

/** @typedef {{ so: string, title_prefix: string, full_name: string, dob: string, organization: string, role: string, credits: number|null }} CertPerson */

/**
 * Người tham dự đã có số CME (lọc theo ids nếu có), theo thứ tự số.
 * @returns {Promise<CertPerson[]>}
 */
const peopleFromParticipants = async (seminarId, ids) => {
	const pool = await getPool();
	const seminar = await participantService.ensureSeminar(pool, seminarId);
	const only = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
	const rows = (await participantService.listBySeminar(seminarId))
		.filter((p) => p.cme_certificate_no && (!only || only.has(p.id)))
		.sort((a, b) => a.cme_year - b.cme_year || a.cme_seq - b.cme_seq);
	return rows.map((p) => ({
		so: p.cme_certificate_no,
		title_prefix: prefixOf(p.title_prefix, p.gender),
		full_name: p.full_name,
		dob: fmtDob(p.dob, p.dob_text),
		organization: p.organization || p.user_department_name || p.department_raw || '',
		role: ROLE_LABELS[p.participation_type] || '',
		credits: p.cme_credits != null ? Number(p.cme_credits) : (seminar.cme_default_credits ?? null),
	}));
};

/**
 * Từ file Excel "Danh sách cấp CME". Cột "Sửa đổi"/"Ghi chú" dạng "Tên: X" (cách
 * phòng đào tạo ghi đính chính họ tên) → in tên X.
 * @returns {Promise<CertPerson[]>}
 */
const peopleFromExcel = async (seminarId, buffer) => {
	const seminar = await participantService.ensureSeminar(await getPool(), seminarId);
	const { rows } = await importService.parseWorkbook(buffer);
	const people = rows.map((r) => {
		const fix = String(r.notes || '').match(/^\s*(?:họ\s*)?tên\s*[:：]\s*(.+)$/i);
		return {
			so: fmtSo(r.sqd_raw),
			title_prefix: prefixOf(r.title_prefix, r.gender),
			full_name: fix ? fix[1].replace(/\s+/g, ' ').trim() : r.full_name,
			dob: fmtDob(r.dob, r.dob_text),
			organization: String(r.organization || r.department_raw || '')
				.replace(/\s+/g, ' ')
				.trim(),
			role: ROLE_LABELS[r.participation_type] || '',
			credits: r.cme_credits ?? seminar.cme_default_credits ?? null,
		};
	});
	assertUniqueSo(people, rows);
	return Object.assign(people, {
		unregistered: await unregisteredNumbers(seminarId, people),
	});
};

/**
 * Số giấy trong file Excel không khớp số CME đã cấp (còn hiệu lực) của hội nghị — giấy vẫn
 * xuất (phòng đào tạo có thể in bù cho sổ cũ) nhưng phải để lại dấu vết đối soát (H045).
 * @param {string} seminarId
 * @param {CertPerson[]} people
 * @returns {Promise<string[]>}
 */
const unregisteredNumbers = async (seminarId, people) => {
	const r = await (
		await getPool()
	)
		.request()
		.input('sid', sql.VarChar(20), seminarId)
		.query(
			`SELECT cme_certificate_no FROM seminar_participants
       WHERE seminar_id = @sid AND cme_seq IS NOT NULL`,
		);
	const issued = new Set(r.recordset.map((x) => soKey(x.cme_certificate_no)));
	const out = people.map((p) => p.so || '').filter((so) => !issued.has(soKey(so)));
	if (out.length) {
		logger.warn(
			`[seminar-cert] ${seminarId}: xuất giấy từ Excel với ${out.length} số không có trong sổ CME của hội nghị: ${out
				.slice(0, 50)
				.map((so) => so || '(trống)')
				.join(', ')}${out.length > 50 ? ', …' : ''}`,
		);
	}
	return out;
};

// Khoá so trùng số giấy: "261" / "0261" / "00261" là một số
const soKey = (so) => {
	const s = String(so || '')
		.replace(/\s+/g, '')
		.toUpperCase();
	return /^\d+$/.test(s) ? String(Number(s)) : s;
};

/**
 * Hai dòng mang cùng số giấy ⇒ dừng, không xuất (2 người không được có giấy cùng số).
 * @param {CertPerson[]} people
 * @param {{ row?: number }[]} rows  dòng Excel tương ứng (cùng thứ tự)
 */
const assertUniqueSo = (people, rows) => {
	const byKey = new Map();
	people.forEach((p, i) => {
		const key = soKey(p.so);
		if (key) byKey.set(key, [...(byKey.get(key) ?? []), i]);
	});
	const dups = [...byKey.values()].filter((idx) => idx.length > 1);
	if (!dups.length) return;
	const desc = dups
		.slice(0, 5)
		.map(
			(idx) =>
				`số ${people[idx[0]].so}: ${idx
					.map((i) => `dòng ${rows[i]?.row ?? i + 1} (${people[i].full_name})`)
					.join(', ')}`,
		)
		.join('; ');
	throw httpError(
		400,
		`File có ${dups.length} số giấy bị trùng — ${desc}${dups.length > 5 ? '; …' : ''}. Sửa file rồi xuất lại.`,
	);
};

// Tên file trong ZIP: "0261 - Ngô Vi Tiến.pdf" (bỏ ký tự cấm trên Windows)
const fileNameOf = (p, i, used) => {
	const clean = (s) =>
		[...String(s || '')]
			.map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? ' ' : c))
			.join('')
			.replace(/\s+/g, ' ')
			.trim();
	let base = [clean(p.so) || String(i + 1).padStart(3, '0'), clean(p.full_name)]
		.filter(Boolean)
		.join(' - ');
	base = base.slice(0, 120);
	let name = `${base}.pdf`;
	for (let k = 2; used.has(norm(name)); k++) name = `${base} (${k}).pdf`;
	used.add(norm(name));
	return name;
};

/**
 * Bộ ký số giấy chứng nhận bằng chứng thư bệnh viện, hoặc null khi không yêu cầu ký.
 * `wanted`: true (JSON) / "true" / "1" (form multipart). Cần quyền signing:sign.
 * Lấy tài khoản ký trước khi dựng giấy nào — thiếu cấu hình thì báo lỗi JSON ngay.
 * @param {string} seminarId
 * @param {any} user  req.user
 * @param {unknown} wanted
 */
const signerFor = async (seminarId, user, wanted) => {
	if (!(wanted === true || wanted === 'true' || wanted === '1')) return null;
	if (!hasPermission(user, 'signing', 'sign')) {
		throw httpError(403, 'Cần quyền "Ký bằng chứng thư bệnh viện" để xuất giấy có chữ ký số.');
	}
	const meta = { docType: 'seminar_certificate', docRef: seminarId, actorId: user.id };
	const sign = await signingService.certificateSigner(meta);
	// streamZip ghi hash mẫu vào signing_logs trước khi ký giấy đầu tiên (H071)
	return Object.assign((pdf, ref) => sign(pdf, ref), { meta });
};

/**
 * Nhật ký ký số: 1 dòng "certificate/template" cho mỗi lượt xuất có ký — input_sha256 là
 * hash tệp PDF mẫu đang dùng, để đối chiếu nội dung được ký bằng chứng thư bệnh viện với
 * mẫu ban tổ chức tải lên. Ghi lỗi không chặn việc ký (như callLogged).
 * @param {{ docType: string, docRef: string, actorId: string }} meta
 * @param {Buffer} pdf
 * @param {string[]} [unregistered]
 */
const logTemplateUse = (meta, pdf, unregistered = []) =>
	signingRepo
		.insertLog({
			accountId: null,
			actorId: meta.actorId,
			docType: meta.docType,
			docRef: meta.docRef,
			endpoint: 'certificate/template',
			inputSha256: crypto.createHash('sha256').update(pdf).digest('hex'),
			outputSha256: null,
			certSerial: null,
			status: 'ok',
			errorCode: null,
			errorMessage: unregistered.length
				? `Số giấy không có trong sổ CME: ${unregistered.map((so) => so || '(trống)').join(', ')}`
				: null,
			durationMs: 0,
		})
		.catch((err) =>
			logger.error(`[seminar-cert] không ghi được hash mẫu vào signing_logs: ${err.message}`),
		);

// Số giấy gửi ký số cùng lúc (mỗi giấy 1 request tới VIN-HSM)
const SIGN_BATCH = 4;

/**
 * Ghi ZIP các giấy chứng nhận ra `res`. Sinh (và ký, nếu có `signer`) file đầu tiên
 * TRƯỚC khi gửi header để lỗi mẫu / dữ liệu / ký số còn trả được JSON; sau đó lỗi chỉ
 * có thể cắt kết nối.
 * @param {import('express').Response} res
 * @param {string} seminarId
 * @param {CertPerson[]} people
 * @param {string} zipName
 * @param {{ signer?: ((pdf: Buffer, ref?: string) => Promise<Buffer>) | null }} [opts]  ký số từng giấy
 *   (signingService.certificateSigner)
 */
const streamZip = async (res, seminarId, people, zipName, { signer = null } = {}) => {
	if (!people.length) throw httpError(400, 'Không có người nào để xuất giấy chứng nhận.');
	const { meta, pdf } = await loadTemplate(seminarId);
	const render = await createRenderer(pdf, meta);
	const unregistered = /** @type {any} */ (people).unregistered ?? [];
	// @ts-ignore — signerFor gắn meta vào hàm ký
	if (signer?.meta) await logTemplateUse(signer.meta, pdf, unregistered);
	/** @type {(pdf: Buffer, ref?: string) => Promise<Buffer>} */
	const finish = signer ?? (async (b) => b);
	// Nhật ký ký số ghi "<mã hội nghị>:<số giấy>"
	const refOf = (/** @type {CertPerson} */ p) => `${seminarId}:${p.so || p.full_name}`.slice(0, 60);
	const used = new Set();
	const first = await finish(Buffer.from(await render(fieldValues(people[0]))), refOf(people[0]));

	res.setHeader('Content-Type', 'application/zip');
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`,
	);
	res.setHeader('X-Certificate-Count', String(people.length));
	if (signer) res.setHeader('X-Certificate-Signed', '1');
	if (unregistered.length) res.setHeader('X-Certificate-Unregistered', String(unregistered.length));
	const zip = new ZipStoreWriter(res);
	try {
		await zip.add(fileNameOf(people[0], 0, used), first);
		const step = signer ? SIGN_BATCH : 1;
		for (let i = 1; i < people.length; i += step) {
			const batch = people.slice(i, i + step);
			// Dựng PDF tuần tự (tốn CPU), ký song song (chờ mạng), ghi ZIP đúng thứ tự
			const pdfs = [];
			for (const p of batch) pdfs.push(Buffer.from(await render(fieldValues(p))));
			const done = await Promise.all(pdfs.map((b, k) => finish(b, refOf(batch[k]))));
			for (const [k, file] of done.entries()) {
				await zip.add(fileNameOf(batch[k], i + k, used), file);
			}
		}
		await zip.finish();
	} catch (err) {
		res.destroy(err);
	}
};

// Bản xem thử với dữ liệu mẫu — kiểm tra vị trí chữ trước khi xuất hàng loạt
const previewPdf = async (seminarId) => {
	const { meta, pdf } = await loadTemplate(seminarId);
	const render = await createRenderer(pdf, meta);
	return render(fieldValues(SAMPLE_PERSON));
};

module.exports = {
	signerFor,
	getTemplate,
	saveTemplate,
	deleteTemplate,
	previewPdf,
	getLayout,
	saveLayout,
	resetLayout,
	getInfo,
	saveInfo,
	peopleFromParticipants,
	peopleFromExcel,
	streamZip,
	_test: { fmtDob, fileNameOf, eraseRects, assertUniqueSo, unregisteredNumbers },
};
