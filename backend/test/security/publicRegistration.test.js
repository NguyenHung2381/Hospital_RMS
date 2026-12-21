// Hồi quy đợt rà soát bảo mật run-4 cho luồng đăng ký khóa học công khai (ẩn danh), chạy trên CSDL giả:
//   M-03 giấy tờ tải lên qua cổng công khai luôn 'pending' (không nhận mặc định 'approved' của bảng),
//        đúng doc_type theo loại (CCCD / bằng / chứng chỉ hành nghề / quyết định cử đi học);
//        nhân viên tải lên (addDocument không truyền status) vẫn 'approved'.
//   L-06 chỉ gắn vào hồ sơ đã có khi CCCD + ngày sinh + họ tên (chuẩn hóa) đều khớp và hồ sơ có ngày sinh;
//        mọi nhánh trả CÙNG hình dạng phản hồi { submitted, registration_code, download_token } —
//        không lộ CCCD có tồn tại hay không.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const OWNER = {
	id: 'HV1',
	national_id: '040200001234',
	full_name: 'Nguyễn Văn An',
	dob: new Date('2000-05-15T00:00:00Z'),
};
// Hồ sơ cũ thiếu ngày sinh — không đối chiếu được chủ hồ sơ
const NO_DOB = { id: 'HV2', national_id: '040200009999', full_name: 'Trần Thị Bích', dob: null };

const log = install(async (text, inputs) => {
	if (/SELECT \* FROM trainees WHERE national_id/.test(text))
		return [OWNER, NO_DOB].filter((t) => t.national_id === inputs.national_id);
	return [];
});

// Mọi thứ ngoài DB giả: lưu file, di chuyển file upload, tạo học viên, ghi danh, trường tùy chỉnh
const uploadPaths = require('../../src/utils/uploadPaths');
uploadPaths.moveUploadedFiles = async (files) => files;
require('../../src/modules/training/trainingFileService').saveUploadedFile = async () => ({
	id: 'F1',
});
const traineeService = require('../../src/modules/training/trainees/traineeService');
const courseEnrollmentService = require('../../src/modules/training/courses/courseEnrollmentService');
const courseService = require('../../src/modules/training/courses/courseService');
require('../../src/modules/forms/formCustomValueService').save = async () => {};

const created = [];
const enrolled = [];
let enrollError = null;
courseService.getById = async () => ({
	id: 'KH1',
	status: 'draft',
	is_public_registration: true,
	enrollment_open: true,
});
traineeService.create = async (data, actorId) => {
	const t = { id: `HV-NEW${created.length + 1}` };
	created.push({ ...data, id: t.id, actorId });
	return t;
};
courseEnrollmentService.assertCanRegisterNew = async () => {};
courseEnrollmentService.registerTrainee = async (courseId, traineeId) => {
	// 409 phụ thuộc hồ sơ chỉ xảy ra với hồ sơ ĐÃ CÓ (đang học chương trình khác, đã ghi danh...)
	if (enrollError && ['HV1', 'HV2'].includes(traineeId)) throw enrollError;
	enrolled.push(traineeId);
	return { id: 'DK1' };
};

const portal = require('../../src/modules/public/publicPortalService');
const controller = require('../../src/modules/public/publicPortalController');
const { httpError } = require('../../src/utils/httpError');

const fakeFile = (name, mimetype = 'application/pdf') => ({
	originalname: name,
	filename: `x-${name}`,
	size: 1,
	mimetype,
});
// Ngoại viện: đủ 4 giấy tờ bắt buộc (registrationFileKinds.js), mỗi loại 1 file
const FILE = {
	national_id: fakeFile('cccd.pdf'),
	degree: fakeFile('bang.jpg', 'image/jpeg'),
	license: fakeFile('cchn.png', 'image/png'),
	decision: fakeFile('quyet-dinh.pdf'),
};
const DOC_TYPES = ['national_id', 'degree', 'license', 'decision'];
const reset = () => {
	created.length = 0;
	enrolled.length = 0;
	enrollError = null;
	log.length = 0;
};
const docInserts = () => log.filter((q) => /INSERT INTO trainee_documents/i.test(q.text));
const regInserts = () => log.filter((q) => /INSERT INTO course_registrations/i.test(q.text));
const crfInserts = () => log.filter((q) => /INSERT INTO course_registration_files/i.test(q.text));
const base = (over) => ({ source: 'external', course_id: 'KH1', ...over });
// Hình dạng phản hồi chung của mọi nhánh: đúng 4 khóa (files_failed rỗng khi đủ giấy tờ), không enrollment_id / mã học viên / lỗi 409
const assertAck = (r, name) => {
	assert.deepEqual(
		Object.keys(r).sort(),
		['download_token', 'files_failed', 'registration_code', 'submitted', 'zalo_group_url'],
		name,
	);
	assert.equal(r.submitted, true, name);
	assert.match(r.registration_code, /^DK[A-HJ-NP-Z2-9]{10}$/, name);
	assert.equal(typeof r.download_token, 'string', name);
};

