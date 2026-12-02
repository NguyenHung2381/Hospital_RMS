/* ============================================================================
 * 2027-02-14_nhap_bai_hoc_dtlt_con_thieu
 * ----------------------------------------------------------------------------
 *   Nhập danh sách bài học cho 13 chương trình ĐTLT còn thiếu bài, lấy từ
 *   bảng "Chương trình chi tiết" trong văn bản chương trình của phòng Đào tạo
 *   (thư mục "Bài còn thiếu"): tên bài, số tiết LT/TH, mục tiêu học tập
 *   (description, chỉ văn bản nào có cột mục tiêu).
 *
 *   Theo quy ước scripts/import-dtlt-lessons.js:
 *     - mã bài <mã CT>_NN, lesson_kind theory, khai giảng / kiểm tra đầu vào
 *       xếp đầu, còn lại giữ thứ tự văn bản;
 *     - CHỈ nhập cho chương trình đang CHƯA có bài nào (đã có → bỏ qua cả
 *       chương trình, không sửa, không xóa) → chạy lại an toàn;
 *     - chương trình không có trong DB → bỏ qua.
 *   Số tiết chép nguyên văn từng dòng. Nhiều văn bản có dòng Tổng không khớp
 *   cộng từng bài — ở đây lấy theo từng dòng (như 2026-12-24_…tieu_hoa_tren).
 *   Huyết học – Truyền máu và QLĐD: TH = Lab + bệnh phòng.
 *
 *   Không nhập: "Nội soi chẩn đoán đường tiêu hóa trên" (ĐTLT_68, đã nhập ở
 *   2026-12-24/25) và 13 văn bản "Mẫu 01 – tóm tắt" không có danh sách bài.
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

DROP TABLE IF EXISTS pg_temp.tmp_bai_hoc_dtlt_bo_sung, pg_temp.tmp_ct_nhap;
CREATE TEMP TABLE tmp_bai_hoc_dtlt_bo_sung (
	program_code varchar(50) NOT NULL,
	stt int NOT NULL,
	title varchar(255) NOT NULL,
	theory int NOT NULL,
	practice int NOT NULL,
	description text
) ON COMMIT DROP;

INSERT INTO tmp_bai_hoc_dtlt_bo_sung (program_code, stt, title, theory, practice, description) VALUES
-- ĐTLT_31 · Kiểm soát nhiễm khuẩn cơ bản (11 bài)
('ĐTLT_31', 1, 'Đại cương về Kiểm soát nhiễm khuẩn trong các cơ sở y tế', 4, 0, 'Hiểu khái niệm, phân loại NKBV và vai trò của KSNK.'),
('ĐTLT_31', 2, 'Đại cương về phòng ngừa cách ly', 2, 2, 'Nắm vững nguyên tắc và áp dụng các biện pháp phòng ngừa.'),
('ĐTLT_31', 3, 'Vệ sinh tay', 3, 2, 'Hiểu tầm quan trọng và thực hiện đúng kỹ thuật vệ sinh tay.'),
('ĐTLT_31', 4, 'Sử dụng Phương tiện Phòng hộ Cá nhân (PPE)', 2, 2, 'Nhận diện, lựa chọn và sử dụng PPE đúng cách.'),
('ĐTLT_31', 5, 'Vệ sinh môi trường bệnh viện', 2, 2, 'Nắm vững nguyên tắc và thực hiện vệ sinh môi trường hiệu quả.'),
('ĐTLT_31', 6, 'Quản lý và xử lý dụng cụ y tế', 2, 1, 'Hiểu nguyên tắc và thực hiện khử khuẩn, tiệt khuẩn dụng cụ.'),
('ĐTLT_31', 7, 'Quản lý, xử lý chất thải y tế', 2, 1, 'Phân loại, thu gom và xử lý chất thải y tế an toàn.'),
('ĐTLT_31', 8, 'Quản lý đồ vải', 1, 1, 'Hiểu và trình bày được mục đích, nguyên tắc và nội dung của quản lý đồ vải trong các cơ sở y tế'),
('ĐTLT_31', 9, 'Tiêm an toàn và phòng ngừa phơi nhiễm cho nhân viên y tế', 2, 2, 'Nắm vững các nguyên tắc thực hành tiêm an toàn và quy trình xử lý phơi nhiễm cho nhân viên y tế'),
('ĐTLT_31', 10, 'Giám sát nhiễm khuẩn bệnh viện', 2, 2, 'Nắm rõ khái niệm và các phương pháp giám sát trong thực hành KSNK'),
('ĐTLT_31', 11, 'Ôn tập, Kiểm tra đánh giá và Bế giảng', 1, 2, 'Củng cố kiến thức, đánh giá năng lực và tổng kết khóa học.'),
-- ĐTLT_41 · Kỹ thuật Huyết học – Truyền máu cơ bản (19 bài)
('ĐTLT_41', 1, 'Khai giảng, giới thiệu khoa, phòng, chương trình học', 4, 0, '1. Giới thiệu tổng quan về chương trình đào tạo và mục tiêu học tập.
2. Làm quen với cơ cấu tổ chức của khoa, phòng xét nghiệm huyết học.'),
('ĐTLT_41', 2, 'Lấy mẫu và bảo quản, vận chuyển mẫu bệnh phẩm xét nghiệm huyết học', 8, 32, '1. Hiểu nguyên tắc và quy trình lấy các loại mẫu bệnh phẩm huyết học.
2. Nắm vững kỹ thuật bảo quản và vận chuyển mẫu đảm bảo chất lượng xét nghiệm.
3. Nhận biết các sai sót có thể xảy ra và cách phòng tránh.'),
('ĐTLT_41', 3, 'An toàn phòng xét nghiệm', 8, 16, '1. Nắm vững nguyên tắc an toàn sinh học và hóa học trong phòng xét nghiệm.
2. Biết cách xử lý tai nạn, sự cố, rác thải y tế trong quá trình làm việc.'),
('ĐTLT_41', 4, 'Nguyên lý máy xét nghiệm huyết học tự động, vận hành và bảo quản máy xét nghiệm huyết học tự động', 8, 24, '1. Hiểu được nguyên lý hoạt động của các máy xét nghiệm huyết học tự động.
2. Vận hành đúng quy trình máy, nhận biết và xử lý lỗi cơ bản.
3. Biết cách vệ sinh, bảo trì và bảo quản máy móc đúng cách'),
('ĐTLT_41', 5, 'Nguyên lý máy xét nghiệm đông máu tự động, vận hành và bảo quản máy xét nghiệm đông máu tự động', 8, 24, '1. Nắm được nguyên lý hoạt động của các máy xét nghiệm huyết học tự động.
2. Vận hành đúng quy trình máy, nhận biết và xử lý lỗi cơ bản.
3. Biết cách vệ sinh, bảo trì và bảo quản máy móc đúng cách.'),
('ĐTLT_41', 6, 'Xét nghiệm tổng phân tích tế bào máu ngoại vi', 8, 36, '1. Thực hiện được kỹ thuật xét nghiệm tổng phân tích tế bào máu ngoại vi.
2. Hiểu ý nghĩa lâm sàng của các chỉ số và biết cách nhận định kết quả bất thường.
3. Phân tích nguyên nhân và ảnh hưởng của các yếu tố gây sai lệch kết quả'),
('ĐTLT_41', 7, 'Xét nghiệm đông cầm máu cơ bản, nhận định kết quả', 8, 32, '1. Thực hiện thành thạo các xét nghiệm: thời gian prothrombin (PT), thời gian thromboplastin hoạt hóa từng phần (aPTT), fibrinogen, thời gian chảy máu,...
2. Nắm được nguyên lý xét nghiệm và ứng dụng lâm sàng.
3.Nhận định các kết quả bất thường và gợi ý nguyên nhân.'),
('ĐTLT_41', 8, 'Xét nghiệm định nhóm máu hệ ABO, Rh(D)', 8, 48, '1. Nắm được quy trình định nhóm máu hệ ABO và Rh.
2. Thành thạo kỹ thuật định nhóm máu hệ ABO và Rh.'),
('ĐTLT_41', 9, 'Máu và các chế phẩm máu sử dụng trên lâm sàng', 6, 0, '1. Nắm được các chế phẩm máu sử dụng trên lâm sàng và điều kiện bảo quản.'),
('ĐTLT_41', 10, 'Phản ứng hòa hợp trong truyền máu', 8, 32, '1. Nắm được nguyên lý và quy trình thực hiện xét nghiệm phản ứng hòa hợp.
2. Thực hiên được thành thạo xét nghiệm phản ứng hòa hợp.'),
('ĐTLT_41', 11, 'Phát máu an toàn', 4, 12, '1. Nắm vững quy trình phát máu
2. Thực hiện đúng quy trình phát máu'),
('ĐTLT_41', 12, 'Xét nghiệm Coombs', 4, 20, '1. Nắm được nguyên lý của xét nghiệm Coombs trực tiếp và gián tiếp.
2. Thực hiện được xét nghiệm và phân tích kết quả.'),
('ĐTLT_41', 13, 'Kỹ thuật làm tiêu bản máu giọt đặc và giọt đàn', 4, 20, '1. Thực hiện thành thạo các kỹ thuật làm tiêu bản máu.
2. Đảm bảo tiêu bản đạt yêu cầu để nhuộm và quan sát hình thái tế bào.'),
('ĐTLT_41', 14, 'Hình thái tế bào học ngoại vi', 8, 32, '1. Nắm vững đặc điểm của các tế bào máu ngoại vi
2. Quan sát và nhận biết được hình thái các tế bào máu bình thường và bất thường.
3. Phân tích ý nghĩa lâm sàng của các biến đổi hình thái.'),
('ĐTLT_41', 15, 'Xét nghiệm Huyết đồ', 8, 24, '1. Phân tích và nhận diện các tế bào máu trong huyết đồ. Nhận biết các dấu hiệu bất thường trong huyết đồ, từ đó đưa ra nhận định chính xác về tình trạng máu của bệnh nhân.'),
('ĐTLT_41', 16, 'Xét nghiệm hồng cầu lưới', 4, 12, '1. Thực hiên thành thạo quy trình nhuộm hồng cầu lưới.
2. Thực hiện và tính toán tỷ lệ hồng cầu lưới.
3. Phân tích ý nghĩa lâm sàng trong theo dõi tình trạng tạo máu.'),
('ĐTLT_41', 17, 'Xét nghiệm tế bào dịch (não tủy, màng bụng, màng phổi,..)', 4, 28, '1. Nắm vững được kỹ thuật kéo lam, nhuộm giemsa  tiêu bản tế bào dịch .
2. Thực hiện thành thạo được các bước của quy trình kỹ thuật xét nghiệm tế bào dịch (Dịch não tủy, dịch màng bụng, dịch màng phổi, dịch khớp).
3. Nhận định được kết quả xét nghiệm.'),
('ĐTLT_41', 18, 'Ôn tập kiểm tra đánh giá', 8, 0, NULL),
('ĐTLT_41', 19, 'Bế giảng', 4, 0, NULL),
-- ĐTLT_17 · Tăng cường năng lực quản lý điều dưỡng (21 bài)
('ĐTLT_17', 1, 'Bài 1. Phong cách lãnh đạo và quản lý', 2, 2, '1. Nêu được khái niệm lãnh đạo, quản lý. Phân biệt được sự giống nhau, khác nhau giữa quản lý và lãnh đạo.
2. Trình bày được các phong cách quản lý và lãnh đạo hiệu quả.
3. Liên hệ phong cách quản lý và lãnh đạo của bản thân hiện nay và những vấn đề hạn chế cần đổi mới.
4. Trình bày được trách nhiệm của Điều dưỡng trưởng.'),
('ĐTLT_17', 2, 'Bài 2: Phẩm chất thiết yếu của người Điều dưỡng trưởng', 2, 1, '1. Trình bày 10 phẩm chất thiết yếu của người điều dưỡng trưởng.
2. Phân tích được những phẩm chất không phù hợp với người lãnh đạo, quản lý.
3. Liên hệ thực tế những phẩm chất thiết yếu của người điều dưỡng trưởng hiện nay.'),
('ĐTLT_17', 3, 'Bài 3: Quản lý dựa vào kết quả', 2, 2, '1. Trình bày khái niệm quản lý dựa vào kết quả.
2. Phân biệt được các khái niệm: đầu vào, hoạt động, đầu ra, kết quả, tác động.
3. Nắm được lợi ích của quản lý dựa vào kết quả.
4. Phân tích mối liên hệ giữa các thành tố trong chuỗi kết quả.
5. Vận dụng RBM để thiết kế một mô hình quản lý nhỏ trong đơn vị công tác.'),
('ĐTLT_17', 4, 'Bài 4: Kỹ năng giải quyết vấn đề', 2, 1, '1. Trình bày được định nghĩa vấn đề.
2. Trình bày được quy trình giải quyết vấn đề.
3. Vận dụng quy trình giải quyết vấn đề vào giải quyết vấn đề trong thực tiễn.'),
('ĐTLT_17', 5, 'Bài 5: Lập kế hoạch công tác Điều dưỡng', 2, 2, '1. Trình bày được các khái niệm và vai trò lập kế hoạch.
2. Mô tả được các bước lập kế hoạch.
3. Xây dựng được kế hoạch công tác điều dưỡng của đơn vị.'),
('ĐTLT_17', 6, 'Bài 6: Đánh giá công tác Điều dưỡng trong bệnh viện', 2, 0, '1. Trình bày được khái niệm và và mục đích đánh giá.
2. Xác định được các tiêu chí và phương pháp đánh giá công tác điều dưỡng.
3. Xây dựng được công cụ đánh giá công tác điều dưỡng, hộ sinh.
4. Mô tả được các bước đánh giá công tác CSNB.
5. Trình bày được khung báo cáo đánh giá hoạt động công tác điều dưỡng trong bệnh viện.'),
('ĐTLT_17', 7, 'Bài 7: Quản lý nhân lực', 2, 0, '1. Trình bày được khái niệm và vai trò của quản lý nhân lực trong điều dưỡng.
2. Trình bày được cơ sở để xây dựng kế hoạch nhân lực.
3. Phân tích được các nội dung chính trong quản lý nhân lực.
4. Ứng dụng được các nguyên tắc quản lý nhân lực vào công tác điều hành tại đơn vị.'),
('ĐTLT_17', 8, 'Bài 8: Tổ chức và quản lý trang thiết bị, dụng cụ, và vật tư y tế tiêu hao', 1, 1, '1. Phân tích vai trò then chốt của việc tổ chức và theo dõi thiết bị, dụng cụ y tế.
2. Vận dụng quy trình quản lý hiệu quả các loại thiết bị, vật tư y tế tiêu hao.
3. Xây dựng được đề xuất cải tiến quy trình sắp xếp, lưu trữ, và sử dụng tài sản y tế hợp lý.'),
('ĐTLT_17', 9, 'Bài 9: Hướng dẫn hoạt động điều dưỡng trong bệnh viện', 2, 1, '1. Trình bày được các nhiệm vụ chuyên môn chăm sóc người bệnh.
2. Áp dụng các nhiệm vụ vào thực tế chăm sóc người bệnh.'),
('ĐTLT_17', 10, 'Bài 10: Các biện pháp đánh giá chất lượng chăm sóc', 2, 2, '1. Trình bày được khái niệm và vai trò của đánh giá chất lượng chăm sóc.
2. Liệt kê được các tiêu chí và phương pháp đánh giá chất lượng chăm sóc.
3. Áp dụng các công cụ đánh giá trong công việc quản lý điều dưỡng.
4. Tham gia đề xuất và thực hiện các biện pháp cải tiến dựa trên kết quả đánh giá.'),
('ĐTLT_17', 11, 'Bài 11: An toàn người bệnh hiện trạng và giải pháp', 3, 0, '1. Trình bày được khái niệm, tầm quan trọng của an toàn người bệnh (ATNB) trong thực hành điều dưỡng và quản lý bệnh viện.
2. Phân tích được hiện trạng công tác ATNB tại các cơ sở y tế ở Việt Nam.
3. Nhận diện được các yếu tố nguy cơ gây mất an toàn người bệnh.
4. Nêu được các biện pháp, giải pháp nâng cao ATNB phù hợp với điều kiện cơ sở y tế.
5. Áp dụng thực hành ATNB trong công tác chăm sóc và quản lý điều dưỡng..'),
('ĐTLT_17', 12, 'Bài 12: Quản lý đào tạo liên tục', 2, 0, '1. Trình bày được khái niệm và mục tiêu của đào tạo liên tục trong lĩnh vực y tế.
2. Mô tả được vai trò của điều dưỡng trưởng trong đào tạo liên tục đối với nâng cao năng lực chuyên môn và chất lượng dịch vụ y tế.
3. Phân tích được các bước cơ bản trong quy trình quản lý đào tạo liên tục (lập kế hoạch, tổ chức thực hiện, giám sát, đánh giá).
4. Trình bày được các quy định pháp luật, thông tư hiện hành liên quan đến ĐTLC.
5. Áp dụng được các nguyên tắc quản lý trong xây dựng kế hoạch và tổ chức đào tạo liên tục tại đơn vị y tế.'),
('ĐTLT_17', 13, 'Bài 13: Đặc điểm học tập của người lớn', 1, 1, '1. Hiểu được các đặc điểm đặc trưng của việc học tập của người lớn.
2. Xác định những yếu tố ảnh hưởng đến việc học của người trưởng thành.
3. Áp dụng những hiểu biết này trong việc thiết kế chương trình giảng dạy phù hợp cho người lớn.'),
('ĐTLT_17', 14, 'Bài 14: Các kỹ thuật dạy học tích cực', 1, 1, '1. Hiểu khái niệm và vai trò của dạy học tích cực.
2. Mô tả được các kỹ thuật dạy học tích cực phổ biến.
3. Ứng dụng các kỹ thuật này trong thiết kế bài giảng và tổ chức lớp học.'),
('ĐTLT_17', 15, 'Bài 15: Lượng giá - đánh giá học tập', 1, 1, '1. Trình bày được khái niệm lượng giá, đánh giá.
2. Trình bày được mục đích của lượng giá, đánh giá.
3. Xây dựng được một số công cụ lượng giá - đánh giá.'),
('ĐTLT_17', 16, 'Bài 16: Đại cương về giao tiếp', 2, 1, '1. Trình bày được các khái niệm giao tiếp.
2. Trình bày được vai trò của giao tiếp.
3. Trình bày các hình thức giao tiếp.
4. Trình bày được các phương tiện giao tiếp.
5. Vận dụng các kiến thức về giao tiếp vào thực tiễn.'),
('ĐTLT_17', 17, 'Bài 17: Chuẩn đạo đức nghề nghiệp điều dưỡng', 2, 0, '1. Trình bày được 4 mục đích của chuẩn đạo đức nghề nghiệp điều dưỡng viên.
2. Trình bày được 8 chuẩn đạo đức nghề nghiệp của điều dưỡng viên.
3. Trình bày được trách nhiệm tổ chức thực hiện chuẩn đạo đức nghề nghiệp'),
('ĐTLT_17', 18, 'Bài 18: Vai trò nghiên cứu khoa học và thực hành dựa vào bằng chứng', 2, 0, '1. Trình bày được các khái niệm cơ bản về nghiên cứu khoa học và thực hành dựa vào bằng chứng (EBP).
2. Phân tích được vai trò và ý nghĩa của nghiên cứu khoa học và EBP trong nâng cao chất lượng chăm sóc và quản lý điều dưỡng.
3. Mô tả được chi tiết các bước thực hiện một nghiên cứu khoa học đơn giản và mô hình 5A trong EBP.
4. Nhận diện được vai trò của điều dưỡng trưởng, hộ sinh trưởng, kỹ thuật viên trưởng trong việc thúc đẩy và duy trì EBP.
5. Phân tích các rào cản và đề xuất giải pháp triển khai EBP hiệu quả tại bệnh viện.'),
('ĐTLT_17', 19, 'Bài 19: Xây dựng đề cương và viết báo cáo nghiên cứu khoa học', 2, 1, '1. Trình bày được các khái niệm cơ bản liên quan đến nghiên cứu khoa học.
2. Mô tả được các thành phần của một đề cương nghiên cứu khoa học.
3. Áp dụng được các bước xây dựng đề cương nghiên cứu vào thực tiễn chuyên ngành.
4. Hiểu được cấu trúc và nội dung của một báo cáo nghiên cứu khoa học hoàn chỉnh.
5. Có khả năng xây dựng đề cương và viết báo cáo nghiên cứu phù hợp với các chủ đề trong lĩnh vực điều dưỡng, hộ sinh và kỹ thuật y học.'),
('ĐTLT_17', 20, 'Ôn tập, kiểm tra đánh giá', 3, 0, NULL),
('ĐTLT_17', 21, 'Khai giảng/bế giảng', 1, 0, NULL),
-- ĐTLT_5 · Siêu âm cơ bản (21 bài)
('ĐTLT_5', 1, 'Kiểm tra đầu vào', 2, 0, NULL),
('ĐTLT_5', 2, 'Đại cương siêu âm', 4, 26, 'Trình bày nguyên lý tạo ảnh của máy siêu âm.
Điều chỉnh được máy siêu âm để tạo ảnh đúng.'),
('ĐTLT_5', 3, 'Các loại ảnh giả trên siêu âm', 4, 20, 'Trình bày được các hình ảnh giả và cơ chế tạo các loại ảnh giả thường thấy trên siêu âm.
Trình bày được cách khắc phục các loại ảnh giả thường thấy siêu âm.'),
('ĐTLT_5', 4, 'Siêu âm gan', 8, 40, 'Trình bày được giải phẫu các lớp cắt cơ bản của siêu âm gan.
Thực hiện được các lớp cắt cơ bản và nhận dạng được các mốc giải phẫu của gan.
Trình bày được các hình ảnh siêu âm của các bệnh lý gan thường gặp.
Nhận biết được các dấu hiệu bệnh lý gan thường gặp trên siêu âm.'),
('ĐTLT_5', 5, 'Siêu âm đường mật', 8, 32, 'Trình bày được giải phẫu các lớp cắt cơ bản của đường mật.
Thực hiện được các lớp cắt cơ bản và nhận dạng được các mốc giải phẫu của đường mật
Trình bày được các đặc điểm hình ảnh siêu âm của các bệnh lý đường mật thường gặp.
Nhận biết được các dấu hiệu bệnh lý đường mật thường gặp trên siêu âm.'),
('ĐTLT_5', 6, 'Siêu âm tụy', 8, 28, 'Trình bày được giải phẫu các lớp cắt siêu âm cơ bản của tụy.
Trình bày được các đặc điểm hình ảnh siêu âm của các bệnh lý tụy thường gặp.
Nhận biết được các dấu hiệu bệnh lý tụy thường gặp trên siêu âm.
Khai thác được các triệu chứng lâm sàng giúp cho chẩn đoán các bệnh lý tụy thường gặp.'),
('ĐTLT_5', 7, 'Siêu âm lách', 4, 26, 'Trình bày được giải phẫu các lớp cắt siêu âm cơ bản của lách.
Trình bày được các đặc điểm hình ảnh siêu âm của các bệnh lý lách thường gặp.
Nhận biết được các dấu hiệu bệnh lý lách thường gặp trên siêu âm.
Khai thác được các triệu chứng lâm sàng giúp cho chẩn đoán các bệnh lý lách thường gặp.'),
('ĐTLT_5', 8, 'Siêu âm hệ tiết niệu', 6, 30, 'Trình bày được giải phẫu các lớp cắt siêu âm cơ bản của thận, niệu quản,.
Trình bày được các đặc điểm hình ảnh siêu âm của bệnh lý thận, niệu quản, thường gặp.
Nhận biết được các dấu hiệu bệnh lý thận, niệu quản thường gặp trên siêu âm.
Khai thác được các triệu chứng lâm sàng giúp cho chẩn đoán các bệnh lý thận, niệu quản thường gặp'),
('ĐTLT_5', 9, 'Siêu âm ống tiêu hóa', 6, 24, 'Trình bày được đặc điểm giải phẫu siêu âm ống tiêu hóa.
Nắm được kỹ thuật siêu âm ống tiêu hóa.
Nhận biết được một số hình ảnh bệnh lý ống tiêu hóa trên siêu âm.'),
('ĐTLT_5', 10, 'Siêu âm cấp cứu bụng', 4, 12, 'Nắm được qui trình, thực hiện được các bước kĩ thuật siêu âm trong cấp cứu bụng
Phát hiện các dấu hiệu bất thường và chẩn đoán được các bệnh lý cấp cứu bụng trên siêu âm'),
('ĐTLT_5', 11, 'Siêu âm phụ khoa', 6, 34, 'Trình bày được giải phẫu các lớp cắt siêu âm cơ bản của phụ khoa.
Trình bày được các đặc điểm hình ảnh siêu âm của các bệnh lý phụ khoa thường gặp.
Nhận biết được các dấu hiệu bệnh lý phụ khoa thường gặp trên siêu âm.
Khai thác được các triệu chứng lâm sàng giúp cho chẩn đoán các bệnh lý phụ khoa thường gặp.'),
('ĐTLT_5', 12, 'Siêu âm thai quý I', 2, 12, 'Trình bày được các mốc thời gian và chỉ định siêu âm trong 3 tháng đầu thai kỳ.
Nhận biết hình ảnh siêu âm bình thường và bất thường của thai trong quý 1.
Phân biệt thai trong tử cung và ngoài tử cung.
Thực hiện được đo các thông số cần thiết: CRL, NT, Yolk sac.
Đánh giá nguy cơ bất thường nhiễm sắc thể qua siêu âm quý 1'),
('ĐTLT_5', 13, 'Siêu âm thai quý II', 2, 12, 'Nhận biết các chỉ số sinh học và cấu trúc giải phẫu thai cần khảo sát.
Xác định tuổi thai và phát hiện thai chậm tăng trưởng.
Phát hiện các bất thường cấu trúc bẩm sinh thường gặp.
Đánh giá bánh rau, nước ối và dây rốn.'),
('ĐTLT_5', 14, 'Siêu âm thai quý III', 2, 12, 'Trình bày vai trò của siêu âm trong quý III thai kỳ
Nhận biết các chỉ số sinh học và cách đánh giá sự phát triển thai
Đánh giá nước ối, bánh rau, dây rốn và tư thế thai.
Phát hiện các bất thường muộn và biến chứng thai kỳ.
Theo dõi sự phát triển và tiên lượng cuộc sinh'),
('ĐTLT_5', 15, 'Siêu âm tuyến giáp', 4, 18, 'Trình bày được giải phẫu các lớp cắt siêu âm cơ bản của tuyến giáp
Nhận biết được hình ảnh siêu âm các bệnh lý tuyến giáp thường gặp, cập nhật phân loại TIRADS'),
('ĐTLT_5', 16, 'Siêu âm tuyến vú', 4, 18, 'Trình bày được giải phẫu các lớp cắt siêu âm cơ bản của tuyến vú
Nhận biết được hình ảnh siêu âm các bệnh lý tuyến vú thường gặp, cập nhật phân loại BIRADS'),
('ĐTLT_5', 17, 'Siêu âm tinh hoàn', 4, 18, 'Trình bày được cấu trúc giải phẫu tinh hoàn và phần phụ trên siêu âm.
Mô tả được hình ảnh siêu âm của một số bệnh lý tinh hoàn thường gặp.
Nhận biết được các dấu hiệu siêu âm gợi ý bệnh lý cần can thiệp hoặc cấp cứu.'),
('ĐTLT_5', 18, 'Siêu âm cơ xương khớp, phần mềm', 4, 20, 'Trình bày được giải phẫu các lớp cắt siêu âm cơ bản của cơ xương khớp, phần mềm
Nhận biết được hình ảnh siêu âm các bệnh lý cơ xương khớp, phần mềm thường gặp
Trình bày được giải phẫu các lớp cắt siêu âm cơ bản khớp vai, khớp gối
Nhận biết được hình ảnh siêu âm các bệnh lý thường gặp của khớp vai, khớp gối'),
('ĐTLT_5', 19, 'Kiểm tra giữa khóa học', 2, 0, NULL),
('ĐTLT_5', 20, 'Thi kết thúc khóa học', 4, 4, NULL),
('ĐTLT_5', 21, 'Tổng kết khóa học, nhận chứng chỉ', 4, 0, NULL),
-- ĐTLT_21 · Cắt lớp vi tính cơ bản (9 bài)
('ĐTLT_21', 1, 'CLVT đại cương: Nguyên lý và ứng dụng. An toàn bức xạ. Hướng dẫn sử dùng phần mềm Pacs', 8, 30, '  Trình bày được nguyên lý cơ bản của kỹ thuật CLVT.
  Phân biệt các thế hệ máy CLVT.
  Nêu được các ứng dụng chính của CLVT trong lâm sàng.'),
('ĐTLT_21', 2, 'CLVT sọ chấn thương', 8, 40, '  Nhận diện được các dấu hiệu chấn thương sọ não trên CLVT.
  Phân loại được các dạng xuất huyết nội sọ.
  Phân tích được hình ảnh gãy xương sọ và tổn thương não liên quan.'),
('ĐTLT_21', 3, 'CLVT sọ não đột quỵ', 16, 60, '  Phân biệt được các giai đoạn đột quỵ não trên CLVT không cản quang.
  Nhận biết dấu hiệu sớm của nhồi máu não.
  Đánh giá được xuất huyết não và phân biệt với nhồi máu.'),
('ĐTLT_21', 4, 'CLVT U não, viêm não', 8, 40, 'Mô tả được đặc điểm hình ảnh các loại u não thường gặp.
Nhận biết được dấu hiệu viêm não, áp xe não trên CLVT.
Phân tích được vai trò của CLVT trong chẩn đoán phân biệt tổn thương não.'),
('ĐTLT_21', 5, 'CLVT ngực cơ bản', 8, 40, '  Nhận diện được giải phẫu bình thường lồng ngực trên CLVT.
  Trình bày được các mặt cắt và kỹ thuật dựng hình cơ bản.
  Xác định được các cấu trúc chính: khí – mạch – nhu mô – hạch.'),
('ĐTLT_21', 6, 'CLVT ngực bệnh lý', 16, 60, '  Nhận biết được các bệnh lý thường gặp: viêm phổi, tràn dịch, tràn khí, u phổi.
  Mô tả được đặc điểm tổn thương và các dấu hiệu hình ảnh gợi ý chẩn đoán.
  Đánh giá mức độ lan rộng và ảnh hưởng đến cấu trúc lân cận.'),
('ĐTLT_21', 7, 'CLVT hệ tiết niệu', 8, 40, '  Trình bày được kỹ thuật chụp CLVT hệ tiết niệu có và không tiêm thuốc cản quang.
  Nhận biết được sỏi, giãn đài bể thận, u thận, viêm nhiễm.
  Phân biệt được đặc điểm tổn thương lành tính và ác tính trên CLVT.'),
('ĐTLT_21', 8, 'CLVT Gan mật', 16, 60, '  Nhận diện được các tổn thương gan: nang, u, áp xe.
  Đánh giá hệ thống đường mật: giãn, sỏi, tắc nghẽn.
  Phân tích vai trò của CLVT trong phát hiện và theo dõi tổn thương gan mật.'),
('ĐTLT_21', 9, 'CLVT tụy -lách', 8, 40, '  Mô tả được hình ảnh bình thường và bất thường của tụy, lách.
  Nhận biết các bệnh lý thường gặp: viêm tụy cấp, u tụy, chấn thương lách.
  Đánh giá mạch máu và các biến chứng liên quan.'),
-- ĐTLT_51 · Đọc phim MRI cơ bản (6 bài)
('ĐTLT_51', 1, 'MRI đại cương: Nguyên lý và ứng dụng. Hướng dẫn sử dùng phần mềm Pacs', 16, 40, '  Trình bày được các nguyên lý cơ bản của cộng hưởng từ (MRI): hiện tượng cộng hưởng từ hạt nhân, T1, T2, PD, proton density, các yếu tố ảnh hưởng đến tín hiệu.
  Mô tả được các chuỗi xung cơ bản: SE, FSE, GRE, DWI, FLAIR, STIR, v.v.
  Trình bày được các ưu điểm, hạn chế và chỉ định – chống chỉ định của MRI trong chẩn đoán hình ảnh.
  Phân biệt được các thế hệ máy MRI và vai trò lâm sàng tương ứng.
  Hiểu được các loại tương phản từ và nguyên tắc sử dụng trong MRI.'),
('ĐTLT_51', 2, 'MRI sọ não đột quỵ', 16, 80, '  Hiểu cơ sở sinh lý bệnh của đột quỵ não cấp và mối liên hệ với hình ảnh MRI.
  Nhận biết các dấu hiệu sớm của nhồi máu não trên DWI, ADC, FLAIR.
  Phân biệt được nhồi máu cấp, bán cấp, mạn tính; đột quỵ thiếu máu và xuất huyết.
  Biết cách đánh giá tưới máu não trên PWI, MRA trong đột quỵ cấp.
  Áp dụng được tiêu chuẩn đánh giá vùng tranh tối tranh sáng (mismatch) để hỗ trợ điều trị tái tưới máu'),
('ĐTLT_51', 3, 'MRI cột sống cơ bản', 16, 80, '  Trình bày được các mặt cắt và chuỗi cần thiết trong khảo sát MRI cột sống.
  Nhận biết được hình ảnh bình thường của thân đốt sống, đĩa đệm, tủy sống, rễ thần kinh.
  Phát hiện được các bệnh lý thường gặp: thoát vị đĩa đệm, hẹp ống sống, viêm tủy, u tủy.
  Đánh giá được đặc điểm tín hiệu và vị trí tổn thương theo phân vùng (cổ, ngực, thắt lưng).'),
('ĐTLT_51', 4, 'MRI khớp gối cơ bản', 16, 80, '  Nhận diện cấu trúc giải phẫu khớp gối trên MRI (dây chằng, sụn chêm, sụn khớp, xương dưới sụn...).
  Mô tả được hình ảnh thường gặp của các tổn thương: rách dây chằng chéo trước/sau, rách sụn chêm, tràn dịch, thoái hóa khớp.
  Sử dụng chuỗi xung phù hợp để đánh giá tổn thương gối.
  Phân biệt các nguyên nhân gây đau gối theo lứa tuổi.'),
('ĐTLT_51', 5, 'MRI gan mật cơ bản', 16, 80, '  Nhận biết được cấu trúc bình thường của gan, đường mật trong và ngoài gan.
  Mô tả được đặc điểm tín hiệu của các tổn thương gan trên T1, T2, DWI.
  Phân biệt các loại tổn thương gan: u lành – ác tính, nang gan, áp xe gan, bệnh lý gan nhiễm mỡ.
  Hiểu nguyên tắc sử dụng tương phản từ trong khảo sát gan (Gd-EOB-DTPA, Gd-BOPTA...).
  Đánh giá các bệnh lý đường mật như giãn đường mật, sỏi, viêm xơ hóa đường mật.'),
('ĐTLT_51', 6, 'MRI hậu môn trực tràng cơ bản', 16, 80, '  Mô tả được cấu trúc giải phẫu vùng hậu môn trực tràng trên MRI.
  Phát hiện và phân loại được các loại rò hậu môn theo phân loại Parks.
  Đánh giá được giai đoạn ung thư trực tràng trên MRI theo TNM.
  Nhận biết các dấu hiệu xâm lấn mạc treo trực tràng (CRM), thâm nhiễm hạch, và xâm lấn cơ quan lân cận.
  Phân biệt các tổn thương lành – ác vùng hậu môn trực tràng.'),
-- ĐTLT_20 · X-quang cơ bản (11 bài)
('ĐTLT_20', 1, 'Xquang đại cương: Nguyên lý và ứng dụng. An toàn bức xạ. Hướng dẫn sử dùng phần mềm Pacs', 8, 10, '  Hiểu được nguyên lý tạo ảnh X-quang.
  Nhận biết các yếu tố ảnh hưởng đến chất lượng hình ảnh.
  Nắm được các ứng dụng cơ bản của X-quang trong lâm sàng.'),
('ĐTLT_20', 2, 'Xquang ngực bình thường', 8, 20, '  Nhận diện được các cấu trúc giải phẫu bình thường trên phim ngực.
  Học cách đọc phim ngực theo trình tự logic.
  Biết cách mô tả các dấu hiệu hình ảnh bình thường.'),
('ĐTLT_20', 3, 'Xquang bệnh lý nhu mô phổi', 16, 40, '  Nhận biết các tổn thương nhu mô phổi trên phim X-quang.
  Phân biệt được các dạng tổn thương: mờ, đông đặc, hang, nốt...
  Nhận diện một số bệnh lý phổ biến: viêm phổi, lao phổi, ung thư phổi...'),
('ĐTLT_20', 4, 'Xquang bệnh lý tim mạch', 8, 20, '  Đánh giá được bóng tim và mạch máu lớn.
  Nhận biết dấu hiệu suy tim trên X-quang.
  Phân biệt các bệnh lý tim to, tăng áp phổi, tràn dịch màng tim...'),
('ĐTLT_20', 5, 'Xquang trung thất', 8, 20, 'Nhận diện tràn dịch màng phổi, tràn khí màng phổi.
Nhận biết tổn thương thành ngực, gãy xương sườn...
Đánh giá bất thường cơ hoành như thoát vị hoành, liệt hoành.'),
('ĐTLT_20', 6, 'Xquang bệnh lý màng phổi, thành ngực, cơ hoành', 16, 40, '  Nhận diện tràn dịch màng phổi, tràn khí màng phổi.
  Nhận biết tổn thương thành ngực, gãy xương sườn...
  Đánh giá bất thường cơ hoành như thoát vị hoành, liệt hoành.'),
('ĐTLT_20', 7, 'Xquang bụng không chuẩn bị, một số bệnh lý thường gặp', 8, 20, '  Nhận diện khí trong lòng ruột, quai ruột, mức nước hơi.
  Phân biệt các tình trạng: tắc ruột, thủng tạng rỗng, sỏi đường tiết niệu...
  Đọc phim bụng theo trình tự lâm sàng hợp lý.'),
('ĐTLT_20', 8, 'Xquang bệnh lý cột sống', 16, 40, '  Nhận diện các bệnh lý: thoái hóa, viêm, lao cột sống...
  Đánh giá tổn thương thân đốt sống, khe liên đốt, đường cong sinh lý.
  Nhận biết dấu hiệu gợi ý chèn ép tủy hoặc bất thường thần kinh.'),
('ĐTLT_20', 9, 'Xquang hệ tiết niệu', 8, 20, '  Đánh giá thận, niệu quản, bàng quang trên phim KUB.
  Nhận biết sỏi tiết niệu, thận to, bất thường khí trong hệ niệu...
  Phân biệt các dạng cản quang bất thường trong hệ tiết niệu.'),
('ĐTLT_20', 10, 'Xquang xương khớp do chấn thương', 16, 40, '  Phân tích các dấu hiệu gãy xương, trật khớp, bong điểm bám dây chằng.
  Nắm được nguyên tắc đọc phim xương khớp chấn thương.
  Phân loại mức độ tổn thương và định hướng xử trí.'),
('ĐTLT_20', 11, 'Xquang xương khớp không do chấn thương', 16, 40, '  Nhận biết các bệnh lý thoái hóa, viêm khớp, u xương...
  Phân biệt tổn thương lành tính và ác tính.
  Nhận diện tổn thương đặc hiệu trong các bệnh: gout, thấp khớp, viêm cột sống dính khớp...'),
-- ĐTLT_4 · Kỹ thuật viên nội soi tiêu hóa (13 bài)
('ĐTLT_4', 1, 'Khai giảng, kiểm tra đầu vào', 4, 0, NULL),
('ĐTLT_4', 2, 'Đơn vị nội soi tiêu hóa', 2, 0, NULL),
('ĐTLT_4', 3, 'Nguyên lý cấu tạo và cách sử dụng máy nội soi', 2, 4, NULL),
('ĐTLT_4', 4, 'Khử trùng trong nội soi', 4, 20, NULL),
('ĐTLT_4', 5, 'Quy trình khử khuẩn máy nội soi ống mềm', 4, 72, NULL),
('ĐTLT_4', 6, 'Chỉ định, chống chỉ định và tai biến của nội soi thực quản dạ dày tá tràng', 4, 8, NULL),
('ĐTLT_4', 7, 'Chỉ định, chống chỉ định và tai biến của nội soi đại tràng', 4, 8, NULL),
('ĐTLT_4', 8, 'Quy trình và chuẩn bị nội soi đường tiêu hóa trên', 4, 72, NULL),
('ĐTLT_4', 9, 'Quy trình và chuẩn bị nội soi đại trực tràng', 4, 72, NULL),
('ĐTLT_4', 10, 'Quy trình, chuẩn bị dụng cụ và kỹ thuật phụ một sô thủ thuật nội soi can thiệp (sinh thiết, tiêm cầm máu, tiêm xơ tĩnh mạch phình vị, cắt polyp, nong thực quản…)', 8, 160, NULL),
('ĐTLT_4', 11, 'Kiểm tra giữa khóa học', 2, 6, NULL),
('ĐTLT_4', 12, 'Thi kết thúc khóa học', 4, 8, NULL),
('ĐTLT_4', 13, 'Tổng kết khóa học, nhận chứng chỉ', 4, 0, NULL),
-- ĐTLT_8 · Nội soi đại tràng (13 bài)
('ĐTLT_8', 1, 'Khai giảng, kiểm tra đầu vào', 4, 0, NULL),
('ĐTLT_8', 2, 'Đại cương nội soi đại tràng', 4, 0, '1. Trình bày được cấu tạo và nguyên lý hoạt động của máy nội soi đại tràng, nguồn cắt đốt.
2. Trình bày được cách sử dụng đúng máy nội soi, nguồn cắt đốt.'),
('ĐTLT_8', 3, 'Chống nhiễm khuẩn trong nội soi đại tràng', 4, 8, '1. Trình bày được cách khử khuẩn (rửa) máy nội soi và các dụng cụ dùng trong nội soi đại tràng.
2. Trình bày được nguyên tắc dùng thuốc kháng sinh dự phòng nhiễm khuẩn trong nội soi đại tràng.'),
('ĐTLT_8', 4, 'Chỉ định, chống chỉ định và tai biến của nội soi đại tràng', 4, 8, '1. Trình bày được chỉ định, chống chỉ định của nội soi đại tràng.
2. Trình bày được cách phát hiện và xử trí các tai biến của nội soi đại tràng.'),
('ĐTLT_8', 5, 'Hình ảnh nội soi bình thường của đại trực tràng', 8, 112, '1. Trình bày được cách nhận biết hình ảnh nội soi bình thường của niêm mạc đại trực tràng.'),
('ĐTLT_8', 6, 'Nội soi chẩn đoán và quản lý bệnh IBD', 4, 56, '1. Nhận biết các hình ảnh nội soi đặc trưng của viêm loét đại trực tràng và Crohn.
2. Phân biệt đặc điểm nội soi giữa UC và Crohn.
3. Áp dụng các thang điểm nội soi (Mayo, UCEIS, SES-CD...) để đánh giá mức độ bệnh.
4. Vai trò của nội soi trong chẩn đoán, theo dõi và điều trị IBD'),
('ĐTLT_8', 7, 'Hình ảnh nội soi các khối U đại trực tràng', 4, 100, '1. Trình bày được phân loại Polyp đại tràng theo Paris
2. trình bày được các đặc điểm gợi ý tổn thương ác tính ở đại tràng qua nội soi ánh sáng trắng'),
('ĐTLT_8', 8, 'Nội soi chẩn đoán bệnh lý trĩ', 2, 18, '1. Trình bày được phân loại và phân độ bệnh trĩ.
2. Trình bày được chỉ định và chống chỉ định của phương pháp thắt trĩ bằng vòng cao su và phương pháp tiêm xơ trĩ.'),
('ĐTLT_8', 9, 'Kỹ thuật soi đại tràng', 2, 100, '1. Trình bày được các nguyên tắc cơ bản trong soi đại tràng.
2. Trình bày được nguyên tắc cầm máy nội soi, nguyên tắc đưa máy qua hậu môn, đại tràng Sigma, đại tràng góc lách, đại tràng góc gan và qua van Bauhine.'),
('ĐTLT_8', 10, 'Kỹ thuật cắt Polyp đại trực tràng qua nội soi', 4, 20, '1. Trình bày được chống chỉ định của cắt polyp.
2. Trình bày được kỹ thuật cắt polyp đại trực tràng loại có cuống.
3. Trình bày được tai biến và cách xử trí tai biến của cắt polyp đại trực tràng qua nội soi.'),
('ĐTLT_8', 11, 'Kiểm tra giữa khóa học', 4, 0, NULL),
('ĐTLT_8', 12, 'Thi kết thúc khóa học', 4, 8, NULL),
('ĐTLT_8', 13, 'Tổng kết khóa học, nhận chứng chỉ', 4, 0, NULL),
-- ĐTLT_7 · Nội soi can thiệp đường tiêu hóa (16 bài)
('ĐTLT_7', 1, 'Khai giảng, kiểm tra đầu vào', 2, 0, NULL),
('ĐTLT_7', 2, 'Đại cương nội soi tiêu hóa', 4, 0, NULL),
('ĐTLT_7', 3, 'Chống nhiễm khuẩn trong nội soi', 4, 8, NULL),
('ĐTLT_7', 4, 'Điều trị xuất huyết tiêu hóa', 4, 70, NULL),
('ĐTLT_7', 5, 'Thắt giãn tĩnh mạch thực quản', 4, 70, NULL),
('ĐTLT_7', 6, 'Điều trị giãn tĩnh mạch dạ dày bằng Histoacryl', 4, 20, NULL),
('ĐTLT_7', 7, 'Lấy dị vật ống tiêu hóa', 4, 60, NULL),
('ĐTLT_7', 8, 'Kỹ thuật cắt polyp ống tiêu hóa', 4, 92, NULL),
('ĐTLT_7', 9, 'Mở thông dạ dày ra da', 4, 20, NULL),
('ĐTLT_7', 10, 'Nong hẹp thực quản', 4, 20, NULL),
('ĐTLT_7', 11, 'Kỹ thuật đặt stent ống tiêu hóa', 4, 16, NULL),
('ĐTLT_7', 12, 'Kỹ thuật nội soi mật tụy ngược dòng', 4, 16, NULL),
('ĐTLT_7', 13, 'Kỹ thuật nội soi can thiệp cắt hớt niêm mạc (EMR) và nội soi can thiệp cắt tách niêm mạc (ESD)', 4, 16, NULL),
('ĐTLT_7', 14, 'Kiểm tra giữa khóa học', 2, 2, NULL),
('ĐTLT_7', 15, 'Thi kết thúc khóa học', 4, 8, NULL),
('ĐTLT_7', 16, 'Tổng kết khóa học, nhận chứng chỉ', 4, 0, NULL),
-- ĐTLT_47 · Kỹ thuật lọc máu thận nhân tạo cơ bản – Bác sĩ (30 bài)
('ĐTLT_47', 1, 'Khai giảng, kiểm tra đầu vào', 4, 0, NULL),
('ĐTLT_47', 2, 'Tham quan khoa, phổ biến nội dung học tập', 0, 4, NULL),
('ĐTLT_47', 3, 'Tóm tắt giải phẫu và chức năng sinh lý thận', 8, 0, NULL),
('ĐTLT_47', 4, 'Các phương pháp điều trị thay thế thận suy', 12, 8, NULL),
('ĐTLT_47', 5, 'Những nguyên lý của lọc máu ngoài thận', 8, 0, NULL),
('ĐTLT_47', 6, 'Máy thận nhân tạo', 4, 8, NULL),
('ĐTLT_47', 7, 'Dịch lọc máu', 4, 4, NULL),
('ĐTLT_47', 8, 'Qủa lọc (màng lọc) trong lọc máu', 4, 4, NULL),
('ĐTLT_47', 9, 'Chuẩn bị bệnh nhân lọc máu', 8, 8, NULL),
('ĐTLT_47', 10, 'Hệ thống xử lý nước', 4, 4, NULL),
('ĐTLT_47', 11, 'Xử lý nước trong lọc máu', 8, 8, NULL),
('ĐTLT_47', 12, 'Đường vào mạch máu tạm thời', 4, 4, NULL),
('ĐTLT_47', 13, 'Theo dõi – bảo quản catheter tĩnh mạch cảnh trong và tỉnh mạch đùi', 4, 8, NULL),
('ĐTLT_47', 14, 'Chẩn đoán và điều trị nhiễm khuẩn catheter bẹn trong lọc máu', 4, 4, NULL),
('ĐTLT_47', 15, 'Đường vào mạch máu lâu dài', 4, 4, NULL),
('ĐTLT_47', 16, 'Chăm sóc và các biến chứng của AVF', 4, 8, NULL),
('ĐTLT_47', 17, 'Kiểm tra giữa kỳ', 4, 4, NULL),
('ĐTLT_47', 18, 'Chỉ định lọc máu cấp cứu', 4, 4, NULL),
('ĐTLT_47', 19, 'Chỉ định lọc máu chu kỳ', 4, 4, NULL),
('ĐTLT_47', 20, 'Chống đông trong lọc máu', 8, 8, NULL),
('ĐTLT_47', 21, 'Theo dõi và xử trí các biến chứng trong buổi lọc máu', 8, 8, NULL),
('ĐTLT_47', 22, 'Quy trình lọc máu', 8, 8, NULL),
('ĐTLT_47', 23, 'Kiểm soát nhiễm khuẩn trong đơn vị lọc máu', 4, 4, NULL),
('ĐTLT_47', 24, 'Tái sử dụng quả lọc', 8, 8, NULL),
('ĐTLT_47', 25, 'Kiểm tra acid tồn dư sau rửa quả lọc', 4, 8, NULL),
('ĐTLT_47', 26, 'Quy trình pha acid tẩy máy và aid rửa quả loc', 4, 8, NULL),
('ĐTLT_47', 27, 'Thực hành quy trình lọc máu thận nhân tạo, rửa quả lọc tại bệnh phòng và phòng rửa quả lọc', 0, 500, NULL),
('ĐTLT_47', 28, 'Ôn tập, giải đáp thắc mắc', 4, 0, NULL),
('ĐTLT_47', 29, 'Thi kết thúc khóa học', 4, 8, NULL),
('ĐTLT_47', 30, 'Tổng kết khóa học, nhận chứng chỉ', 4, 4, NULL),
-- ĐTLT_46 · Kỹ thuật lọc máu thận nhân tạo cơ bản – Điều dưỡng (25 bài)
('ĐTLT_46', 1, 'Khai giảng, kiểm tra đầu vào', 4, 0, NULL),
('ĐTLT_46', 2, 'Tham quan khoa, phổ biến nội dung học tập', 0, 4, NULL),
('ĐTLT_46', 3, 'Tóm tắt giải phẫu và chức năng sinh lý thận', 4, 0, NULL),
('ĐTLT_46', 4, 'Những nguyên lý của lọc máu ngoài thận', 4, 0, NULL),
('ĐTLT_46', 5, 'Máy thận nhân tạo', 4, 8, NULL),
('ĐTLT_46', 6, 'Dịch lọc máu', 4, 0, NULL),
('ĐTLT_46', 7, 'Qủa lọc (màng lọc) trong lọc máu', 4, 0, NULL),
('ĐTLT_46', 8, 'Chuẩn bị bệnh nhân lọc máu', 4, 4, NULL),
('ĐTLT_46', 9, 'Hệ thống xử lý nước', 4, 0, NULL),
('ĐTLT_46', 10, 'Xử lý nước trong lọc máu', 4, 4, NULL),
('ĐTLT_46', 11, 'Đường vào mạch máu tạm thời', 4, 0, NULL),
('ĐTLT_46', 12, 'Theo dõi – bảo quản catheter tĩnh mạch cảnh trong và tỉnh mạch đùi', 4, 4, NULL),
('ĐTLT_46', 13, 'Chẩn đoán nhiễm khuẩn catheter bẹn trong lọc máu', 4, 0, NULL),
('ĐTLT_46', 14, 'Đường vào mạch máu lâu dài (FAV)', 4, 0, NULL),
('ĐTLT_46', 15, 'Chăm sóc và các biến chứng của AVF', 4, 0, NULL),
('ĐTLT_46', 16, 'Kiểm tra giữa kỳ', 2, 2, NULL),
('ĐTLT_46', 17, 'Chống đông trong lọc máu', 4, 8, NULL),
('ĐTLT_46', 18, 'Theo dõi và xử trí các biến chứng trong buổi lọc máu', 8, 0, NULL),
('ĐTLT_46', 19, 'Quy trình lọc máu', 4, 4, NULL),
('ĐTLT_46', 20, 'Kiểm soát nhiễm khuẩn trong đơn vị lọc máu', 4, 0, NULL),
('ĐTLT_46', 21, 'Tái sử dụng quả lọc', 4, 0, NULL),
('ĐTLT_46', 22, 'Thực hành quy trình lọc máu thận nhân tạo, rửa quả lọc tại bệnh phòng và phòng rửa quả lọc', 0, 312, NULL),
('ĐTLT_46', 23, 'Ôn tập, giải đáp thắc mắc', 4, 0, NULL),
('ĐTLT_46', 24, 'Thi kết thúc khóa học', 4, 8, NULL),
('ĐTLT_46', 25, 'Tổng kết khóa học, nhận chứng chỉ', 4, 4, NULL),
-- ĐTLT_10 · Hóa sinh cơ bản (17 bài)
('ĐTLT_10', 1, 'Khai giảng', 0, 0, NULL),
('ĐTLT_10', 2, 'Kiểm tra đầu vào', 2, 4, NULL),
('ĐTLT_10', 3, 'An toàn trong phòng xét nghiệm', 12, 14, NULL),
('ĐTLT_10', 4, 'Sử dụng và bảo quản dụng cụ, trang thiết bị máy móc trong phòng xét nghiệm', 8, 12, NULL),
('ĐTLT_10', 5, 'Đơn vị và hệ thống đo lường trong xét nghiệm Hóa Sinh', 8, 12, NULL),
('ĐTLT_10', 6, 'Cách lấy và bảo quản bệnh phẩm xét nghiệm Hóa sinh', 12, 20, NULL),
('ĐTLT_10', 7, 'Đảm bảo và Kiểm tra chất lượng xét nghiệm, Quyết định 2429/QĐ-BYT', 12, 20, NULL),
('ĐTLT_10', 8, 'Hóa sinh lâm sàng về Bệnh Gan – Mật', 12, 26, NULL),
('ĐTLT_10', 9, 'Hóa sinh lâm sàng về Bệnh Thận – Nước tiểu', 12, 26, NULL),
('ĐTLT_10', 10, 'Hóa sinh lâm sàng về Bệnh Đái tháo đường', 12, 26, NULL),
('ĐTLT_10', 11, 'Hóa sinh lâm sàng về Bệnh Tụy', 8, 16, NULL),
('ĐTLT_10', 12, 'Một số chất chỉ điểm Ung thư', 12, 26, NULL),
('ĐTLT_10', 13, 'Các chất điện giải và áp dụng trong lâm sàng', 8, 16, NULL),
('ĐTLT_10', 14, 'Xét nghiệm Hóa sinh dịch não tủy, dịch chọc dò', 8, 16, NULL),
('ĐTLT_10', 15, 'Kiểm tra giữa khóa học', 2, 4, NULL),
('ĐTLT_10', 16, 'Thi kết thúc khóa học', 2, 8, NULL),
('ĐTLT_10', 17, 'Bế giảng', 0, 0, NULL);

-- Chương trình được nhập: có trong DB và chưa có bài học nào
CREATE TEMP TABLE tmp_ct_nhap ON COMMIT DROP AS
SELECT p.id, p.code::text AS code
FROM training_programs p
WHERE p.code::text IN (SELECT DISTINCT program_code FROM tmp_bai_hoc_dtlt_bo_sung)
	AND NOT EXISTS (SELECT 1 FROM lesson_programs lp WHERE lp.program_id = p.id);

-- 1) Tạo bài (bỏ qua mã bài đã tồn tại)
INSERT INTO program_lessons (id, code, title, description, theory_hours, practice_hours, lesson_kind, created_by)
SELECT CONCAT('BL', UPPER(LEFT(REPLACE(CAST(gen_random_uuid() AS VARCHAR(36)), '-', ''), 18))),
	t.program_code || '_' || lpad(t.stt::text, 2, '0'), t.title, t.description, t.theory, t.practice, 'theory', 'SYSTEM'
FROM tmp_bai_hoc_dtlt_bo_sung t
JOIN tmp_ct_nhap c ON c.code = t.program_code
WHERE NOT EXISTS (
	SELECT 1 FROM program_lessons pl WHERE pl.code = t.program_code || '_' || lpad(t.stt::text, 2, '0')
);

-- 2) Gắn bài vào chương trình theo thứ tự
INSERT INTO lesson_programs (id, lesson_id, program_id, display_order, created_by)
SELECT CONCAT('LP', UPPER(LEFT(REPLACE(CAST(gen_random_uuid() AS VARCHAR(36)), '-', ''), 18))),
	pl.id, c.id, t.stt - 1, 'SYSTEM'
FROM tmp_bai_hoc_dtlt_bo_sung t
JOIN tmp_ct_nhap c ON c.code = t.program_code
JOIN program_lessons pl ON pl.code = t.program_code || '_' || lpad(t.stt::text, 2, '0')
ON CONFLICT ON CONSTRAINT uq_lsnprog_lesson_program DO NOTHING;
