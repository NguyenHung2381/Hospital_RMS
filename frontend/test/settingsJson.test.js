// Ô ảo trong khóa JSON của Cấu hình hệ thống: lưu 1 ô không được làm mất / đổi phần khác.
import test from 'node:test'
import assert from 'node:assert/strict'
import './tsResolve.js'

const { FIELDS, JSON_KEYS, buildJsonValue, jsonFlag, parseJsonObject } = await import(
	'../src/features/settings/config/sections.ts'
)

test('buildJsonValue giữ phần trang không biết và chỉ đổi ô được gạt', () => {
	const key = JSON_KEYS[0]
	const fields = FIELDS.filter((f) => f.json?.key === key)
	assert.ok(fields.length > 1)
	const raw = JSON.stringify({ khoa_la: { a: 1 } })
	const form = Object.fromEntries(fields.map((f) => [f.key, 'true']))
	form[fields[1].key] = 'false'
	const out = parseJsonObject(buildJsonValue(key, raw, form))
	assert.deepEqual(out.khoa_la, { a: 1 })
	for (const f of fields) assert.equal(jsonFlag(out, f.json.path), form[f.key], f.key)
})

test('JSON hỏng / rỗng ⇒ mặc định bật, không ném lỗi', () => {
	for (const raw of ['', null, '{', '[]', '1']) assert.deepEqual(parseJsonObject(raw), {})
	assert.equal(jsonFlag({}, ['x', 'y']), 'true')
})
