import { FormField } from '@/shared/components/Input/FormField';
import { Modal, ModalActions } from '@/shared/components';
import { useId, useState } from 'react';
import { PlusSvg, TrashSvg } from '@/assets/icons';
import type { SimpleRole } from '../api/surveyApi';
import type {
	QuestionFormData,
	QuestionType,
	Survey,
	SurveyFormData,
	SurveyStatus,
} from '../types/survey.type';
import { EMPTY_FORM } from '../hooks/useSurvey';
import styles from '../pages/Survey.module.css';
import m from '@/shared/components/Modal/Modal.module.css';
import { nextTempId } from '@/shared/utils/helper';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

const STATUS_OPTIONS: { value: SurveyStatus; label: string }[] = [
	{ value: 'draft', label: 'Nháp' },
	{ value: 'active', label: 'Đang mở' },
	{ value: 'closed', label: 'Đã đóng' },
];

const QUESTION_TYPE_OPTIONS: { value: QuestionType; label: string }[] = [
	{ value: 'single_choice', label: 'Chọn 1 đáp án' },
	{ value: 'multi_choice', label: 'Chọn nhiều đáp án' },
	{ value: 'text', label: 'Tự luận ngắn' },
];


function toForm(item?: Survey): SurveyFormData {
	if (!item) return EMPTY_FORM;
	return {
		title: item.title,
		description: item.description ?? '',
		status: item.status,
		target_role: item.target_role ?? '',
		questions: (item.questions ?? []).map((q) => ({
			tempId: q.id,
			question_text: q.question_text,
			question_type: q.question_type,
			options: q.options && q.options.length ? q.options : [''],
		})),
	};
}