// ─── M-03 ────────────────────────────────────────────────────────────────────
test('M-03: giấy tờ đính kèm khi đăng ký công khai luôn là pending (chủ hồ sơ khớp đủ 3 yếu tố)', async () => {
	reset();
	await portal.register(
		base({
			full_name: 'nguyen van an',
			national_id: OWNER.national_id,
			dob: '2000-05-15',
		}),
		FILE,
		null,
	);
	const docs = docInserts();
	assert.equal(docs.length, 4, '4 giấy tờ → 4 dòng trainee_documents');
	for (const d of docs) {
		assert.equal(d.inputs.status, 'pending');
		assert.equal(d.inputs.trainee_id, 'HV1');
		assert.match(
			d.text,
			/status/,
			'INSERT phải ghi status tường minh, không dựa vào mặc định của bảng',
		);
	}
	assert.deepEqual(
		docs.map((d) => d.inputs.doc_type),
		DOC_TYPES,
		'mỗi giấy tờ đúng doc_type của loại',
	);
	assert.deepEqual(
		crfInserts().map((q) => [
			q.inputs.kind,
			q.inputs.doc_id === docs[DOC_TYPES.indexOf(q.inputs.kind)].inputs.new_id,
		]),
		DOC_TYPES.map((k) => [k, true]),
		'course_registration_files trỏ đúng dòng giấy tờ',
	);
});

test('M-03: CCCD chưa có hồ sơ → hồ sơ mới, giấy tờ vẫn pending', async () => {
	reset();
	await portal.register(
		base({ full_name: 'Người Mới', national_id: '000000000555', dob: '1990-01-01' }),
		FILE,
		['national_id'],
	);
	const docs = docInserts();
	assert.equal(docs.length, 4);
	for (const d of docs) {
		assert.equal(d.inputs.status, 'pending');
		assert.equal(d.inputs.trainee_id, 'HV-NEW1');
	}
});

test('M-03: nhân viên đã đăng nhập tải giấy tờ (addDocument mặc định) vẫn approved; status lạ bị từ chối', async () => {
	reset();
	await traineeService.addDocument('HV1', { originalname: 'a.pdf' }, 'U1');
	assert.equal(docInserts()[0].inputs.status, 'approved');
	assert.equal(docInserts()[0].inputs.doc_type, 'profile');
	await assert.rejects(
		traineeService.addDocument('HV1', { originalname: 'a.pdf' }, null, {
			status: "approved'; --",
		}),
	);
});

test('addDocument: docType lạ bị từ chối; profile chỉ nhận PDF; 4 loại giấy tờ đăng ký nhận cả JPG / PNG', async () => {
	reset();
	await assert.rejects(
		traineeService.addDocument('HV1', fakeFile('a.pdf'), 'U1', { docType: 'passport' }),
		/Loại giấy tờ không hợp lệ: passport/,
	);
	// profile (mặc định) vẫn chỉ nhận PDF
	await assert.rejects(traineeService.addDocument('HV1', { originalname: 'cccd.jpg' }, 'U1'), {
		statusCode: 400,
	});
	await assert.rejects(
		traineeService.addDocument('HV1', fakeFile('cccd.jpg'), 'U1', { docType: 'profile' }),
		{ statusCode: 400 },
	);
	assert.equal(docInserts().length, 0, 'file sai không được ghi');
	// 4 loại giấy tờ: JPG / PNG được nhận; trả cả id dòng giấy tờ lẫn id file
	const out = await traineeService.addDocument('HV1', fakeFile('cccd.jpg', 'image/jpeg'), null, {
		status: 'pending',
		docType: 'national_id',
	});
	assert.match(out.id, /^HS/);
	assert.equal(out.file_id, 'F1');
	await traineeService.addDocument('HV1', fakeFile('bang.png', 'image/png'), null, {
		status: 'pending',
		docType: 'degree',
	});
	assert.deepEqual(
		docInserts().map((d) => d.inputs.doc_type),
		['national_id', 'degree'],
	);
	await assert.rejects(
		traineeService.addDocument('HV1', fakeFile('cccd.docx'), null, {
			status: 'pending',
			docType: 'national_id',
		}),
		{ statusCode: 400 },
	);
});

