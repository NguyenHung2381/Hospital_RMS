import { useEffect, useState } from 'react';
import { BadgeSvg, XSvg } from '@/assets/icons';
import { DatePicker, FormField, Modal, ModalActions } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { toIsoDate } from '@/shared/utils/formatDate';
import {
	createCertificate,
	removeCertificateFile,
	searchEthicsTopics,
	updateCertificate,
	uploadCertificateFile,
} from '../api/ethicsApi';
import {
	EMPTY_FILE_FIELD,
	type CertificateFileKind,
	type CertificateFormData,
	type EthicsCertificate,
	type FileFieldValue,
	type TopicOption,
} from '../types/ethics.type';
import { FileField, type OpenFile } from './EthicsFileParts';
import styles from '../pages/EthicsCouncil.module.css';

const toForm = (c: EthicsCertificate | null): CertificateFormData => ({
	meeting_date: toIsoDate(c?.meeting_date ?? null),
	minutes_title: c?.minutes_title ?? '',
	certificate_no: c?.certificate_no ?? '',
	topic_code: c?.topic_code ?? '',
	topic_content: c?.topic_content ?? '',
	topic_id: c?.topic_id ?? '',
	note: c?.note ?? '',
});

const FILE_LABEL: Record<CertificateFileKind, string> = {
	minutes: 'file biên bản',
	certificate: 'file giấy chứng nhận',
	research: 'file hồ sơ nghiên cứu',
};
const CURRENT_FILE = {
	minutes: 'minutes_file',
	certificate: 'certificate_file',
	research: 'research_file',
} as const satisfies Record<CertificateFileKind, keyof EthicsCertificate>;

/**
 * Thêm / sửa giấy chứng nhận Hội đồng Đạo đức: buổi họp + biên bản (kèm file), số giấy,
 * mã + nội dung đề tài (kèm file giấy chứng nhận, file hồ sơ nghiên cứu). Khi thêm mới có
 * thể chép buổi họp / biên bản từ giấy trước (`copyFrom`) — một buổi họp thường duyệt nhiều
 * đề tài.
 */
