#!/usr/bin/env bash
# Triển khai (hoặc rollback) 1 phiên bản đã build sẵn trên CI lên server Ubuntu chạy Docker.
#
# .github/workflows/deploy.yml gọi script này trên self-hosted runner đặt tại server.
# GitHub sự cố thì chạy tay trên server với cùng tham số:
#
#   scripts/deploy.sh <commit sha 40 ký tự> [registry]
#   scripts/deploy.sh <sha bản cũ>                     # rollback tay
#
#   0. Kiểm tra máy chủ: Docker, ổ đĩa, file env, compose với cấu hình thật, thư mục backup.
#   1. Ghi nhớ image đang chạy (để tự quay lại khi hỏng).
#   2. Kéo image backend/frontend tag = commit SHA từ registry (không build lại;
#      SKIP_PULL=true: dùng image deploy.yml đã kéo + xác minh chữ ký).
#   3. Có migration mới + đặt MIGRATION_BACKUP_DIR: pg_dump DB ra thư mục đó (trên
#      máy này). Chạy migration bằng image MỚI (backend/scripts/migrate.js). Lỗi →
#      dừng, bản cũ vẫn chạy.
#   4. docker compose up -d --no-build.
#   5. Smoke test: /health trả đúng version (GIT_SHA trong image), /health/db, trang chủ —
#      kiểm tra ngay, chưa đạt thì 5 giây/lần; khoẻ rồi theo dõi thêm SOAK_SECONDS giây
#      xem container có bị restart không. Thành công thì in bảng thời gian từng giai đoạn.
#   6. Hỏng (compose up lỗi hoặc smoke test hỏng) → quay lại image cũ. Lịch sử ghi
#      ROLLED-BACK chỉ khi bản cũ khởi động lại và qua smoke test; không thì
#      ROLLBACK-FAILED (hệ thống đang hỏng, cần người). Migration vừa chạy chỉ được hoàn
#      tác khi có file backend/database/rollback/<cùng tên>.sql; còn lại giữ nguyên — nên
#      viết migration tương thích ngược (thêm cột/bảng, không xoá/đổi tên ngay); cần thì
#      pg_restore từ file backup ở bước 3.
#   Deploy bản CŨ HƠN bản đang chạy (rollback tay): trước bước 3, hoàn tác (bằng image
#   đang chạy) các migration có file hoàn tác mà bản đích không có.
# Lịch sử triển khai ghi vào $DEPLOY_DIR/logs/deploy-history.log.
#
# Biến môi trường (đều tuỳ chọn):
#   REGISTRY            ghcr.io/<owner> (hoặc tham số thứ 2)
#   DEPLOY_DIR          thư mục chứa backend/.env, backend/.env.production, .env của
#                       compose trên server (mặc định: thư mục gốc repo này)
#   COMPOSE_PROJECT     GIỮ "hospital_rms" cho production — volume dữ liệu mang tiền tố này
#   BACKEND_URL         mặc định http://127.0.0.1:3001
#   FRONTEND_URL        mặc định http://127.0.0.1:8081
#   SKIP_PULL           true: không kéo image, dùng image đã có trên máy (deploy.yml đặt
#                       sau khi tự kéo + xác minh chữ ký theo digest). Chạy tay: để trống
#   SOAK_SECONDS        mặc định 60
#   SMOKE_TIMEOUT       giây chờ bản mới khoẻ trước khi coi là hỏng, mặc định 180
#   MIN_FREE_GB         dung lượng trống tối thiểu ở thư mục dữ liệu Docker, mặc định 3
#   MIGRATION_DB_USER / MIGRATION_DB_PASSWORD
#                       role có quyền ALTER (mặc định rms_migrate), chỉ dùng cho bước
#                       migration và pg_dump. Không đặt mật khẩu: lấy từ PGPASSWORD hoặc
#                       ~/.pgpass; không có thì dừng — KHÔNG rơi về DB_USER của app (rms_app
#                       thiếu quyền CREATE trên schema public).
#   MIGRATION_BACKUP_DIR thư mục backup trước migration (pg_dump chạy trên máy này)
#   MIGRATION_DB_HOST / MIGRATION_DB_PORT / MIGRATION_DB_NAME
#                       nơi pg_dump kết nối (mặc định 127.0.0.1 / 5432 / rms_hospital)
set -euo pipefail

