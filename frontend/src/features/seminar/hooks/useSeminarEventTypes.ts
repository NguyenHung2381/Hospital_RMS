import { useCallback, useEffect, useState } from 'react';
import { catalogApi } from '@/features/catalog/api/catalogApi';
import type { CatalogItem } from '@/features/catalog/types/catalog.type';

/** Danh mục hình thức hội thảo / hội nghị (Danh mục đào tạo): mọi hình thức + tên theo mã. */
export function useSeminarEventTypes() {
	const [types, setTypes] = useState<CatalogItem[]>([]);
	useEffect(() => {
		catalogApi
			.list('seminar-event-types')
			.then((r) => setTypes(r.data))
			.catch(() => {});
	}, []);
	const typeName = useCallback((id: string) => types.find((t) => t.id === id)?.name ?? '', [types]);
	return { types, typeName };
}
