// Tài liệu OpenAPI cho departments.routes.js (swagger-jsdoc đọc qua config/swagger.js).
// Chỉ có comment — sửa route thì sửa tài liệu ở đây cho khớp.

/**
 * @swagger
 * /departments:
 *   get:
 *     summary: Lấy danh sách khoa
 *     tags: [Departments]
 *     responses:
 *       200:
 *         description: Danh sách khoa
 *   post:
 *     summary: Tạo khoa mới
 *     tags: [Departments]
 *     description: Chỉ admin mới có quyền
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, code, abbreviation]
 *             properties:
 *               name: { type: string, example: "Khoa Nội tổng hợp" }
 *               code: { type: string, example: "NTTQ" }
 *               abbreviation: { type: string, example: "NTH" }
 *     responses:
 *       201:
 *         description: Tạo thành công
 *       403:
 *         description: Không có quyền
 */

/**
 * @swagger
 * /departments/{id}:
 *   get:
 *     summary: Lấy chi tiết khoa
 *     tags: [Departments]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *         example: "DVNTTQ"
 *     responses:
 *       200:
 *         description: Chi tiết khoa
 *       404:
 *         description: Không tìm thấy
 *   put:
 *     summary: Cập nhật khoa
 *     tags: [Departments]
 *     description: Chỉ admin mới có quyền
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
 *               name: { type: string }
 *               code: { type: string }
 *               abbreviation: { type: string }
 *     responses:
 *       200:
 *         description: Cập nhật thành công
 *   delete:
 *     summary: Xóa khoa
 *     tags: [Departments]
 *     description: |
 *       Cần quyền departments:delete. Bị chặn (409) khi khoa còn tài khoản, học viên, khoa con,
 *       đề tài / thành viên đề tài, chương trình / kế hoạch đào tạo, sinh hoạt khoa học do khoa
 *       tổ chức, yêu cầu CME hoặc lượt luân khoa. Liên kết "đề tài phối hợp", "khoa bắt buộc
 *       dự sinh hoạt khoa học" và "bài học gán khoa" được xóa kèm.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Xóa thành công
 *       404:
 *         description: Không tìm thấy
 *       409:
 *         description: Còn dữ liệu thuộc khoa — message liệt kê số lượng từng loại
 */

/**
 * @swagger
 * /departments/{id}/usage:
 *   get:
 *     summary: Dữ liệu đang liên kết với khoa (trước khi xóa)
 *     tags: [Departments]
 *     description: Cùng quyền với DELETE (departments:delete). `items` chỉ gồm loại có count > 0.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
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
 *                 can_delete: { type: boolean }
 *                 items:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       key: { type: string, example: users }
 *                       label: { type: string, example: "tài khoản người dùng" }
 *                       count: { type: integer }
 *                       blocks: { type: boolean, description: "true = chặn xóa; false = xóa kèm" }
 *       404:
 *         description: Không tìm thấy
 */
