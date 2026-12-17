// Thư từ chối theo văn phong Trung tâm: đơn đăng ký khóa không được duyệt / bị hủy duyệt
// (courseEnrollmentService.decideEnrollment) và giấy tờ bị từ chối cần nộp lại
// (traineeRecordService.reviewDocument). Không in mã đăng ký trong thư / tiêu đề (bỏ 2026-12).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

const enrollments = new Map();
const docs = new Map();
const reset = () => {
	enrollments.clear();
	enrollments.set('E1', {
		id: 'E1',
		course_id: 'KH1',
		trainee_id: 'T1',
		program_id: null,
		status: 'pending',
	});
	docs.clear();
	docs.set('D1', { status: 'pending' });
	docs.set('D2', { status: 'pending' });
};

install(async (text, inputs) => {
	if (/SELECT \* FROM course_enrollments WHERE id = @id/.test(text))
		return [{ ...enrollments.get(inputs.id) }];
	if (/UPDATE course_enrollments/.test(text)) {
		enrollments.get(inputs.id).status = inputs.status;
		return [];
	}
	if (/SELECT full_name, email FROM trainees/.test(text))
		return [{ full_name: 'Nguyễn Văn A', email: 'a@vn.vn' }];
	if (/LEFT JOIN training_programs tp ON tp.id = e.program_id\s+WHERE e.id = @id/.test(text))
		return [{ program_name: 'Hồi sức cấp cứu' }];
	if (/UPDATE trainee_documents SET status = @status/.test(text)) {
		const d = docs.get(inputs.id);
		if (!d || d.status !== 'pending') return [];
		d.status = inputs.status;
		return [{}];
	}
	if (/FROM trainee_documents d\s+JOIN trainees t/.test(text)) {
		// D1: giấy tờ của đơn đăng ký công khai; D2: nộp ở cổng học viên
		return inputs.id === 'D1'
			? [
					{
						full_name: 'Nguyễn Văn A',
						user_id: null,
						// Hồ sơ chưa có email, đơn mới không còn email xác minh ⇒ gửi tới email khai trên đơn
						trainee_email: null,
						verified_email: null,
						snapshot: JSON.stringify({ full_name: 'Nguyễn Văn A', email: 'a@vn.vn' }),
						doc_type_name: 'CCCD / CMND',
						kind: 'national_id',
						course_name: 'Khóa cấp cứu',
						registration_code: 'DKABC123',
					},
				]
			: [
					{
						full_name: 'Trần B',
						user_id: 'U9',
						trainee_email: 'b@vn.vn',
						verified_email: 'cu@vn.vn',
						snapshot: null,
						doc_type_name: 'Hồ sơ PDF',
						kind: null,
						course_name: null,
						registration_code: null,
					},
				];
	}
	return [];
});
db.withTransaction = async (fn) => fn(new db.sql.Transaction());

require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/training/courses/courseService').getById = async () => ({
	id: 'KH1',
	name: 'Khóa cấp cứu',
	status: 'draft',
});
require('../../src/modules/training/courses/programClassService').appliesTo = () => false;
require('../../src/modules/training/courses/enrollmentEventService').record = async () => {};
require('../../src/modules/training/trainingCenter').contactOf = async () => 'Cô Mai – 0944';

const mailService = require('../../src/modules/notifications/mailService');
const sent = [];
mailService.send = async (m) => {
	sent.push(m);
};
const mailQueue = require('../../src/modules/notifications/mailQueue');
const letters = require('../../src/modules/notifications/rejectionLetters');
const { decideEnrollment } = require('../../src/modules/training/courses/courseEnrollmentService');
const { reviewDocument } = require('../../src/modules/training/trainees/traineeRecordService');

test.beforeEach(() => {
	reset();
	sent.length = 0;
});

