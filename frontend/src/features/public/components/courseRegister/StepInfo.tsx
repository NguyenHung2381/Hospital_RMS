import { useState } from 'react';
import { CheckCircleSvg, CheckSvg, ChevDSvg, EditSvg } from '@/assets/icons';
import { CustomFields } from '@/shared/formConfig/CustomFields';
import type { CustomValues } from '@/shared/formConfig/types';
import {
	INFO_KEYS,
	INVOICE_KEYS,
	inKind,
	nationalIdMessage,
	resolveField,
	type InfoKey,
	type StaffMatch,
} from '../../utils/courseRegisterFields';
import { SubGroup } from '../FormSection';
import { DateField, SelectField, TextField } from './RegisterFields';
import { COURSE_FIELD, useRegister } from './registerContext';
import styles from '../../pages/PublicPortal.module.css';
import s from '../../pages/CourseRegisterPublic.module.css';

const INFO_GRID = `${styles.formGrid} ${s.infoGrid}`;
// Nhóm toàn ô nửa hàng: số ô lẻ thì ô cuối tự chiếm trọn hàng, không để trống nửa bên phải
const EVEN_GRID = `${INFO_GRID} ${s.evenGrid}`;

interface Props {
	staff: StaffMatch | null;
	/** Điền sẵn từ CSDL theo tài khoản đang đăng nhập; gửi xong cập nhật lại hồ sơ học viên */
	fromAccount: boolean;
	idIssuePlaces: string[];
	custom: CustomValues;
	onCustom: (next: CustomValues) => void;
	invoiceOpen: boolean;
	onInvoiceOpen: (open: boolean) => void;
	/** Nội viện: mở lại 1 ô đã có trong hồ sơ để nhập giá trị mới */
	onReveal?: (key: InfoKey) => void;
}