test('Đuôi ngoài PDF / JPG / PNG, thiếu hoặc thừa loại hồ sơ bị từ chối trước khi tạo hồ sơ học viên', async () => {
	reset();
	const form = base({ full_name: 'Người Mới', national_id: '000000000777', dob: '1990-01-01' });
	await assert.rejects(portal.register(form, { ...FILE, degree: fakeFile('bang.docx') }, null), {
		statusCode: 400,
		message: 'Hồ sơ chỉ nhận file PDF, JPG hoặc PNG.',
	});
	// CCHN không bắt buộc (2026-12) — thiếu bằng tốt nghiệp mới bị chặn
	const { degree: _d, ...missing } = FILE;
	await assert.rejects(portal.register(form, missing, null), {
		statusCode: 400,
		message: 'Vui lòng đính kèm đủ hồ sơ bắt buộc: Bằng tốt nghiệp.',
	});
	await assert.rejects(portal.register(form, { ...FILE, dossier: fakeFile('x.pdf') }, null), {
		statusCode: 400,
	});
	assert.equal(created.length, 0, 'không được tạo hồ sơ khi file sai');
	assert.equal(docInserts().length, 0);
	assert.equal(regInserts().length, 0);
});

// ─── L-06 ────────────────────────────────────────────────────────────────────
const CASES = {
	'khớp đủ CCCD + ngày sinh + họ tên': {
		full_name: 'Nguyễn  Văn An',
		national_id: OWNER.national_id,
		dob: '2000-05-15',
	},
	'CCCD đã có nhưng sai ngày sinh': {
		full_name: 'Nguyễn Văn An',
		national_id: OWNER.national_id,
		dob: '1999-01-01',
	},
	'đúng ngày sinh nhưng họ tên khác': {
		full_name: 'Hoàn Toàn Khác',
		national_id: OWNER.national_id,
		dob: '2000-05-15',
	},
	'hồ sơ cũ thiếu ngày sinh': {
		full_name: 'Trần Thị Bích',
		national_id: NO_DOB.national_id,
		dob: '1990-01-01',
	},
	'CCCD chưa có hồ sơ': { full_name: 'Người Lạ', national_id: '000000000777', dob: '1995-03-03' },
	'không khai CCCD': { full_name: 'Không CCCD' },
};

test('L-06: mọi nhánh trả cùng hình dạng phản hồi (không enrollment_id / documents_skipped / 409) và đều có bản khai', async () => {
	for (const [name, input] of Object.entries(CASES)) {
		reset();
		const r = await portal.register(base(input), FILE, ['national_id']);
		assertAck(r, name);
		assert.equal(regInserts().length, 1, `${name}: phải tạo bản khai`);
		assert.equal(regInserts()[0].inputs.code, r.registration_code, name);
	}
	// ghi danh bị từ chối vì lý do phụ thuộc hồ sơ (đang học chương trình khác, lớp đầy, đã ghi danh...)
	reset();
	enrollError = httpError(409, 'Học viên đang theo học chương trình "X" (Khóa Y)');
	const r = await portal.register(base(CASES['khớp đủ CCCD + ngày sinh + họ tên']), FILE, null);
	assertAck(r, '409');
	assert.equal(regInserts().length, 1);
});

