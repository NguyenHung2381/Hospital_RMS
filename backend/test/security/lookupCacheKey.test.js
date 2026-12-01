// H022: key cache danh mục (crudService / roleService / departmentService) dựng từ page/limit
// ĐÃ chuẩn hoá và search đã mã hoá — tham số thô nối bằng ':' làm các bộ query khác nhau trùng
// key (trả nhầm kết quả lọc của bộ khác), và page rác ('abc', '1:100') tạo key rác mới.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// Cache giả: ghi lại key, không cache thật
const keys = [];
require('../../src/utils/cache').remember = async (key) => (keys.push(key), null);
install(async () => []);

const { createCrudService } = require('../../src/shared/crudService');
const roleService = require('../../src/modules/access/roleService');
const departmentService = require('../../src/modules/catalog/departmentService');

const services = {
	crud: createCrudService('categories'),
	role: roleService,
	department: departmentService,
};

for (const [name, svc] of Object.entries(services)) {
	test(`${name}.getAll: key cache theo page/limit chuẩn hoá + search mã hoá`, async () => {
		keys.length = 0;
		// page='1:100', search='x' và page='1', limit='100:x' trước đây cùng ra '…all:1:100:x:' / tương tự
		await svc.getAll({ page: '1:100', limit: '20', search: 'a:b' });
		await svc.getAll({ page: '1', limit: '100:a', search: 'b' });
		assert.notEqual(keys[0], keys[1]);
		assert.ok(!keys[0].endsWith(':a:b'), keys[0]); // ':' trong search được mã hoá
		assert.match(keys[0], /all:1:20:a%3Ab$/);

		// tham số rác ⇒ cùng key với giá trị mặc định (không sinh key mới cho mỗi chuỗi rác)
		keys.length = 0;
		await svc.getAll({ page: 'abc', limit: 'xyz' });
		await svc.getAll({});
		assert.equal(keys[0], keys[1]);
	});
}
