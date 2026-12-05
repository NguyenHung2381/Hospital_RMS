/**
 * cmeFacility.js — thông tin cơ sở cập nhật kiến thức y khoa liên tục (cài đặt hệ thống).
 * Dùng chung cho giấy chứng nhận Phụ lục II, thông báo Phụ lục IV và kiểm tra phạm vi chuyên
 * môn (Thông tư 32/2023/TT-BYT). Mọi khóa đều có mặc định — chưa khai vẫn in được.
 */
const systemSettingService = require('../settings/systemSettingService');

const DEFAULT_FACILITY = 'Bệnh viện Hữu nghị Đa khoa Nghệ An';
const DEFAULT_PLACE = 'Nghệ An';
const DEFAULT_SIGNER_TITLE = 'THỦ TRƯỞNG ĐƠN VỊ';

const get = async (key, fallback = '') =>
	String((await systemSettingService.getValue(key, fallback)) ?? fallback).trim() || fallback;

/**
 * @returns {Promise<{ name: string, address: string, phone: string, head: string, place: string,
 *   signerTitle: string, signerName: string, approvedFields: string[], requireIssuedProgram: boolean }>}
 */
const facilityInfo = async () => {
	const [name, address, phone, head, place, signerTitle, signerName, fields, requireIssued] =
		await Promise.all([
			get('CME_FACILITY_NAME', DEFAULT_FACILITY),
			get('CME_FACILITY_ADDRESS'),
			get('CME_FACILITY_PHONE'),
			get('CME_FACILITY_HEAD'),
			get('CME_CERT_PLACE', DEFAULT_PLACE),
			get('CME_CERT_SIGNER_TITLE', DEFAULT_SIGNER_TITLE),
			get('CME_CERT_SIGNER_NAME'),
			get('CME_FACILITY_FIELDS'),
			get('PROGRAM_REQUIRE_ISSUED', 'false'),
		]);
	return {
		name,
		address,
		phone,
		head,
		place,
		signerTitle,
		// Người ký mặc định là người đứng đầu cơ sở
		signerName: signerName || head,
		// Mã lĩnh vực chuyên môn (professional_fields.id) cơ sở được phê duyệt; rỗng = chưa khai
		approvedFields: fields
			.split(/[\s,;]+/)
			.map((s) => s.trim())
			.filter(Boolean),
		requireIssuedProgram: requireIssued === 'true',
	};
};

module.exports = { facilityInfo, DEFAULT_FACILITY };
