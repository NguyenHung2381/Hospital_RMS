// Mã thực hành GPHN (practiceCodeService): hậu tố theo chương trình, dùng lại số Mã học viên
// của người đó (kể cả bản ghi trùng CCCD), không thì số lớn nhất + 1; cấp lúc duyệt hồ sơ GPHN
// dưới khóa advisory.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../../src/config/db');

const state = { codes: [], maxLegacy: null, own: [], enrollment: null, writes: [], locks: 0 };
db.lockResource = async () => {
	state.locks += 1;
	return true;
};
db.queryAll = async () => [
	state.codes.map((practice_code) => ({ practice_code })),
	[{ max_legacy: state.maxLegacy }],
	state.own,
];
const tx = {
	request() {
		const inputs = {};
		const req = {
			input(name, _t, v) {
				inputs[name] = v;
				return req;
			},
			async query(text) {
				if (/^\s*SELECT e\.trainee_id/.test(text)) return { recordset: [state.enrollment] };
				state.writes.push({ text, inputs: { ...inputs } });
				return { recordset: [], rowsAffected: [1] };
			},
		};
		return req;
	},
};

const svc = require('../../src/modules/training/courses/practiceCodeService');

const reset = (patch = {}) =>
	Object.assign(state, { codes: [], maxLegacy: null, own: [], writes: [], locks: 0 }, patch);

test('hậu tố: cột chương trình trước, không thì suy từ mã (DTH → ĐD, KTV* → KTV)', () => {
	assert.equal(svc.defaultSuffix('GPHN_BS_2'), 'BS');
	assert.equal(svc.defaultSuffix('GPHN_DTH_1'), 'ĐD');
	assert.equal(svc.defaultSuffix('GPHN_KTVXN_1'), 'KTV');
	assert.equal(svc.defaultSuffix('GPHN_DD_1'), 'DD');
	assert.equal(svc.defaultSuffix('CME_01'), null);
	assert.equal(svc.suffixOf({ practice_code_suffix: ' YS ', program_code: 'GPHN_BS_1' }), 'YS');
	assert.equal(svc.suffixOf({ practice_code_suffix: null, program_code: 'GPHN_HS_1' }), 'HS');
});

test('người mới: số lớn nhất (Mã học viên lẫn mã thực hành) + 1', async () => {
	reset({ codes: ['727.ĐD', '724.BS'], maxLegacy: 735 });
	const r = await svc.nextPracticeCode(tx, { trainee_id: 'T1', program_code: 'GPHN_DTH_1' });
	assert.deepEqual(r, { code: '736.ĐD', number: 736 });
	assert.equal(state.locks, 1);
	reset({ codes: ['740.BS'], maxLegacy: 735 });
	assert.equal(
		(await svc.nextPracticeCode(tx, { trainee_id: 'T1', program_code: 'GPHN_BS_1' })).code,
		'741.BS',
	);
});

test('người cũ: dùng lại Mã học viên; số đã dùng với hậu tố này thì cấp số mới', async () => {
	reset({
		codes: ['616.BS'],
		maxLegacy: 735,
		own: [{ n: 616, practice_code: '616.BS', other: 0 }],
	});
	assert.equal(
		(await svc.nextPracticeCode(tx, { trainee_id: 'T1', program_code: 'GPHN_DTH_2' })).code,
		'616.ĐD',
	);
	assert.equal(
		(await svc.nextPracticeCode(tx, { trainee_id: 'T1', program_code: 'GPHN_BS_2' })).code,
		'736.BS',
	);
	// Học viên chưa ghi Mã học viên nhưng bản ghi trùng CCCD có mã thực hành cũ
	reset({
		codes: ['680.ĐD'],
		maxLegacy: 735,
		own: [
			{ n: null, practice_code: null, other: 0 },
			{ n: null, practice_code: '680.ĐD', other: 1 },
		],
	});
	assert.deepEqual(
		await svc.nextPracticeCode(tx, { trainee_id: 'T2', program_code: 'GPHN_BS_1' }),
		{
			code: '680.BS',
			number: 680,
		},
	);
});

test('chương trình không phải GPHN: không cấp, không khóa', async () => {
	reset();
	assert.deepEqual(await svc.nextPracticeCode(tx, { trainee_id: 'T1', program_code: 'CME_1' }), {
		code: null,
		number: null,
	});
	assert.equal(state.locks, 0);
});

test('duyệt: chỉ cấp cho hồ sơ khóa GPHN chưa có mã; ghi mã + Mã học viên còn trống', async () => {
	reset({ maxLegacy: 735 });
	state.enrollment = {
		trainee_id: 'T1',
		practice_code: null,
		training_type_id: svc.GPHN_TYPE,
		program_code: 'GPHN_DTH_1',
		practice_code_suffix: 'ĐD',
	};
	assert.equal(await svc.assignOnApprove(tx, 'E1', 'U1'), '736.ĐD');
	assert.equal(state.writes.length, 2);
	assert.match(state.writes[0].text, /SET practice_code = @code,.* AND practice_code IS NULL/s);
	assert.equal(state.writes[0].inputs.code, '736.ĐD');
	assert.match(
		state.writes[1].text,
		/legacy_code = @number WHERE id = @trainee_id AND legacy_code IS NULL/,
	);
	assert.equal(state.writes[1].inputs.number, '736');

	reset();
	state.enrollment = { ...state.enrollment, practice_code: '700.ĐD' };
	assert.equal(await svc.assignOnApprove(tx, 'E1', 'U1'), null);
	state.enrollment = { ...state.enrollment, practice_code: null, training_type_id: 'TRNTP-DTLT' };
	assert.equal(await svc.assignOnApprove(tx, 'E1', 'U1'), null);
	assert.equal(state.writes.length, 0);
	assert.equal(state.locks, 0);
});