test('L-06: chỉ gắn vào hồ sơ đã có khi khớp đủ CCCD + ngày sinh + họ tên (bỏ dấu/hoa thường/khoảng trắng)', async () => {
	reset();
	await portal.register(
		base({ full_name: '  NGUYEN  van An ', national_id: OWNER.national_id, dob: '2000-05-15' }),
		FILE,
		null,
	);
	assert.deepEqual(enrolled, ['HV1']);
	assert.equal(created.length, 0);
	assert.equal(docInserts().length, 4);
	for (const d of docInserts()) assert.equal(d.inputs.trainee_id, 'HV1');
});

test('L-06: sai ngày sinh / sai họ tên / hồ sơ cũ thiếu ngày sinh ⇒ không đụng hồ sơ đã có, không đính giấy tờ vào đó', async () => {
	for (const name of [
		'CCCD đã có nhưng sai ngày sinh',
		'đúng ngày sinh nhưng họ tên khác',
		'hồ sơ cũ thiếu ngày sinh',
	]) {
		reset();
		await portal.register(base(CASES[name]), FILE, ['national_id']);
		assert.ok(
			!enrolled.includes('HV1') && !enrolled.includes('HV2'),
			`${name}: ghi danh vào hồ sơ có sẵn`,
		);
		assert.equal(created.length, 1, name);
		assert.equal(created[0].national_id, null, `${name}: không chiếm CCCD của hồ sơ có sẵn`);
		assert.match(created[0].notes, /chưa xác minh/);
		assert.deepEqual(enrolled, [created[0].id], name);
		assert.equal(docInserts().length, 4, `${name}: đủ 4 giấy tờ`);
		for (const d of docInserts())
			assert.equal(d.inputs.trainee_id, created[0].id, `${name}: giấy tờ phải gắn vào hồ sơ mới`);
	}
});

test('L-06: ghi danh hồ sơ khớp bị 409 ⇒ không lộ lỗi, chuyển thành đăng ký chưa xác minh', async () => {
	reset();
	enrollError = httpError(409, 'Học viên đang theo học chương trình "X" (Khóa Y)');
	const r = await portal.register(base(CASES['khớp đủ CCCD + ngày sinh + họ tên']), FILE, null);
	assertAck(r, '409');
	assert.ok(!enrolled.includes('HV1'), 'không ghi danh vào hồ sơ có sẵn');
	assert.equal(created.length, 1, 'lưu thành đăng ký chưa xác minh cho phòng Đào tạo');
	assert.equal(created[0].national_id, null);
	// File chỉ được gắn sau cùng — nhánh 409 chuyển sang hồ sơ mới nên file vào hồ sơ mới, 4 dòng duy nhất
	assert.equal(docInserts().length, 4);
	for (const d of docInserts()) assert.equal(d.inputs.trainee_id, created[0].id);
	assert.equal(crfInserts().length, 4);
});

test('L-06: lỗi không phụ thuộc hồ sơ (khóa đóng đăng ký) vẫn báo như cũ', async () => {
	reset();
	courseService.getById = async () => null;
	await assert.rejects(
		portal.register(base(CASES['khớp đủ CCCD + ngày sinh + họ tên'])),
		(e) => e.statusCode === 404,
	);
	courseService.getById = async () => ({
		id: 'KH1',
		status: 'draft',
		is_public_registration: true,
		enrollment_open: true,
	});
});

test('L-06: honeypot trả cùng hình dạng + thông điệp với đăng ký thật, không ghi gì', async () => {
	const call = async (body) => {
		let out;
		const res = {
			status(c) {
				out = { status: c };
				return res;
			},
			json(b) {
				out.body = b;
				return res;
			},
		};
		const req = { body, files: undefined, ip: '127.0.0.1' };
		await new Promise((resolve, reject) => {
			controller.register(req, res, reject);
			const t = setInterval(() => out?.body && (clearInterval(t), resolve()), 5);
		});
		return out;
	};
	reset();
	const bot = await call({ website: 'http://spam', ...base(CASES['CCCD chưa có hồ sơ']) });
	assert.equal(bot.status, 201);
	assertAck(bot.body.data, 'honeypot');
	assert.equal(bot.body.message, 'Đã nhận đăng ký khóa học, vui lòng chờ duyệt.');
	assert.equal(log.length, 0, 'honeypot không được chạm CSDL');
	assert.equal(created.length + enrolled.length, 0);
});
