/**
 * practiceTimeline.js — mốc thời gian thực hành GPHN so với HÔM NAY (phần tính thuần + cấu hình):
 *   - noticeDate: ngày bắt đầu báo "sắp chuyển khoa" = ngày kết thúc vòng lùi N ngày làm việc
 *     (bỏ thứ Bảy, Chủ nhật) — như cột "Ngày cảnh báo" của sổ thực hành (WORKDAY(kết thúc; -N)),
 *     bỏ thêm ngày nghỉ lễ ở Cấu hình hệ thống (workCalendar — cùng lịch với gợi ý ngày lớp).
 *   - rotationPhase: trạng thái 1 vòng (chưa đến / đang thực hành / sắp chuyển khoa / chờ đánh
 *     giá / đạt / không đạt / chưa có ngày).
 *   - coursePhase: trạng thái toàn khóa theo ngày bắt đầu / kết thúc toàn khóa của hồ sơ.
 * N = PRACTICE_ROTATION_NOTICE_DAYS (mặc định 3, 0–30). Ngày 'YYYY-MM-DD' hoặc Date (cột DATE).
 * `cal` = lịch ngày lễ (utils/classDates.holidayCalendar); không truyền ⇒ chỉ bỏ T7/CN.
 */
const systemSettingService = require('../../settings/systemSettingService');
const settingRules = require('../../settings/settingRules');
const holidaySync = require('../../settings/holidaySync');
const { dayStr } = require('./rotationPlanner');

const NOTICE_KEY = 'PRACTICE_ROTATION_NOTICE_DAYS';
const DEFAULT_NOTICE_DAYS = 3;
const MAX_NOTICE_DAYS = 30;

const parseNoticeDays = (v) => {
	const n = Number(v);
	return Number.isInteger(n) && n >= 0 && n <= MAX_NOTICE_DAYS ? n : DEFAULT_NOTICE_DAYS;
};
const noticeDays = async () =>
	parseNoticeDays(await systemSettingService.getValue(NOTICE_KEY, String(DEFAULT_NOTICE_DAYS)));

/** Lịch ngày nghỉ lễ đang áp dụng (Cấu hình hệ thống → Ngày nghỉ lễ, như gợi ý ngày lớp). */
const workCalendar = () => holidaySync.currentCalendar();

/** Ngày kết thúc lùi `n` ngày làm việc (T2–T6, trừ ngày lễ của `cal`). Thiếu ngày ⇒ null. */
const noticeDate = (end, n, cal = null) => {
	const e = dayStr(end);
	if (!e) return null;
	const d = new Date(`${e}T00:00:00Z`);
	let left = n;
	while (left > 0) {
		d.setUTCDate(d.getUTCDate() - 1);
		const wd = d.getUTCDay();
		if (wd !== 0 && wd !== 6 && !cal?.isHoliday(d.toISOString().slice(0, 10))) left--;
	}
	return d.toISOString().slice(0, 10);
};

/**
 * Trạng thái 1 vòng hôm nay. Vòng đã có kết quả theo kết quả; vòng đang diễn ra từ ngày
 * báo trước trở đi là "sắp chuyển khoa"; qua ngày kết thúc mà chưa có kết quả là "chờ đánh giá".
 * @param {{ result?: string, start_date?: any, end_date?: any }} r
 * @param {string} today 'YYYY-MM-DD'
 * @param {number} n số ngày làm việc báo trước
 * @param {{ isHoliday: (s: string) => boolean } | null} [cal] lịch ngày lễ (workCalendar)
 */
const rotationPhase = (r, today, n, cal = null) => {
	if (r.result === 'pass') return 'passed';
	if (r.result === 'fail') return 'failed';
	const s = dayStr(r.start_date);
	const e = dayStr(r.end_date);
	if (!s || !e) return 'unscheduled';
	if (today < s) return 'upcoming';
	if (today > e) return 'awaiting';
	return today >= noticeDate(e, n, cal) ? 'ending' : 'active';
};

/**
 * Trạng thái toàn khóa của 1 hồ sơ hôm nay — theo ngày kết thúc TOÀN KHÓA (khác ngày kết thúc
 * từng vòng). "Đã hết thời gian": qua ngày kết thúc mà hồ sơ chưa được đánh dấu hoàn thành
 * (còn vòng chờ đánh giá / không đạt — job hằng đêm tự hoàn thành khi đủ điều kiện).
 * @param {{ progress_status?: string|null, start_date?: any, end_date?: any }} e
 * @param {string} today
 * @param {number} n
 * @param {{ isHoliday: (s: string) => boolean } | null} [cal]
 */
const coursePhase = (e, today, n, cal = null) => {
	if (e.progress_status === 'dropped') return 'dropped';
	if (e.progress_status === 'completed') return 'completed';
	const s = dayStr(e.start_date);
	const end = dayStr(e.end_date);
	if (!s || !end) return 'unscheduled';
	if (today < s) return 'not_started';
	if (today > end) return 'overdue';
	return today >= noticeDate(end, n, cal) ? 'ending' : 'active';
};

// Kiểm khóa khi admin lưu cấu hình (null = hợp lệ)
const validateSetting = (key, value) => {
	if (key !== NOTICE_KEY || value === null || value === '') return null;
	const n = Number(value);
	return Number.isInteger(n) && n >= 0 && n <= MAX_NOTICE_DAYS
		? null
		: `Số ngày báo trước phải là số nguyên từ 0 đến ${MAX_NOTICE_DAYS}`;
};
settingRules.registerValidator({ validateSetting });

module.exports = {
	NOTICE_KEY,
	noticeDays,
	workCalendar,
	noticeDate,
	rotationPhase,
	coursePhase,
	validateSetting,
};
