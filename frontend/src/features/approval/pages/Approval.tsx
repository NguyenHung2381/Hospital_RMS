import AdminLayout from '../../../layouts/AdminLayout';
import { ApprovalDetailPanel } from '../components/ApprovalDetailPanel';
import { ApprovalListPanel } from '../components/ApprovalListPanel';
import { BulkConfirmModal } from '../components/BulkConfirmModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { FileViewerModal } from '@/shared/components/FileViewerModal';
import { useApproval } from '../hooks/useApproval';
import styles from './Approval.module.css';

export default function Approval() {
	const state = useApproval();
	const {
		activeTab,
		search,
		selected,
		comment,
		modal,
		loading,
		listLoading,
		detailLoading,
		error,
		refreshData,
		checkedIds,
		bulkModal,
		bulkComment,
		filesByTopic,
		fileViewer,
		filtered,
		isSelectableTab,
		checkedCount,
		allChecked,
		someChecked,
		TABS,
		setActiveTab,
		setSearch,
		setSelectedId,
		setComment,
		setModal,
		setCheckedIds,
		setBulkModal,
		setBulkComment,
		setFileViewer,
		openModal,
		toggleAll,
		handleAction,
		handleBulkAction,
	} = state;


	const listEmpty = !listLoading && !error && filtered.length === 0;

	return (
		<AdminLayout
			pageTitle='Phê duyệt đề tài'
			pageSubtitle='Xem xét và quyết định hồ sơ đề tài nghiên cứu khoa học'
		>
			{/* Không có hàng thẻ thống kê / ô tóm tắt ở header: số chờ duyệt đã nằm ở badge tab
			    "Chờ duyệt" (4 tab = 4 trạng thái, cùng số, cùng tác dụng lọc). */}
			{/* Split layout */}
			{/* Tab đang xem trống: không kéo 2 cột cao hết màn hình chỉ để chứa 2 ô trống */}
			<div
				className={`${styles.splitLayout} ${listEmpty ? styles.splitCompact : ''}`}
			>
				<ApprovalListPanel
					filtered={filtered}
					selected={selected}
					checkedIds={checkedIds}
					setCheckedIds={setCheckedIds}
					activeTab={activeTab}
					setActiveTab={setActiveTab}
					setSelectedId={setSelectedId}
					search={search}
					setSearch={setSearch}
					listLoading={listLoading}
					error={error}
					onRetry={refreshData}
					isSelectableTab={isSelectableTab}
					checkedCount={checkedCount}
					allChecked={allChecked}
					someChecked={someChecked}
					TABS={TABS}
					toggleAll={toggleAll}
					setBulkModal={setBulkModal}
					setBulkComment={setBulkComment}
				/>
				<ApprovalDetailPanel
					selected={selected}
					detailLoading={detailLoading}
					filesByTopic={filesByTopic}
					setFileViewer={setFileViewer}
					openModal={openModal}
					listEmpty={listEmpty}
				/>
			</div>

			{/* Modals */}
			{modal && selected && (
				<ConfirmModal
					type={modal}
					topicTitle={selected.topic_title}
					comment={comment}
					onChangeComment={setComment}
					onConfirm={() => void handleAction()}
					onClose={() => {
						setModal(null);
						setComment('');
					}}
					loading={loading}
				/>
			)}
			{bulkModal && checkedCount > 0 && (
				<BulkConfirmModal
					action={bulkModal === 'bulkApprove' ? 'approve' : 'reject'}
					count={checkedCount}
					comment={bulkComment}
					onChangeComment={setBulkComment}
					onConfirm={() => void handleBulkAction()}
					onClose={() => setBulkModal(null)}
					loading={loading}
				/>
			)}
			{fileViewer && (
				<FileViewerModal
					file={fileViewer}
					onClose={() => setFileViewer(null)}
				/>
			)}

		</AdminLayout>
	);
}
