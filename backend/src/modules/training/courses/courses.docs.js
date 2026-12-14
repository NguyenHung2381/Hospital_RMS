// Tài liệu OpenAPI cho courses.routes.js (swagger-jsdoc đọc qua config/swagger.js).
// Chỉ có comment — sửa route thì sửa tài liệu ở đây cho khớp.

/**
 * @swagger
 * tags:
 *   name: Courses
 *   description: Quản lý khóa học, đăng ký, phân công giảng viên, lịch học, điểm danh (module Đào tạo)
 */

/**
 * @swagger
 * /courses/enrollments/{enrollmentId}/registration:
 *   get:
 *     summary: Bản khai đăng ký của một lượt ghi danh — để phòng Đào tạo xem trước khi duyệt
 *     tags: [Courses]
 *     description: >
 *       Trả data = null nếu lượt ghi danh chưa có bản khai đăng ký. Số CCCD bị che và
 *       files[].file_url chỉ có khi có quyền trainees:read_sensitive (files = đủ các loại hồ sơ bắt buộc của đối tượng + file gộp cũ nếu có; files_missing = khóa loại còn thiếu). diffs liệt kê các trường người đăng ký
 *       khai khác với hồ sơ học viên. Không có mốc điều kiện nào chặn việc duyệt.
 *     parameters:
 *       - { in: path, name: enrollmentId, required: true, schema: { type: string }, description: Mã ghi danh (DK…) }
 *     responses:
 *       200:
 *         description: "{ enrollment_id, registration_code, source, channel, staff_number, department_id, department_name, trainee_type_name, course_id, course_name, program_name, enrollment_status, snapshot, diffs[], rules_version, rules_accepted_at, declared_true_at, verified_email, email_verified_at, invoice, files[], files_missing[], created_at } hoặc null"
 *       403:
 *         description: Lecturer phạm vi assigned nhưng khóa không được phân công cho mình
 *       404:
 *         description: Không tìm thấy lượt ghi danh
 */

/**
 * @swagger
 * /courses/enrollments/{enrollmentId}/registration/application:
 *   get:
 *     summary: Tải Đơn đăng ký (.docx) của một lượt ghi danh
 *     tags: [Courses]
 *     description: >
 *       Trả file Word thay vì JSON (Content-Disposition attachment). Đơn có số CCCD nên cần thêm quyền
 *       trainees:read_sensitive, nếu không sẽ bị 403.
 *     parameters:
 *       - { in: path, name: enrollmentId, required: true, schema: { type: string }, description: Mã ghi danh (DK…) }
 *     responses:
 *       200:
 *         description: File Đơn đăng ký (.docx)
 *         content:
 *           application/vnd.openxmlformats-officedocument.wordprocessingml.document:
 *             schema: { type: string, format: binary }
 *       403:
 *         description: Thiếu quyền trainees:read_sensitive (dữ liệu có CCCD)
 *       404:
 *         description: Lượt ghi danh không có bản khai đăng ký
 */

/**
 * @swagger
 * /courses/enrollments/{enrollmentId}/registration/dossier:
 *   get:
 *     summary: Thông tin file PDF hồ sơ nộp bổ sung theo cách cũ (kind = dossier, đơn + tờ trình gộp 1 file) của một lượt ghi danh
 *     tags: [Courses]
 *     description: Chỉ trả thông tin file (JSON), không trả nội dung file. Cần quyền trainees:read_sensitive vì hồ sơ có CCCD.
 *     parameters:
 *       - { in: path, name: enrollmentId, required: true, schema: { type: string }, description: Mã ghi danh (DK…) }
 *     responses:
 *       200:
 *         description: "{ file_id, file_name, file_url, mime_type, file_size, uploaded_at }"
 *       403:
 *         description: Thiếu quyền trainees:read_sensitive
 *       404:
 *         description: Chưa có hồ sơ nộp bổ sung
 */