// Mục "Thông tin học viên": thông tin học viên, nhóm theo giấy tờ / liên hệ / văn bằng / công tác
export function StepInfo({ staff, fromAccount, idIssuePlaces, custom, onCustom, invoiceOpen, onInvoiceOpen, onReveal }: Props) {
	const { cfg, form, errors, setField, isKnown, kind = 'cme' } = useRegister();
	const internal = form.source === 'internal';
	// Form thực hành GPHN: bộ ô riêng (nơi sinh, ngày tốt nghiệp / cấp bằng, mục Thực hành)
	const gphn = kind === 'gphn';
	const has = (k: InfoKey) => inKind(k, kind);
	// Ô đã có trong hồ sơ nhân viên (ẩn) — nhóm không còn ô nào phải nhập thì ẩn luôn cả nhóm
	const known = (k: InfoKey) => !!isKnown?.(k);
	const knownKeys = INFO_KEYS.filter((k) => has(k) && known(k));
	const showGroup = (keys: InfoKey[]) => keys.some((k) => has(k) && !known(k) && cfg.visible(k));
	const ext = (k: InfoKey): InfoKey[] => (internal ? [] : [k]);
	// Báo CCCD ngay khi gõ đủ số (hoặc rời ô) — người gõ nhầm biết sớm, khỏi đợi bấm "Tiếp tục"
	const [idTouched, setIdTouched] = useState(false);
	const idLive = idTouched || form.national_id.trim().length >= 12 ? nationalIdMessage(form) : '';
	const idGood =
		!idLive &&
		!errors.national_id &&
		/^\d{12}$/.test(form.national_id.trim()) &&
		!!form.dob &&
		(form.gender === 'male' || form.gender === 'female');
	const hasInvoiceError = INVOICE_KEYS.some((k) => errors[k]);

	return (
		<>
			{internal && staff && (
				<p className={s.hint}>
					Họ tên, khoa/phòng, trình độ và cơ quan công tác đã lấy từ hồ sơ nhân sự ở mục trên — không cần nhập lại.
					{fromAccount &&
						' Các ô bên dưới đã điền sẵn từ hồ sơ của bạn trong hệ thống: kiểm tra, sửa chỗ đã thay đổi và bổ sung ô còn trống — gửi đăng ký xong, hồ sơ học viên của bạn sẽ được cập nhật theo.'}
				</p>
			)}

			{knownKeys.length > 0 && (
				<div className={s.knownBox}>
					<p className={s.knownTitle}>
						<CheckCircleSvg aria-hidden='true' />
						<span>
							Hồ sơ của bạn trong hệ thống đã có {knownKeys.length} thông tin dưới đây — hệ thống tự điền khi gửi, bạn chỉ cần nhập
							các ô còn thiếu. Thông tin nào đã thay đổi thì bấm vào để nhập lại.
						</span>
					</p>
					<div
						className={s.chips}
						role='group'
						aria-label='Thông tin đã có trong hồ sơ'
					>
						{knownKeys.map((k) => (
							<button
								type='button'
								key={k}
								className={s.chip}
								onClick={() => onReveal?.(k)}
								aria-label={`${resolveField(cfg, k, kind).label}: đã có trong hồ sơ, bấm để nhập lại`}
							>
								<CheckSvg aria-hidden='true' />
								{resolveField(cfg, k, kind).label}
								<EditSvg aria-hidden='true' />
							</button>
						))}
					</div>
				</div>
			)}

			{showGroup([...ext('full_name'), 'dob', 'gender', 'birth_province', 'trainee_type_id']) && (
				<SubGroup title='Thông tin cá nhân'>
					<div className={EVEN_GRID}>
						{!internal && (
							<TextField
								name='full_name'
								autoComplete='name'
								placeholder='VD: Nguyễn Văn An'
							/>
						)}
						<DateField name='dob' />
						<SelectField name='gender' />
						{/* Dân tộc / Quê quán không còn hỏi (ngoại viện bỏ 2026-12, nội viện bỏ 2026-12-16) */}
						{gphn ? (
							<TextField
								name='birth_province'
								placeholder='VD: Nghệ An'
								hint='Tỉnh/thành phố ghi trên giấy khai sinh.'
							/>
						) : (
							<SelectField
								name='trainee_type_id'
							/>
						)}
					</div>
				</SubGroup>
			)}

			{showGroup(['national_id', 'national_id_issued_date', 'national_id_issued_place']) && (
				<SubGroup title='Căn cước công dân'>
					<div className={EVEN_GRID}>
						<TextField
							name='national_id'
							inputMode='numeric'
							placeholder='12 số trên thẻ CCCD'
							liveError={idLive}
							hint={idGood ? 'Số CCCD khớp với giới tính và năm sinh bạn đã nhập.' : undefined}
							onBlur={() => setIdTouched(true)}
						/>
						<DateField name='national_id_issued_date' />
						{cfg.visible('national_id_issued_place') && !known('national_id_issued_place') && (
							<div className={styles.formGroup}>
								<TextField
									name='national_id_issued_place'
									placeholder='Chọn gợi ý bên dưới hoặc tự nhập'
								/>
								{idIssuePlaces.length > 0 && (
									<div
										className={s.chips}
										role='group'
										aria-label='Gợi ý nơi cấp'
									>
										<span
											className={s.chipsLabel}
											aria-hidden='true'
										>
											Gợi ý:
										</span>
										{idIssuePlaces.map((p) => {
											const on = form.national_id_issued_place === p;
											return (
												<button
													type='button'
													key={p}
													className={`${s.chip} ${on ? s.chipOn : ''}`}
													aria-pressed={on}
													onClick={() => setField('national_id_issued_place', p)}
												>
													{on && <CheckSvg aria-hidden='true' />}
													{p}
												</button>
											);
										})}
									</div>
								)}
							</div>
						)}
					</div>
				</SubGroup>
			)}

			{showGroup(['phone', 'email', 'permanent_address', 'address']) && (
				<SubGroup title='Liên hệ'>
					<div className={INFO_GRID}>
						<TextField
							name='phone'
							type='tel'
							inputMode='tel'
							autoComplete='tel'
							placeholder='VD: 0912345678'
						/>
						<TextField
							name='email'
							type='email'
							inputMode='email'
							autoComplete='email'
							placeholder='email@example.com'
							hint='Thư xác nhận đã nhận đơn và kết quả xét duyệt sẽ gửi tới email này.'
						/>
						<TextField
							name='permanent_address'
							full
							autoComplete='street-address'
							placeholder='Số nhà, đường, xã/phường, tỉnh/thành phố'
						/>
						<TextField
							name='address'
							full
							hint='Chỉ điền nếu khác địa chỉ thường trú.'
						/>
					</div>
				</SubGroup>
			)}

			{gphn && showGroup([...ext('qualification'), 'graduated_school', 'graduated_date', 'degree_issued_date']) && (
				<SubGroup title='Văn bằng chuyên môn'>
					<div className={INFO_GRID}>
						{!internal && <SelectField name='qualification' />}
						<TextField
							name='graduated_school'
							full={internal}
						/>
						<DateField name='graduated_date' />
						<div className={styles.formGroup}>
							<DateField name='degree_issued_date' />
							{form.graduated_date && !form.degree_issued_date && (
								<div className={s.chips}>
									<button
										type='button'
										className={s.chip}
										onClick={() => setField('degree_issued_date', form.graduated_date)}
									>
										Cùng ngày tốt nghiệp
									</button>
								</div>
							)}
						</div>
					</div>
				</SubGroup>
			)}

			{gphn && showGroup(['practice_duration', 'desired_start_date', ...ext('sending_unit'), 'vehicle_plate']) && (
				<SubGroup title='Thực hành'>
					<div className={EVEN_GRID}>
						<SelectField name='practice_duration' />
						<DateField
							name='desired_start_date'
							future
							hint='Phòng Đào tạo xếp lịch các khoa bắt đầu từ ngày này (có thể điều chỉnh khi duyệt).'
						/>
						{!internal && (
							<TextField
								name='sending_unit'
								autoComplete='organization'
								placeholder='Tên cơ quan cử đi thực hành (nếu có)'
							/>
						)}
						<TextField
							name='vehicle_plate'
							placeholder='VD: 37A-123.45'
							hint='Chỉ điền nếu gửi xe tại Bệnh viện — dùng để cấp giấy giới thiệu gửi xe.'
						/>
					</div>
				</SubGroup>
			)}

			{!gphn && showGroup([...ext('qualification'), 'graduated_school', 'graduated_year', 'graduated_major', 'degree_number', 'degree_registry_number']) && (
				<SubGroup title='Học vấn và văn bằng'>
					<div className={INFO_GRID}>
						{!internal && (
							<SelectField name='qualification' />
						)}
						<TextField
							name='graduated_school'
							full={internal}
						/>
						<TextField
							name='graduated_year'
							inputMode='numeric'
							placeholder='VD: 2015'
						/>
						<TextField name='graduated_major' />
						<TextField
							name='degree_number'
							hint='Số hiệu in trên văn bằng.'
						/>
						<TextField
							name='degree_registry_number'
							hint='Số vào sổ cấp bằng của cơ sở đào tạo.'
						/>
					</div>
				</SubGroup>
			)}

			{showGroup(ext('workplace')) && (
				<SubGroup title='Công tác'>
					<div className={INFO_GRID}>
						<TextField
							name='workplace'
							full
							autoComplete='organization'
							placeholder='Tên cơ quan, đơn vị đang công tác'
						/>
					</div>
				</SubGroup>
			)}

			{cfg.custom.length > 0 && (
				<SubGroup title='Thông tin bổ sung'>
					<div className={INFO_GRID}>
						<CustomFields
							cfg={cfg}
							value={custom}
							onChange={onCustom}
							errors={errors}
							title={null}
							inputClassName={styles.input}
							classes={COURSE_FIELD}
						/>
					</div>
				</SubGroup>
			)}

			{!internal && (
				<div className={s.collapse}>
					<button
						type='button'
						className={s.collapseHead}
						aria-expanded={invoiceOpen || hasInvoiceError}
						aria-controls='invoice-block'
						onClick={() => onInvoiceOpen(!invoiceOpen)}
					>
						<span>
							<span className={s.collapseTitle}>Thông tin xuất hóa đơn</span>
							<span className={s.optionalTag}>Không bắt buộc</span>
							<span className={s.collapseHint}>Chỉ điền nếu đơn vị của bạn cần hóa đơn học phí.</span>
						</span>
						<ChevDSvg className={invoiceOpen || hasInvoiceError ? s.chevOpen : undefined} />
					</button>
					{(invoiceOpen || hasInvoiceError) && (
						<div
							id='invoice-block'
							className={s.collapseBody}
						>
							<div className={INFO_GRID}>
								<TextField
									name='invoice_org_name'
									full
									autoComplete='organization'
								/>
								<TextField
									name='invoice_org_address'
									full
								/>
								<TextField
									name='invoice_tax_code'
									inputMode='numeric'
								/>
								<TextField name='invoice_budget_code' />
								<TextField
									name='invoice_email'
									type='email'
									inputMode='email'
									full
									placeholder='email@donvi.vn'
								/>
							</div>
						</div>
					)}
				</div>
			)}
		</>
	);
}
