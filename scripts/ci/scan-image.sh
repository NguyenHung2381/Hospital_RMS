#!/usr/bin/env bash
# Quét 1 image Docker đã có trên máy bằng Trivy (lỗ hổng + bí mật). Dùng chung cho:
#   - build-image.yml   main, trước khi đẩy image lên GHCR (báo cáo lưu làm bằng chứng);
#   - check-image.yml   PR, image prod vừa build để chạy thử — lỗ hổng lộ ra trên PR
#                       thay vì sau khi merge (main đỏ, không deploy được);
#   - scan-production.yml  lịch tuần, image production đang chạy — lỗ hổng mới công bố
#                       sau lần build cuối.
# Cùng 1 script nên cùng 1 tiêu chí chặn ở cả 3 nơi.
#
# Quét 1 lần ra báo cáo JSON đầy đủ (<thư mục>/trivy-<tên>.json), rồi xét từ báo cáo:
#   - in lỗ hổng HIGH+ đã có bản vá;
#   - CHẶN (thoát 1): lỗ hổng CRITICAL đã có bản vá; bí mật HIGH+ nằm trong image
#     (khoá, token, mật khẩu lọt qua .dockerignore).
# Image Trivy ghim digest trong .github/ci-tools/Dockerfile (Dependabot nâng).
#
#   bash scripts/ci/scan-image.sh <tên> <image> <thư mục báo cáo>
#   vd: bash scripts/ci/scan-image.sh backend ghcr.io/x/hospital_rms-backend:<sha> /tmp/evidence
set -euo pipefail

NAME="${1:?thiếu tên (vd backend)}"
IMAGE="${2:?thiếu image}"
OUT="${3:?thiếu thư mục báo cáo}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TRIVY="$(awk '$1 == "FROM" && $4 == "trivy" { print $2 }' "$ROOT/.github/ci-tools/Dockerfile")"
: "${TRIVY:?thiếu image trivy trong .github/ci-tools/Dockerfile}"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"

mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
report="$OUT/trivy-$NAME.json"

docker run --rm -v /var/run/docker.sock:/var/run/docker.sock -v trivy-cache:/root/.cache -v "$OUT:/out" \
	"$TRIVY" image --no-progress --quiet --scanners vuln,secret --format json --output "/out/trivy-$NAME.json" "$IMAGE"

# $t là biến của jq, không phải của shell
# shellcheck disable=SC2016
fixed='[.Results[]? | .Target as $t | .Vulnerabilities[]? | select((.FixedVersion // "") != "") | . + {Target: $t}]'
jq -r "$fixed | map(select(.Severity == \"HIGH\" or .Severity == \"CRITICAL\"))[]
	| \"\(.Severity)\t\(.VulnerabilityID)\t\(.PkgName) \(.InstalledVersion) → \(.FixedVersion)\t\(.Target)\"" "$report"
critical="$(jq "$fixed | map(select(.Severity == \"CRITICAL\")) | length" "$report")"
# shellcheck disable=SC2016
secrets="$(jq '[.Results[]? | .Target as $t | .Secrets[]? | select(.Severity == "HIGH" or .Severity == "CRITICAL")
	| "\(.Severity) \(.RuleID) \($t):\(.StartLine)"]' "$report")"
nsecrets="$(jq length <<<"$secrets")"

{
	echo "### Trivy · $NAME"
	echo "- Image: \`$IMAGE\`"
	jq -r '[.Results[]?.Vulnerabilities[]?.Severity] | group_by(.) | map("- \(.[0]): \(length)") | .[]' "$report"
	echo "- CRITICAL có bản vá: $critical · bí mật HIGH+: $nsecrets"
} >>"$SUMMARY"

status=0
if [ "$nsecrets" -gt 0 ]; then
	echo "::error::$NAME: image có bí mật:"
	jq -r '.[]' <<<"$secrets"
	status=1
fi
if [ "$critical" -gt 0 ]; then
	echo "::error::$NAME: $critical lỗ hổng CRITICAL đã có bản vá — nâng gói / base image"
	status=1
fi
exit "$status"
