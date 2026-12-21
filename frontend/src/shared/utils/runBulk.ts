const BULK_CONCURRENCY = 4;

/**
 * Như Promise.allSettled(items.map(fn)) nhưng chỉ vài yêu cầu cùng lúc: chọn 200 dòng mà gửi hết một
 * lượt thì chiếm hết kết nối CSDL của máy chủ và dễ bị chặn vì quá giới hạn.
 */
export async function settleAll<I, R>(
	items: I[],
	fn: (item: I) => Promise<R>,
	concurrency = BULK_CONCURRENCY,
): Promise<PromiseSettledResult<R>[]> {
	const results: PromiseSettledResult<R>[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			[results[i]] = await Promise.allSettled([fn(items[i])]);
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
	return results;
}

/**
 * Chạy một thao tác trên nhiều id bằng cách gọi endpoint đơn lẻ.
 * Chưa cần API bulk phía server — đủ nhanh với vài trăm bản ghi.
 */
export async function runBulk<T>(
	ids: string[],
	fn: (id: string) => Promise<T>,
): Promise<{
	okIds: Set<string>;
	failedCount: number;
	results: PromiseSettledResult<T>[];
}> {
	const results = await settleAll(ids, fn);
	const okIds = new Set(
		ids.filter((_, i) => results[i].status === 'fulfilled'),
	);
	return { okIds, failedCount: ids.length - okIds.size, results };
}

/** Câu thông báo kết quả bulk: "Đã xóa 5 khoa/phòng" / "Đã xóa 3 khoa/phòng, 2 lỗi". */
export const bulkToast = (
	verb: string,
	ok: number,
	failed: number,
	label: string,
) => (failed ? `Đã ${verb} ${ok} ${label}, ${failed} lỗi` : `Đã ${verb} ${ok} ${label}`);
