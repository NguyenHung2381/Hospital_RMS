const systemSettingService = require('../modules/settings/systemSettingService');
const { TIME_RE, DUTY_RULE, DUTY_NIGHT_END } = require('./attendanceShift');

// Khung giờ ca trực (trang Ca & mẫu ca tuần → dòng "Ca trực"), riêng với các ca học. Không xếp lịch
// trước: dấu 2 rơi vào [out_from, out_to] thì ngày đó là ca trực (attendanceShift.assignDuty).
//   in_from, in_to    dấu 1 (vào) — chấm sau in_to quá số phút du di là muộn
//   out_from, out_to  dấu 2 (ra) — out_to cùng ngày hoặc tới 05:00 sáng hôm sau ('00:00' = nửa đêm)
//   grace_min         du di đi muộn (phút)
const KEYS = {
	in_from: 'ATTENDANCE_DUTY_IN_FROM',
	in_to: 'ATTENDANCE_DUTY_IN_TO',
	out_from: 'ATTENDANCE_DUTY_OUT_FROM',
	out_to: 'ATTENDANCE_DUTY_OUT_TO',
	grace_min: 'ATTENDANCE_DUTY_GRACE_MIN',
};
const FIELD_OF = new Map(Object.entries(KEYS).map(([field, key]) => [key, field]));
const GRACE_MAX = 240;

// Kiểm riêng 1 khóa (lưu qua trang cấu hình chung)
const validateSetting = (key, value) => {
	const field = FIELD_OF.get(key);
	if (!field || value === null || value === '') return null;
	if (field === 'grace_min')
		return /^\d{1,3}$/.test(value) && Number(value) <= GRACE_MAX
			? null
			: `Du di ca trực: 0–${GRACE_MAX} phút`;
	return TIME_RE.test(value) ? null : 'Khung giờ ca trực phải dạng HH:mm';
};

/** Cả cấu hình: null = hợp lệ, ngược lại là thông báo lỗi. 'HH:mm' so sánh được như chuỗi */
const validateRule = (rule) => {
	if (Object.keys(KEYS).some((f) => String(rule[f] ?? '') === ''))
		return 'Vui lòng nhập đủ khung giờ ca trực';
	for (const [field, key] of Object.entries(KEYS)) {
		const invalid = validateSetting(key, String(rule[field]));
		if (invalid) return invalid;
	}
	const { in_from, in_to, out_from, out_to } = rule;
	if (in_from < DUTY_NIGHT_END) return `Dấu 1 ca trực sớm nhất ${DUTY_NIGHT_END}`;
	if (in_to <= in_from) return 'Giờ kết thúc dấu 1 phải sau giờ bắt đầu';
	if (out_from <= in_to) return 'Dấu 2 phải sau khung giờ dấu 1';
	if (out_to > DUTY_NIGHT_END && out_to <= out_from)
		return `Giờ kết thúc dấu 2 phải sau giờ bắt đầu, muộn nhất ${DUTY_NIGHT_END} sáng hôm sau`;
	return null;
};

/** Thiếu / hỏng ⇒ mặc định (attendanceShift.DUTY_RULE) */
const getDutyRule = async () => {
	/** @type {any} */
	const rule = {};
	for (const [field, key] of Object.entries(KEYS))
		rule[field] = await systemSettingService.getValue(key, String(DUTY_RULE[field]));
	return validateRule(rule) ? { ...DUTY_RULE } : { ...rule, grace_min: Number(rule.grace_min) };
};

const saveDutyRule = async (rule, actorId) => {
	await systemSettingService.updateMany(
		Object.fromEntries(Object.entries(KEYS).map(([field, key]) => [key, String(rule[field])])),
		actorId,
	);
	return getDutyRule();
};

module.exports = { validateSetting, validateRule, getDutyRule, saveDutyRule };
