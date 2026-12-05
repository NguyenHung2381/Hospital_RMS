import { useState } from 'react';
import { EditSvg, TrashSvg, PlusSvg, CheckSvg } from '@/assets/icons';
import {
	Badge,
	Button,
	FileDropzone,
	HelpTip,
	Modal,
	QuestionImageField,
	QuestionImageView,
	QuestionText,
} from '../../../shared/components';
import { ImportTemplateNote } from '@/shared/components/Excel/ImportTemplateNote';
import { notify } from '../../../shared/utils/feedback';
// File Word mẫu (2 câu trắc nghiệm + 1 câu tự luận) — đọc được bằng chính parseQuestions
import questionTemplateUrl from '../assets/mau-nhap-cau-hoi.docx?url';
import { parseQuestions, type ParsedQuestion } from '../utils/parseQuestions';
import { dataUrlToFile, readQuestionFile } from '../utils/readQuestionFile';
import styles from '../pages/QuestionBank.module.css';
import m from '@/shared/components/Modal/Modal.module.css';

interface Row extends ParsedQuestion {
	include: boolean;
	editing?: boolean;
}

const blankRow = (): Row => ({
	number: null,
	question_text: '',
	question_type: 'single_choice',
	options: ['', '', '', ''],
	correctIndex: null,
	points: null,
	image: null,
	include: true,
	editing: true,
});

// Lỗi khiến câu chưa nhập được (null = hợp lệ) — cùng luật với form Thêm câu hỏi
function rowProblem(r: Row): string | null {
	if (!r.question_text.trim()) return 'Chưa có nội dung';
	if (r.points != null && !(r.points > 0)) return 'Điểm phải lớn hơn 0';
	if (r.question_type !== 'single_choice') return null;
	const opts = r.options.map((o) => o.trim());
	const filled = opts.filter(Boolean);
	if (filled.length < 2) return 'Cần ít nhất 2 phương án';
	if (new Set(filled).size !== filled.length) return 'Phương án trùng nhau';
	if (r.correctIndex == null || !opts[r.correctIndex]) return 'Chưa có đáp án';
	return null;
}

// Hình thay mới trong lúc sửa: giữ dạng data URI như hình trích từ Word, tải lên khi bấm Nhập
const readAsDataUrl = (file: File) =>
	new Promise<{ url: string }>((resolve, reject) => {
		const fr = new FileReader();
		fr.onload = () => resolve({ url: fr.result as string });
		fr.onerror = () => reject(new Error('Không đọc được ảnh'));
		fr.readAsDataURL(file);
	});

/** Câu đã chọn để nhập — image là File (hình trích từ Word), người gọi tự tải lên. */
export interface ImportedQuestion {
	question_type: ParsedQuestion['question_type'];
	question_text: string;
	options: string[];
	correctIndex: number | null;
	points: number;
	image: File | null;
}

/**
 * Đọc câu hỏi từ file Word/PDF ngay trên trình duyệt, cho xem lại / chọn đáp án,
 * rồi trả danh sách câu đã chọn cho onImport (ném lỗi = giữ modal mở).
 * Dùng cho ngân hàng câu hỏi Đào tạo, form đề thi của khóa học và bài kiểm tra cuối buổi Hội nghị.
 */
