// Tài liệu OpenAPI cho trainees.routes.js (swagger-jsdoc đọc qua config/swagger.js).
// Chỉ có comment — sửa route thì sửa tài liệu ở đây cho khớp.

/**
 * @swagger
 * tags:
 *   name: Trainees
 *   description: Quản lý học viên (module Đào tạo)
 */

/**
 * @swagger
 * /trainees:
 *   get:
 *     summary: Danh sách học viên
 *     description: |
 *       Mỗi dòng 1 học viên. Các bộ lọc theo khóa (training_type_id, course_id, year,
 *       training_form_id, enrollment_status, progress_status) cùng khớp trên 1 lượt ghi danh
 *       (bỏ lượt bị từ chối); khi có ít nhất 1 bộ lọc này, mỗi dòng kèm lượt ghi danh gần nhất
 *       khớp bộ lọc (course_name, enrollment_status, enrollment_progress_status,
 *       matched_enrollment_count...).
 *     tags: [Trainees]
 *     parameters:
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: trainee_type_id, schema: { type: string }, description: Đối tượng học viên }
 *       - { in: query, name: department_id, schema: { type: string } }
 *       - { in: query, name: doc_state, schema: { type: string, enum: [done, pending, missing] } }
 *       - { in: query, name: training_type_id, schema: { type: string }, description: Loại hình đào tạo }
 *       - { in: query, name: course_id, schema: { type: string }, description: Khóa / đợt }
 *       - { in: query, name: year, schema: { type: integer }, description: "Năm của lượt ghi danh (ngày bắt đầu thực hành → khai giảng → đăng ký)" }
 *       - { in: query, name: training_form_id, schema: { type: string }, description: Hình thức học }
 *       - { in: query, name: enrollment_status, schema: { type: string, enum: [pending, approved, waitlisted] } }
 *       - { in: query, name: progress_status, schema: { type: string, enum: [in_progress, completed, dropped] } }
 *       - { in: query, name: created_from, schema: { type: string, format: date }, description: "Đẩy lên (thêm / nhập vào hệ thống) từ ngày" }
 *       - { in: query, name: created_to, schema: { type: string, format: date }, description: "Đẩy lên đến hết ngày" }
 *     responses:
 *       200:
 *         description: "{ data[], pagination, type_counts } — CCCD bị che nếu không có quyền trainees:read_sensitive; type_counts đếm theo loại hình với mọi bộ lọc trừ loại hình"
 */

/**
 * @swagger
 * /trainees/filter-options:
 *   get:
 *     summary: Lựa chọn cho thanh lọc danh sách học viên
 *     tags: [Trainees]
 *     parameters:
 *       - { in: query, name: training_type_id, schema: { type: string }, description: Chỉ khóa / năm của loại hình này }
 *     responses:
 *       200:
 *         description: "{ courses[] (khóa có học viên, kèm trainee_count), years[], training_forms[] }"
 */