/**
 * @swagger
 * /courses/{id}/delete-impact:
 *   get:
 *     summary: Dữ liệu sẽ mất theo khi xóa khóa học + lý do chặn xóa (trước khi xóa)
 *     tags: [Courses]
 *     description: Cùng quyền và phạm vi với DELETE /courses/{id} (courses:delete).
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Mã khóa học }
 *     responses:
 *       200:
 *         description: Số lượng theo từng loại
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 name: { type: string }
 *                 enrollments: { type: integer, description: Tổng số ghi danh }
 *                 approved_enrollments: { type: integer }
 *                 sessions: { type: integer, description: Số buổi học }
 *                 sessions_held: { type: integer, description: Số buổi đã có điểm danh }
 *                 attendance_records: { type: integer }
 *                 attendance_present: { type: integer }
 *                 grades: { type: integer, description: Số dòng điểm }
 *                 can_delete: { type: boolean }
 *                 blockers:
 *                   type: array
 *                   description: Lý do không xóa được (đã cấp chứng nhận, có CME, có học phí đã xác nhận, đã chốt sổ)
 *                   items: { type: string }
 *       403:
 *         description: Không có quyền / khóa không thuộc phạm vi
 *       404:
 *         description: Không tìm thấy
 */

/**
 * @swagger
 * /courses/{id}/proposals:
 *   get:
 *     summary: Nhóm đăng ký nội viện của khóa, gom theo khoa + chương trình (để lập Tờ trình cử cán bộ)
 *     tags: [Courses]
 *     description: >
 *       Mỗi nhóm là một khoa trong một chương trình của khóa. people gồm cả người đã bị từ chối (enrollment_status);
 *       proposed_count chỉ đếm người chưa bị từ chối. Không có CCCD trong dữ liệu.
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Mã khóa học }
 *     responses:
 *       200:
 *         description: "Mảng { course_id, course_name, start_date, end_date, program_id, program_name, tuition_fee, department_id, department_name, people: [{ enrollment_id, staff_user_id, staff_number, full_name, birth_year, qualification, enrollment_status, proposal_uploaded_at (nộp Tờ trình đã duyệt hoặc file gộp cũ) }], proposed_count }"
 *       403:
 *         description: Phạm vi assigned nhưng khóa không được phân công cho mình
 */

/**
 * @swagger
 * /courses/{id}/proposals/document:
 *   get:
 *     summary: Tờ trình (.docx) cử cán bộ của một khoa trong khóa (và chương trình, nếu có)
 *     tags: [Courses]
 *     description: >
 *       Trả file Word thay vì JSON (Content-Disposition attachment). program_id bỏ trống thì chỉ khớp nhóm
 *       không thuộc chương trình nào. Không cần quyền trainees:read_sensitive vì tờ trình không có CCCD.
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Mã khóa học }
 *       - { in: query, name: department_id, required: true, schema: { type: string, maxLength: 20 }, description: Mã khoa }
 *       - { in: query, name: program_id, required: false, schema: { type: string, maxLength: 20 }, description: Mã chương trình }
 *     responses:
 *       200:
 *         description: File Tờ trình (.docx)
 *         content:
 *           application/vnd.openxmlformats-officedocument.wordprocessingml.document:
 *             schema: { type: string, format: binary }
 *       400:
 *         description: Thiếu department_id
 *       403:
 *         description: Phạm vi assigned nhưng khóa không được phân công cho mình
 *       404:
 *         description: Không có nhân viên của khoa này đăng ký lớp đã chọn
 */

/**
 * @swagger
 * /courses/{id}/enrollments/export-excel:
 *   post:
 *     summary: Xuất danh sách học viên của khóa ra Excel (toàn khóa hoặc mỗi chương trình một sheet)
 *     tags: [Courses]
 *     description: >
 *       Trả file .xlsx thay vì JSON (Content-Disposition attachment). mode='course' cho một sheet kèm cột
 *       Chương trình; mode='program' cho mỗi chương trình một sheet (học viên chưa xếp chương trình vào sheet
 *       "Chưa xếp chương trình"). program_ids bỏ trống là tất cả. statuses mặc định ['approved']. Cột Số CCCD
 *       chỉ có khi người gọi có quyền trainees:read_sensitive. Phạm vi assigned (giảng viên) chỉ xuất được khóa
 *       mình được phân công.
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Mã khóa học }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               mode: { type: string, enum: [course, program], default: course }
 *               program_ids: { type: array, items: { type: string } }
 *               statuses: { type: array, items: { type: string, enum: [pending, approved, rejected, waitlisted] }, default: [approved] }
 *     responses:
 *       200:
 *         description: File .xlsx
 *       403:
 *         description: Phạm vi assigned nhưng khóa không được phân công cho mình
 *       404:
 *         description: Không tìm thấy khóa học
 */

