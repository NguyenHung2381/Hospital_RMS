/* ============================================================================
 * 2027-02-16_xoa_quyen_venues_manage
 * ----------------------------------------------------------------------------
 *   Xoá quyền PERM-VEN-MANAGE (venues:manage) còn sót từ migration T-SQL thời
 *   SQL Server (cấp cho VT01, VT03). Khi gỡ SQL Server (2c107e90) dòng khai
 *   báo đã bỏ khỏi danh mục quyền, nhưng dòng trong DB vẫn còn → mỗi lần
 *   khởi động permissions/sync.js cảnh báo "có trong DB nhưng không có trong
 *   catalog".
 *
 *   Quyền này không còn tác dụng: "manage" không bao hàm read/create/update/
 *   delete (authz.js chỉ khớp đúng resource:action hoặc system:manage), và
 *   không route / màn hình nào kiểm venues:manage. Ai đang có nó cũng đã có
 *   đủ PERM-VEN-READ/CREATE/UPDATE/DELETE riêng.
 *
 *   Xoá role_permissions trước (FK fk_rp_perm có ON DELETE CASCADE nhưng là
 *   NOT VALID — xoá tường minh cho rõ), rồi xoá quyền.
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

DELETE FROM role_permissions WHERE permission_id = 'PERM-VEN-MANAGE';

DELETE FROM permissions WHERE id = 'PERM-VEN-MANAGE';
