import { DatePicker, HelpTip, Modal, ModalActions, QuestionImageField, TimePicker, ToggleField } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { formatDateOr } from '@/shared/utils/formatDate';
import { useId, useState, type ReactNode } from 'react';
import { PlusSvg, TrashSvg, UploadSvg, XSvg } from '@/assets/icons';
import { ImportQuestionsModal, type ImportedQuestion } from '@/features/exam/components/ImportQuestionsModal';
import { createSeminarTest, updateSeminarTest, uploadSeminarTestImage } from '../api/seminarApi';
import type { Seminar, SeminarTest, SeminarTestInput, SeminarTestQuestion } from '../types/seminar.type';
import styles from '../pages/Seminar.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

const parse = (json: string | null): SeminarTestQuestion[] => {
	try {
		return JSON.parse(json || '[]');
	} catch {
		return [];
	}
};

const blank = (): SeminarTestQuestion => ({ q: '', options: ['', ''], answer: -1, points: 1 });
const isBlank = (q: SeminarTestQuestion) => !q.q.trim() && !q.image && q.options.every((o) => !o.trim());
// Câu chưa đặt điểm tính 1 — khớp questionPoints() ở backend
const pointsOf = (q: SeminarTestQuestion) => (q.points && q.points > 0 ? q.points : 1);
const round2 = (n: number) => Math.round(n * 100) / 100;
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

// Cách làm bài: chỉ trên vé QR cá nhân, hoặc thêm QR chung của đề (chiếu lên màn hình)
const QR_CHOICES = [
	{ value: false, label: 'Chỉ trên vé QR cá nhân', hint: 'Người dự phải đăng ký và điểm danh' },
	{
		value: true,
		label: 'Vé cá nhân + QR chung',
		hint:
			'Chiếu 1 mã QR lên màn hình, quét là làm bài:\n' +
			'1. Chiếu mã QR của đề lên màn hình (nút QR ở tab Bài kiểm tra).\n' +
			'2. Người dự quét → nhập họ tên (nội viện thêm mã nhân viên) → làm bài.\n' +
			'3. Không có trong danh sách đăng ký → được chỉ sang form đăng ký hội nghị, chưa làm bài được.',
	},
] as const;