export function ImportQuestionsModal({
	onClose,
	onImport,
	onlyType,
	withPoints = true,
}: {
	onClose: () => void;
	onImport: (questions: ImportedQuestion[]) => Promise<void>;
	/** Chỉ nhận 1 loại câu (bài kiểm tra hội nghị / đề trắc nghiệm / đề tự luận) — câu loại khác trong file bị bỏ qua */
	onlyType?: ParsedQuestion['question_type'];
	/** Có điểm từng câu không (bài kiểm tra hội nghị chỉ đếm số câu đúng) */
	withPoints?: boolean;
}) {
	const [file, setFile] = useState<File | null>(null);
	const [rows, setRows] = useState<Row[] | null>(null);
	const [reading, setReading] = useState(false);
	const [saving, setSaving] = useState(false);
	const [defaultPoints, setDefaultPoints] = useState('1');

	const allowed = (q: ParsedQuestion) => !onlyType || q.question_type === onlyType;
	const typeLabel = (t: ParsedQuestion['question_type']) => (t === 'essay' ? 'tự luận' : 'trắc nghiệm');
	const otherLabel = onlyType && typeLabel(onlyType === 'essay' ? 'single_choice' : 'essay');

	const pick = async (f: File | null) => {
		setFile(f);
		setRows(null);
		if (!f) return;
		setReading(true);
		try {
			const parsed = parseQuestions(await readQuestionFile(f));
			if (!parsed.length) notify.error('Không tìm thấy câu hỏi nào — kiểm tra lại định dạng "Câu 1: ..." trong file');
			setRows(parsed.map((q) => ({ ...q, include: !!q.question_text && allowed(q) })));
		} catch (e) {
			notify.error((e as Error).message || 'Không đọc được file');
		} finally {
			setReading(false);
		}
	};

	const update = (i: number, patch: Partial<Row>) =>
		setRows((prev) => prev!.map((r, j) => (j === i ? { ...r, ...patch } : r)));
	const remove = (i: number) => setRows((prev) => prev!.filter((_, j) => j !== i));

	const chosen = rows?.filter((r) => r.include) ?? [];
	const invalid = chosen.filter((r) => rowProblem(r)).length;
	const allChosen = !!rows && rows.filter(allowed).every((r) => r.include);
	const skipped = rows?.filter((r) => !allowed(r)).length ?? 0;
	const imageCount = chosen.filter((r) => r.image).length;

	const save = async () => {
		setSaving(true);
		try {
			await onImport(
				chosen.map((r, i) => {
					// Bỏ phương án trống, đáp án dời theo (rowProblem đã chặn trùng/trống ở đáp án)
					const opts = r.question_type === 'single_choice' ? r.options.map((o) => o.trim()) : [];
					const options = opts.filter(Boolean);
					return {
						question_type: r.question_type,
						question_text: r.question_text.trim(),
						options,
						correctIndex:
							r.correctIndex != null && opts[r.correctIndex] ? options.indexOf(opts[r.correctIndex]) : null,
						points: r.points ?? (Number(defaultPoints) || 1),
						image: r.image ? dataUrlToFile(r.image, `cau-${r.number ?? i + 1}`) : null,
					};
				}),
			);
		} catch (e) {
			notify.error((e as Error).message);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={saving ? () => {} : onClose}
			title='Nhập câu hỏi từ file Word / PDF'
			size='xl'
			closeOnBackdrop={false}
			footer={
				<>
					<Button
						variant='secondary'
						onClick={onClose}
						disabled={saving}
					>
						Hủy
					</Button>
					<Button
						loading={saving}
						disabled={!chosen.length || invalid > 0 || reading}
						onClick={() => void save()}
					>
						Nhập {chosen.length} câu
					</Button>
				</>
			}
		>
			<div className={styles.form}>
				{!rows && (
					<ImportTemplateNote
						href={questionTemplateUrl}
						fileName='mau-nhap-cau-hoi.docx'
					>
						Mỗi câu bắt đầu bằng <b>"Câu 1:"</b>, phương án <b>A. B. C. D.</b> mỗi dòng một phương án, dòng{' '}
						<b>"Đáp án: B"</b> ghi đáp án đúng. Câu không có phương án là câu tự luận.
						{onlyType && ` Chỉ nhận câu ${typeLabel(onlyType)}.`}
					</ImportTemplateNote>
				)}
				<FileDropzone
					value={file}
					onChange={(f) => void pick(f)}
					accept='.docx,.pdf'
					hint='File Word (.docx) hoặc PDF, tối đa 20MB'
					maxSizeMB={20}
				/>
				{reading && <div className={styles.hint}>Đang đọc file...</div>}

				{rows && rows.length > 0 && (
					<>
						<div className={withPoints ? styles.row2 : undefined}>
							<div className={styles.hint}>
								Tìm thấy {rows.length} câu · đã chọn {chosen.length}
								{imageCount > 0 && ` · ${imageCount} câu có hình`}
								{skipped > 0 && ` · bỏ qua ${skipped} câu ${otherLabel}`}
								{invalid > 0 && (
									<span className={styles.error}> · {invalid} câu chưa hợp lệ — sửa hoặc bỏ chọn câu</span>
								)}
								{' · '}
								<button
									type='button'
									className={styles.linkBtn}
									onClick={() => setRows((prev) => prev!.map((r) => ({ ...r, include: !allChosen && allowed(r) })))}
								>
									{allChosen ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
								</button>
							</div>
							{withPoints && (
								<label className={styles.field}>
									Điểm mặc định (câu không ghi điểm)
									<input
										className={styles.input}
										type='number'
										min={0.5}
										step={0.5}
										value={defaultPoints}
										onChange={(e) => setDefaultPoints(e.target.value)}
									/>
								</label>
							)}
						</div>
						<div style={{ maxHeight: '55vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
							{rows.map((r, i) => {
								const problem = r.include ? rowProblem(r) : null;
								const opt = (oi: number) => String.fromCharCode(65 + oi);
								return (
									<div
										key={i}
										className={styles.importItem}
										style={{ opacity: r.include || r.editing ? 1 : 0.5 }}
									>
										<div className={styles.optionRow}>
											<input
												type='checkbox'
												checked={r.include}
												disabled={!allowed(r)}
												onChange={(e) => update(i, { include: e.target.checked })}
												aria-label='Chọn nhập câu này'
											/>
											<strong>Câu {r.number ?? i + 1}</strong>
											<Badge tone={r.question_type === 'essay' ? 'teal' : 'blue'}>
												{r.question_type === 'essay' ? 'Tự luận' : 'Trắc nghiệm'}
											</Badge>
											{withPoints && r.points != null && <span className={styles.muted}>{r.points} điểm</span>}
											{!allowed(r) && onlyType && (
												<Badge tone='gray'>Bỏ qua — chỉ nhận câu {typeLabel(onlyType)}</Badge>
											)}
											{problem && <Badge tone='red'>{problem}</Badge>}
											<span style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
												<button
													type='button'
													className={styles.actionBtn}
													title={r.editing ? 'Xong' : 'Sửa câu này'}
													aria-label={`${r.editing ? 'Xong sửa' : 'Sửa'} câu ${r.number ?? i + 1}`}
													onClick={() => update(i, { editing: !r.editing })}
												>
													{r.editing ? <CheckSvg /> : <EditSvg />}
												</button>
												<button
													type='button'
													className={styles.actionBtn}
													title='Xóa câu này khỏi danh sách'
													aria-label={`Xóa câu ${r.number ?? i + 1} khỏi danh sách`}
													onClick={() => remove(i)}
												>
													<TrashSvg />
												</button>
											</span>
										</div>

										{r.editing ? (
											<div className={styles.form}>
												<div className={withPoints ? styles.row2 : undefined}>
													<label className={styles.field}>
														Loại câu hỏi
														<select
															className={styles.input}
															value={r.question_type}
															onChange={(e) => {
																const t = e.target.value as Row['question_type'];
																update(i, {
																	question_type: t,
																	include: !onlyType || t === onlyType,
																	...(t === 'single_choice' && r.options.length < 2 && { options: ['', '', '', ''] }),
																});
															}}
														>
															<option value='single_choice'>Trắc nghiệm (1 đáp án đúng)</option>
															<option value='essay'>Tự luận</option>
														</select>
													</label>
													{withPoints && (
														<label className={styles.field}>
															Điểm
															<input
																className={styles.input}
																type='number'
																min={0.5}
																step={0.5}
																placeholder={`Mặc định (${defaultPoints || 1})`}
																value={r.points ?? ''}
																onChange={(e) => update(i, { points: e.target.value === '' ? null : Number(e.target.value) })}
															/>
														</label>
													)}
												</div>
												<label className={styles.field}>
													Nội dung câu hỏi
													<textarea
														className={styles.input}
														rows={3}
														value={r.question_text}
														onChange={(e) => update(i, { question_text: e.target.value })}
													/>
												</label>
												<QuestionImageField
													value={r.image}
													onChange={(image) => update(i, { image })}
													upload={readAsDataUrl}
												/>
												{r.question_type === 'single_choice' && (
													<div className={styles.field}>
														<span className={m.formLabelRow}>
															Phương án
															<HelpTip>Chọn ô tròn ở phương án đúng.</HelpTip>
														</span>
														{r.options.map((o, oi) => (
															<div
																key={oi}
																className={styles.optionRow}
															>
																<input
																	type='radio'
																	name={`edit-ans-${i}`}
																	checked={r.correctIndex === oi}
																	onChange={() => update(i, { correctIndex: oi })}
																	aria-label={`Phương án ${opt(oi)} đúng`}
																/>
																<input
																	className={styles.input}
																	aria-label={`Nội dung phương án ${opt(oi)}`}
																	placeholder={`Phương án ${opt(oi)}`}
																	value={o}
																	onChange={(e) =>
																		update(i, { options: r.options.map((p, j) => (j === oi ? e.target.value : p)) })
																	}
																/>
																{r.options.length > 2 && (
																	<button
																		type='button'
																		className={styles.actionBtn}
																		title='Bỏ phương án'
																		aria-label={`Bỏ phương án ${opt(oi)}`}
																		onClick={() =>
																			update(i, {
																				options: r.options.filter((_, j) => j !== oi),
																				correctIndex:
																					r.correctIndex == null || r.correctIndex === oi
																						? null
																						: r.correctIndex - (r.correctIndex > oi ? 1 : 0),
																			})
																		}
																	>
																		<TrashSvg />
																	</button>
																)}
															</div>
														))}
														<button
															type='button'
															className={styles.linkBtn}
															onClick={() => update(i, { options: [...r.options, ''] })}
														>
															<span className='icon-label'><PlusSvg aria-hidden='true' />Thêm phương án</span>
														</button>
													</div>
												)}
											</div>
										) : (
											<>
												<div className={styles.questionText}>
													{r.question_text ? <QuestionText text={r.question_text} /> : <em>(trống)</em>}
												</div>
												<QuestionImageView
													url={r.image}
													compact
												/>
												{r.question_type === 'single_choice' &&
													r.options.map((o, oi) => (
														<label
															key={oi}
															className={styles.optionRow}
														>
															<input
																type='radio'
																name={`ans-${i}`}
																checked={r.correctIndex === oi}
																onChange={() => update(i, { correctIndex: oi })}
															/>
															<span className={r.correctIndex === oi ? styles.optionCorrect : styles.muted}>
																{opt(oi)}. {o}
															</span>
														</label>
													))}
											</>
										)}
									</div>
								);
							})}
							<button
								type='button'
								className={styles.linkBtn}
								onClick={() => setRows((prev) => [...prev!, blankRow()])}
							>
								<span className='icon-label'>
									<PlusSvg aria-hidden='true' />
									Thêm câu hỏi
								</span>
							</button>
						</div>
					</>
				)}
			</div>
		</Modal>
	);
}
