// Đọc nội dung 1 migration theo tên file gốc — kể cả khi file đã được gộp
// (là 1 phần "-- @migration <tên>" trong file gộp theo tháng, src/database/migrator.js).
const { listFiles, readFile, parseSections } = require('../../src/database/migrator');

const migrationText = (name) => {
	const files = listFiles();
	if (files.includes(name)) return readFile(name);
	for (const f of files) {
		const part = parseSections(readFile(f)).find((s) => s.name === name);
		if (part) return part.text;
	}
	throw new Error(`Không thấy migration ${name} (file riêng hay phần trong file gộp)`);
};

module.exports = { migrationText };
