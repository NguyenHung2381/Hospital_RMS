// Tài liệu OpenAPI cho seminars.routes.js (swagger-jsdoc đọc qua config/swagger.js).
// Chỉ có comment — sửa route thì sửa tài liệu ở đây cho khớp.

/**
 * @swagger
 * tags:
 *   - name: Seminars
 *     description: Quản lý Hội thảo, Hội nghị & cấp CME (độc lập với NCKH)
 */

/**
 * @swagger
 * /seminars/stats:
 *   get:
 *     summary: Thống kê hội thảo/hội nghị do bệnh viện tổ chức (mẫu file 1.4)
 *     tags: [Seminars]
 *     parameters:
 *       - in: query
 *         name: year
 *         schema: { type: integer }
 *     responses:
 *       200: { description: OK }
 */

/**
 * @swagger
 * /seminars/cme/stats:
 *   get:
 *     summary: Thống kê cấp CME theo năm
 *     tags: [Seminars]
 *     parameters:
 *       - in: query
 *         name: year
 *         schema: { type: integer }
 */

/**
 * @swagger
 * /seminars/cme/register:
 *   get:
 *     summary: Sổ cấp CME của một năm (mọi lượt cấp, sắp theo số quyết định)
 *     tags: [Seminars]
 *     parameters:
 *       - in: query
 *         name: year
 *         schema: { type: integer }
 */

/**
 * @swagger
 * /seminars/cme/register/export:
 *   post:
 *     summary: Xuất Excel sổ cấp CME một năm — sheet nội viện (theo khoa/phòng) và ngoại viện (theo đơn vị)
 *     tags: [Seminars]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               year: { type: integer, example: 2026 }
 *               search: { type: string, description: Cùng ô tìm kiếm của trang Sổ cấp CME }
 *     responses:
 *       200: { description: File .xlsx }
 */

/**
 * @swagger
 * /seminars/cme/revocations/delete:
 *   post:
 *     summary: Xoá hẳn số CME đã thu hồi chưa trao giấy (chưa "Đã ký nhận"); số đã trao giữ trong sổ
 *     tags: [Seminars]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids]
 *             properties:
 *               ids: { type: array, items: { type: integer }, description: seminar_cme_revocations.id }
 *     responses:
 *       200: { description: "{ deleted, kept } — kept = số đã trao, không xoá" }
 *       409: { description: Không số nào xoá được (đã trao hoặc thu hồi trước khi ghi trạng thái) }
 */

/**
 * @swagger
 * /seminars/cme/register/{year}:
 *   put:
 *     summary: Chỉnh "số cuối đã cấp" của sổ CME năm đó
 *     tags: [Seminars]
 *     parameters:
 *       - in: path
 *         name: year
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [last_seq]
 *             properties:
 *               last_seq: { type: integer, example: 330 }
 */

/**
 * @swagger
 * /seminars:
 *   get:
 *     summary: Danh sách hội thảo/hội nghị
 *     tags: [Seminars]
 *     parameters:
 *       - in: query
 *         name: search
 *         schema: { type: string }
 *       - in: query
 *         name: scope
 *         schema: { type: string, enum: [external, hosted] }
 *       - in: query
 *         name: event_type
 *         schema: { type: string }
 *       - in: query
 *         name: year
 *         schema: { type: integer }
 *       - in: query
 *         name: grants_cme
 *         schema: { type: string, enum: ['1'] }
 *   post:
 *     summary: Tạo hội thảo/hội nghị mới
 *     tags: [Seminars]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title]
 *             properties:
 *               title: { type: string }
 *               event_type: { type: string, enum: [conference, sci_seminar, intl_seminar, sci_conference, sci_activity, training, other] }
 *               scope: { type: string, enum: [external, hosted] }
 *               location: { type: string }
 *               start_date: { type: string, format: date }
 *               end_date: { type: string, format: date }
 *               date_text: { type: string }
 *               event_year: { type: integer }
 *               grants_cme: { type: boolean }
 *               cme_default_credits: { type: number }
 */

