import { useEffect, useMemo, useState } from 'react';
import { AlertSvg, InfoSvg, LayersSvg } from '@/assets/icons';
import { Badge, Modal, ModalActions } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { genderLabel } from '@/shared/utils/gender';
import { mergeTrainees, previewTraineeMerge } from '../api/traineeApi';
import type { TraineeMergeChoice, TraineeMergeMember, TraineeMergePreview, TraineeMergeResult } from '../types/trainee.type';
import styles from './TraineeMerge.module.css';

const FIELD_LABEL: Record<string, string> = {
	full_name: 'Họ và tên',
	dob: 'Ngày sinh',
	gender: 'Giới tính',
	national_id: 'CCCD',
	national_id_issued_date: 'Ngày cấp CCCD',
	national_id_issued_place: 'Nơi cấp CCCD',
	phone: 'Điện thoại',
	email: 'Email',
	address: 'Địa chỉ',
	permanent_address: 'Hộ khẩu thường trú',
	birth_province: 'Nơi sinh',
	trainee_type_id: 'Đối tượng',
	department_id: 'Khoa / phòng',
	workplace: 'Nơi công tác',
	position: 'Chức vụ',
	qualification: 'Trình độ',
	graduated_school: 'Trường đào tạo',
	graduated_year: 'Năm tốt nghiệp',
	graduated_date: 'Ngày tốt nghiệp',
	degree_issued_date: 'Ngày cấp bằng',
	avatar_url: 'Ảnh đại diện',
	legacy_code: 'Mã sổ thực hành cũ',
	notes: 'Ghi chú',
};
const DATE_FIELDS = new Set(['dob', 'national_id_issued_date', 'graduated_date', 'degree_issued_date']);
/** Ghi chú: mặc định ghép ghi chú của mọi hồ sơ (không gửi lựa chọn) */
const JOIN_NOTES = '__join__';

const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Giá trị hiển thị của 1 lựa chọn (tên đối tượng / khoa lấy từ hồ sơ có giá trị đó). */
function choiceText(field: string, c: TraineeMergeChoice, members: TraineeMergeMember[]) {
	const m = members.find((x) => x.id === c.trainee_id);
	if (c.value == null) return '—';
	if (DATE_FIELDS.has(field)) return formatDateVN(String(c.value));
	if (field === 'gender') return genderLabel(String(c.value)) || String(c.value);
	if (field === 'trainee_type_id') return m?.trainee_type_name ?? String(c.value);
	if (field === 'department_id') return m?.department_name ?? String(c.value);
	if (field === 'avatar_url') return 'Ảnh của hồ sơ này';
	return String(c.value);
}

/** Lựa chọn mặc định — như backend: hồ sơ giữ lại → hồ sơ tạo sớm nhất có giá trị. */
function defaultPick(field: string, choices: TraineeMergeChoice[], keepId: string) {
	if (field === 'notes') return JOIN_NOTES;
	return (choices.find((c) => c.trainee_id === keepId) ?? choices[0])?.trainee_id ?? '';
}

function MemberFacts({ m }: { m: TraineeMergeMember }) {
	const facts = [
		m.dob ? `Sinh ${formatDateVN(m.dob)}` : null,
		m.national_id ? `CCCD ${m.national_id}` : null,
		m.phone,
		m.email,
	].filter(Boolean);
	return <div className={styles.facts}>{facts.length ? facts.join(' · ') : 'Chưa có thông tin liên hệ'}</div>;
}

/** Số dữ liệu đi theo hồ sơ — chuyển sang hồ sơ giữ lại khi gộp. */
export function MemberData({ m }: { m: TraineeMergeMember }) {
	const parts = [
		m.enrollment_count ? `${m.enrollment_count} ghi danh` : null,
		m.document_count ? `${m.document_count} hồ sơ PDF` : null,
		m.fingerprint_count ? `${m.fingerprint_count} vân tay` : null,
	].filter(Boolean);
	return (
		<div className={styles.dataLine}>
			{m.account_granted || m.user_id ? (
				<Badge
					tone='green'
					dot
				>
					Có tài khoản
				</Badge>
			) : null}
			<span>{parts.length ? parts.join(' · ') : 'Chưa có ghi danh / hồ sơ'}</span>
		</div>
	);
}

