// Làm mới phiên: nhiều request 401 cùng lúc chỉ gọi /auth/refresh 1 lần; máy chủ lỗi tạm thời thì
// KHÔNG được coi là hết phiên (mất dữ liệu đang nhập vì bị đưa về trang đăng nhập).
import test from 'node:test'
import assert from 'node:assert/strict'
import './tsResolve.js'

const store = () => {
	const m = new Map()
	return {
		getItem: (k) => m.get(k) ?? null,
		setItem: (k, v) => void m.set(k, String(v)),
		removeItem: (k) => void m.delete(k),
		clear: () => m.clear(),
	}
}
globalThis.localStorage = store()
globalThis.sessionStorage = store()
globalThis.window = globalThis
globalThis.location ??= { href: '/', pathname: '/', origin: 'http://localhost' }
globalThis.addEventListener ??= () => {}
globalThis.dispatchEvent ??= () => true

const { refreshQueued } = await import('../src/shared/api/interceptors.ts')
const { saveAuth, getToken } = await import('../src/shared/utils/storage.ts')

const jwt = (id) =>
	['{"alg":"none"}', JSON.stringify({ id, sub: id })].map((x) => Buffer.from(x).toString('base64url')).join('.') + '.x'
const login = () => saveAuth({ access_token: jwt('U1'), user: { id: 'U1' } }, false)
const reply = (status, body) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

test('nhiều nơi cùng cần làm mới ⇒ 1 lần gọi, cùng nhận token mới', async () => {
	login()
	let calls = 0
	const token = jwt('U1') + 'moi'
	globalThis.fetch = async () => {
		calls++
		return reply(200, { success: true, data: { access_token: token } })
	}
	assert.deepEqual(await Promise.all([refreshQueued(), refreshQueued(), refreshQueued()]), [token, token, token])
	assert.equal(calls, 1)
	assert.equal(getToken(), token)
})

test('máy chủ lỗi / quá giới hạn ⇒ ném lỗi tạm thời, phiên còn nguyên', async () => {
	login()
	for (const status of [429, 503]) {
		globalThis.fetch = async () => reply(status, { success: false, message: 'bận' })
		await assert.rejects(refreshQueued())
		assert.ok(getToken())
	}
})

test('hết phiên thật, hoặc cookie của tài khoản khác ⇒ null', async () => {
	login()
	globalThis.fetch = async () => reply(401, { success: false })
	assert.equal(await refreshQueued(), null)
	globalThis.fetch = async () => reply(200, { success: true, data: { access_token: jwt('U2') } })
	assert.equal(await refreshQueued(), null)
})