/**
 * @swagger
 * /seminars/export-excel:
 *   post:
 *     summary: Xuất Excel danh sách hội thảo/hội nghị theo bộ lọc của trang danh sách
 *     tags: [Seminars]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               search: { type: string }
 *               scope: { type: string, enum: [external, hosted] }
 *               event_type: { type: string }
 *               year: { type: integer }
 *               grants_cme: { type: string, enum: ["1"] }
 *     responses:
 *       200: { description: File .xlsx }
 * /seminars/import-template:
 *   post:
 *     summary: Tải file mẫu nhập danh sách hội thảo/hội nghị
 *     tags: [Seminars]
 *     responses:
 *       200: { description: File .xlsx }
 * /seminars/import-excel:
 *   post:
 *     summary: Nhập danh sách hội thảo/hội nghị từ Excel (dry_run=1 để xem trước)
 *     tags: [Seminars]
 *     description: >
 *       Tự dò dòng tiêu đề (bắt buộc cột "Tên hội thảo/hội nghị"). Bỏ qua dòng
 *       trùng tên + năm với dữ liệu đã có và dòng có lỗi dữ liệu.
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file]
 *             properties:
 *               dry_run: { type: string, enum: ["0", "1"] }
 *               file: { type: string, format: binary }
 */

/**
 * @swagger
 * /seminars/cme-requirements:
 *   get:
 *     summary: Ngưỡng tín chỉ CME theo năm (toàn viện hoặc theo khoa/phòng)
 *     tags: [Seminars]
 *   post:
 *     summary: Thêm ngưỡng tín chỉ CME
 *     tags: [Seminars]
 */

/**
 * @swagger
 * /seminars/cme-compliance:
 *   get:
 *     summary: Danh sách nhân sự chưa đạt ngưỡng tín chỉ CME của năm
 *     tags: [Seminars]
 *     parameters:
 *       - in: query
 *         name: year
 *         required: true
 *         schema: { type: integer }
 */

/**
 * @swagger
 * /seminars/cme-cycle-compliance:
 *   get:
 *     summary: Tiến độ đủ 120 giờ tín chỉ trong 05 năm liên tục của từng người hành nghề
 *     tags: [Seminars]
 *     description: >
 *       Căn cứ Thông tư 32/2023/TT-BYT Điều 3, Luật KBCB 2023 Điều 27, 32. Chu kỳ (CME_CYCLE_YEARS, mặc định 5 năm)
 *       tính từ ngày cấp giấy phép hành nghề (basis = license; cấp 15/03/2019 → chu kỳ hiện tại 15/03/2024 – 14/03/2029);
 *       người chưa có ngày cấp tính theo N năm lịch gần nhất tới hết năm nay (basis = calendar). required = CME_MIN_HOURS
 *       (mặc định 120). earned = giờ cme_records đã duyệt (theo activity_date) + seminar_participants đã cấp CME
 *       (theo cme_issued_date) rơi trong chu kỳ; dòng không có ngày thì rơi về theo cột năm. Bỏ tài khoản khoa/phòng
 *       dùng chung. status: met | on_track | at_risk (thiếu, còn ≤ 12 tháng) | overdue_window (thiếu, còn ≤ 60 ngày — mốc nộp hồ sơ gia hạn). basis = calendar (chưa có ngày cấp giấy phép): thiếu giờ luôn là at_risk vì chưa rõ hạn.
 *       Khác /seminars/cme-compliance (theo từng năm, ngưỡng nhập tay ở cme_requirements).
 *     parameters:
 *       - { in: query, name: scope, schema: { type: string, enum: [licensed, all], default: licensed }, description: "licensed = chỉ người có hồ sơ giấy phép hành nghề; all = mọi nhân sự đang hoạt động" }
 *       - { in: query, name: department_id, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string }, description: "1 hoặc nhiều trạng thái cách nhau dấu phẩy, vd at_risk,overdue_window" }
 *       - { in: query, name: search, schema: { type: string }, description: "Tên, số giấy phép hoặc mã nhân viên" }
 *       - { in: query, name: sort, schema: { type: string, enum: [urgency, name], default: urgency } }
 *       - { in: query, name: page, schema: { type: integer, minimum: 1, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, minimum: 0, maximum: 1000, default: 20 }, description: "0 = lấy tất cả" }
 *     responses:
 *       200:
 *         description: "{ data: [{ id, full_name, staff_number, department_id, department_name, license_no, cycle_start, cycle_end, basis, required, earned, earned_undated, missing, days_left, status }], pagination: { page, limit, total }, summary: { total, met, on_track, at_risk, overdue_window }, meta: { today, cycle_years, required_hours, renewal_window_days, at_risk_months } }"
 *       400:
 *         description: Tham số không hợp lệ
 */

