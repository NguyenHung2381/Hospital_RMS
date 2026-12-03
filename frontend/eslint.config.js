import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    // Đổi giờ VN ↔ thời điểm thật chỉ ở src/shared/utils/formatDate.ts (cột giờ VN: formatStamp,
    // stampToMs...; cột giờ UTC: formatDateTimeVN...) — bản chuyển cột sang timestamptz chỉ sửa ở đó.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/shared/utils/formatDate.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          "Identifier[name=/^VN_OFFSET/]",
          'BinaryExpression[operator="*"][left.value=7][right.value=3600000]',
          'BinaryExpression[operator="*"][left.value=7][right.value=3600]',
          'BinaryExpression[operator="*"][left.value=7][right.value=60]',
          'Literal[value=/\\+07:?00/]',
          'TemplateElement[value.raw=/\\+07:?00/]',
          "Property[key.name='timeZone'][value.value='UTC']",
        ].map((selector) => ({
          selector,
          message:
            'Đổi giờ VN / UTC bằng @/shared/utils/formatDate (formatStamp, stampToMs, parseVnWall, todayVN...)',
        })),
      ],
    },
  },
])