TAG="${1:-${TAG:-}}"
REGISTRY="${2:-${REGISTRY:-}}"
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || {
	echo "Cách dùng: scripts/deploy.sh <commit sha 40 ký tự> [registry]" >&2
	exit 2
}
[ -n "$REGISTRY" ] || {
	echo "Thiếu registry (tham số thứ 2 hoặc biến REGISTRY), vd ghcr.io/<owner>" >&2
	exit 2
}

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY_DIR="${DEPLOY_DIR:-$REPO_DIR}"
PROJECT="${COMPOSE_PROJECT:-hospital_rms}"
BACKEND_URL="${BACKEND_URL:-http://127.0.0.1:3001}"
FRONTEND_URL="${FRONTEND_URL:-http://127.0.0.1:8081}"
SOAK_SECONDS="${SOAK_SECONDS:-60}"
COMPOSE_FILE="$REPO_DIR/docker-compose.prod.yml"

compose() { docker compose -p "$PROJECT" --project-directory "$DEPLOY_DIR" -f "$COMPOSE_FILE" "$@"; }

HEALTHY_AT_FILE="$(mktemp)"
trap 'rm -f "$HEALTHY_AT_FILE"' EXIT

# Bảng thời gian từng giai đoạn (giây) khi deploy thành công — biết bản mới tới người
# dùng sau bao lâu (lúc khoẻ) và job còn chờ thêm bao lâu (theo dõi restart)
report_timing() {
	local healthy_at rows
	healthy_at="$(cat "$HEALTHY_AT_FILE" 2>/dev/null || true)"
	healthy_at="${healthy_at:-$SECONDS}"
	rows="$(printf '| %s | %ss |\n' \
		"Kiểm tra máy chủ" "$t_preflight" \
		"Kéo image$([ "${SKIP_PULL:-}" = true ] && echo ' (đã kéo ở bước trước)')" "$((t_pulled - t_preflight))" \
		"Migration (status + backup + chạy)" "$((t_migrated - t_pulled))" \
		"compose up" "$((t_up - t_migrated))" \
		"compose up xong → khoẻ" "$((healthy_at - t_up))" \
		"Khoẻ → xong theo dõi restart" "$((SECONDS - healthy_at))" \
		"Tổng (bắt đầu script → bản mới khoẻ)" "$healthy_at" \
		"Tổng script" "$SECONDS")"
	printf '── Thời gian (giây)\n%s\n' "$rows"
	if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
		printf '### Thời gian deploy\n| Giai đoạn | Thời gian |\n|---|---|\n%s\n\n' "$rows" >>"$GITHUB_STEP_SUMMARY"
	fi
}

container_id() { compose ps -q "$1" 2>/dev/null | head -n 1; }

running_image() {
	local id
	id="$(container_id "$1")"
	[ -n "$id" ] && docker inspect --format '{{.Config.Image}}' "$id" || true
}

restart_counts() {
	local out="" s id
	for s in backend frontend; do
		id="$(container_id "$s")"
		out+="$( [ -n "$id" ] && docker inspect --format '{{.RestartCount}}' "$id" || echo -)",
	done
	echo "$out"
}

# In mô tả lỗi khi chưa khoẻ; không in gì (exit 0) khi khoẻ
health_error() {
	local expect="$1" body version
	if ! body="$(curl -fsS --max-time 5 "$BACKEND_URL/health" 2>&1)"; then
		echo "backend /health: $body"
		return 1
	fi
	if [ -n "$expect" ]; then
		version="$(printf '%s' "$body" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')"
		if [ "$version" != "$expect" ]; then
			echo "backend đang chạy version '$version', chờ '$expect'"
			return 1
		fi
	fi
	curl -fsS --max-time 15 -o /dev/null "$BACKEND_URL/health/db" 2>&1 || {
		echo "backend /health/db lỗi"
		return 1
	}
	curl -fsS --max-time 5 -o /dev/null "$FRONTEND_URL" 2>&1 || {
		echo "frontend $FRONTEND_URL lỗi"
		return 1
	}
}

