/* ============================================================================
 * 2027-02-07_unique_workflow_instances_theo_doi_tuong
 * ----------------------------------------------------------------------------
 *   workflow_instances — mỗi (definition_id, entity_id) chỉ 1 quy trình.
 *
 *   workflowEngineService.getOrCreateInstance trước đây "SELECT rồi INSERT" không khoá:
 *   2 người bấm duyệt lần đầu cùng lúc tạo được 2 quy trình (mỗi cái 1 nhiệm vụ chờ) cho
 *   cùng đề tài ⇒ đề tài có thể được quyết định 2 lần qua 2 nhánh. Code mới dùng
 *   INSERT … ON CONFLICT DO NOTHING, cần UNIQUE này để có tác dụng.
 *
 *   Dữ liệu trùng (nếu có) giữ quy trình MỚI NHẤT — đúng bản engine vẫn đọc (ORDER BY
 *   created_at DESC); bản cũ hơn chưa bao giờ được đọc lại, xoá kèm nhiệm vụ (CASCADE).
 *   Index thường ix_workflow_instances_entity cùng cột ⇒ thay bằng UNIQUE.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

DELETE FROM workflow_instances w
USING (
	SELECT id,
	       ROW_NUMBER() OVER (PARTITION BY definition_id, entity_id
	                          ORDER BY created_at DESC, id DESC) AS rn
	FROM workflow_instances
) d
WHERE w.id = d.id AND d.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_workflow_instances_definition_entity
	ON workflow_instances (definition_id, entity_id);

DROP INDEX IF EXISTS ix_workflow_instances_entity;