test('từ chối đơn: thư theo mẫu Trung tâm có lý do, chương trình, liên hệ; không mã đăng ký', async () => {
	await decideEnrollment('E1', 'rejected', 'U1', 'Chưa đủ 12 tháng\nkinh nghiệm');
	await mailQueue.drain();
	assert.equal(sent.length, 1);
	const [m] = sent;
	assert.equal(m.to, 'a@vn.vn');
	assert.equal(m.event, 'COURSE_ENROLLMENT');
	assert.equal(
		m.subject,
		'[TRUNG TÂM ĐÀO TẠO & CĐT - BVHNĐK NGHỆ AN] THÔNG BÁO KẾT QUẢ XÉT DUYỆT ĐƠN ĐĂNG KÝ',
	);
	assert.match(m.html, /Kính gửi Anh\/Chị Nguyễn Văn A/);
	assert.match(m.html, /chưa được duyệt/);
	assert.match(m.html, /Chưa đủ 12 tháng\nkinh nghiệm/);
	assert.match(m.html, /Hồi sức cấp cứu/);
	assert.doesNotMatch(m.html, /DKABC123|Mã đăng ký/);
	assert.match(m.html, /Cô Mai – 0944/);
	assert.ok(m.attachments?.some((a) => a.cid === 'rms-logo'));
});

test('hủy duyệt (đã duyệt ⇒ từ chối): thư ghi rõ là hủy kết quả', async () => {
	enrollments.get('E1').status = 'approved';
	await decideEnrollment('E1', 'rejected', 'U1', null);
	await mailQueue.drain();
	assert.match(sent[0].subject, /HỦY KẾT QUẢ DUYỆT/);
	assert.match(sent[0].html, /không còn trong danh sách học viên/);
	// Không ghi chú ⇒ câu mời liên hệ, không để trống
	assert.ok(sent[0].html.includes(letters.NO_REASON));
});

test('giấy tờ đơn đăng ký bị từ chối: thư nộp lại, trỏ trang Theo dõi đơn đăng ký', async () => {
	await reviewDocument('D1', 'rejected', 'Ảnh mờ, không đọc được số', 'U1');
	await mailQueue.drain();
	assert.equal(sent.length, 1);
	const [m] = sent;
	assert.equal(m.to, 'a@vn.vn');
	assert.equal(m.subject, '[TRUNG TÂM ĐÀO TẠO & CĐT - BVHNĐK NGHỆ AN] YÊU CẦU NỘP LẠI GIẤY TỜ');
	assert.doesNotMatch(m.html, /DKABC123|Mã đăng ký/);
	assert.match(m.html, /nhập số CCCD đã khai khi đăng ký/);
	assert.match(m.html, /CCCD/);
	assert.match(m.html, /Khóa cấp cứu/);
	assert.match(m.html, /Ảnh mờ, không đọc được số/);
	assert.match(m.html, /\/tra-cuu-don-dang-ky/);
	assert.match(m.html, /Đơn đăng ký của Anh\/Chị vẫn được giữ/);
});

test('giấy tờ nộp ở cổng học viên bị từ chối: trỏ Hồ sơ cá nhân, không có mã đăng ký', async () => {
	await reviewDocument('D2', 'rejected', null, 'U1');
	await mailQueue.drain();
	const [m] = sent;
	assert.equal(m.to, 'b@vn.vn');
	assert.doesNotMatch(m.subject, /MÃ/);
	assert.doesNotMatch(m.html, /Đơn đăng ký của Anh\/Chị vẫn được giữ|nhập số CCCD/);
	assert.match(m.html, /\/hoc-vien\/ho-so/);
	assert.match(m.html, /Hồ sơ cá nhân/);
	assert.match(m.html, /trong hồ sơ học viên/);
});

test('duyệt giấy tờ: không gửi thư', async () => {
	await reviewDocument('D1', 'approved', null, 'U1');
	await mailQueue.drain();
	assert.equal(sent.length, 0);
});

test('lý do có thẻ HTML được escape', () => {
	const html = letters.renderEnrollmentRejectedEmail({ reason: '<b>x</b>' });
	assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
});