export function CertificateFormModal({
	certificate,
	copyFrom,
	onClose,
	onSaved,
	onOpenFile,
}: {
	/** null = thêm mới */
	certificate: EthicsCertificate | null;
	/** Thêm mới: điền sẵn ngày họp / biên bản của giấy này */
	copyFrom?: EthicsCertificate | null;
	onClose: () => void;
	onSaved: () => void;
	onOpenFile: OpenFile;
}) {
	const [initial] = useState<CertificateFormData>(() =>
		certificate
			? toForm(certificate)
			: {
					...toForm(null),
					...(copyFrom
						? {
								meeting_date: toIsoDate(copyFrom.meeting_date),
								minutes_title: copyFrom.minutes_title ?? '',
							}
						: {}),
				},
	);
	const [form, setForm] = useState<CertificateFormData>(initial);
	const [topic, setTopic] = useState<TopicOption | null>(
		certificate?.topic_id ? { id: certificate.topic_id, title: certificate.topic_title ?? '' } : null,
	);
	const [files, setFiles] = useState<Record<CertificateFileKind, FileFieldValue>>({
		minutes: EMPTY_FILE_FIELD,
		certificate: EMPTY_FILE_FIELD,
		research: EMPTY_FILE_FIELD,
	});
	const [error, setError] = useState('');
	const [saving, setSaving] = useState(false);

	const set = (f: keyof CertificateFormData, v: string) => setForm((x) => ({ ...x, [f]: v }));
	const setFile = (kind: CertificateFileKind) => (v: FileFieldValue) => setFiles((x) => ({ ...x, [kind]: v }));
	const dirty =
		JSON.stringify(form) !== JSON.stringify(initial) || Object.values(files).some((f) => !!f.newFile || f.remove);

	const submit = async () => {
		if (!form.topic_content.trim()) return setError('Vui lòng nhập nội dung đề tài được chứng nhận');
		setSaving(true);
		let saved: EthicsCertificate;
		try {
			saved = certificate ? await updateCertificate(certificate.id, form) : await createCertificate(form);
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Lưu thất bại');
			setSaving(false);
			return;
		}
		const name = saved.certificate_no ? `giấy chứng nhận ${saved.certificate_no}` : 'giấy chứng nhận';
		const failed: string[] = [];
		for (const kind of ['minutes', 'certificate', 'research'] as const) {
			const f = files[kind];
			const had = certificate?.[CURRENT_FILE[kind]];
			try {
				if (f.newFile) await uploadCertificateFile(saved.id, kind, f.newFile);
				else if (f.remove && had) await removeCertificateFile(saved.id, kind);
			} catch (err) {
				failed.push(`${FILE_LABEL[kind]} (${err instanceof Error ? err.message : 'lỗi'})`);
			}
		}
		if (failed.length) showToast('error', `Đã lưu ${name} nhưng chưa cập nhật được ${failed.join(', ')}`);
		else showToast('success', `Đã lưu ${name}`);
		setSaving(false);
		onSaved();
		onClose();
	};

	return (
		<Modal
			open
			onClose={onClose}
			dirty={dirty}
			icon={<BadgeSvg />}
			title={certificate ? 'Sửa giấy chứng nhận' : 'Thêm giấy chứng nhận'}
			subtitle={
				certificate
					? (certificate.certificate_no ?? 'Hội đồng Đạo đức')
					: copyFrom
						? 'Đã điền sẵn buổi họp và biên bản từ giấy trước'
						: 'Hội đồng Đạo đức'
			}
			className={`${styles.modal} ${styles.modalWide}`}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => void submit()}
					loading={saving}
					confirmLabel={certificate ? 'Lưu thay đổi' : 'Thêm giấy chứng nhận'}
				/>
			}
		>
			<section className={styles.formSection}>
				<h3 className={styles.formSectionTitle}>Họp hội đồng & biên bản</h3>
				<div className={styles.formGrid2}>
					<FormField label='Ngày họp hội đồng'>
						<DatePicker
							value={form.meeting_date}
							onChange={(v) => set('meeting_date', v)}
						/>
					</FormField>
					<FormField label='Tên biên bản'>
						<input
							className={styles.formInput}
							value={form.minutes_title}
							maxLength={500}
							placeholder='VD: Biên bản họp Hội đồng Đạo đức phiên 03/2026'
							onChange={(e) => set('minutes_title', e.target.value)}
						/>
					</FormField>
					<FormField
						label='File biên bản'
						style={{ gridColumn: '1 / -1' }}
					>
						<FileField
							current={certificate?.minutes_file ?? null}
							value={files.minutes}
							onChange={setFile('minutes')}
							onOpen={onOpenFile}
							disabled={saving}
						/>
					</FormField>
				</div>
			</section>

			<section className={styles.formSection}>
				<h3 className={styles.formSectionTitle}>Giấy chứng nhận</h3>
				<div className={styles.formGrid2}>
					<FormField label='Số giấy chứng nhận'>
						<input
							className={styles.formInput}
							value={form.certificate_no}
							maxLength={100}
							placeholder='VD: 03/2026/GCN-HĐĐĐ'
							onChange={(e) => set('certificate_no', e.target.value)}
						/>
					</FormField>
					<FormField label='Mã đề tài'>
						<input
							className={styles.formInput}
							value={form.topic_code}
							maxLength={50}
							placeholder='VD: NCKH.2026.15'
							onChange={(e) => set('topic_code', e.target.value)}
						/>
					</FormField>
					<FormField
						label='Đề tài trong hệ thống'
						hint='Không bắt buộc — chọn đề tài thì tự điền mã và nội dung còn trống; đề tài ngoài viện thì để trống và gõ mã ở trên'
						style={{ gridColumn: '1 / -1' }}
					>
						<TopicPicker
							value={topic}
							onChange={(t) => {
								// Mã đề tài đang trống hoặc là mã của đề tài liên kết cũ ⇒ điền mã mới
								if (t && (!form.topic_code.trim() || form.topic_code === topic?.id)) set('topic_code', t.id);
								setTopic(t);
								set('topic_id', t?.id ?? '');
								if (t && !form.topic_content.trim()) {
									set('topic_content', t.title);
									setError('');
								}
							}}
						/>
					</FormField>
					<FormField
						label='Nội dung đề tài chứng nhận'
						required
						error={error}
						style={{ gridColumn: '1 / -1' }}
					>
						<textarea
							className={styles.formTextarea}
							value={form.topic_content}
							rows={3}
							maxLength={4000}
							placeholder='Tên / nội dung đề tài được Hội đồng chứng nhận'
							onChange={(e) => {
								set('topic_content', e.target.value);
								setError('');
							}}
						/>
					</FormField>
					<FormField
						label='File giấy chứng nhận'
						style={{ gridColumn: '1 / -1' }}
					>
						<FileField
							current={certificate?.certificate_file ?? null}
							value={files.certificate}
							onChange={setFile('certificate')}
							onOpen={onOpenFile}
							disabled={saving}
						/>
					</FormField>
					<FormField
						label='File hồ sơ nghiên cứu'
						style={{ gridColumn: '1 / -1' }}
					>
						<FileField
							current={certificate?.research_file ?? null}
							value={files.research}
							onChange={setFile('research')}
							onOpen={onOpenFile}
							disabled={saving}
						/>
					</FormField>
					<FormField
						label='Ghi chú'
						style={{ gridColumn: '1 / -1' }}
					>
						<input
							className={styles.formInput}
							value={form.note}
							maxLength={1000}
							onChange={(e) => set('note', e.target.value)}
						/>
					</FormField>
				</div>
			</section>
		</Modal>
	);
}