/**
 * Gộp các hồ sơ học viên trùng vào 1 hồ sơ: chọn hồ sơ giữ lại, chọn giá trị cho các trường
 * khác nhau. Backend: POST /trainees/merge/preview rồi POST /trainees/merge.
 */
export function TraineeMergeModal({
	traineeIds,
	onClose,
	onMerged,
}: {
	traineeIds: string[];
	onClose: () => void;
	onMerged: (r: TraineeMergeResult) => void;
}) {
	const [data, setData] = useState<TraineeMergePreview | null>(null);
	const [error, setError] = useState('');
	const [keepId, setKeepId] = useState('');
	// Lựa chọn tay của từng trường (không có = mặc định theo hồ sơ giữ lại)
	const [picks, setPicks] = useState<Record<string, string>>({});
	const [saving, setSaving] = useState(false);
	const idsKey = traineeIds.join(',');

	useEffect(() => {
		let stale = false;
		previewTraineeMerge(idsKey.split(','))
			.then((r) => {
				if (stale) return;
				setData(r);
				setKeepId(r.suggested_keep_id ?? r.members[0]?.id ?? '');
			})
			.catch((e) => {
				if (!stale) setError(errMsg(e, 'Không tải được thông tin học viên'));
			});
		return () => {
			stale = true;
		};
	}, [idsKey]);

	const members = useMemo(() => data?.members ?? [], [data]);
	const fields = Object.entries(data?.field_choices ?? {});
	const pickOf = (f: string, choices: TraineeMergeChoice[]) => picks[f] ?? defaultPick(f, choices, keepId);
	const keep = members.find((m) => m.id === keepId);
	const others = members.filter((m) => m.id !== keepId);
	const blocked = !!data?.blockers.length;

	const totals = others.reduce(
		(s, m) => ({
			enrollments: s.enrollments + m.enrollment_count,
			documents: s.documents + m.document_count,
			fingers: s.fingers + m.fingerprint_count,
			account: s.account || !!m.user_id,
		}),
		{ enrollments: 0, documents: 0, fingers: 0, account: false },
	);
	const movedParts = [
		totals.enrollments ? `${totals.enrollments} lượt ghi danh` : null,
		totals.documents ? `${totals.documents} hồ sơ PDF` : null,
		totals.fingers ? `vân tay (ngón hồ sơ giữ lại chưa có)` : null,
		totals.account ? 'tài khoản đăng nhập' : null,
	].filter(Boolean);

	const submit = async () => {
		if (!keep || blocked) return;
		const chosen: Record<string, string> = {};
		for (const [f, choices] of fields) {
			const p = pickOf(f, choices);
			if (p && p !== JOIN_NOTES) chosen[f] = p;
		}
		setSaving(true);
		try {
			const r = await mergeTrainees(
				keep.id,
				others.map((m) => m.id),
				chosen,
			);
			showToast('success', `Đã gộp ${r.merged_ids.length} hồ sơ vào ${keep.full_name} (${keep.id})`);
			onMerged(r);
		} catch (e) {
			showToast('error', errMsg(e, 'Gộp học viên thất bại'));
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			size='xl'
			icon={<LayersSvg />}
			title='Gộp học viên trùng'
			subtitle={data ? `${members.length} hồ sơ → 1 hồ sơ` : undefined}
			closeOnBackdrop={!saving}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={submit}
					loading={saving}
					disabled={!data || blocked || !keep}
					confirmIcon={<LayersSvg />}
					confirmLabel='Gộp vào hồ sơ đã chọn'
				/>
			}
		>
			{error ? (
				<div className={styles.blocker}>
					<AlertSvg />
					<div>{error}</div>
				</div>
			) : !data ? (
				<div className={styles.loading}>Đang tải thông tin học viên…</div>
			) : (
				<div className={styles.body}>
					{data.blockers.length > 0 && (
						<div
							className={styles.blocker}
							role='alert'
						>
							<AlertSvg />
							<div>
								<strong>Chưa gộp được</strong>
								<ul>
									{data.blockers.map((b) => (
										<li key={b}>{b}</li>
									))}
								</ul>
							</div>
						</div>
					)}
					{data.warnings.length > 0 && (
						<div className={styles.warning}>
							<AlertSvg />
							<div>
								<strong>Kiểm tra kỹ trước khi gộp</strong>
								<ul>
									{data.warnings.map((w) => (
										<li key={w}>{w}</li>
									))}
								</ul>
							</div>
						</div>
					)}

					<section>
						<h3 className={styles.sectionTitle}>Hồ sơ giữ lại</h3>
						<p className={styles.sectionHint}>
							Các hồ sơ còn lại được gộp vào hồ sơ này rồi ẩn khỏi danh sách.
						</p>
						<div
							className={styles.memberGrid}
							role='radiogroup'
							aria-label='Chọn hồ sơ giữ lại'
						>
							{members.map((m) => {
								const active = m.id === keepId;
								return (
									<label
										key={m.id}
										className={`${styles.memberCard} ${active ? styles.memberCardActive : ''}`}
									>
										<input
											type='radio'
											name='merge-keep'
											className={styles.radio}
											checked={active}
											onChange={() => {
												setKeepId(m.id);
												setPicks({});
											}}
										/>
										<div className={styles.memberHead}>
											<span className={styles.memberName}>{m.full_name}</span>
											<Badge tone={active ? 'green' : 'gray'}>{active ? 'Giữ lại' : 'Gộp vào'}</Badge>
										</div>
										<div className={styles.memberId}>
											{m.id} · tạo {formatDateVN(m.created_at)}
										</div>
										<MemberFacts m={m} />
										<MemberData m={m} />
									</label>
								);
							})}
						</div>
					</section>

					<section>
						<h3 className={styles.sectionTitle}>Thông tin khác nhau</h3>
						{fields.length === 0 ? (
							<p className={styles.sectionHint}>
								Các hồ sơ không có trường nào mâu thuẫn — trường trống của hồ sơ giữ lại được điền từ hồ sơ khác.
							</p>
						) : (
							<>
								<p className={styles.sectionHint}>
									Chọn giá trị giữ lại cho từng trường. Trường không liệt kê ở đây: giữ của hồ sơ giữ lại, trống thì
									lấy từ hồ sơ khác.
								</p>
								<div className={styles.fieldList}>
									{fields.map(([f, choices]) => {
										const current = pickOf(f, choices);
										return (
											<fieldset
												key={f}
												className={styles.fieldRow}
											>
												<legend className={styles.fieldLabel}>{FIELD_LABEL[f] ?? f}</legend>
												<div className={styles.choiceList}>
													{choices.map((c) => (
														<label
															key={c.trainee_id}
															className={`${styles.choice} ${current === c.trainee_id ? styles.choiceActive : ''}`}
														>
															<input
																type='radio'
																name={`merge-field-${f}`}
																className={styles.radio}
																checked={current === c.trainee_id}
																onChange={() => setPicks((p) => ({ ...p, [f]: c.trainee_id }))}
															/>
															<span className={styles.choiceValue}>{choiceText(f, c, members)}</span>
															<span className={styles.choiceSrc}>{c.trainee_id}</span>
														</label>
													))}
													{f === 'notes' && (
														<label className={`${styles.choice} ${current === JOIN_NOTES ? styles.choiceActive : ''}`}>
															<input
																type='radio'
																name='merge-field-notes'
																className={styles.radio}
																checked={current === JOIN_NOTES}
																onChange={() => setPicks((p) => ({ ...p, notes: JOIN_NOTES }))}
															/>
															<span className={styles.choiceValue}>Ghép tất cả ghi chú</span>
														</label>
													)}
												</div>
											</fieldset>
										);
									})}
								</div>
							</>
						)}
					</section>

					{keep && others.length > 0 && (
						<div className={styles.summary}>
							<InfoSvg />
							<div>
								{movedParts.length ? (
									<>
										Chuyển sang <strong>{keep.full_name}</strong> ({keep.id}): {movedParts.join(', ')}.{' '}
									</>
								) : (
									<>Các hồ sơ gộp vào chưa có ghi danh, hồ sơ PDF hay tài khoản. </>
								)}
								{others.length === 1 ? 'Hồ sơ' : `${others.length} hồ sơ`}{' '}
								{others.map((m) => m.id).join(', ')} sẽ bị ẩn khỏi danh sách và tắt trên máy chấm công. Không hoàn
								tác được trên giao diện.
							</div>
						</div>
					)}
				</div>
			)}
		</Modal>
	);
}
