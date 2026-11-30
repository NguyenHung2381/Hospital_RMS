// CSDL giả CÓ GIAO DỊCH cho test "lưu dở dang": câu ghi chạy trên pool thì vào `committed`
// ngay; câu ghi trong 1 giao dịch nằm chờ, commit mới vào `committed`, rollback thì bỏ. Nhờ
// vậy test thấy được dữ liệu CÒN LẠI sau khi 1 bước giữa chừng lỗi (fakeDb ở test/auth chỉ
// ghi log, không phân biệt).
//
// Phải gọi install() TRƯỚC khi require service (chúng destructure getPool / withTransaction
// lúc nạp module). Mỗi file test chạy ở tiến trình riêng nên việc vá module db không lan sang
// file khác.
//
//   const fake = install((text, inputs, fake) => recordset | undefined);
//     (undefined: câu ghi đổi 1 dòng, câu đọc trả rỗng)
//   fake.failOnce(/INSERT INTO enrollment_lessons/);   // câu khớp kế tiếp ném lỗi (hoặc err truyền vào)
//   fake.written(/INSERT INTO course_enrollments/);     // các câu ghi ĐÃ commit khớp mẫu
const db = require('../../src/config/db');

// Câu ghi (kể cả WITH … UPDATE): đếm vào dữ liệu đã / sẽ lưu
const WRITE = /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i;

const install = (handler) => {
	/** @type {{ text: string, inputs: Record<string, any> }[]} */
	const committed = [];
	/** @type {{ text: string, inputs: Record<string, any>, scope: string }[]} */
	const log = [];
	/** @type {{ re: RegExp, err?: Error }[]} */
	const failures = [];
	const fake = {
		committed,
		log,
		commits: 0,
		rollbacks: 0,
		/** @param {RegExp} re @param {Error} [err] lỗi ném ra (mặc định "lỗi giả lập ở bước sau") */
		failOnce: (re, err) => failures.push({ re, err }),
		/** @param {RegExp} re */
		written: (re) => committed.filter((w) => re.test(w.text)),
		reset() {
			committed.length = 0;
			log.length = 0;
			failures.length = 0;
			fake.commits = 0;
			fake.rollbacks = 0;
		},
	};

	/** @param {{ text: string, inputs: Record<string, any> }[]} sink @param {string} scope */
	const makeRequest = (sink, scope) => {
		/** @type {Record<string, any>} */
		const inputs = {};
		const req = {
			input(/** @type {string} */ name, /** @type {any} */ type, /** @type {any} */ value) {
				inputs[name] = arguments.length === 2 ? type : value;
				return req;
			},
			async query(/** @type {string} */ text) {
				log.push({ text, inputs: { ...inputs }, scope });
				const i = failures.findIndex((x) => x.re.test(text));
				if (i >= 0) {
					const [{ err }] = failures.splice(i, 1);
					throw err ?? new Error('lỗi giả lập ở bước sau');
				}
				// handler trả undefined: câu ghi coi như đổi 1 dòng; trả mảng: số dòng = độ dài mảng
				// (vd. [] cho INSERT … WHERE NOT EXISTS không thêm gì)
				const raw = await handler(text, { ...inputs }, fake);
				const recordset = raw ?? [];
				const write = WRITE.test(text);
				const affected = write && raw === undefined ? 1 : recordset.length;
				if (write && affected) sink.push({ text, inputs: { ...inputs } });
				return { recordset, recordsets: [recordset], rowsAffected: [affected] };
			},
		};
		return req;
	};

	const pool = { request: () => makeRequest(committed, 'pool') };
	let txSeq = 0;
	class FakeTransaction {
		constructor() {
			/** @type {{ text: string, inputs: Record<string, any> }[]} */
			this.pending = [];
			this.scope = `tx${++txSeq}`;
		}
		async begin() {}
		async commit() {
			committed.push(...this.pending);
			this.pending = [];
			fake.commits += 1;
		}
		async rollback() {
			this.pending = [];
			fake.rollbacks += 1;
		}
		request() {
			return makeRequest(this.pending, this.scope);
		}
	}

	db.getPool = async () => /** @type {any} */ (pool);
	db.sql.Transaction = /** @type {any} */ (FakeTransaction);
	// `new sql.Request(tx)` (vd. seminarParticipantService.bulkAdd) ⇒ request của tx giả
	db.sql.Request = /** @type {any} */ (
		function FakeRequest(/** @type {any} */ parent) {
			return (parent ?? pool).request();
		}
	);
	db.withTransaction = async (fn) => {
		const tx = new FakeTransaction();
		await tx.begin();
		try {
			const result = await fn(/** @type {any} */ (tx));
			await tx.commit();
			return result;
		} catch (err) {
			await tx.rollback();
			throw err;
		}
	};
	db.withActor = (tx, actorId) =>
		tx
			.request()
			.input('actor_id', db.sql.VarChar(20), actorId ?? null)
			.query("SELECT set_config('app.current_user_id', coalesce(@actor_id, ''), true)");
	db.lockResource = async () => true;
	const pgAdapter = require('../../src/config/db.pg');
	pgAdapter.queryBatch = async (req, statements) => {
		let last;
		for (const s of statements) last = await req.query(s);
		return last;
	};
	db.queryAll = async (req, statements) => {
		const out = [];
		for (const s of statements) out.push((await req.query(s)).recordset);
		return out;
	};
	return fake;
};

module.exports = { install };
