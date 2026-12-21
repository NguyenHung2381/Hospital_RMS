// Sheet chính của báo cáo CME: Tổng quan, BC tổng, BC chi tiết / Năm <yyyy> (cmeReportWorkbook.js).
const xl = require('../../../utils/excelTemplate');
const { round2 } = require('../cmeReportService');
const L = require('./cmeReportLayout');

// ── Các sheet ────────────────────────────────────────────────────────────────

const sheetOverview = (wb, data, head) => {
	const { people, groups, activities, hasRequirement, years } = data;
	const multi = years.length > 1;
	const s = L.summarize(people);
	const cols = [
		{ key: 'a', header: 'Chỉ tiêu', width: 52 },
		{ key: 'b', header: 'Số lượng', width: 16 },
		{ key: 'c', header: 'Tỷ lệ', width: 16 },
		{ key: 'd', header: 'Ghi chú', width: 34 },
	];
	const ws = xl.buildSheet(wb, {
		sheetName: 'Tổng quan',
		letterhead: true,
		...head,
		columns: cols,
	});
	const rows = [
		['Năm báo cáo', L.periodText(data)],
		['Tổng số nhân sự trong báo cáo', s.n, null, 'Không gồm tài khoản dùng chung của khoa/phòng'],
		['Nhân sự đã có tín chỉ CME', s.withCredits, s.n ? s.withCredits / s.n : null],
		['Nhân sự chưa có tín chỉ (0 tiết)', s.zero, s.n ? s.zero / s.n : null],
		['Tổng số tiết CME', s.total],
		['Bình quân số tiết / nhân sự', s.avg, null, multi ? 'Cộng dồn cả giai đoạn' : null],
		...(multi ? [['Bình quân số tiết / nhân sự / năm', round2(s.avg / years.length)]] : []),
		['Số tiết cao nhất của một nhân sự', s.max],
		['Tổng số lượt hoạt động được tính tín chỉ', activities.length],
		...(hasRequirement
			? [
					[
						'Nhân sự được đánh giá theo ngưỡng',
						s.evaluated,
						null,
						multi
							? 'Ngưỡng = cộng dồn ngưỡng các năm có cấu hình trong giai đoạn'
							: 'Nhân sự đang làm việc, khoa có ngưỡng áp dụng',
					],
					['Đạt ngưỡng tín chỉ', s.passed, s.evaluated ? s.passed / s.evaluated : null],
					[
						'Chưa đạt ngưỡng tín chỉ',
						s.failed,
						s.evaluated ? s.failed / s.evaluated : null,
						'Xem sheet "Chưa đạt"',
					],
				]
			: []),
	];
	rows.forEach(([a, b, c, d]) => {
		const row = ws.addRow({ a, b, c, d });
		L.borderRow(row, 4);
		row.getCell('b').alignment = { horizontal: 'right', vertical: 'top' };
		if (typeof b === 'number' && !Number.isInteger(b)) row.getCell('b').numFmt = L.NUM;
		if (c != null) L.setNum(row.getCell('c'), L.PCT);
		row.getCell('d').font = { italic: true, color: { argb: L.GREY } };
	});

	// Cơ cấu theo hình thức CME
	ws.addRow([]);
	L.addSectionTitle(ws, 4, 'Cơ cấu theo hình thức CME');
	L.addHeadRow(ws, ['Hình thức', 'Số lượt', 'Số tiết', 'Tỷ lệ số tiết']);
	const actTotal = round2(activities.reduce((t, a) => t + a.credits, 0));
	for (const g of groups) {
		const list = activities.filter((a) => a.group_id === g.id);
		const credits = round2(list.reduce((t, a) => t + a.credits, 0));
		const row = ws.addRow([g.name, list.length, credits, actTotal ? credits / actTotal : 0]);
		L.borderRow(row, 4);
		row.getCell(2).alignment = { horizontal: 'right', vertical: 'top' };
		L.setNum(row.getCell(3));
		L.setNum(row.getCell(4), L.PCT);
	}
	const tot = L.addTotalRow(ws, 1, ['', activities.length, actTotal, actTotal ? 1 : 0]);
	tot.getCell(3).numFmt = L.NUM;
	tot.getCell(4).numFmt = L.PCT;

	// Diễn biến theo năm (báo cáo nhiều năm) — chi tiết theo hình thức ở sheet "Theo năm"
	if (multi) {
		ws.addRow([]);
		L.addSectionTitle(ws, 4, 'Diễn biến theo năm');
		L.addHeadRow(ws, ['Năm', 'Số lượt', 'Số tiết', 'Tỷ lệ số tiết']);
		for (const y of years) {
			const list = activities.filter((a) => a.year === y);
			const credits = round2(list.reduce((t, a) => t + a.credits, 0));
			const row = ws.addRow([`Năm ${y}`, list.length, credits, actTotal ? credits / actTotal : 0]);
			L.borderRow(row, 4);
			row.getCell(2).alignment = { horizontal: 'right', vertical: 'top' };
			L.setNum(row.getCell(3));
			L.setNum(row.getCell(4), L.PCT);
		}
		const yt = L.addTotalRow(
			ws,
			1,
			['', activities.length, actTotal, actTotal ? 1 : 0],
			'Cả giai đoạn',
		);
		yt.getCell(3).numFmt = L.NUM;
		yt.getCell(4).numFmt = L.PCT;
	}
	L.setupPrint(ws);
};

