// Test chạy thẳng file .ts của src bằng Node, làm thay Vite: đuôi file, bí danh "@/",
// import.meta.env (rỗng), .tsx, còn .svg / .css thì coi như rỗng.
import { registerHooks } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Kênh đồng bộ đăng nhập giữa các tab mở ngay khi import: giữ tiến trình test không thoát
globalThis.BroadcastChannel = undefined

const SRC = new URL('../src/', import.meta.url)

registerHooks({
	resolve(spec, ctx, next) {
		if (!/^(@\/|\.)/.test(spec)) return next(spec, ctx)
		const url = spec.startsWith('@/') ? new URL(spec.slice(2), SRC) : new URL(spec, ctx.parentURL)
		const path = fileURLToPath(url)
		const file = ['', '.ts', '.tsx', '/index.ts'].map((x) => path + x).find((f) => /\.\w+$/.test(f) && existsSync(f))
		return file ? { url: pathToFileURL(file).href, shortCircuit: true } : next(spec, ctx)
	},
	load(url, ctx, next) {
		if (/\.(svg|css)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default {}', shortCircuit: true }
		if (url.endsWith('.tsx')) {
			const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
				compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
			})
			return { format: 'module', source: outputText.replaceAll('import.meta.env', '({})'), shortCircuit: true }
		}
		const out = next(url, ctx)
		if (url.startsWith(SRC.href)) out.source = String(out.source).replaceAll('import.meta.env', '({})')
		return out
	},
})