/**
 * @swagger
 * /courses/{id}/fingerprints:
 *   get:
 *     summary: Học viên của khóa đã / chưa đăng ký vân tay trên máy chấm công
 *     tags: [Courses]
 *     description: >
 *       Học viên = ghi danh đã duyệt, chưa bỏ học. Có vân tay khi máy chủ đã lưu mẫu (bật đồng bộ vân tay)
 *       hoặc một máy dùng cho đào tạo báo có vân tay cho mã của học viên (8 số của mã HV, hoặc mã cũ đã ghép).
 *       Chỉ trả số ngón và tên máy, không bao giờ trả mẫu vân tay. Phạm vi assigned chỉ xem khóa được phân công.
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Mã khóa học }
 *       - { in: query, name: program_id, schema: { type: string, maxLength: 20 }, description: Chỉ học viên của chương trình này }
 *     responses:
 *       200:
 *         description: >
 *           { device_method (khóa có chấm bằng máy vân tay), training_devices (số máy đào tạo đang hoạt động),
 *           total, registered, missing, items: [{ enrollment_id, trainee_id, full_name, internal, program_id,
 *           program_name, pin, fingers, registered, on_device, devices, last_punch_at }] }
 *       403:
 *         description: Phạm vi assigned nhưng khóa không được phân công cho mình
 *       404:
 *         description: Không tìm thấy khóa học
 */

/**
 * @swagger
 * /courses/{id}/timesheet:
 *   get:
 *     summary: Bảng chấm công của khóa — học viên × buổi học / ngày
 *     tags: [Courses]
 *     description: >
 *       Học viên = ghi danh đã duyệt, chưa bỏ học (lọc theo chương trình nếu có program_id). Khóa chấm theo
 *       buổi học (session / both) có `sessions` — mỗi buổi một cột, buổi của học viên theo đúng quy tắc tính
 *       chuyên cần. Khóa chấm theo ca (shift / both) có `days` — mỗi ngày một cột, tính như màn Điểm danh
 *       học viên (ca xếp mà không chấm = vắng, đơn nghỉ đã duyệt = có phép); chỉ học viên ngoại viện.
 *       Mã ô: present, late, absent, excused, unmarked, upcoming, duty. Bỏ trống from/to ⇒ tối đa 93 ngày
 *       gần nhất của khóa. Phạm vi assigned chỉ xem khóa được phân công.
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Mã khóa học }
 *       - { in: query, name: program_id, schema: { type: string, maxLength: 20 }, description: Chỉ học viên của chương trình này }
 *       - { in: query, name: from, schema: { type: string, format: date }, description: Từ ngày (cùng to, tối đa 93 ngày) }
 *       - { in: query, name: to, schema: { type: string, format: date }, description: Đến ngày }
 *     responses:
 *       200:
 *         description: >
 *           { course: { id, name, attendance_mode }, from, to, today, max_days,
 *           sessions: [{ id, date, start_time, end_time, title }] | null, days: [date] | null,
 *           items: [{ enrollment_id, trainee_id, full_name, internal, program_id, program_name,
 *           sessions: { [session_id]: mã }, session_totals, days: { [date]: { code, shifts } }, shift_totals }] }
 *       400:
 *         description: Khoảng ngày không hợp lệ hoặc quá 93 ngày
 *       403:
 *         description: Phạm vi assigned nhưng khóa không được phân công cho mình
 *       404:
 *         description: Không tìm thấy khóa học
 * /courses/{id}/timesheet/export-excel:
 *   post:
 *     summary: Xuất Excel bảng chấm công của khóa
 *     tags: [Courses]
 *     description: Sheet "Theo buổi học" và/hoặc "Theo ca" theo kiểu chấm công của khóa (C/M/V/P/?/T) kèm cột tổng.
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string }, description: Mã khóa học }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               program_id: { type: string, maxLength: 20 }
 *               from: { type: string, format: date }
 *               to: { type: string, format: date }
 *     responses:
 *       200:
 *         description: File .xlsx
 *         content:
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet: {}
 *       400:
 *         description: Khoảng ngày không hợp lệ hoặc quá 93 ngày
 *       404:
 *         description: Không tìm thấy khóa học
 */