# In mô tả lỗi nếu hỏng sau timeout; khoẻ thì không in gì. Kiểm tra ngay lần đầu, chỉ
# chờ 5 giây giữa các lần chưa đạt. Thời điểm khoẻ ($SECONDS) ghi vào $HEALTHY_AT_FILE
# (hàm chạy trong $(...) nên không đặt được biến của script).
wait_healthy() {
	local expect="$1" timeout="${2:-${SMOKE_TIMEOUT:-180}}" deadline err before after
	deadline=$((SECONDS + timeout))
	while ! err="$(health_error "$expect")"; do
		if [ "$SECONDS" -ge "$deadline" ]; then
			echo "Smoke test hỏng sau $timeout giây: $err"
			return 1
		fi
		sleep 5
	done
	echo "$SECONDS" >"$HEALTHY_AT_FILE"
	echo "Khoẻ — theo dõi thêm $SOAK_SECONDS giây xem container có restart không" >&2
	# Khởi động được nhưng crash-loop (vd lỗi lúc chạy job nền) → bắt ở đây
	before="$(restart_counts)"
	sleep "$SOAK_SECONDS"
	after="$(restart_counts)"
	if [ "$before" != "$after" ]; then
		echo "Container restart trong lúc theo dõi ($before → $after)"
		return 1
	fi
	health_error "$expect" || return 1
}

write_history() {
	local status="$1" note="$2" actor
	mkdir -p "$DEPLOY_DIR/logs"
	if [ -n "${GITHUB_ACTOR:-}" ]; then actor="$GITHUB_ACTOR (run ${GITHUB_RUN_ID:-?})"; else actor="${USER:-?}"; fi
	printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(date +%Y-%m-%dT%H:%M:%S)" "$PROJECT" "$status" "$TAG" "$actor" "$note" \
		>>"$DEPLOY_DIR/logs/deploy-history.log"
	if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
		printf '### Deploy `%s` — %s\n- Commit: `%s`\n- Bản trước: `%s`\n\n' "$PROJECT" "$status" "$TAG" "$note" \
			>>"$GITHUB_STEP_SUMMARY"
	fi
}

# Mật khẩu role migration: MIGRATION_DB_PASSWORD → PGPASSWORD → ~/.pgpass (như backup_db /
# pg_dump và setup-server.sh). Container không đọc được ~/.pgpass nên phải tự lấy ra ở đây.
migration_password() {
	local user="$1" host="${MIGRATION_DB_HOST:-127.0.0.1}" port="${MIGRATION_DB_PORT:-5432}"
	if [ -n "${MIGRATION_DB_PASSWORD:-}" ]; then
		printf '%s' "$MIGRATION_DB_PASSWORD"
	elif [ -n "${PGPASSWORD:-}" ]; then
		printf '%s' "$PGPASSWORD"
	elif [ -f ~/.pgpass ]; then
		awk -F: -v h="$host" -v p="$port" -v u="$user" 			'($1 == h || $1 == "*") && ($2 == p || $2 == "*") && $4 == u { print $5; exit }' ~/.pgpass
	fi
}

# Chạy lệnh migrate trong image mới, LUÔN bằng role migration (mặc định rms_migrate, như
# backup_db). Không rơi về DB_USER của app (rms_app): role đó không có quyền CREATE trên
# schema public nên migrate hỏng ở "permission denied for schema public" — đúng lúc đã
# backup xong và có migration chờ chạy.
migrate() {
	local user="${MIGRATION_DB_USER:-rms_migrate}" pw
	pw="$(migration_password "$user")"
	if [ -z "$pw" ]; then
		echo "Không có mật khẩu cho role migration '$user': đặt secret MIGRATION_DB_PASSWORD hoặc thêm dòng" 			"${MIGRATION_DB_HOST:-127.0.0.1}:${MIGRATION_DB_PORT:-5432}:*:$user:<mật khẩu> vào ~/.pgpass của user chạy runner" >&2
		return 1
	fi
	DB_USER="$user" DB_PASSWORD="$pw" 		compose run --rm --no-deps -T -e DB_USER -e DB_PASSWORD backend node scripts/migrate.js "$@"
}

