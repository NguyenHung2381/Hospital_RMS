import { useId } from 'react';
import type { SimpleItem } from '../../topics/api/topicApi';
import type { Topic } from '../../topics/types/topic.type';
import { lookup } from '../../topics/utils/topicHelpers';
import { Badge } from '@/shared/components';
import styles from '../pages/TopicDetail.module.css';
import type { InfoForm } from '../types/topicDetail.type';
import { STATUS_CFG } from '../types/topicDetail.type';
import { formatStamp } from '@/shared/utils/formatDate';

type Meta = {
	categories: SimpleItem[];
	levels: SimpleItem[];
	rounds: SimpleItem[];
	departments: SimpleItem[];
};

type Props = {
	topic: Topic;
	/** Số người trong danh sách thành viên đang hiển thị — API chi tiết không trả member_count */
	memberCount: number;
	meta: Meta;
	canEditTitle: boolean;
	canEditInfo: boolean;
	editingInfo: boolean;
	setEditingInfo: (v: boolean) => void;
	infoForm: InfoForm;
	setInfoForm: React.Dispatch<React.SetStateAction<InfoForm>>;
	savingInfo: boolean;
	infoErr: string;
	startEditInfo: () => void;
	handleSaveInfo: () => void;
};

export default function InfoTab({
	topic,
	memberCount,
	meta,
	canEditTitle,
	canEditInfo,
	editingInfo,
	setEditingInfo,
	infoForm,
	setInfoForm,
	savingInfo,
	infoErr,
	startEditInfo,
	handleSaveInfo,
}: Props) {
	const uid = useId();
	const statusCfg = STATUS_CFG[topic.status] ?? STATUS_CFG.submitted;

	if (editingInfo) {
		return (
			<div className={styles.infoEditForm}>
				<div>
					<label htmlFor={`${uid}-f1`} className={styles.infoLabel}>Tên đề tài *</label>
					<input
						id={`${uid}-f1`}
						className={styles.formInput}
						value={infoForm.title}
						disabled={!canEditTitle}
						onChange={(e) =>
							setInfoForm((f) => ({ ...f, title: e.target.value }))
						}
					/>
				</div>
				<div className={styles.infoEditRow}>
					<div style={{ flex: 1 }}>
						{/* Cấp độ lấy theo đợt — chỉ hiển thị, đổi ở cấu hình đợt */}
						<label htmlFor={`${uid}-f2`} className={styles.infoLabel}>Cấp độ (theo đợt)</label>
						<select
							id={`${uid}-f2`}
							className={styles.formInput}
							value={infoForm.level_id}
							disabled
						>
							<option value=''>— Chọn cấp độ —</option>
							{meta.levels.map((l) => (
								<option
									key={l.id}
									value={l.id}
								>
									{l.name}
								</option>
							))}
						</select>
					</div>
					<div style={{ flex: 1 }}>
						<label htmlFor={`${uid}-f3`} className={styles.infoLabel}>Phân loại</label>
						<select
							id={`${uid}-f3`}
							className={styles.formInput}
							value={infoForm.category_id}
							disabled={!canEditInfo}
							onChange={(e) =>
								setInfoForm((f) => ({ ...f, category_id: e.target.value }))
							}
						>
							<option value=''>— Chọn phân loại —</option>
							{meta.categories.map((c) => (
								<option
									key={c.id}
									value={c.id}
								>
									{c.name}
								</option>
							))}
						</select>
					</div>
				</div>
				<div>
					<label htmlFor={`${uid}-f4`} className={styles.infoLabel}>Mô tả / Tóm tắt</label>
					<textarea
						id={`${uid}-f4`}
						className={styles.formInput}
						rows={4}
						style={{ resize: 'vertical' }}
						value={infoForm.description}
						disabled={!canEditInfo}
						onChange={(e) =>
							setInfoForm((f) => ({ ...f, description: e.target.value }))
						}
					/>
				</div>
				{infoErr && <p className={styles.infoEditErr}>{infoErr}</p>}
				<div className={styles.infoEditActions}>
					<button
						type='button'
						className={styles.btnPrimary}
						onClick={handleSaveInfo}
						disabled={savingInfo}
					>
						{savingInfo ? 'Đang lưu...' : 'Lưu thay đổi'}
					</button>
					<button
						type='button'
						className={styles.btnSecondary}
						onClick={() => setEditingInfo(false)}
						disabled={savingInfo}
					>
						Hủy
					</button>
				</div>
			</div>
		);
	}

	const round = lookup(meta.rounds, topic.round_id);
	const department = lookup(meta.departments, topic.department_id);
	const level = lookup(meta.levels, topic.level_id);
	const category = lookup(meta.categories, topic.category_id);
	const progress = topic.progress ?? 0;

	return (
		<>
			{/* Hero — catalog-style intro */}
			<header className={styles.hero}>
				<div className={styles.heroMeta}>
					<span className={styles.topicId}>{topic.id}</span>
					<Badge
						tone={statusCfg.tone}
						dot
					>
						{statusCfg.label}
					</Badge>
				</div>
				<h2 className={styles.heroTitle}>{topic.title}</h2>
				<p className={styles.heroCaption}>
					{round || '—'}
					{department ? ` · ${department}` : ''}
				</p>
				<p className={styles.heroSub}>
					Đăng ký ngày {formatStamp(topic.created_at)}
				</p>
			</header>

			{/* Key facts */}
			<div className={styles.factStrip}>
				<div className={styles.fact}>
					<div className={styles.factLabel}>Cấp độ</div>
					<div className={styles.factValue}>{level || '—'}</div>
				</div>
				<div className={styles.fact}>
					<div className={styles.factLabel}>Phân loại</div>
					<div className={styles.factValue}>{category || '—'}</div>
				</div>
				<div className={styles.fact}>
					<div className={styles.factLabel}>Thành viên</div>
					<div className={styles.factValue}>{memberCount} người</div>
				</div>
				<div className={styles.fact}>
					<div className={styles.factLabel}>Tiến độ</div>
					<div className={styles.factValue}>{progress}%</div>
					<div className={styles.factBar}>
						<div
							className={styles.factBarFill}
							style={{ width: `${progress}%` }}
						/>
					</div>
				</div>
			</div>

			{topic.description && (
				<div className={styles.descSection}>
					<div className={styles.descLabel}>Giới thiệu đề tài</div>
					<div className={styles.descBox}>{topic.description}</div>
				</div>
			)}

			{(canEditTitle || canEditInfo) && (
				<div style={{ marginTop: 20 }}>
					<button
						type='button'
						className={styles.btnSecondary}
						onClick={startEditInfo}
					>
						Chỉnh sửa thông tin
					</button>
				</div>
			)}
		</>
	);
}
