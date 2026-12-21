// Phiếu phê duyệt ký số (topicApprovalSignService.signDecision): dòng "Chủ nhiệm đề tài" lấy
// thành viên vai 'leader' (vai app ghi). Trước đây chỉ tìm 'principal_investigator' — vai không
// còn ghi — nên phiếu luôn in người tạo đề tài. 'principal_investigator' giữ cho dữ liệu cũ.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

install(async () => []);
let topic = null;
require('../../src/modules/topics/topicService').getById = async () => topic;
const signingService = require('../../src/modules/signing/signingService');
signingService.signerNameOf = async (_id, fallback) => fallback;
signingService.signPdfAsUser = async (_id, pdf) => pdf;
const signingPdf = require('../../src/modules/signing/signingPdf');
let sheet = null;
signingPdf.renderSheet = async (opts) => {
	sheet = opts;
	return { pdf: Buffer.from('pdf'), box: {} };
};
const { signDecision } = require('../../src/modules/topics/topicApprovalSignService');

const leaderOnSheet = async (members) => {
	topic = { id: 'DT1', title: 'Đề tài', created_by_name: 'Người tạo', members };
	await signDecision('DT1', 'approved', null, { id: 'U1', full_name: 'Người duyệt' });
	return sheet.fields.find(([label]) => label === 'Chủ nhiệm đề tài')[1];
};

test('chủ nhiệm = thành viên vai leader; dữ liệu cũ principal_investigator; không có thì người tạo', async () => {
	const m = (ho_ten, role) => ({ ho_ten, role });
	assert.equal(
		await leaderOnSheet([m('Thư ký', 'secretary'), m('Chủ nhiệm', 'leader')]),
		'Chủ nhiệm',
	);
	assert.equal(
		await leaderOnSheet([m('Chủ nhiệm cũ', 'principal_investigator'), m('Chủ nhiệm', 'leader')]),
		'Chủ nhiệm',
	);
	assert.equal(await leaderOnSheet([m('Chủ nhiệm cũ', 'principal_investigator')]), 'Chủ nhiệm cũ');
	assert.equal(await leaderOnSheet([m('Thành viên', 'member')]), 'Người tạo');
});