backup_db() {
	local dir="$MIGRATION_BACKUP_DIR" file
	command -v pg_dump >/dev/null || {
		echo "MIGRATION_BACKUP_DIR đã đặt nhưng máy này không có pg_dump (apt install postgresql-client-18)" >&2
		return 1
	}
	mkdir -p "$dir"
	file="$dir/${MIGRATION_DB_NAME:-rms_hospital}_premigrate_$(date +%Y%m%d_%H%M%S)_${TAG:0:8}.dump"
	echo "Backup (pg_dump) → $file"
	(
		umask 077
		PGPASSWORD="${MIGRATION_DB_PASSWORD:-${PGPASSWORD:-}}" pg_dump -Fc \
			-h "${MIGRATION_DB_HOST:-127.0.0.1}" -p "${MIGRATION_DB_PORT:-5432}" \
			-U "${MIGRATION_DB_USER:-rms_migrate}" -d "${MIGRATION_DB_NAME:-rms_hospital}" -f "$file"
	)
}

# Deploy một bản CŨ HƠN bản đang chạy: DB đã chạy migration mà bản đích không có. Migration
# có bản hoàn tác (backend/database/rollback/, vd đổi kiểu cột) thì hoàn tác — dùng image ĐANG
# CHẠY ($1, image đích $2 chưa có file hoàn tác). Migration chỉ thêm thì giữ (bản cũ bỏ qua
# cột/bảng mới). Image đang chạy chưa có lệnh `migrate down` ⇒ không có gì để hoàn tác.
# Đặt undone_for_target=true khi đã hoàn tác (nhánh tự quay lại phải chạy lại migration).
undone_for_target=false
undo_for_target() {
	local tool="$1" target="$2" keep plan
	docker run --rm --entrypoint test "$tool" -d database/rollback 2>/dev/null || return 0
	keep="$(docker run --rm --entrypoint ls "$target" database/migrations)" || {
		echo "Không đọc được danh sách migration của image đích $target" >&2
		return 1
	}
	# shellcheck disable=SC2086 # tên file migration không có khoảng trắng
	plan="$(BACKEND_IMAGE="$tool" migrate down --dry-run --keep $keep)" || {
		printf '%s\n' "$plan"
		return 1
	}
	printf '%s\n' "$plan"
	printf '%s' "$plan" | grep -q '^Sẽ hoàn tác:' || return 0
	if [ -n "${MIGRATION_BACKUP_DIR:-}" ]; then backup_db || return 1; fi
	# Đặt trước khi chạy: hỏng giữa chừng thì vài migration có thể đã hoàn tác
	undone_for_target=true
	# shellcheck disable=SC2086
	BACKEND_IMAGE="$tool" migrate down --keep $keep || return 1
}

# Deploy dừng khi bản cũ vẫn đang chạy mà migration của nó đã bị hoàn tác cho bản đích: chạy lại
# bằng chính image đang chạy, không để nó chạy trên schema thiếu cột. Lỗi thì ghi rõ vào lịch sử.
restore_undone() {
	[ "$undone_for_target" = true ] || return 0
	echo "── Chạy lại migration đã hoàn tác (bản đang chạy cần chúng)"
	if BACKEND_IMAGE="$prev_backend" migrate; then return 0; fi
	echo "::error::Chạy lại migration cho bản đang chạy bị lỗi — schema đang thiếu, cần xử lý tay" >&2
	restore_note=" — CHẠY LẠI MIGRATION ĐÃ HOÀN TÁC LỖI"
}
restore_note=""

# Gắn tên image mặc định của compose (hospital_rms-backend / -frontend, khi không đặt
# BACKEND_IMAGE / FRONTEND_IMAGE) cho bản đang chạy. Lệnh compose chạy tay hoặc theo
# lịch (rotate-jwt-secrets.sh: up -d --force-recreate, setup-server.sh start) không
# biết tag CI — thiếu bước này chúng tạo lại container từ image build tay cũ trên máy.
pin_default_tags() {
	docker tag "$BACKEND_IMAGE" hospital_rms-backend:latest &&
		docker tag "$FRONTEND_IMAGE" hospital_rms-frontend:latest ||
		echo "::warning::Không gắn được tag mặc định — lệnh compose chạy tay có thể dùng image cũ" >&2
}