const sheetSummary = (wb, data, head) => {
	const { people, hasRequirement, years } = data;
	// Nhiều năm: TT | MNV | Họ tên | Khoa | Năm 1..n | Tổng (| Ngưỡng cộng dồn | Số năm đạt | Đánh giá)
	const multi = years.length > 1;
	const yearCols = multi ? L.yearColsOf(years) : [];
	const cols = [
		...L.ident,
		...yearCols,
		{ key: 'total', header: multi ? 'Tổng số tiết cả giai đoạn' : 'Tổng số tiết', width: 14 },
		...(hasRequirement
			? [
					{ key: 'required', header: multi ? 'Ngưỡng cộng dồn' : 'Ngưỡng', width: 11 },
					...(multi ? [{ key: 'yearsPassed', header: 'Số năm đạt ngưỡng', width: 11 }] : []),
					{ key: 'result', header: 'Đánh giá', width: 12 },
				]
			: []),
	];
	const ws = xl.buildSheet(wb, { sheetName: 'BC tổng', letterhead: true, ...head, columns: cols });
	const first = ws.headRow + 1;
	const y1 = xl.colLetter(L.ident.length + 1);
	const yN = xl.colLetter(L.ident.length + yearCols.length);
	people.forEach((p, i) => {
		const row = ws.addRow({
			...L.identOf(p, i),
			...(multi && L.yearValuesOf(years, (y) => p.by_year[y] ?? 0)),
			...(hasRequirement && {
				required: p.required ?? '',
				...(multi && { yearsPassed: L.yearsPassedOf(p) }),
				result: p.required == null ? '' : p.total >= p.required ? 'Đạt' : 'Chưa đạt',
			}),
		});
		// Tổng nhiều năm là công thức cộng các cột năm (như BC chi tiết), kèm sẵn kết quả
		row.getCell('total').value = multi
			? { formula: `SUM(${y1}${row.number}:${yN}${row.number})`, result: p.total }
			: p.total;
		if (p.total === 0) row.getCell('total').fill = L.WARN_FILL;
		// Năm chưa đủ ngưỡng của riêng năm đó → chữ đỏ
		if (multi)
			for (const y of years) {
				const req = p.required_by_year[y];
				if (req != null && (p.by_year[y] ?? 0) < req)
					row.getCell(L.yearKey(y)).font = { color: { argb: L.RED } };
			}
		if (hasRequirement && p.required != null) {
			row.getCell('result').font = {
				bold: true,
				color: { argb: p.total >= p.required ? L.GREEN : L.RED },
			};
		}
	});
	xl.styleBody(ws);
	L.alignCols(ws, first, {
		tt: { h: 'center' },
		mnv: { h: 'center' },
		...Object.fromEntries(yearCols.map((c) => [c.key, { h: 'right', numFmt: L.NUM_DASH }])),
		total: { h: 'right', numFmt: L.NUM },
		...(hasRequirement && {
			required: { h: 'right', numFmt: L.NUM },
			...(multi && { yearsPassed: { h: 'center' } }),
			result: { h: 'center' },
		}),
	});
	if (multi)
		for (let r = first; r <= ws.rowCount; r++) ws.getRow(r).getCell('total').font = { bold: true };
	const last = ws.rowCount;
	L.addFilter(ws, last);
	const sumCol = (idx, result) => L.subtotal(idx, first, last, result);
	const tot = L.addTotalRow(ws, L.ident.length, {
		...(multi &&
			Object.fromEntries(
				years.map((y, i) => [
					L.yearKey(y),
					sumCol(L.ident.length + 1 + i, L.summarizeYear(people, y).total),
				]),
			)),
		total: sumCol(L.ident.length + yearCols.length + 1, L.summarize(people).total),
	});
	for (let c = L.ident.length + 1; c <= L.ident.length + yearCols.length + 1; c++)
		tot.getCell(c).numFmt = L.NUM;
	L.addSignature(ws, cols.length);
	L.setupPrint(ws, multi && years.length > 3);
};

