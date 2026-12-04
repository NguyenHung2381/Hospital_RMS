// ESLint cho backend (CommonJS, Node 22). Chạy: npm run lint
// Định dạng (thụt lề, dấu nháy...) do Prettier lo — eslint-config-prettier tắt
// các rule trùng việc để 2 công cụ không cãi nhau.
const js = require('@eslint/js');
const globals = require('globals');
const prettier = require('eslint-config-prettier');

// Đổi giờ VN ↔ thời điểm thật chỉ ở src/utils/dbTime.js (bản 4 chuyển cột sang timestamptz
// chỉ phải sửa ở đó — docs/ke-hoach-timestamptz-2026-12-03.md).
const TIME_MSG = 'Đổi giờ VN / UTC bằng src/utils/dbTime.js (vnWall, vnDateKey, parseVnWall...)';
const TIME_RULES = [
	...["Identifier[name='VN_OFFSET_MS']", 'Literal[value=25200000]'].map((selector) => ({
		selector,
		message: TIME_MSG,
	})),
	...[60, 3600, 3600000].map((n) => ({
		selector: `BinaryExpression[operator='*'][left.value=7][right.value=${n}]`,
		message: TIME_MSG,
	})),
	...['Literal[value=/\\+07:?00/]', 'TemplateElement[value.raw=/\\+07:?00/]'].map((selector) => ({
		selector,
		message: `${TIME_MSG} — parseVnWall thay cho chuỗi '+07:00'`,
	})),
	...[
		"Literal[value=/interval '1?7 hours?'/i]",
		"TemplateElement[value.raw=/interval '1?7 hours?'/i]",
	].map((selector) => ({
		selector,
		message: `${TIME_MSG} — utcColVnWallSql / utcColInVnDaysSql`,
	})),
	...["Literal[value=/AT TIME ZONE '/i]", "TemplateElement[value.raw=/AT TIME ZONE '/i]"].map(
		(selector) => ({
			selector,
			message: `${TIME_MSG} — nowSql / utcNowSql / vnTodaySql / instantToUtcColSql`,
		}),
	),
	{
		selector: "Property[key.name='timeZone'][value.value='UTC']",
		message: `${TIME_MSG} — cột DATE: fmtDateUTC (utils/vnDate.js)`,
	},
];
const LAYER_RULES = [
	{
		selector: "CallExpression[callee.name='require'][arguments.0.value=/middlewares\\//]",
		message:
			'Service/utils không được require middlewares/ — dùng permissions/authz.js (hasPermission, scopeOf...).',
	},
];
const CONTROLLER_RULES = [
	{
		selector: "CallExpression[callee.name='require'][arguments.0.value=/config\\/db$/]",
		message: 'Controller không truy vấn DB — đưa SQL vào service/repository.',
	},
	{
		selector: "CallExpression[callee.name='require'][arguments.0.value='exceljs']",
		message: 'Controller không dựng Excel — đưa vào <module>/exports/.',
	},
];

module.exports = [
	{ ignores: ['node_modules/**', 'uploads/**', 'logs/**', 'coverage/**', 'dist/**'] },
	js.configs.recommended,
	prettier,
	{
		files: ['**/*.js'],
		languageOptions: {
			ecmaVersion: 2022,
			sourceType: 'commonjs',
			globals: { ...globals.node },
		},
		rules: {
			// Tham số / biến cố ý bỏ qua thì đặt tên bắt đầu bằng "_" (vd (_req, res)).
			// next của error handler Express phải khai báo đủ 4 tham số dù không dùng.
			'no-unused-vars': [
				'error',
				{
					args: 'after-used',
					argsIgnorePattern: '^_|^next$',
					varsIgnorePattern: '^_',
					caughtErrors: 'none',
				},
			],
			eqeqeq: ['error', 'smart'],
			'no-var': 'error',
			'prefer-const': 'error',
			// Chỉ cảnh báo — file quá dài sẽ được xử lý khi tách module, không chặn CI.
			'max-lines': ['warn', { max: 500, skipBlankLines: true, skipComments: true }],
		},
	},
	{
		files: ['src/**/*.js'],
		rules: { 'no-restricted-syntax': ['error', ...TIME_RULES] },
	},
	{
		// Ranh giới tầng: nghiệp vụ và hàm dùng chung không phụ thuộc tầng HTTP.
		// Cần hỏi quyền thì dùng permissions/authz.js, không require middlewares/.
		files: ['src/modules/**/*Service.js', 'src/utils/**/*.js', 'src/shared/**/*Service.js'],
		rules: { 'no-restricted-syntax': ['error', ...LAYER_RULES, ...TIME_RULES] },
	},
	{
		// Controller chỉ đọc request → gọi service → trả response: SQL ở service/
		// repository, dựng file Excel ở exports/ (xem README, mục Khuôn module).
		files: ['src/modules/**/*Controller.js', 'src/shared/**/*Controller.js'],
		rules: { 'no-restricted-syntax': ['error', ...CONTROLLER_RULES, ...TIME_RULES] },
	},
	{
		files: ['src/utils/dbTime.js'],
		rules: { 'no-restricted-syntax': ['error', ...LAYER_RULES] },
	},
	{
		// Log ứng dụng đi qua config/logger.js (pino). scripts/ (CLI) vẫn dùng console.
		files: ['src/**/*.js'],
		ignores: ['src/config/logger.js'],
		rules: { 'no-console': 'error' },
	},
	{
		files: ['test/**/*.js', 'test-integration/**/*.js', 'test-integration-pg/**/*.js'],
		rules: { 'max-lines': 'off' },
	},
];
