import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DocSvg } from '@/assets/icons';
import type { PracticeDocumentType } from '@/features/course/api/courseApi';
import { ROTATION_PHASE_LABEL } from '@/features/course/types/course.type';
import { savePracticeDocument } from '@/features/course/utils/practiceDocuments';
import { Badge, Button, Drawer, DrawerFields, DrawerSection } from '@/shared/components';
import type { BadgeTone } from '@/shared/components';
import { usePermission } from '@/shared/hooks/usePermission';
import { formatDateVN } from '@/shared/utils/formatDate';
import type { PracticeSegment } from '../types/practice.type';
import { segmentName } from '../utils/segment';

const PHASE_TONE: Record<PracticeSegment['phase'], BadgeTone> = {
	unscheduled: 'gray',
	upcoming: 'gray',
	active: 'blue',
	ending: 'amber',
	awaiting: 'amber',
	passed: 'green',
	failed: 'red',
};

const DOCS: { type: PracticeDocumentType; label: string }[] = [
	{ type: 'giay-gioi-thieu', label: 'Giấy giới thiệu chuyển khoa' },
	{ type: 'phieu-nhan-xet', label: 'Phiếu nhận xét' },
];

/**
 * Chi tiết 1 vòng khoa khi bấm vào đoạn trên thanh tiến độ: khoa, ngày, người hướng dẫn,
 * trạng thái + tải giấy giới thiệu chuyển khoa / phiếu nhận xét của đúng vòng đó.
 */
export function SegmentDrawer({
	open,
	onClose,
	enrollmentId,
	traineeName,
	who,
	segment,
	index,
	no,
	total,
}: {
	open: boolean;
	onClose: () => void;
	enrollmentId: string;
	traineeName: string;
	/** Mã thực hành hoặc tên — đặt tên file. */
	who: string;
	segment: PracticeSegment | null;
	index: number;
	/** Số vòng ở tên file (không đếm vòng không đạt phía trước). */
	no: number;
	total: number;
}) {
	const navigate = useNavigate();
	const perm = usePermission();
	// Giấy tờ in CCCD ⇒ cần thêm quyền xem dữ liệu nhạy cảm (như nút ở trang hồ sơ)
	const canPrint = perm.has('courses:update') && perm.has('trainees:read_sensitive');
	const [busy, setBusy] = useState<PracticeDocumentType | null>(null);
	if (!segment) return null;

	const download = async (type: PracticeDocumentType) => {
		setBusy(type);
		await savePracticeDocument(enrollmentId, type, who, { id: segment.id, label: segmentName(segment), no });
		setBusy(null);
	};

	return (
		<Drawer
			open={open}
			onClose={onClose}
			size='sm'
			title={segmentName(segment)}
			subtitle={`${traineeName} · vòng ${index + 1}/${total}`}
			footer={
				<Button
					variant='secondary'
					onClick={() => navigate(`/admin/practice-records/${enrollmentId}?tab=rotations`)}
				>
					Mở hồ sơ để sửa
				</Button>
			}
		>
			<DrawerSection title='Vòng khoa'>
				<div style={{ marginBottom: 'var(--space-3)' }}>
					<Badge tone={PHASE_TONE[segment.phase]}>{ROTATION_PHASE_LABEL[segment.phase]}</Badge>
				</div>
				<DrawerFields
					items={[
						['Nội dung', segment.round_title],
						['Khoa', segment.department_name || 'Chưa chọn khoa'],
						[
							'Thời gian',
							segment.start_date
								? `${formatDateVN(segment.start_date)} – ${formatDateVN(segment.end_date)}${segment.duration_text ? ` (${segment.duration_text})` : ''}`
								: 'Chưa có ngày',
						],
						[
							'Báo chuyển khoa từ',
							segment.notice_date &&
							(segment.phase === 'active' || segment.phase === 'ending' || segment.phase === 'upcoming')
								? formatDateVN(segment.notice_date)
								: null,
						],
						['Lần học', segment.attempt_no > 1 ? `Học lại lần ${segment.attempt_no}` : null],
					]}
				/>
			</DrawerSection>
			<DrawerSection title='Người hướng dẫn'>
				<DrawerFields
					items={[
						['Họ tên', segment.mentor_name || 'Chưa phân công'],
						['Điện thoại', segment.mentor_phone],
					]}
				/>
			</DrawerSection>
			{canPrint && (
				<DrawerSection title='Giấy tờ của vòng'>
					<div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', alignItems: 'flex-start' }}>
						{DOCS.map((d) => (
							<Button
								key={d.type}
								size='sm'
								variant='secondary'
								icon={<DocSvg />}
								loading={busy === d.type}
								disabled={!!busy}
								onClick={() => void download(d.type)}
							>
								{d.label}
							</Button>
						))}
					</div>
				</DrawerSection>
			)}
		</Drawer>
	);
}