/**
 * BC chi tiết: TT | MNV | Họ tên | Khoa | <từng hình thức CME> | Tổng — cộng cả khoảng năm.
 * year: sheet riêng "Năm <year>" — chỉ số tiết của năm đó, thêm Ngưỡng / Đánh giá nếu năm có ngưỡng.
 */
const sheetDetail = (wb, data, head, year = null) => {
	const { people, groups } = data;
	const byGroup = (p) => (year == null ? p.by_group : (p.by_year_group[year] ?? {}));
	const totalOf = (p) => (year == null ? p.total : (p.by_year[year] ?? 0));
	const requiredOf = (p) => (year == null ? null : (p.required_by_year[year] ?? null));
	const hasReq = year != null && people.some((p) => requiredOf(p) != null);
	const groupCols = L.groupColsOf(groups);
	const cols = [
		...L.ident,
		...groupCols,
		{ key: 'total', header: year == null ? 'Tổng' : `Tổng năm ${year}`, width: 13 },
		...(hasReq
			? [
					{ key: 'required', header: 'Ngưỡng', width: 10 },
					{ key: 'result', header: 'Đánh giá', width: 12 },
				]
			: []),
	];
	const ws = xl.buildSheet(wb, {
		sheetName: year == null ? 'BC chi tiết' : `Năm ${year}`,
		letterhead: true,
		...head,
		columns: cols,
	});
	const first = ws.headRow + 1;
	const g1 = xl.colLetter(L.ident.length + 1);
	const g2 = xl.colLetter(L.ident.length + groupCols.length);
	people.forEach((p, i) => {
		const total = totalOf(p);
		const req = requiredOf(p);
		const row = ws.addRow({
			...L.identOf(p, i),
			...Object.fromEntries(groups.map((g) => [g.id, byGroup(p)[g.id] ?? 0])),
			...(hasReq && {
				required: req ?? '',
				result: req == null ? '' : total >= req ? 'Đạt' : 'Chưa đạt',
			}),
		});
		// Tổng là công thức như mẫu (sửa số từng hình thức thì tự cộng lại), kèm sẵn kết quả
		row.getCell('total').value = groups.length
			? { formula: `SUM(${g1}${row.number}:${g2}${row.number})`, result: total }
			: total;
		if (year != null && total === 0) row.getCell('total').fill = L.WARN_FILL;
		if (req != null)
			row.getCell('result').font = { bold: true, color: { argb: total >= req ? L.GREEN : L.RED } };
	});
	xl.styleBody(ws);
	L.alignCols(ws, first, {
		tt: { h: 'center' },
		mnv: { h: 'center' },
		...Object.fromEntries(groups.map((g) => [g.id, { h: 'right', numFmt: L.NUM_DASH }])),
		total: { h: 'right', numFmt: L.NUM },
		...(hasReq && { required: { h: 'right', numFmt: L.NUM }, result: { h: 'center' } }),
	});
	for (let r = first; r <= ws.rowCount; r++) ws.getRow(r).getCell('total').font = { bold: true };

	const last = ws.rowCount;
	L.addFilter(ws, last);
	const tot = L.addTotalRow(ws, L.ident.length, {
		...Object.fromEntries(
			groups.map((g, i) => [
				g.id,
				L.subtotal(
					L.ident.length + 1 + i,
					first,
					last,
					round2(people.reduce((t, p) => t + (byGroup(p)[g.id] ?? 0), 0)),
				),
			]),
		),
		total: L.subtotal(
			L.ident.length + groupCols.length + 1,
			first,
			last,
			round2(people.reduce((t, p) => t + totalOf(p), 0)),
		),
	});
	for (let c = L.ident.length + 1; c <= L.ident.length + groupCols.length + 1; c++)
		tot.getCell(c).numFmt = L.NUM;
	L.addSignature(ws, cols.length);
	L.setupPrint(ws, true);
};

module.exports = {
	sheetOverview,
	sheetSummary,
	sheetDetail,
};
