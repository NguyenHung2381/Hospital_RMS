import type { Seminar, SeminarParticipant, SeminarTest } from '../../types/seminar.type';
import type { useSeminarPerms } from '../../utils/perms';
import type { DetailCounts, TodoKey } from './detailUtils';

export type DetailTab = 'overview' | 'participants' | 'agenda' | 'documents' | 'checkin' | 'test' | 'cme';

export type SeminarPerms = ReturnType<typeof useSeminarPerms>;

/**
 * Thao tác của trang chi tiết — mọi hộp thoại (Modal) nằm ở trang cha, các tab và
 * drawer người tham dự chỉ gọi qua đây để không mở trùng / lệch trạng thái.
 */
export interface DetailActions {
	/** todo: mở tab Người tham gia lọc sẵn một việc còn thiếu */
	goTab: (tab: DetailTab, todo?: TodoKey) => void;
	openParticipant: (id: string) => void;
	addParticipant: () => void;
	editParticipant: (p: SeminarParticipant) => void;
	deleteParticipant: (p: SeminarParticipant) => void;
	showTicket: (p: SeminarParticipant) => void;
	issueCme: (targets: SeminarParticipant[], notEligible: number) => void;
	markSigned: (ids: string[]) => void;
	revokeCme: (p: SeminarParticipant) => void;
	/** Giấy chứng nhận cho danh sách đã có số CME; selectedCount = số dòng đang chọn (0 = tất cả) */
	openCertificates: (targets: SeminarParticipant[], selectedCount: number) => void;
	openRegQr: () => void;
	/** null = thêm đề mới */
	openTest: (test: SeminarTest | null) => void;
	deleteTest: (test: SeminarTest) => void;
	openAgenda: () => void;
	openImport: () => void;
	/** Nhập người tham dự nội viện từ lượt chấm máy chấm công */
	openDeviceImport: () => void;
	openStaff: () => void;
	scanTickets: () => void;
	/** Ban tổ chức bấm "Điểm danh" (điểm danh tay) */
	checkIn: (p: SeminarParticipant) => Promise<void>;
	/** Huỷ điểm danh tay (chỉ dòng checkin_method = manual, chưa cấp số CME) */
	undoCheckIn: (p: SeminarParticipant) => void;
	/** Duyệt khách (tự thêm khi làm bài qua QR chung) — chưa duyệt thì chưa được cấp CME */
	approveGuest: (p: SeminarParticipant) => Promise<void>;
	/** Bỏ duyệt khách (chưa cấp số CME) */
	unapproveGuest: (p: SeminarParticipant) => void;
	/** Tích "Đã làm bài kiểm tra" (vd làm trên giấy) — theo dõi, không tính CME */
	markTestDone: (p: SeminarParticipant) => Promise<void>;
	unmarkTestDone: (p: SeminarParticipant) => void;
}

export interface TabProps {
	seminar: Seminar;
	participants: SeminarParticipant[];
	counts: DetailCounts;
	perms: SeminarPerms;
	actions: DetailActions;
	/** Tập huấn bệnh viện */
	ht: boolean;
}