# Kiểm tra máy chủ TRƯỚC khi kéo image / đụng DB — lỗi hay gặp lúc deploy mà
# trước đây chỉ lộ ra giữa chừng (đầy ổ, thiếu file env, compose hỏng với .env
# thật, thư mục backup không ghi được). Hỏng ở đây thì bản đang chạy không bị đụng.
preflight() {
	local problems=() warn=() root free_kb need_kb f key err
	docker info >/dev/null 2>&1 || problems+=("không gọi được Docker (daemon tắt, hoặc user không thuộc nhóm docker)")
	[ -d "$DEPLOY_DIR" ] || problems+=("DEPLOY_DIR=$DEPLOY_DIR không tồn tại")
	if [ ! -f "$DEPLOY_DIR/backend/.env.production" ] && [ ! -f "$DEPLOY_DIR/backend/.env" ]; then
		problems+=("thiếu $DEPLOY_DIR/backend/.env.production (và backend/.env) — backend sẽ không có cấu hình DB")
	fi
	# Đủ chỗ cho image mới (~1 GB) + log; mặc định cần MIN_FREE_GB=3 trống ở thư mục dữ liệu Docker
	need_kb=$(( ${MIN_FREE_GB:-3} * 1024 * 1024 ))
	root="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)"
	free_kb="$(df -Pk "$root" 2>/dev/null | awk 'NR == 2 { print $4 }')"
	if [ -n "$free_kb" ] && [ "$free_kb" -lt "$need_kb" ]; then
		problems+=("ổ chứa $root còn $((free_kb / 1024)) MB, cần ≥ ${MIN_FREE_GB:-3} GB — dọn: docker image prune -a --filter until=720h")
	fi
	if [ -n "${MIGRATION_BACKUP_DIR:-}" ]; then
		mkdir -p "$MIGRATION_BACKUP_DIR" 2>/dev/null && [ -w "$MIGRATION_BACKUP_DIR" ] ||
			problems+=("MIGRATION_BACKUP_DIR=$MIGRATION_BACKUP_DIR không ghi được bằng user $(id -un)")
		command -v pg_dump >/dev/null || problems+=("MIGRATION_BACKUP_DIR đã đặt nhưng máy không có pg_dump (apt install postgresql-client-18)")
	else
		echo "::warning::Chưa đặt MIGRATION_BACKUP_DIR — migration chạy mà KHÔNG sao lưu DB trước"
	fi
	# Compose đọc .env + env_file THẬT trên máy: sai cú pháp / thiếu biến bắt buộc lộ ra ở đây
	if [ -d "$DEPLOY_DIR" ] && ! err="$(BACKEND_IMAGE=x FRONTEND_IMAGE=x compose config --quiet 2>&1)"; then
		problems+=("docker-compose.prod.yml lỗi với cấu hình trên máy: $err")
	fi
	# Biến khai báo (không chú thích) trong .env.example mà file env trên máy không có → cảnh báo
	if [ -f "$REPO_DIR/backend/.env.example" ]; then
		for key in $(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$REPO_DIR/backend/.env.example" | tr -d '\r'); do
			for f in "$DEPLOY_DIR/backend/.env.production" "$DEPLOY_DIR/backend/.env"; do
				[ -f "$f" ] && grep -q "^$key=" "$f" && continue 2
			done
			grep -q "^\s*$key:" "$COMPOSE_FILE" || warn+=("$key")
		done
	fi
	if [ "${#warn[@]}" -gt 0 ]; then
		echo "::warning::Biến có trong backend/.env.example nhưng chưa đặt trên máy (dùng mặc định): ${warn[*]}"
	fi
	if [ "${#problems[@]}" -gt 0 ]; then
		printf '::error::Kiểm tra máy chủ trước deploy: %s\n' "${problems[@]}"
		return 1
	fi
	echo "Máy chủ sẵn sàng (Docker, ổ đĩa, file env, compose)"
}

echo "── Kiểm tra máy chủ"
if ! preflight; then
	write_history FAILED-PREFLIGHT "$(running_image backend)"
	exit 1
fi
t_preflight=$SECONDS

prev_backend="$(running_image backend)"
prev_frontend="$(running_image frontend)"
echo "Bản đang chạy: ${prev_backend:-không có} | ${prev_frontend:-không có}"

# deploy.yml gọi khi đã hoàn tác bằng UNDO_MIGRATIONS_ONLY mà bước deploy sau đó hỏng: đưa schema về
# đúng bản đang chạy (đang chạy bản đích rồi thì không có gì chờ chạy)
if [ "${RESTORE_MIGRATIONS_ONLY:-}" = true ]; then
	[ -n "$prev_backend" ] || {
		echo "::error::RESTORE_MIGRATIONS_ONLY: không có backend đang chạy" >&2
		exit 1
	}
	undone_for_target=true
	restore_undone
	[ -z "$restore_note" ] || exit 1
	exit 0
fi

registry_lc="$(printf '%s' "$REGISTRY" | tr '[:upper:]' '[:lower:]')"
export BACKEND_IMAGE="$registry_lc/hospital_rms-backend:$TAG"
export FRONTEND_IMAGE="$registry_lc/hospital_rms-frontend:$TAG"

if [ "${SKIP_PULL:-}" = true ]; then
	# deploy.yml đã kéo image theo digest (đã xác minh chữ ký cosign khi bật) và gắn tag
	# SHA trên máy. Kéo lại theo tag sẽ chạy image registry đang trỏ tới lúc này — có thể
	# không phải image vừa xác minh — và thêm 1 lần phụ thuộc mạng tới registry.
	echo "── Dùng image đã kéo + xác minh ở bước trước ($TAG)"
	for img in "$BACKEND_IMAGE" "$FRONTEND_IMAGE"; do
		docker image inspect "$img" >/dev/null 2>&1 || {
			echo "::error::SKIP_PULL=true nhưng máy chưa có image $img"
			write_history FAILED-PULL "${prev_backend:-}"
			exit 1
		}
	done
else
	echo "── Kéo image $TAG"
	pulled=false
	for i in 1 2 3; do
		if compose pull backend frontend; then
			pulled=true
			break
		fi
		if [ "$i" -lt 3 ]; then
			echo "Thử lại ($i)..."
			sleep 15
		fi
	done
	if [ "$pulled" != true ]; then
		echo "::error::Không kéo được image $TAG từ $registry_lc sau 3 lần — kiểm tra mạng máy chủ ra registry"
		write_history FAILED-PULL "${prev_backend:-}"
		exit 1
	fi
fi
t_pulled=$SECONDS

# Version /health phải trả = GIT_SHA nhúng trong image backend. Thường bằng $TAG;
# khác khi backend không đổi ở commit này và CI chỉ gắn thêm tag cho image của
# commit trước (build-image.yml) — khi đó GIT_SHA là commit build gốc.
expect_version="$(docker image inspect "$BACKEND_IMAGE" \
	--format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^GIT_SHA=//p')"
expect_version="${expect_version:-$TAG}"
[ "$expect_version" = "$TAG" ] || echo "Backend không đổi ở $TAG — image build từ commit $expect_version"

if [ -n "$prev_backend" ] && [ "$prev_backend" != "$BACKEND_IMAGE" ]; then
	echo "── Hoàn tác migration bản đích không có (khi deploy bản cũ hơn)"
	if ! undo_for_target "$prev_backend" "$BACKEND_IMAGE"; then
		restore_undone
		write_history FAILED-MIGRATION "${prev_backend:-} — hoàn tác migration cho bản cũ hơn lỗi, bản đang chạy giữ nguyên$restore_note"
		exit 1
	fi
fi
# deploy.yml chạy riêng bước này bằng deploy.sh của commit workflow khi deploy tay một bản cũ
# chưa có bước hoàn tác (deploy.sh của bản đó chạy tiếp ngay sau)
if [ "${UNDO_MIGRATIONS_ONLY:-}" = true ]; then
	echo "UNDO_MIGRATIONS_ONLY: chỉ hoàn tác migration, không đổi container"
	exit 0
fi

echo "── Migration DB"
if ! status="$(migrate status)"; then
	printf '%s\n' "$status"
	restore_undone
	write_history FAILED-MIGRATION "${prev_backend:-}$restore_note"
	exit 1
fi
printf '%s\n' "$status"
ran_files=""
if printf '%s' "$status" | grep -q '^Chờ chạy:'; then
	ran_files="$(printf '%s\n' "$status" | sed -n '/^Chờ chạy:/,$p' | sed -n 's/^[[:space:]]\{1,\}\([^[:space:]]\{1,\}\.sql\)$/\1/p')"
	if [ -n "${MIGRATION_BACKUP_DIR:-}" ] && ! backup_db; then
		restore_undone
		write_history FAILED-BACKUP "${prev_backend:-}$restore_note"
		exit 1
	fi
	if ! migrate; then
		restore_undone
		write_history FAILED-MIGRATION "${prev_backend:-}$restore_note"
		exit 1
	fi
fi
unset DB_USER DB_PASSWORD
t_migrated=$SECONDS

# Từ đây mọi lỗi (compose up hỏng giữa chừng — có thể đã thay xong 1 service —
# hoặc smoke test hỏng) đều đi vào nhánh phục hồi bên dưới; không để set -e thoát
# ngang khi container đã bị đụng.
echo "── Khởi động bản mới"
if compose up -d --no-build backend frontend; then
	t_up=$SECONDS
	if err="$(wait_healthy "$expect_version")"; then
		pin_default_tags
		write_history OK "${prev_backend:-}"
		report_timing
		echo "Triển khai thành công $TAG"
		exit 0
	fi
else
	err="docker compose up bản mới lỗi (exit $?) — có thể đã thay 1 trong 2 service"
fi

echo "::error::$err"
compose logs --tail 100 backend || true
if [ -z "$prev_backend" ] || [ -z "$prev_frontend" ]; then
	write_history FAILED "không có bản cũ để quay lại — $err"
	exit 1
fi

# Chỉ ghi ROLLED-BACK khi bản cũ đã khởi động lại VÀ qua smoke test (đúng version
# của image cũ nếu đọc được). Không thì ROLLBACK-FAILED: hệ thống đang hỏng, cần người.
rollback_note=""
if [ -n "$ran_files" ]; then
	# Bằng image MỚI (có file hoàn tác). File không có bản hoàn tác giữ nguyên (chỉ thêm).
	echo "── Hoàn tác migration vừa chạy"
	# shellcheck disable=SC2086 # tên file migration không có khoảng trắng
	migrate down $ran_files || rollback_note=" — HOÀN TÁC MIGRATION LỖI, schema vẫn là của $TAG"
fi
echo "── Quay lại bản cũ: $prev_backend"
export BACKEND_IMAGE="$prev_backend" FRONTEND_IMAGE="$prev_frontend"
if [ "$undone_for_target" = true ]; then
	# Lúc nãy đã hoàn tác migration cho bản đích (cũ hơn) — bản đang quay về cần lại chúng
	echo "── Chạy lại migration đã hoàn tác"
	migrate || rollback_note=" — CHẠY LẠI MIGRATION ĐÃ HOÀN TÁC LỖI$rollback_note"
fi
prev_version="$(docker image inspect "$prev_backend" \
	--format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | sed -n 's/^GIT_SHA=//p' || true)"
if ! compose up -d --no-build backend frontend; then
	write_history ROLLBACK-FAILED "$prev_backend — docker compose up bản cũ lỗi; bản mới: $err$rollback_note"
	echo "::error::Bản $TAG hỏng và KHÔNG khởi động lại được bản cũ $prev_backend — hệ thống có thể đang ngừng, cần xử lý tay" >&2
	exit 1
fi
if ! rollback_err="$(wait_healthy "$prev_version")"; then
	compose logs --tail 50 backend || true
	write_history ROLLBACK-FAILED "$prev_backend — bản cũ cũng lỗi: $rollback_err$rollback_note"
	echo "::error::Bản $TAG hỏng, đã chạy lại bản cũ $prev_backend nhưng bản cũ cũng không khoẻ: $rollback_err — cần xử lý tay" >&2
	exit 1
fi
pin_default_tags
write_history ROLLED-BACK "$prev_backend$rollback_note"
echo "Bản $TAG hỏng, đã quay lại $prev_backend. Lỗi: $err" >&2
exit 1