/**
 * @swagger
 * /seminars/cme-personal/{userId}/export-excel:
 *   post:
 *     summary: Xuất phiếu theo dõi tín chỉ CME của 1 nhân sự (Excel, kèm tổng hợp 5 năm)
 *     tags: [Seminars]
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               year: { type: integer }
 */

/**
 * @swagger
 * /seminars/{id}:
 *   get:
 *     summary: Chi tiết hội thảo + danh sách người tham dự
 *     tags: [Seminars]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *   put:
 *     summary: Cập nhật hội thảo/hội nghị
 *     tags: [Seminars]
 *   delete:
 *     summary: Xóa hội thảo/hội nghị (chặn nếu đã cấp số CME)
 *     tags: [Seminars]
 */

/**
 * @swagger
 * /seminars/{id}/export-excel:
 *   post:
 *     summary: Xuất Excel một hội nghị — thông tin, người tham dự, bài học (chương trình), CME nội/ngoại viện
 *     tags: [Seminars]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               parts:
 *                 type: array
 *                 items: { type: string, enum: [participants, agenda, cme] }
 *                 description: >-
 *                   Để trống = xuất mọi phần. cme = 2 sheet người đã có số CME (hội nghị có cấp CME):
 *                   nội viện xếp theo khoa/phòng, ngoại viện xếp theo đơn vị công tác.
 *     responses:
 *       200: { description: File .xlsx }
 */

/**
 * @swagger
 * /seminars/{id}/participants:
 *   get:
 *     summary: Danh sách người tham dự
 *     tags: [Seminars]
 *   post:
 *     summary: Thêm người tham dự
 *     tags: [Seminars]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [full_name]
 *             properties:
 *               full_name: { type: string }
 *               user_id: { type: string }
 *               source: { type: string, enum: [internal, external] }
 *               participation_type: { type: string, enum: [attendee, speaker, chair, organizer, trainee] }
 *               phone: { type: string, description: "Không bắt buộc; 8–20 ký tự số, dấu cách, + . -" }
 *               cme_mailing_address: { type: string, maxLength: 255, description: "Địa chỉ gửi giấy chứng nhận CME (đại biểu ngoại viện)" }
 */

/**
 * @swagger
 * /seminars/{id}/participants/import-excel:
 *   post:
 *     summary: Nhập danh sách người tham dự từ file Excel (tự dò tiêu đề cột)
 *     tags: [Seminars]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file]
 *             properties:
 *               file: { type: string, format: binary, description: File .xlsx }
 *               dry_run: { type: string, enum: ['0', '1'], description: '1 = chỉ xem trước' }
 *               issue_cme: { type: string, enum: ['0', '1'], description: '1 = cấp số CME ngay sau khi nhập (chỉ có hiệu lực với người có seminars:cme_manage)' }
 *               credits_by_role: { type: string, description: 'JSON { attendee: 3, speaker: 6, ... } — số tín chỉ cho dòng để trống cột Số tín chỉ, theo vai trò' }
 *     responses:
 *       200:
 *         description: "dry_run: { rows[], summary, warnings[] }; commit: { inserted, cme_issued, cme_from, cme_to, cme_year, warnings[] }"
 *       400:
 *         description: File không hợp lệ hoặc thiếu cột bắt buộc
 */

/**
 * @swagger
 * /seminars/{id}/participants/issue-cme:
 *   post:
 *     summary: Cấp số quyết định CME cho một/nhiều người (tuần tự theo năm)
 *     tags: [Seminars]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               participant_ids: { type: array, items: { type: string } }
 *               year: { type: integer, description: "Mặc định = năm sự kiện" }
 */

/**
 * @swagger
 * /seminars/{id}/participants/bulk-cme:
 *   post:
 *     summary: Đổi trạng thái CME hàng loạt (issued ↔ signed)
 *     tags: [Seminars]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [participant_ids, status]
 *             properties:
 *               participant_ids: { type: array, items: { type: string } }
 *               status: { type: string, enum: [issued, signed] }
 */
