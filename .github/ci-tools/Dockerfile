# Image công cụ kiểm tra mà workflow chạy bằng `docker run` — KHÔNG build file này.
# Để ở dạng Dockerfile để Dependabot (ecosystem docker, .github/dependabot.yml) đọc
# được và mở PR nâng cả tag lẫn digest hằng tuần; PR đó chạy đủ CI nên công cụ mới
# báo thêm lỗi thì thấy ngay trên PR, không làm đỏ main.
#
# Workflow / scripts/ci/verify.mjs lấy image theo tên stage:
#   IMAGE=$(awk '$1 == "FROM" && $4 == "semgrep" { print $2 }' .github/ci-tools/Dockerfile)
# Mỗi dòng phải có tag phiên bản + @sha256 và `AS <tên>` (check-stable-versions.mjs kiểm).
# Thêm công cụ: thêm 1 dòng FROM ở đây, workflow đọc theo tên.
#
# Không có ở đây (ghim tay): cosign (deploy.yml xác minh chữ ký trên máy chủ — nâng có
# kiểm soát), registry / headless-shell (scripts/ci/smoke-prod.sh chạy được ngoài repo).

FROM semgrep/semgrep:1.95.0@sha256:30e6afa99ebd8e7b4115d4904898108eb4bf77025819e9263f09cf14e6f6e549 AS semgrep
FROM zricethezav/gitleaks:v8.21.2@sha256:0e99e8821643ea5b235718642b93bb32486af9c8162c8b8731f7cbdc951a7f46 AS gitleaks
FROM rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 AS actionlint
FROM ghcr.io/zizmorcore/zizmor:1.32.0@sha256:3014cc8f68f663935f69b3c3e0e41f5ce102b268d97db13db0f62208747f860d AS zizmor
FROM hadolint/hadolint:v2.15.1@sha256:32dac94127fd60b7b7e3fbfc65e1383b9b5e25c9bfd7b8536de7a539fe68a12d AS hadolint
FROM koalaman/shellcheck:v0.11.0@sha256:61862eba1fcf09a484ebcc6feea46f1782532571a34ed51fedf90dd25f925a8d AS shellcheck
FROM aquasec/trivy:0.57.1@sha256:5c59e08f980b5d4d503329773480fcea2c9bdad7e381d846fbf9f2ecb8050f6b AS trivy