// Soạn 1 đề kiểm tra trắc nghiệm của hội nghị (một hội nghị có nhiều đề) + cấu hình (giờ mở /
// dừng tiếp nhận, thời gian làm bài, điểm từng câu, điểm đạt, trộn đề). Người tự đăng ký
// qua QR phải điểm danh + nộp (và đạt điểm đạt nếu có) mọi đề "tính điều kiện CME" mới
// được cấp CME. test = null → thêm đề mới.
export function SeminarTestModal({
	seminar,
	test,
	onClose,
	onSaved,
}: {
	seminar: Seminar;
	test: SeminarTest | null;
	onClose: () => void;
	onSaved: () => void;
}) {
	const existing = seminar.tests ?? [];
	const [title, setTitle] = useState(
		() => test?.title ?? (existing.length ? `Bài kiểm tra ${existing.length + 1}` : 'Bài kiểm tra cuối buổi'),
	);
	const [countsForCme, setCountsForCme] = useState(test?.counts_for_cme ?? true);
	// QR chung của đề: quét → nhập họ tên → làm bài (không cần vé cá nhân)
	const [qrEnabled, setQrEnabled] = useState(!!test?.qr_enabled);
	const [qrCountsForCme, setQrCountsForCme] = useState(!!test?.qr_counts_for_cme);
	const [qrAllowTicketHolders, setQrAllowTicketHolders] = useState(!!test?.qr_allow_ticket_holders);
	const [qrRequireCheckIn, setQrRequireCheckIn] = useState(!!test?.qr_require_check_in);
	const [questions, setQuestions] = useState<SeminarTestQuestion[]>(() => {
		const list = parse(test?.test_questions ?? null);
		return list.length ? list : [blank()];
	});
	const [open, setOpen] = useState(test?.test_open ?? false);
	const [testDate, setTestDate] = useState(test?.test_date?.slice(0, 10) ?? '');
	const [startTime, setStartTime] = useState(test?.test_start_time ?? '');
	const [endDate, setEndDate] = useState(test?.test_end_date?.slice(0, 10) ?? '');
	const [endTime, setEndTime] = useState(test?.test_end_time ?? '');
	const [duration, setDuration] = useState(test?.test_duration_minutes?.toString() ?? '');
	const [passScore, setPassScore] = useState(test?.test_pass_score?.toString() ?? '');
	// Thang điểm tối đa (vd 10, 100) — trống = thang là tổng điểm các câu
	const [scale, setScale] = useState(test?.test_score_scale?.toString() ?? '');
	const [shuffleQuestions, setShuffleQuestions] = useState(!!test?.test_shuffle_questions);
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(title, countsForCme, qrEnabled, qrCountsForCme, qrAllowTicketHolders, qrRequireCheckIn, questions, open, testDate, startTime, endDate, endTime, duration, passScore, scale, shuffleQuestions);
	const [shuffleOptions, setShuffleOptions] = useState(!!test?.test_shuffle_options);
	// Ngày mở bài mặc định khi để trống — khớp testWindow() ở backend
	const defaultDate = (seminar.end_date || seminar.start_date || '').slice(0, 10);
	const openDay = testDate || defaultDate;
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState('');
	const [importing, setImporting] = useState(false);
	const titleId = useId();
	const uid = useId();

	const filled = questions.filter((q) => !isBlank(q));
	const totalPoints = round2(filled.reduce((s, q) => s + pointsOf(q), 0));
	const scaleNum = numOrNull(scale);
	// Điểm đạt nhập theo thang (nếu đặt), không thì theo tổng điểm câu hỏi
	const passMax = scaleNum ?? totalPoints;

	const patch = (i: number, p: Partial<SeminarTestQuestion>) =>
		setQuestions((qs) => qs.map((q, k) => (k === i ? { ...q, ...p } : q)));

	const validate = () => {
		if (!title.trim()) return 'Chưa nhập tên đề kiểm tra.';
		if (open && !filled.length) return 'Chưa có câu hỏi nào để mở bài kiểm tra.';
		if (endDate && !endTime) return 'Chọn giờ dừng tiếp nhận (hoặc bỏ trống ngày dừng tiếp nhận).';
		if (startTime && endTime && `${endDate || openDay} ${endTime}` <= `${openDay} ${startTime}`)
			return 'Thời điểm dừng tiếp nhận phải sau thời điểm mở bài.';
		const d = numOrNull(duration);
		if (d !== null && !(Number.isInteger(d) && d >= 1 && d <= 1440))
			return 'Thời gian làm bài phải là số phút nguyên từ 1 đến 1440.';
		if (scaleNum !== null && !(scaleNum >= 1 && scaleNum <= 10000))
			return 'Thang điểm tối đa phải là số từ 1 đến 10000.';
		const p = numOrNull(passScore);
		if (p !== null && !(p >= 0)) return 'Điểm đạt không hợp lệ.';
		if (p !== null && scaleNum !== null && p > scaleNum)
			return `Điểm đạt (${p}) lớn hơn thang điểm tối đa (${scaleNum}).`;
		if (p !== null && scaleNum === null && filled.length && p > totalPoints)
			return `Điểm đạt (${p}) lớn hơn tổng điểm bài kiểm tra (${totalPoints}).`;
		const bad = questions.findIndex((q) => !isBlank(q) && q.points !== undefined && !(q.points > 0));
		if (bad >= 0) return `Câu ${bad + 1}: điểm phải lớn hơn 0.`;
		return '';
	};

	const save = async () => {
		// Bỏ câu để trống hoàn toàn; câu dở dang để server báo lỗi cụ thể
		const msg = validate();
		setError(msg);
		if (msg) return;
		setSaving(true);
		try {
			const data: SeminarTestInput = {
				title: title.trim(),
				counts_for_cme: countsForCme,
				qr_enabled: qrEnabled,
				qr_counts_for_cme: qrCountsForCme,
				qr_allow_ticket_holders: qrAllowTicketHolders,
				qr_require_check_in: qrRequireCheckIn,
				test_questions: filled.map((q) => ({ ...q, points: pointsOf(q) })),
				test_open: open,
				test_date: testDate || null,
				test_start_time: startTime || null,
				test_end_date: (endTime && endDate) || null,
				test_end_time: endTime || null,
				test_duration_minutes: numOrNull(duration),
				test_pass_score: numOrNull(passScore),
				test_score_scale: scaleNum,
				test_shuffle_questions: shuffleQuestions,
				test_shuffle_options: shuffleOptions,
			};
			await (test ? updateSeminarTest(seminar.id, test.id, data) : createSeminarTest(seminar.id, data));
			onSaved();
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Lưu thất bại');
		} finally {
			setSaving(false);
		}
	};

	// Câu nhập từ file nối vào cuối (bỏ câu trống sẵn có); bấm Lưu mới ghi vào đề
	const handleImport = async (imported: ImportedQuestion[]) => {
		const added: SeminarTestQuestion[] = [];
		for (const x of imported) {
			added.push({
				q: x.question_text,
				image: x.image ? (await uploadSeminarTestImage(seminar.id, x.image)).url : null,
				options: x.options,
				answer: x.correctIndex ?? -1,
				points: x.points > 0 ? x.points : 1,
			});
		}
		setQuestions((qs) => [...qs.filter((q) => !isBlank(q)), ...added]);
		setImporting(false);
	};

	return (
		<>
			<Modal
				open
				dirty={dirty}
				// Esc khi đang mở modal nhập file chỉ đóng modal đó
				onClose={importing ? () => {} : onClose}
				title={test ? `Sửa đề — ${test.title}` : 'Thêm đề kiểm tra'}
				size='lg'
				bodyClassName={`${styles.modalBody} ${m.stack}`}
				footer={
					<ModalActions
						onCancel={onClose}
						onConfirm={() => void save()}
						loading={saving}
						confirmLabel='Lưu'
					/>
				}
			>
				{/* ── Tên đề ── */}
				<div className={styles.formGroup}>
					<label
						className={styles.formLabel}
						htmlFor={titleId}
					>
						Tên đề <span className={styles.required}>*</span>
					</label>
					<input
						id={titleId}
						className={styles.formInput}
						value={title}
						maxLength={255}
						aria-required='true'
						onChange={(e) => setTitle(e.target.value)}
						placeholder='VD: Bài trước buổi, Bài cuối buổi, Phiên 1...'
					/>
				</div>

				{/* ── Thiết lập ── */}
				<ToggleField
					label='Mở bài kiểm tra'
					help='Bật để người tham dự làm được bài. Người đã điểm danh làm bài ngay trên vé QR (trong khung giờ bên dưới nếu có).'
					checked={open}
					onChange={setOpen}
				/>

				<div className={styles.testSettings}>
					<SettingRow
						label='Mở bài'
					>
						<DatePicker
							value={testDate}
							onChange={setTestDate}
							placeholder={defaultDate ? formatDateOr(defaultDate) : 'Hôm nay'}
							className={styles.testDate}
						/>
						<TimePicker
							className={styles.testTime}
							value={startTime}
							onChange={setStartTime}
							aria-label='Giờ mở bài'
						/>
					</SettingRow>
					<SettingRow
						label='Dừng nhận bài'
					>
						<DatePicker
							value={endDate}
							onChange={setEndDate}
							placeholder='Như ngày mở'
							min={openDay || undefined}
							className={styles.testDate}
						/>
						<TimePicker
							className={styles.testTime}
							value={endTime}
							onChange={setEndTime}
							aria-label='Giờ dừng nhận bài'
						/>
					</SettingRow>
					<SettingRow
						label='Thời gian làm'
					>
						<input
							type='number'
							min={1}
							max={1440}
							step={1}
							className={`${styles.formInput} ${styles.testNum}`}
							value={duration}
							onChange={(e) => setDuration(e.target.value)}
							placeholder='∞'
							aria-label='Thời gian làm bài (phút)'
						/>
						<span className={styles.testUnit}>phút</span>
					</SettingRow>
					<SettingRow
						label='Thang điểm'
						help={
							scaleNum !== null && filled.length
								? `Điểm bài làm được quy về thang ${scaleNum}: điểm câu đúng ÷ ${totalPoints} × ${scaleNum}.`
								: 'Để trống = chấm theo tổng điểm các câu.'
						}
					>
						<input
							type='number'
							min={1}
							max={10000}
							step='any'
							className={`${styles.formInput} ${styles.testNum}`}
							value={scale}
							onChange={(e) => setScale(e.target.value)}
							placeholder={totalPoints ? String(totalPoints) : 'VD: 10'}
							aria-label='Thang điểm tối đa'
						/>
						<span className={styles.testUnit}>điểm tối đa</span>
					</SettingRow>
					<SettingRow
						label='Điểm đạt'
					>
						<input
							type='number'
							min={0}
							step='any'
							className={`${styles.formInput} ${styles.testNum}`}
							value={passScore}
							onChange={(e) => setPassScore(e.target.value)}
							placeholder='—'
							aria-label='Điểm đạt'
						/>
						<span className={styles.testUnit}>/ {passMax} điểm</span>
					</SettingRow>
					<SettingRow
						label='Điều kiện CME'
						help={
							countsForCme
								? 'Người tự đăng ký phải nộp (và đạt điểm đạt nếu đặt) đề này mới được cấp CME.'
								: 'Đề tham khảo — làm hay không không ảnh hưởng việc cấp CME.'
						}
					>
						<ToggleField
							layout='inline'
							label='Tính vào điều kiện cấp CME'
							checked={countsForCme}
							onChange={setCountsForCme}
						/>
					</SettingRow>
					<SettingRow label='Cách làm bài'>
						<div
							className={styles.testChoices}
							role='radiogroup'
							aria-label='Cách làm bài'
						>
							{QR_CHOICES.map((c) => (
								<label
									key={String(c.value)}
									className={`${styles.testChoice} ${qrEnabled === c.value ? styles.testChoiceOn : ''}`}
								>
									<input
										type='radio'
										name={`${uid}-qr`}
										checked={qrEnabled === c.value}
										onChange={() => setQrEnabled(c.value)}
									/>
									<b>{c.label}</b>
									<HelpTip>{c.hint}</HelpTip>
								</label>
							))}
						</div>
						{qrEnabled && (
							<div className={styles.testSubPanel}>
								<ToggleField
									layout='inline'
									label='Người đã có vé QR riêng cũng vào bằng họ tên'
									help='Bật: người tự đăng ký qua form (có vé QR riêng) quét QR chung, nhập họ tên (nội viện thêm mã nhân viên) là vào làm bài. Tắt: họ được nhắc mở vé của mình để làm bài. Chưa đăng ký thì luôn phải đăng ký trước.'
									checked={qrAllowTicketHolders}
									onChange={setQrAllowTicketHolders}
								/>
								<ToggleField
									layout='inline'
									label='Chỉ người đã điểm danh mới làm bài'
									help='Bật: người đã đăng ký nhưng chưa được điểm danh sẽ được báo gặp ban tổ chức điểm danh trước. Tắt: đã đăng ký là làm được bài (điểm danh vẫn là điều kiện cấp CME).'
									checked={qrRequireCheckIn}
									onChange={setQrRequireCheckIn}
								/>
								{qrAllowTicketHolders && !qrRequireCheckIn && (
									<span className={styles.testWarnText}>
										Ai biết họ tên người đã đăng ký cũng vào làm thay được — nên bật "Chỉ người đã điểm danh" để hạn chế.
									</span>
								)}
								{countsForCme && (
									<ToggleField
										layout='inline'
										label='Tính bài nộp qua QR chung vào điều kiện CME'
										help='Tắt: bài nộp qua QR chung vẫn lưu điểm nhưng không tính CME — muốn được cấp, người dự làm bài trên vé cá nhân.'
										checked={qrCountsForCme}
										onChange={setQrCountsForCme}
									/>
								)}
								{countsForCme && qrCountsForCme && (
									<span className={styles.testWarnText}>
										QR chung chỉ hỏi họ tên nên người khác có thể làm thay — nên kiểm tra kỹ trước khi duyệt và cấp CME.
									</span>
								)}
							</div>
						)}
					</SettingRow>
					<SettingRow
						label='Trộn đề'
						help={
							shuffleQuestions || shuffleOptions
								? 'Mỗi người một thứ tự riêng, giữ nguyên khi vào làm lại.'
								: 'Mọi người thấy cùng thứ tự như khi soạn.'
						}
					>
						<ToggleField
							layout='inline'
							label='Đảo thứ tự câu hỏi'
							checked={shuffleQuestions}
							onChange={setShuffleQuestions}
						/>
						<ToggleField
							layout='inline'
							label='Đảo thứ tự phương án'
							checked={shuffleOptions}
							onChange={setShuffleOptions}
						/>
					</SettingRow>
				</div>

				{error && <div className={m.warnBox}>{error}</div>}

				{/* ── Câu hỏi ── */}
				<div className={styles.testQHeader}>
					<span className={m.formLabelRow}>
						<b>Câu hỏi</b>
						<span className={styles.muted}>
							&nbsp;· {filled.length} câu · {totalPoints} điểm
						</span>
						<HelpTip>Trắc nghiệm 1 đáp án, chấm tự động. Chọn nút tròn trước phương án để đánh dấu đáp án đúng.</HelpTip>
					</span>
					<button
						type='button'
						className={styles.btnGhost}
						onClick={() => setImporting(true)}
						disabled={saving}
					>
						<UploadSvg /> Nhập từ Word/PDF
					</button>
				</div>

				{questions.map((q, i) => (
					<div
						key={i}
						className={styles.testQCard}
					>
						<div className={styles.testQHead}>
							<span className={styles.testQNum}>{i + 1}</span>
							<textarea
								className={styles.formTextarea}
								rows={2}
								value={q.q}
								onChange={(e) => patch(i, { q: e.target.value })}
								aria-label={`Nội dung câu hỏi ${i + 1}`}
								placeholder='Nội dung câu hỏi'
							/>
							<div className={styles.testQSide}>
								<label className={styles.testPoints}>
									<input
										type='number'
										min={0.25}
										step='any'
										value={q.points ?? ''}
										placeholder='1'
										onChange={(e) =>
											patch(i, { points: e.target.value === '' ? undefined : Number(e.target.value) })
										}
										aria-label={`Điểm câu ${i + 1}`}
									/>
									điểm
								</label>
								<button
									type='button'
									className={`${styles.actionBtn} ${styles.danger}`}
									title='Xóa câu hỏi'
									aria-label={`Xóa câu hỏi ${i + 1}`}
									onClick={() => setQuestions((qs) => qs.filter((_, k) => k !== i))}
								>
									<TrashSvg />
								</button>
							</div>
						</div>
						<div className={styles.testQBody}>
							<QuestionImageField
								value={q.image}
								onChange={(url) => patch(i, { image: url })}
								upload={(file) => uploadSeminarTestImage(seminar.id, file)}
								disabled={saving}
							/>
							{q.options.map((o, j) => (
								<div
									key={j}
									className={`${styles.testOption} ${q.answer === j ? styles.testOptionCorrect : ''}`}
								>
									<input
										type='radio'
										name={`answer-${i}`}
										title='Đánh dấu là đáp án đúng'
										aria-label={`Đáp án đúng của câu ${i + 1}: phương án ${String.fromCharCode(65 + j)}`}
										checked={q.answer === j}
										onChange={() => patch(i, { answer: j })}
									/>
									<span className={styles.testOptionKey}>{String.fromCharCode(65 + j)}</span>
									<input
										className={styles.formInput}
										value={o}
										onChange={(e) =>
											patch(i, { options: q.options.map((x, k) => (k === j ? e.target.value : x)) })
										}
										aria-label={`Phương án ${String.fromCharCode(65 + j)} của câu ${i + 1}`}
										placeholder={`Phương án ${String.fromCharCode(65 + j)}`}
									/>
									{q.options.length > 2 && (
										<button
											type='button'
											className={styles.actionBtn}
											title='Xóa phương án'
											aria-label={`Xóa phương án ${String.fromCharCode(65 + j)} của câu ${i + 1}`}
											onClick={() =>
												patch(i, {
													options: q.options.filter((_, k) => k !== j),
													answer: q.answer === j ? -1 : q.answer > j ? q.answer - 1 : q.answer,
												})
											}
										>
											<XSvg />
										</button>
									)}
								</div>
							))}
							<button
								type='button'
								className={styles.testLinkBtn}
								onClick={() => patch(i, { options: [...q.options, ''] })}
							>
								<PlusSvg /> Thêm phương án
							</button>
						</div>
					</div>
				))}
				<button
					type='button'
					className={styles.testAddQ}
					onClick={() => setQuestions((qs) => [...qs, blank()])}
				>
					<PlusSvg /> Thêm câu hỏi
				</button>
			</Modal>
			{importing && (
				<ImportQuestionsModal
					onlyType='single_choice'
					onClose={() => setImporting(false)}
					onImport={handleImport}
				/>
			)}
		</>
	);
}

function SettingRow({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
	return (
		<div className={styles.testSettingRow}>
			<span className={styles.testSettingLabel}>
				{label}
				{help && <HelpTip>{help}</HelpTip>}
			</span>
			<div className={styles.testSettingControl}>
				<div className={styles.testSettingInputs}>{children}</div>
			</div>
		</div>
	);
}