/**
 * @swagger
 * /trainees/duplicates:
 *   get:
 *     summary: Nhóm học viên nghi trùng
 *     description: |
 *       Hai hồ sơ đang hiện cùng tên (không dấu) + cùng ngày sinh / SĐT / email, hoặc cùng SĐT +
 *       ngày sinh. Các cặp nối nhau thành nhóm; cặp đã đánh dấu "không phải cùng một người" bị bỏ.
 *     tags: [Trainees]
 *     responses:
 *       200:
 *         description: "{ groups[] { key, reasons[] (NAME_DOB | NAME_PHONE | NAME_EMAIL | PHONE_DOB), pairs[], members[], suggested_keep_id }, total }"
 * /trainees/duplicates/dismiss:
 *   post:
 *     summary: Đánh dấu các học viên là những người khác nhau (không hiện lại trong danh sách nghi trùng)
 *     tags: [Trainees]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, required: [trainee_ids], properties: { trainee_ids: { type: array, items: { type: string }, minItems: 2, maxItems: 10 } } }
 *     responses:
 *       200: { description: "{ dismissed }" }
 * /trainees/merge/preview:
 *   post:
 *     summary: Xem trước khi gộp — hồ sơ, trường có giá trị khác nhau, lý do chặn / cảnh báo
 *     tags: [Trainees]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, required: [trainee_ids], properties: { trainee_ids: { type: array, items: { type: string }, minItems: 2, maxItems: 10 } } }
 *     responses:
 *       200: { description: "{ members[], suggested_keep_id, field_choices { <trường>: [{ trainee_id, value }] }, blockers[], warnings[] }" }
 * /trainees/merge:
 *   post:
 *     summary: Gộp học viên trùng vào 1 hồ sơ
 *     description: |
 *       Chuyển ghi danh, hồ sơ PDF, vân tay, lượt chấm, tài khoản... sang keep_id; hồ sơ bị gộp bị ẩn
 *       (merged_into_id = keep_id), ghi trainee_merge_log. 409 khi có lý do chặn (2 tài khoản, cùng
 *       ghi danh 1 khóa...). fields: { <trường>: <mã học viên lấy giá trị> } — không gửi thì giữ giá
 *       trị của hồ sơ giữ lại, trống thì lấy của hồ sơ bị gộp.
 *     tags: [Trainees]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [keep_id, merge_ids]
 *             properties:
 *               keep_id: { type: string }
 *               merge_ids: { type: array, items: { type: string }, minItems: 1, maxItems: 9 }
 *               fields: { type: object, additionalProperties: { type: string } }
 *     responses:
 *       200: { description: "{ kept_id, merged_ids[], moved { <mã>: { enrollments, documents, fingers, punches, account } } }" }
 * /trainees/merges:
 *   get:
 *     summary: Lịch sử gộp học viên (mới nhất trước) — mỗi lần gộp 1 dòng
 *     tags: [Trainees]
 *     parameters:
 *       - { in: query, name: trainee_id, schema: { type: string }, description: "Chỉ các lần gộp có học viên này (giữ lại hoặc bị gộp)" }
 *       - { in: query, name: limit, schema: { type: integer, minimum: 1, maximum: 200, default: 50 } }
 *     responses:
 *       200: { description: "[{ id, kept_id, kept_name, merged [{ id, full_name }], merged_at, merged_by_name, undone_at, undone_by_name }]" }
 * /trainees/merges/{id}/undo:
 *   get:
 *     summary: Xem trước hoàn tác lần gộp chứa dòng nhật ký id
 *     tags: [Trainees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: "{ id, merged_at, kept { id, full_name }, merged [{ id, full_name, restore { enrollments, documents, fingers, punches, account } }], field_changes [{ field, from, to }], kept_fields[] (đã sửa sau khi gộp — giữ nguyên), blockers[], warnings[] }" }
 *   post:
 *     summary: Hoàn tác lần gộp — mở lại hồ sơ bị gộp, chuyển ngược dữ liệu, trả hồ sơ giữ lại về trước khi gộp
 *     description: |
 *       409 khi có lý do chặn (đã hoàn tác, hồ sơ giữ lại đã gộp tiếp / còn lần gộp sau chưa hoàn tác,
 *       CCCD / tài khoản của hồ sơ bị gộp nay thuộc hồ sơ khác). dismiss = true: đánh dấu các hồ sơ
 *       là những người khác nhau (không hiện lại trong danh sách nghi trùng).
 *     tags: [Trainees]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, properties: { dismiss: { type: boolean } } }
 *     responses:
 *       200: { description: "{ kept_id, restored_ids[], kept_fields[] }" }
 */

/**
 * @swagger
 * /trainees/import-excel:
 *   post:
 *     summary: Nhập danh sách học viên hàng loạt từ file Excel (tự dò tiêu đề cột)
 *     tags: [Trainees]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file: { type: string, format: binary }
 *               dry_run: { type: string, example: "1" }
 *     responses:
 *       200:
 *         description: "dry_run: { rows[], summary, warnings[] }; commit: { inserted, warnings[] }"
 */

/**
 * @swagger
 * /trainees/grant-accounts:
 *   post:
 *     summary: Cấp tài khoản đăng nhập cho học viên (tên đăng nhập là số CCCD, mật khẩu mặc định của học viên, bắt đổi ở lần đăng nhập đầu)
 *     tags: [Trainees]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [trainee_ids]
 *             properties:
 *               trainee_ids:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 500
 *                 items: { type: string }
 *                 description: Học viên cần cấp (bắt buộc). Hồ sơ đã xóa / ngừng hoạt động / đã có tài khoản bị bỏ qua.
 *     responses:
 *       200:
 *         description: Cấp tài khoản thành công (kèm danh sách bị bỏ qua và lý do)
 */

/**
 * @swagger
 * /trainees/{id}:
 *   get:
 *     summary: Chi tiết học viên
 *     tags: [Trainees]
 */

/**
 * @swagger
 * /trainees:
 *   post:
 *     summary: Tạo học viên mới
 *     tags: [Trainees]
 */

/**
 * @swagger
 * /trainees/{id}:
 *   put:
 *     summary: Cập nhật học viên
 *     tags: [Trainees]
 */

/**
 * @swagger
 * /trainees/{id}:
 *   delete:
 *     summary: Xóa học viên
 *     tags: [Trainees]
 */

/**
 * @swagger
 * /trainees/{id}/enrollments:
 *   get:
 *     summary: Danh sách khóa học / chương trình đào tạo học viên đã đăng ký
 *     tags: [Trainees]
 */

/**
 * @swagger
 * /trainees/{id}/progress:
 *   get:
 *     summary: Tiến độ thực tế của học viên so với chương trình hiện tại (bài lý thuyết, vòng thực hành, nhịp học)
 *     tags: [Trainees]
 */

/**
 * @swagger
 * /trainees/{id}/documents:
 *   get:
 *     summary: Hồ sơ đính kèm của học viên (CCCD, bằng cấp...) — dữ liệu nhạy cảm
 *     tags: [Trainees]
 *   post:
 *     summary: Tải lên hồ sơ học viên
 *     tags: [Trainees]
 */