/** Tìm đề tài theo mã / tên (không dấu) để liên kết; đã chọn thì hiện thẻ + nút bỏ. */
function TopicPicker({
	value,
	onChange,
	id,
}: {
	value: TopicOption | null;
	onChange: (t: TopicOption | null) => void;
	id?: string;
}) {
	const [q, setQ] = useState('');
	// Kết quả gắn với từ khoá đã tìm — gõ tiếp thì kết quả cũ không hiện nhầm
	const [found, setFound] = useState<{ q: string; items: TopicOption[] }>({ q: '', items: [] });

	useEffect(() => {
		const s = q.trim();
		if (s.length < 2) return;
		let alive = true;
		const t = setTimeout(() => {
			searchEthicsTopics(s)
				.then((items) => alive && setFound({ q: s, items }))
				.catch(() => alive && setFound({ q: s, items: [] }));
		}, 300);
		return () => {
			alive = false;
			clearTimeout(t);
		};
	}, [q]);

	if (value)
		return (
			<div className={styles.topicChip}>
				<span className={styles.topicChipText}>
					<span className={styles.topicId}>{value.id}</span> {value.title}
				</span>
				<button
					type='button'
					className={styles.topicChipRemove}
					onClick={() => onChange(null)}
					aria-label='Bỏ liên kết đề tài'
					title='Bỏ liên kết đề tài'
				>
					<XSvg aria-hidden='true' />
				</button>
			</div>
		);

	const s = q.trim();
	const loading = found.q !== s;
	const results = loading ? [] : found.items;
	return (
		<div className={styles.topicPicker}>
			<input
				id={id}
				className={styles.formInput}
				value={q}
				placeholder='Gõ mã hoặc tên đề tài để tìm'
				onChange={(e) => setQ(e.target.value)}
				role='combobox'
				aria-expanded={s.length >= 2}
				aria-controls='ethics-topic-results'
				aria-autocomplete='list'
			/>
			{s.length >= 2 && (
				<ul
					id='ethics-topic-results'
					className={styles.topicResults}
					role='listbox'
				>
					{loading ? (
						<li className={styles.topicHint}>Đang tìm...</li>
					) : results.length ? (
						results.map((t) => (
							<li
								key={t.id}
								role='option'
								aria-selected='false'
							>
								<button
									type='button'
									className={styles.topicOption}
									onClick={() => {
										onChange(t);
										setQ('');
									}}
								>
									<span className={styles.topicId}>{t.id}</span> {t.title}
								</button>
							</li>
						))
					) : (
						<li className={styles.topicHint}>Không thấy đề tài phù hợp</li>
					)}
				</ul>
			)}
		</div>
	);
}