export function SurveyFormModal({
	mode,
	item,
	roles,
	onClose,
	onSave,
	loading,
}: {
	mode: 'add' | 'edit';
	item?: Survey;
	roles: SimpleRole[];
	onClose: () => void;
	onSave: (d: SurveyFormData) => void;
	loading: boolean;
}) {
	const questionsLabelId = useId();
	const [form, setForm] = useState<SurveyFormData>(toForm(item));
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(form);
	// 'title' hoặc tempId của câu hỏi lỗi
	const [errors, setErrors] = useState<Record<string, string>>({});

	const setField = <K extends keyof SurveyFormData>(k: K, val: SurveyFormData[K]) => {
		setForm((f) => ({ ...f, [k]: val }));
		setErrors((er) => ({ ...er, [k as string]: '' }));
	};

	const addQuestion = () =>
		setForm((f) => ({
			...f,
			questions: [
				...f.questions,
				{ tempId: nextTempId(), question_text: '', question_type: 'single_choice', options: [''] },
			],
		}));

	const removeQuestion = (tempId: string) =>
		setForm((f) => ({ ...f, questions: f.questions.filter((q) => q.tempId !== tempId) }));

	const updateQuestion = (tempId: string, patch: Partial<QuestionFormData>) => {
		setErrors((er) => (er[tempId] ? { ...er, [tempId]: '' } : er));
		setForm((f) => ({
			...f,
			questions: f.questions.map((q) => (q.tempId === tempId ? { ...q, ...patch } : q)),
		}));
	};

	const addOption = (tempId: string) =>
		updateQuestion(tempId, {
			options: [...(form.questions.find((q) => q.tempId === tempId)?.options ?? []), ''],
		});

	const setOption = (tempId: string, idx: number, val: string) => {
		const q = form.questions.find((x) => x.tempId === tempId);
		if (!q) return;
		const options = [...q.options];
		options[idx] = val;
		updateQuestion(tempId, { options });
	};

	const removeOption = (tempId: string, idx: number) => {
		const q = form.questions.find((x) => x.tempId === tempId);
		if (!q) return;
		updateQuestion(tempId, { options: q.options.filter((_, i) => i !== idx) });
	};

	const validate = () => {
		const err: Record<string, string> = {};
		if (!form.title.trim()) err.title = 'Vui lòng nhập tên khảo sát';
		for (const q of form.questions) {
			if (!q.question_text.trim()) err[q.tempId] = 'Vui lòng nhập nội dung câu hỏi';
			// Câu chọn đáp án phải có ít nhất 2 lựa chọn (khớp kiểm tra ở backend)
			else if (q.question_type !== 'text' && q.options.filter((o) => o.trim()).length < 2)
				err[q.tempId] = 'Câu hỏi chọn đáp án cần ít nhất 2 lựa chọn';
		}
		setErrors(err);
		return Object.values(err).every((v) => !v);
	};

	const handleSave = () => {
		if (!validate()) return;
		onSave(form);
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			title={mode === 'add' ? 'Tạo khảo sát mới' : 'Chỉnh sửa khảo sát'}
			subtitle={mode === 'add' ? undefined : item?.title}
			className={`${styles.modal} ${styles.modalLg}`}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={handleSave}
					loading={loading}
					confirmLabel={mode === 'add' ? 'Tạo khảo sát' : 'Lưu thay đổi'}
				/>
			}
		>
			<FormField
				label='Tên khảo sát'
				required
				error={errors.title}
			>
				<input
					className={`${styles.formInput} ${errors.title ? styles.inputError : ''}`}
					value={form.title}
					onChange={(e) => setField('title', e.target.value)}
					placeholder='VD: Khảo sát mức độ hài lòng khóa đào tạo'
				/>
			</FormField>

			<div className={styles.formRow}>
				<FormField label='Trạng thái'>
					<select
						className={styles.formInput}
						value={form.status}
						onChange={(e) => setField('status', e.target.value as SurveyStatus)}
					>
						{STATUS_OPTIONS.map((s) => (
							<option
								key={s.value}
								value={s.value}
							>
								{s.label}
							</option>
						))}
					</select>
				</FormField>
				<FormField label='Đối tượng (vai trò)'>
					<select
						className={styles.formInput}
						value={form.target_role}
						onChange={(e) => setField('target_role', e.target.value)}
					>
						<option value=''>— Tất cả mọi người —</option>
						{roles.map((r) => (
							<option
								key={r.id}
								value={r.id}
							>
								{r.name}
							</option>
						))}
					</select>
				</FormField>
			</div>

			<FormField label='Mô tả'>
				<textarea
					className={styles.formTextarea}
					value={form.description}
					onChange={(e) => setField('description', e.target.value)}
					rows={2}
					placeholder='Mục đích, hướng dẫn thêm...'
				/>
			</FormField>

			<div className={styles.itemsSection} role='group' aria-labelledby={questionsLabelId}>
				<div className={styles.itemsSectionHeader}>
					<span className={styles.formLabel} id={questionsLabelId}>Câu hỏi</span>
				</div>
				{form.questions.length === 0 && (
					<div className={styles.emptyItems}>Chưa có câu hỏi nào</div>
				)}
				{form.questions.map((q, qi) => (
					<div
						key={q.tempId}
						className={styles.questionCard}
						role='group'
						aria-label={`Câu hỏi ${qi + 1}`}
					>
						<div className={styles.questionHeadRow}>
							<input
								className={styles.formInput}
								aria-label={`Nội dung câu hỏi ${qi + 1}`}
								placeholder={`Câu hỏi ${qi + 1}`}
								value={q.question_text}
								onChange={(e) => updateQuestion(q.tempId, { question_text: e.target.value })}
							/>
							<select
								className={styles.formInput}
								aria-label={`Loại câu hỏi ${qi + 1}`}
								value={q.question_type}
								onChange={(e) =>
									updateQuestion(q.tempId, {
										question_type: e.target.value as QuestionType,
										options: e.target.value === 'text' ? [] : q.options.length ? q.options : [''],
									})
								}
							>
								{QUESTION_TYPE_OPTIONS.map((t) => (
									<option
										key={t.value}
										value={t.value}
									>
										{t.label}
									</option>
								))}
							</select>
							<button
								type='button'
								className={styles.itemRemoveBtn}
								onClick={() => removeQuestion(q.tempId)}
								title='Xóa câu hỏi'
								aria-label={`Xóa câu hỏi ${qi + 1}`}
							>
								<TrashSvg />
							</button>
						</div>

						{q.question_type !== 'text' && (
							<div className={styles.optionsList}>
								{q.options.map((opt, oi) => (
									<div
										key={oi}
										className={styles.optionRow}
									>
										<input
											className={styles.formInput}
											aria-label={`Lựa chọn ${oi + 1} của câu hỏi ${qi + 1}`}
											placeholder={`Lựa chọn ${oi + 1}`}
											value={opt}
											onChange={(e) => setOption(q.tempId, oi, e.target.value)}
										/>
										<button
											type='button'
											className={styles.itemRemoveBtn}
											onClick={() => removeOption(q.tempId, oi)}
											title='Xóa lựa chọn'
											aria-label={`Xóa lựa chọn ${oi + 1} của câu hỏi ${qi + 1}`}
										>
											<TrashSvg />
										</button>
									</div>
								))}
								<button
									type='button'
									className={styles.addOptionBtn}
									onClick={() => addOption(q.tempId)}
								>
									<span className='icon-label'><PlusSvg aria-hidden='true' />Thêm lựa chọn</span>
								</button>
							</div>
						)}
						{errors[q.tempId] && (
							<span
								className={m.fieldError}
								role='alert'
							>
								{errors[q.tempId]}
							</span>
						)}
					</div>
				))}
				<button
					type='button'
					className={styles.addItemBtn}
					onClick={addQuestion}
				>
					<PlusSvg /> Thêm câu hỏi
				</button>
			</div>
		</Modal>
	);
}
