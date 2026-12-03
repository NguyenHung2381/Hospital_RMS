import { useCrudActions } from '@/shared/hooks/useCrudActions';
import { useLoadedData } from '@/shared/hooks/useLoadedData';
import { useEffect, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { workflowApi, type SimpleRole } from '../api/workflowApi';
import type { ModalType, WorkflowDefinition, WorkflowFormData } from '../types/workflow.type';

export const EMPTY_FORM: WorkflowFormData = {
	resource: 'topics',
	name: '',
	is_active: false,
	steps: [],
};

const toPayload = (data: WorkflowFormData) => ({
	resource: data.resource,
	name: data.name.trim(),
	is_active: data.is_active,
	steps: data.steps
		.filter((s) => s.name.trim())
		.map((s) => ({
			name: s.name.trim(),
			approver_role_id: s.approver_role_id || null,
			sla_days: s.sla_days ? Number(s.sla_days) : null,
		})),
});

const API = {
	create: (data: WorkflowFormData) => workflowApi.create(toPayload(data)),
	update: (id: string, data: WorkflowFormData) => workflowApi.update(id, toPayload(data)),
	remove: (id: string) => workflowApi.remove(id),
};

export function useWorkflow() {
	const [roles, setRoles] = useState<SimpleRole[]>([]);
	const { data: items, isLoadingData, loadFailed, refreshData } = useLoadedData<WorkflowDefinition[]>({
		load: () => workflowApi.list(),
		initial: [],
		loadError: 'Không thể tải danh sách quy trình duyệt',
	});
	useRealtimeUpdate('workflow_definition', refreshData);

	useEffect(() => {
		workflowApi
			.getRoles()
			.then((res) => setRoles(res.data))
			.catch(() => {});
	}, []);

	const crud = useCrudActions<WorkflowDefinition, WorkflowFormData, NonNullable<ModalType>>({
		api: API,
		nameOf: (w) => w.name,
		noun: 'quy trình duyệt',
		onChanged: refreshData,
	});

	return {
		items,
		roles,
		isLoadingData,
		loadFailed,
		refreshData,
		modal: crud.modal,
		setModal: crud.setModal,
		editingItem: crud.editing,
		setEditingItem: crud.setEditing,
		deletingItem: crud.deleting,
		setDeletingItem: crud.setDeleting,
		loading: crud.loading,
		handleAdd: crud.handleAdd,
		handleEdit: crud.handleEdit,
		handleDelete: crud.handleDelete,
	};
}
