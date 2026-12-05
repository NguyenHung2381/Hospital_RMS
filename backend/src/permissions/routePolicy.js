// Các route KHÔNG gắn authorizePermission — mỗi route phải có lý do. Được
// scripts/check.js routes đối chiếu: route mới thiếu guard mà không
// có mặt ở đây sẽ làm script fail. Khóa = "METHOD /đường/dẫn/đầy/đủ".
// "TODO:" = đã biết còn thiếu kiểm tra, cần xử lý ở giai đoạn sau.
const API = '/api/v1';

const catalogLookups = [
	'categories',
	'levels',
	'round-types',
	'trainee-types',
	'training-forms',
	'training-types',
	'hospital-training-topics',
	'professional-fields',
	'practice-forms',
	'sending-units',
	'trainee-document-types',
	'cme-credit-groups',
	'cme-credit-categories',
	'venues',
];

module.exports = {
	// ─── Không cần đăng nhập ─────────────────────────────────────────────────
	public: {
		'GET /health/': 'Health check cho Docker / reverse proxy',
		'GET /health/db':
			'Health check kết nối DB — chỉ trả connected/disconnected, chi tiết lỗi ghi log',
		// Máy chấm công vân tay (ADMS) không đăng nhập được: chỉ nhận dữ liệu từ máy có số
		// serial đã được duyệt (attendanceDevices/iclockService), giới hạn tốc độ riêng
		'GET /iclock/cdata': 'Máy chấm công chào hỏi, nhận cấu hình (máy lạ ghi chờ duyệt)',
		'POST /iclock/cdata': 'Máy chấm công gửi lượt chấm / người dùng / vân tay (chỉ máy đã duyệt)',
		'GET /iclock/getrequest': 'Máy chấm công hỏi lệnh đồng bộ (chỉ máy đã duyệt nhận lệnh)',
		'POST /iclock/devicecmd': 'Máy chấm công báo kết quả lệnh',
		'GET /iclock/ping': 'Máy chấm công kiểm tra kết nối (trả OK)',
		// Ngân hàng báo giao dịch học phí (training/tuition/bank/): xác thực bằng chữ ký của bộ
		// chuyển đổi trên body thô, chỉ nhận khi bộ đó đang bật, tùy chọn giới hạn IP, rate-limit riêng
		[`POST ${API}/bank-webhooks/:provider`]:
			'Ngân hàng báo giao dịch tiền vào tài khoản học phí (chữ ký HMAC / chữ ký của ngân hàng, không đăng nhập)',
		[`POST ${API}/auth/login`]: 'Đăng nhập',
		[`POST ${API}/auth/refresh`]: 'Làm mới phiên bằng refresh token',
		[`POST ${API}/auth/logout`]: 'Đăng xuất bằng refresh token',
		[`POST ${API}/auth/2fa/verify`]: 'Bước 2 đăng nhập — xác thực bằng pre-auth token',
		[`POST ${API}/auth/forgot-password`]:
			'Quên mật khẩu — gửi OTP qua email, luôn trả thành công (có rate-limit)',
		[`POST ${API}/auth/reset-password`]: 'Đặt mật khẩu mới bằng OTP 6 số (có rate-limit)',
		[`GET ${API}/events/`]:
			'SSE — tự xác thực bằng vé dùng 1 lần ?ticket= (EventSource không gửi header)',
		[`POST ${API}/csp-report/`]:
			'Trình duyệt gửi báo cáo vi phạm CSP (không kèm token) — chỉ ghi log, có rate-limit',
		[`GET ${API}/public/captcha`]: 'Cổng công khai',
		[`GET ${API}/public/features`]: 'Cổng công khai — công tắc chức năng để ẩn menu',
		[`GET ${API}/form-configs/:formKey`]:
			'Nhãn / bắt buộc / ràng buộc của form (form đăng ký công khai cũng cần) — không chứa dữ liệu nghiệp vụ',
		[`GET ${API}/public/courses`]: 'Cổng công khai — khóa học mở đăng ký',
		[`GET ${API}/public/trainee-types`]: 'Cổng công khai — danh mục cho form đăng ký',
		[`GET ${API}/public/cme/programs`]:
			'Cổng công khai — chương trình CME đã ban hành và tài liệu (TT 32/2023 Điều 4 khoản 1 điểm d)',
		[`GET ${API}/public/cme/plans`]:
			'Cổng công khai — kế hoạch lớp đào tạo liên tục đã công khai (TT 32/2023 Điều 4 khoản 1 điểm b, h)',
		[`GET ${API}/public/upload-policy`]: 'Định dạng & dung lượng file được nhận (không nhạy cảm)',
		[`POST ${API}/public/lookup`]: 'Cổng công khai — tra cứu trạng thái đăng ký',
		[`POST ${API}/public/course-registration`]:
			'Cổng công khai — đăng ký khóa học (captcha, OTP email, giới hạn theo CCCD / mã NV, mọi nhánh cùng phản hồi)',
		[`GET ${API}/public/course-registration/rules`]:
			'Cổng công khai — nội quy lớp học + cấu hình form đăng ký (không chứa dữ liệu nghiệp vụ)',
		[`POST ${API}/public/course-registration/staff-check`]:
			'Cổng công khai — tra nhân viên nội viện khi đăng ký khóa học (phải khớp cả mã NV + họ tên như đăng ký hội nghị, chỉ trả họ tên/khoa/trình độ/email đã che, có rate-limit + giới hạn theo mã NV)',
		[`POST ${API}/public/course-registration/email-otp`]:
			'Cổng công khai — gửi OTP xác minh email trước khi đăng ký (captcha, giới hạn theo email / mã NV, phản hồi luôn cùng hình dạng)',
		[`POST ${API}/public/course-registration/email-otp/verify`]:
			'Cổng công khai — đổi OTP lấy email_token 30 phút (giới hạn lượt thử mỗi mã, sai/hết hạn cùng 1 lỗi)',
		[`POST ${API}/public/course-registration/lookup`]:
			'Cổng công khai — Theo dõi đơn đăng ký chỉ bằng số CCCD trong body (chủ dự án chấp nhận 2026-12-03: ai biết CCCD là xem được đơn; rate-limit theo IP + lượt sai theo CCCD, không có đơn ⇒ 404)',
		[`POST ${API}/public/course-registration/:code/status`]:
			'Cổng công khai — trạng thái đăng ký theo mã + CCCD/email/download_token trong body (sai mã hay sai yếu tố đều 404, giới hạn theo mã)',
		[`POST ${API}/public/course-registration/draft/application`]:
			'Cổng công khai — Đơn đăng ký nháp (.docx) của nội viện: phải khớp lại mã NV + họ tên (sai ⇒ 404 chung), không trả gì ngoài dữ liệu người đó vừa gõ + khoa / trình độ như staff-check, rate-limit theo IP + theo mã NV',
		[`POST ${API}/public/course-registration/draft/proposal`]:
			'Cổng công khai — Tờ trình nháp + Bảng phân tích để trống (.docx) của nội viện: khớp lại mã NV + họ tên, chỉ 1 người (chính người đó), rate-limit theo IP + theo mã NV',
		[`POST ${API}/public/course-registration/:code/details`]:
			'Cổng công khai — bản khai đầy đủ để điền sẵn form sửa, theo mã + CCCD / download_token trong body (không nhận email; sai mã hay sai yếu tố đều 404, giới hạn theo mã)',
		[`POST ${API}/public/course-registration/:code/amend`]:
			'Cổng công khai — người đăng ký tự sửa bản khai khi còn chờ duyệt: captcha + mã + CCCD / download_token (body.access) + lý do + ký lại (+ OTP email nếu bật), tối đa 5 lần, lưu lịch sử trước → sau (giới hạn theo mã)',
		[`POST ${API}/public/course-registration/:code/data-request`]:
			'Cổng công khai — người đăng ký gửi yêu cầu về dữ liệu cá nhân (rút đơn, rút đồng ý, xóa, bản sao, hạn chế xử lý): captcha + mã + CCCD / download_token (không nhận email), tối đa 3 yêu cầu chờ / đơn (giới hạn theo mã)',
		[`POST ${API}/public/course-registration/precheck/:kind`]:
			'Cổng công khai — kiểm trước 1 file vừa chọn trên form (đúng loại giấy tờ không): không lưu file, secureUpload, rate-limit theo IP + tối đa 2 lượt OCR cùng lúc toàn hệ thống, chỉ trả kết luận (không trả chữ đọc được)',
		[`POST ${API}/public/course-registration/:code/files/:kind`]:
			'Cổng công khai — nộp / thay 1 file hồ sơ (PDF / JPG / PNG, secureUpload) theo mã + yếu tố thứ hai trong body, chỉ khi đơn còn chờ duyệt (giới hạn theo mã)',
		[`GET ${API}/public/topic-rounds`]: 'Cổng công khai — đợt đang mở',
		[`GET ${API}/public/topic-rounds/by-token/:token`]:
			'Cổng công khai — đợt theo link đăng ký (có rate-limit)',
		[`GET ${API}/public/categories`]: 'Cổng công khai — danh mục cho form đăng ký',
		[`GET ${API}/public/departments`]: 'Cổng công khai — danh mục cho form đăng ký',
		[`GET ${API}/public/levels`]: 'Cổng công khai — danh mục cho form đăng ký',
		[`POST ${API}/public/topic-registration`]: 'Cổng công khai — đăng ký đề tài (có captcha)',
		[`GET ${API}/public/topics/:id/status`]: 'Cổng công khai — tra cứu trạng thái đề tài',
		[`GET ${API}/public/featured-topics`]: 'Cổng công khai — đề tài tiêu biểu',
		[`GET ${API}/public/seminars/:token`]:
			'Cổng công khai — hội nghị theo link QR (token 128-bit, có rate-limit)',
		[`POST ${API}/public/seminars/:token/staff-lookup`]:
			'Cổng công khai — tra nhân viên nội viện khi đăng ký QR (phải khớp cả họ tên + mã NV, chỉ trả họ tên/khoa/học hàm, có rate-limit)',
		[`POST ${API}/public/seminars/:token/ticket-lookup`]:
			'Cổng công khai — tra lại vé QR (nội viện: họ tên + mã NV, ngoại viện: họ tên + ngày sinh; có captcha, giới hạn lượt tra sai)',
		[`POST ${API}/public/seminars/:token/register`]:
			'Cổng công khai — đăng ký hội nghị qua QR (có captcha, rate-limit)',
		[`GET ${API}/public/seminar-tickets/:code`]:
			'Cổng công khai — xem vé QR (mã vé 128-bit, có rate-limit)',
		[`GET ${API}/public/seminar-tickets/:code/calendar`]:
			'Cổng công khai — file lịch .ics của vé (mã vé 128-bit, có rate-limit)',
		[`GET ${API}/public/seminar-tickets/:code/qr.png`]:
			'Cổng công khai — tải ảnh thẻ đại biểu có QR (mã vé 128-bit, có rate-limit)',
		[`POST ${API}/public/seminar-tickets/:code/tests/:testId/start`]:
			'Cổng công khai — bắt đầu tính giờ làm 1 đề kiểm tra bằng mã vé (có rate-limit)',
		[`POST ${API}/public/seminar-tickets/:code/tests/:testId`]:
			'Cổng công khai — nộp 1 đề kiểm tra hội nghị bằng mã vé (có rate-limit)',
		[`GET ${API}/public/seminar-test-qr/:token`]:
			'Cổng công khai — đề kiểm tra theo QR chung (token 128-bit, có rate-limit)',
		[`POST ${API}/public/seminar-test-qr/:token/enter`]:
			'Cổng công khai — nhập họ tên trên QR chung của đề (BTC phải bật, chỉ trong giờ mở bài, có rate-limit)',
		[`GET ${API}/public/seminar-test-attempts/:code`]:
			'Cổng công khai — lượt làm bài qua QR chung (mã lượt 128-bit, có rate-limit)',
		[`POST ${API}/public/seminar-test-attempts/:code/start`]:
			'Cổng công khai — bắt đầu tính giờ lượt làm bài qua QR chung (có rate-limit)',
		[`POST ${API}/public/seminar-test-attempts/:code`]:
			'Cổng công khai — nộp bài qua QR chung (có rate-limit)',
	},

	// ─── Chỉ cần đăng nhập ───────────────────────────────────────────────────
	// Quyền (nếu có) kiểm tra theo bản ghi trong controller/service.
	authOnly: {
		// Tài khoản của chính mình
		[`POST ${API}/auth/logout-all`]: 'Tự đăng xuất mọi thiết bị',
		[`GET ${API}/auth/sessions`]: 'Phiên đăng nhập của chính mình',
		[`POST ${API}/events/ticket`]: 'Vé mở kết nối SSE cho chính mình',
		[`POST ${API}/auth/change-password`]: 'Tự đổi mật khẩu',
		[`POST ${API}/auth/2fa/setup`]: '2FA của chính mình',
		[`POST ${API}/auth/2fa/verify-setup`]: '2FA của chính mình',
		[`POST ${API}/auth/2fa/disable`]: '2FA của chính mình',
		[`POST ${API}/auth/2fa/backup-codes`]:
			'2FA của chính mình — tạo lại mã khôi phục (cần mật khẩu)',
		[`GET ${API}/auth/2fa/status`]: '2FA của chính mình',
		[`GET ${API}/users/me`]: 'Hồ sơ + quyền của chính mình',
		[`GET ${API}/signing/me`]:
			'Tài khoản ký số cá nhân của chính mình (không trả secret, API key chỉ bản che)',
		[`PUT ${API}/signing/me`]:
			'Tự khai báo tài khoản ký số cá nhân — chỉ ghi cho req.user.id, secret mã hóa trước khi lưu',
		[`DELETE ${API}/signing/me`]: 'Tự xóa tài khoản ký số cá nhân của chính mình',
		[`POST ${API}/signing/me/check`]:
			'Kiểm tra kết nối VIN-HSM bằng tài khoản ký số của chính mình',
		[`POST ${API}/signing/me/test-sign`]:
			'Ký thử phiếu mẫu bằng chứng thư của chính mình (ghi signing_logs)',
		[`GET ${API}/signing/me/signature-image`]:
			'Ảnh chữ ký tay của chính mình (chỉ chủ tài khoản ký số cá nhân đọc được)',
		[`PUT ${API}/signing/me/signature-image`]:
			'Tự tải / vẽ / xóa ảnh chữ ký tay — server chuẩn hóa lại ảnh (signatureImage.js), chỉ ghi vào tài khoản của req.user.id',
		[`POST ${API}/signing/me/sign-pdf`]:
			'Tự ký 1 PDF mình tải lên bằng chứng thư cá nhân của chính mình (signingService.signUserPdf, ghi signing_logs); file kiểm định dạng + quét virus qua uploadPdf, không lưu',
		[`GET ${API}/sign-requests/`]:
			'Hồ sơ trình ký của chính mình theo hộp (cần ký / đã gửi / có tham gia); hộp "tất cả" service đòi signing:manage',
		[`GET ${API}/sign-requests/todo-count`]: 'Số hồ sơ đang chờ chính mình ký',
		[`POST ${API}/sign-requests/`]:
			'Mọi cán bộ tạo hồ sơ trình ký (quyết định 27/11/2026); file qua uploadPdfs (kiểm định dạng + quét virus), người ký phải là tài khoản đang hoạt động',
		[`POST ${API}/sign-requests/batch-sign`]:
			'Ký hàng loạt hồ sơ đang chờ chính mình — từng hồ sơ kiểm lượt ký như ký đơn lẻ',
		[`GET ${API}/sign-requests/:id`]:
			'Service kiểm: người tạo, người trong danh sách ký hoặc signing:manage (không thì 404)',
		[`GET ${API}/sign-requests/:id/documents/:docId/file`]:
			'File văn bản — cùng kiểm quyền xem hồ sơ như GET /:id',
		[`POST ${API}/sign-requests/:id/sign`]:
			'Chỉ người ký đang tới lượt (status pending, đúng bước hiện tại), ký bằng chứng thư của chính mình',
		[`POST ${API}/sign-requests/:id/reject`]: 'Chỉ người ký đang tới lượt',
		[`POST ${API}/sign-requests/:id/cancel`]: 'Service kiểm: người tạo hồ sơ hoặc signing:manage',
		[`GET ${API}/signing/providers`]:
			'Danh mục nhà cung cấp ký số đang hỗ trợ (tên, ô khai báo) — không chứa dữ liệu tài khoản',
		[`GET ${API}/signing/me/status`]:
			'Có/không có chứng thư cá nhân và chứng thư ký giấy chứng nhận — để bật/tắt nút ký số',
		[`PATCH ${API}/users/me`]: 'Tự sửa họ tên (controller chỉ nhận full_name)',
		[`GET ${API}/users/:id`]:
			'Controller: chính mình, hoặc cần users:read + cùng khoa (userController.getById)',
		[`GET ${API}/users/search`]:
			'Tìm người để thêm làm thành viên đề tài — bắt buộc từ khóa, tối đa 20 kết quả, email chỉ trả bản đã che (server tự điền email thật khi lưu thành viên); tài khoản học viên bị chặn',
		[`GET ${API}/notifications/`]: 'Thông báo của chính mình',
		[`GET ${API}/notifications/unread-count`]: 'Thông báo của chính mình',
		[`PUT ${API}/notifications/read-all`]: 'Thông báo của chính mình',
		[`PUT ${API}/notifications/:id/read`]: 'Thông báo của chính mình',
		[`GET ${API}/my-tasks/`]: 'Việc cần làm của chính mình',
		[`GET ${API}/me/holidays`]:
			'Ngày nghỉ lễ đang áp dụng để tô lịch — chỉ ngày + tên lễ, không trả cấu hình gốc',
		[`GET ${API}/me/training`]:
			'Khóa học mình học/dạy + lịch học của chính mình (lọc theo user_id / staff_user_id)',
		[`GET ${API}/me/training/schedule`]:
			'Lịch học của học viên đang đăng nhập (lọc theo userId = req.user.id, không nhận trainee_id từ client)',
		[`GET ${API}/me/training/attendance`]:
			'Điểm danh của học viên đang đăng nhập (myTraineeId(req.user.id))',
		[`GET ${API}/me/tuition/`]:
			'Học phí các khóa của chính mình (tuitionService.listMine — lọc user_id / staff_user_id)',
		[`POST ${API}/me/tuition/:id/payments`]:
			'Báo đã chuyển khoản học phí kèm chứng từ — kiểm lượt ghi danh là của mình + đã duyệt TRƯỚC khi multer ghi file (assertCanSubmit), khoản ở trạng thái chờ xác nhận',
		[`DELETE ${API}/me/tuition/payments/:paymentId`]:
			'Rút lại khoản mình báo, chỉ khi chưa xác nhận (cancelMine lọc theo hồ sơ của mình)',
		[`POST ${API}/me/tuition/payments/:paymentId/receipt`]:
			'Phiếu thu của khoản đã xác nhận — chỉ khoản thuộc hồ sơ của mình (receiptData userId)',
		[`GET ${API}/me/training/profile`]:
			'Hồ sơ học viên của chính mình, chỉ đọc (traineeRecordService.myProfile(req.user.id) — lọc user_id / staff_user_id)',
		[`GET ${API}/me/training/registration-profile`]:
			'Điền sẵn form đăng ký khóa học cho nhân viên nội viện đang đăng nhập — chỉ dữ liệu của chính req.user.id (hồ sơ học viên staff_user_id, bản khai listByStaff, tài khoản); không phải nhân viên ⇒ 404',
		[`PUT ${API}/me/training/registration-profile`]:
			'Cập nhật hồ sơ học viên của chính mình (staff_user_id = req.user.id) bằng thông tin vừa khai — không nhận id từ client, không sửa tài khoản nhân sự, CCCD trùng hồ sơ khác thì bỏ qua',
		[`GET ${API}/me/training/grades`]:
			'Kết quả & điểm của học viên đang đăng nhập (myTraineeId(req.user.id))',
		[`GET ${API}/me/courses/:id`]:
			'Chi tiết khóa mình đang học — service chỉ trả khi có ghi danh; tài liệu/đề thi chỉ khi đã duyệt',
		[`PATCH ${API}/me/documents/:docId/download`]:
			'Tăng lượt tải tài liệu — service kiểm tra tài liệu công khai + ghi danh đã duyệt',
		[`PATCH ${API}/me/program-documents/:docId/download`]:
			'Tăng lượt tải tài liệu chương trình — service kiểm tra tài liệu công khai + chương trình thuộc khóa mình đã được duyệt',
		[`POST ${API}/me/courses/:id/register`]:
			'Tự đăng ký khóa học — service chỉ nhận khóa bật đăng ký công khai, trong cửa sổ đăng ký, trạng thái chờ duyệt',
		[`GET ${API}/me/course-registrations`]:
			'Đơn đăng ký khóa học của chính mình (courseRegistrationService.listByStaff(req.user.id))',
		[`GET ${API}/me/course-registrations/:enrollmentId/application`]:
			'Tải Đơn đăng ký của chính mình — bản khai có staff_user_id khác req.user.id trả 404 (registrationPortalService.getOwn)',
		[`POST ${API}/me/course-registrations/:enrollmentId/files/:kind`]:
			'Nộp / thay 1 file hồ sơ (PDF / JPG / PNG) cho bản khai của chính mình — kiểm chủ bản khai, loại hồ sơ, trạng thái đơn trước khi multer ghi file (registrationPortalService.assertCanUploadFile)',
		[`GET ${API}/me/department-proposals`]:
			'Nhóm đăng ký theo khoa: chỉ tài khoản khoa / trưởng khoa của khoa đó hoặc người có bản khai trong nhóm (registrationPortalService.visibleGroups)',
		[`GET ${API}/me/department-proposals/document`]:
			'Tờ trình của khoa — cùng điều kiện xem nhóm, nhóm không được xem trả 404 (visibleGroups)',
		[`GET ${API}/me/attendance`]:
			'Điểm danh của học viên đang đăng nhập (lọc theo user_id; tài khoản khác chỉ nhận IP hiện tại)',
		[`POST ${API}/me/attendance/check`]:
			'Học viên tự điểm danh — service gán user_id = req.user.id, chỉ tài khoản học viên trong thời gian khóa học, kiểm tra IP bệnh viện + GPS trong bán kính + ca đang trong giờ được điểm danh',
		[`GET ${API}/me/attendance/leave-requests`]:
			'Đơn xin phép của chính mình (lọc theo user_id = req.user.id)',
		[`POST ${API}/me/attendance/leave-requests`]:
			'Học viên gửi đơn xin nghỉ / đi muộn — service gán user_id = req.user.id, chỉ tài khoản học viên, ngày thuộc thời gian khóa học, trạng thái chờ duyệt',
		[`PATCH ${API}/me/attendance/leave-requests/:id/cancel`]:
			'Hủy đơn của chính mình còn chờ duyệt (WHERE user_id = req.user.id AND status = pending)',
		[`GET ${API}/me/cme`]: 'Tín chỉ CME của chính mình (lọc theo user_id)',
		[`POST ${API}/me/cme/export-excel`]:
			'Xuất Excel phiếu CME của chính mình (dùng req.user.id, không nhận user_id từ client)',
		[`GET ${API}/me/cme-categories`]: 'Danh mục loại CME cho form tự khai',
		[`GET ${API}/me/cme-cycle`]: 'Chu kỳ CME 05 năm của chính mình (dùng req.user.id)',
		[`POST ${API}/me/cme-records`]:
			'Tự khai CME — service gán user_id = req.user.id, trạng thái chờ duyệt',
		[`PUT ${API}/me/cme-records/:id`]:
			'Service: chỉ bản ghi của chính mình, chưa duyệt (assertEditableMine)',
		[`DELETE ${API}/me/cme-records/:id`]:
			'Service: chỉ bản ghi của chính mình, chưa duyệt (assertEditableMine)',
		[`POST ${API}/me/cme-records/:id/evidence`]:
			'Chỉ bản ghi của chính mình, chưa duyệt — kiểm tra trước khi multer ghi file',
		[`POST ${API}/me/cme-records/:id/result-files`]:
			'File kết quả bổ sung — chỉ bản ghi của chính mình, đã duyệt (assertApprovedMine trước multer)',
		[`DELETE ${API}/me/cme-records/:id/result-files/:fileId`]:
			'Service: chỉ bản ghi của chính mình, đã duyệt, file thuộc đúng bản ghi (removeResultFileMine)',
		[`GET ${API}/me/teaching/courses/:id/gradebook`]:
			'Bảng điểm khóa mình được phân công dạy (gradebookService.teachingAccess theo lecturers.user_id)',
		[`PUT ${API}/me/teaching/courses/:id/grades/bulk`]:
			'GV nhập điểm phần mình được phân (LT: người chấm đề LT; TH: bài có tiết thực hành) — teachingAccess',
		[`GET ${API}/me/trainee-documents/`]:
			'Checklist giấy tờ của hồ sơ học viên gắn với tài khoản mình (trainees.user_id)',
		[`POST ${API}/me/trainee-documents/`]:
			'Tự nộp giấy tờ vào hồ sơ học viên của mình — trạng thái chờ duyệt (traineeRecordService.addMyDocument)',
		[`DELETE ${API}/me/trainee-documents/:docId`]:
			'Rút lại file mình nộp, chỉ khi chưa duyệt và thuộc hồ sơ của mình (removeMyDocument)',
		[`GET ${API}/me/teaching/grading`]: 'Bài tự luận chờ chấm của đề mình là người chấm',
		[`GET ${API}/me/mentoring/`]:
			'Vòng thực hành GPHN mình là người hướng dẫn (practiceResultService.listForMentor theo mentor_user_id)',
		[`GET ${API}/me/mentoring/count`]:
			'Đếm vòng mình hướng dẫn — để hiện menu và badge chờ đánh giá (countForMentor)',
		[`PUT ${API}/me/mentoring/rotations/:rotationId/result`]:
			'NHD đánh giá vòng của mình — service kiểm mentor_user_id = chính mình (evaluateAsMentor)',
		[`GET ${API}/me/hospital-trainings/`]:
			'Buổi Tập huấn bệnh viện sắp tới + buổi mình có trong danh sách (hospitalTrainingSelfService.listForMe)',
		[`POST ${API}/me/hospital-trainings/:id/register`]:
			'Tự đăng ký chính mình vào buổi tập huấn chưa diễn ra — chỉ thêm user đang đăng nhập',
		[`DELETE ${API}/me/hospital-trainings/:id/register`]:
			'Hủy đăng ký của chính mình: dòng tự đăng ký, chưa điểm danh, trước ngày học, không thuộc khoa bắt buộc',
		[`GET ${API}/me/teaching/attempts/:attemptId`]:
			'Bài làm của đề mình là người chấm (examService.assertGrader), ẩn tên nếu chấm ẩn danh',
		[`POST ${API}/me/teaching/attempts/:attemptId/grade`]:
			'Chấm câu tự luận — chỉ người chấm của đề (examService.assertGrader)',
		[`POST ${API}/excel/build`]: 'Dựng file Excel từ dữ liệu client đã có quyền xem — không đọc DB',
		[`POST ${API}/excel/parse`]:
			'Đọc file Excel thành bảng chữ — không ghi DB; nhập thật đi qua API tạo mới có kiểm quyền của từng module',
		[`GET ${API}/modules/`]: 'Module nào đang bật — để ẩn/hiện menu',
		[`GET ${API}/modules/menus`]:
			'Mục menu nào bị quản trị ẩn ở từng cổng — chỉ đọc cấu hình giao diện',

		// Thành viên hội đồng — service kiểm tra ghế trong council_members
		// (assertSecretary / assertChairman, councilProgressService.js)
		[`GET ${API}/councils/my-progress`]: 'Đề tài mình ngồi hội đồng',
		[`GET ${API}/councils/my-progress/count`]: 'Đề tài mình ngồi hội đồng',
		[`PUT ${API}/councils/progress/:topic_id/review`]:
			'Service: phải là thành viên hội đồng của đề tài',
		[`POST ${API}/councils/progress/:topic_id/files`]:
			'Service: phải là thành viên hội đồng của đề tài',
		[`DELETE ${API}/councils/progress/:topic_id/files/:file_id`]:
			'Service: phải là thành viên hội đồng của đề tài',
		[`PUT ${API}/councils/progress/:topic_id/result`]: 'Service: chỉ chủ tịch hội đồng',
		[`POST ${API}/councils/progress/:topic_id/minutes`]: 'Service: chỉ thư ký hội đồng',
		[`DELETE ${API}/councils/progress/:topic_id/minutes/:file_id`]: 'Service: chỉ thư ký hội đồng',
		[`POST ${API}/councils/progress/:topic_id/comment-image`]:
			'Service: phải là thành viên hội đồng của đề tài',

		// Người học / người tham dự — ràng buộc theo đăng ký hoặc token QR
		[`POST ${API}/seminars/checkin`]: 'Điểm danh hội thảo bằng token QR (có purpose + hạn dùng)',
		[`POST ${API}/courses/attendance/check-in`]:
			'Điểm danh buổi học bằng token QR (có purpose + hạn dùng)',
		[`GET ${API}/exams/available`]: 'Service: đề thi của khóa học mình đã được duyệt đăng ký',
		[`POST ${API}/exams/papers/:id/start`]: 'Service: phải có đăng ký khóa học được duyệt',
		[`POST ${API}/exams/papers/:id/submit`]: 'Service: chỉ nộp bài làm của chính mình',
		[`GET ${API}/surveys/active`]: 'Khảo sát đang mở cho người dùng',
		[`GET ${API}/surveys/:id/respond`]: 'Trả lời khảo sát',
		[`POST ${API}/surveys/:id/respond`]: 'Trả lời khảo sát',

		[`GET ${API}/workflows/status/:entityId`]:
			'Controller: đề tài phải trong phạm vi người gọi (topicPolicy.assertTopicInScope)',

		// Danh mục dùng cho dropdown ở mọi màn hình (không chứa dữ liệu nhạy cảm)
		[`GET ${API}/departments/:id`]: 'Danh mục dropdown',
		[`GET ${API}/round-types/:id/levels`]: 'Danh mục dropdown',
		[`GET ${API}/job-titles`]: 'Danh mục dropdown',
		...Object.fromEntries(
			catalogLookups.flatMap((name) => [
				[`GET ${API}/${name}`, 'Danh mục dropdown'],
				[`GET ${API}/${name}/:id`, 'Danh mục dropdown'],
			]),
		),
	},
};
