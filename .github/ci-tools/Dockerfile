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

FROM semgrep/semgrep:1.187.0@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062 AS semgrep
FROM zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f AS gitleaks
FROM rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667 AS actionlint
FROM ghcr.io/zizmorcore/zizmor:1.33.1@sha256:ecd3ffe6158de1322e05a044ed43749bee12b1dccb7e1a7859bc6ac4b2a1c516 AS zizmor
FROM hadolint/hadolint:v2.15.1@sha256:32dac94127fd60b7b7e3fbfc65e1383b9b5e25c9bfd7b8536de7a539fe68a12d AS hadolint
FROM koalaman/shellcheck:v0.11.0@sha256:61862eba1fcf09a484ebcc6feea46f1782532571a34ed51fedf90dd25f925a8d AS shellcheck
FROM aquasec/trivy:0.76.2@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb AS trivy
