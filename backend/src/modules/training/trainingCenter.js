/**
 * trainingCenter.js — phần chung của các thư Trung tâm Đào tạo & CĐT gửi người học theo mẫu Word
 * của Trung tâm (mã xác minh email, xác nhận đã nhận đăng ký, thông báo trúng tuyển): tiền tố
 * tiêu đề, địa chỉ, người liên hệ hỗ trợ và đường dẫn vào hệ thống.
 */
const systemSettingService = require('../settings/systemSettingService');

const SUBJECT_PREFIX = '[TRUNG TÂM ĐÀO TẠO & CĐT - BVHNĐK NGHỆ AN]';
const DEFAULT_ADDRESS =
	'Trung tâm Đào tạo & CĐT – BVHNĐK Nghệ An (Đại lộ Lê Nin, P. Vinh Phú, TP. Vinh)';
const DEFAULT_CONTACT = 'Nguyễn Tố Mai (Chuyên viên TT ĐT&CĐT) – ĐT/Zalo: 0944573759';

/** Tiêu đề thư theo mẫu: "[TRUNG TÂM …] <NỘI DUNG IN HOA>". */
const subjectOf = (text) => `${SUBJECT_PREFIX} ${String(text).toLocaleUpperCase('vi-VN')}`;

/** Đường dẫn tuyệt đối vào hệ thống (APP_URL, như thư quên mật khẩu / vé hội nghị). */
const appUrl = (path = '') =>
	`${(process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '')}${path}`;

/** Người liên hệ hỗ trợ: Cấu hình hệ thống TRAINING_ADMISSION_CONTACT, chưa khai thì theo mẫu. */
const contactOf = async () =>
	String((await systemSettingService.getValue('TRAINING_ADMISSION_CONTACT', '')) ?? '').trim() ||
	DEFAULT_CONTACT;

module.exports = { SUBJECT_PREFIX, DEFAULT_ADDRESS, DEFAULT_CONTACT, subjectOf, appUrl, contactOf };
