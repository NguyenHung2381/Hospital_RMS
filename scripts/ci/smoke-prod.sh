#!/usr/bin/env bash
# Chạy thử BẢN PRODUCTION thật trước khi image lên GHCR: image prod của backend +
# frontend, docker-compose.prod.yml, scripts/deploy.sh, PostgreSQL có SSL — giống
# server, chỉ khác là mọi thứ nằm trên 1 máy và dùng 1 lần.
#
#   BACKEND_SRC_IMAGE=... FRONTEND_SRC_IMAGE=... SHA=<40 hex> scripts/ci/smoke-prod.sh
#
# Image nguồn phải là target prod, build với --build-arg GIT_SHA=$SHA. Bắt các lỗi chỉ
# lộ ra lúc deploy / lúc chạy:
#   - image build được nhưng không khởi động (thiếu file vì .dockerignore, thiếu
#     thư viện hệ thống, sai biến môi trường production, sai quyền thư mục...);
#   - docker-compose.prod.yml hỏng (healthcheck, mem_limit quá thấp, volume, nginx
#     không resolve được upstream backend);
#   - migration không chạy được bằng image prod + role rms_migrate qua SSL;
#   - scripts/deploy.sh hỏng ở đường chính VÀ đường tự rollback (deploy 1 bản cố
#     tình hỏng, phải quay lại bản trước và vẫn phục vụ được; compose up lỗi giữa
#     chừng sau khi đã thay 1 service cũng phải quay lại; bản cũ cũng hỏng thì lịch
#     sử ghi ROLLBACK-FAILED chứ không phải ROLLED-BACK);
#   - nginx: trang SPA, file JS/CSS thật (không trả index.html thay cho JS thiếu →
#     trang trắng), link sâu, proxy /api, header bảo mật (CSP, nosniff, X-Frame-Options);
#   - trình duyệt thật: các trang công khai render được, không lỗi JS / CSP / thiếu chunk;
#     đăng nhập qua form thật bằng tài khoản thử (chỉ có trong DB smoke, mật khẩu sinh lúc
#     chạy) rồi màn Đề tài trong /admin phải hiện bản ghi chèn sẵn — bắt màn sau đăng
#     nhập render trắng / lỗi API mà trang công khai không lộ ra;
#   - API: route cần đăng nhập trả 401, không lộ X-Powered-By / Swagger, tiến trình
#     chạy bằng user node (không phải root).
#
# Cổng (đổi khi máy đã dùng cổng mặc định): PG_PORT=25432 REG_PORT=5055
# BACKEND_PORT=13001 FRONTEND_PORT=18081 CDP_PORT=19222. Cần: docker (+ compose), curl.
# Mọi cổng mặc định phải DƯỚI 32768: từ đó trở lên là dải cổng tạm (ephemeral) của Linux
# (Windows: từ 49152) — kết nối ra ngoài lúc pull image có thể đang giữ đúng cổng đó →
# "failed to bind host port ... address already in use" ngẫu nhiên trên runner.
set -euo pipefail

: "${BACKEND_SRC_IMAGE:?thiếu BACKEND_SRC_IMAGE}" "${FRONTEND_SRC_IMAGE:?thiếu FRONTEND_SRC_IMAGE}"
[[ "${SHA:-}" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA phải là commit SHA 40 ký tự" >&2; exit 2; }

PG_PORT="${PG_PORT:-25432}"
REG_PORT="${REG_PORT:-5055}"
BACKEND_PORT="${BACKEND_PORT:-13001}"
FRONTEND_PORT="${FRONTEND_PORT:-18081}"
PROJECT="rms_smoke"
PG="rms-smoke-pg"
REG_CT="rms-smoke-registry"
REGISTRY="localhost:$REG_PORT/rms-smoke"
BAD_SHA="deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
UPFAIL_SHA="badc0ffeebadc0ffeebadc0ffeebadc0ffeebadc"
BACKEND_URL="http://127.0.0.1:$BACKEND_PORT"
FRONTEND_URL="http://127.0.0.1:$FRONTEND_PORT"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
DEPLOY_DIR="$WORK/deploy"
REGISTRY_IMAGE="${REGISTRY_IMAGE:-registry:3.0.0@sha256:6c5666b861f3505b116bb9aa9b25175e71210414bd010d92035ff64018f9457e}"
PG_IMAGE="${PG_IMAGE:-postgres:18}"
CHROME="rms-smoke-chrome"
CHROME_IMAGE="${CHROME_IMAGE:-chromedp/headless-shell:159.0.8154.13@sha256:381353d3530ab9d579d2fe8b9c0f4519c995617f5a71daf6bb649e2d12005bd9}"
CDP_PORT="${CDP_PORT:-19222}"
# Trang công khai (không cần đăng nhập) + /admin (phải chuyển về trang đăng nhập, không lỗi)
BROWSER_PATHS=(/ /login /dang-ky-de-tai /de-xuat-de-tai /dang-ky-khoa-hoc /tra-cuu-ket-qua /thu-vien-de-tai /admin)

errors=()
step() { printf '\n── %s\n' "$*"; }
fail() { errors+=("$*"); echo "LỖI: $*" >&2; }
summary() { [ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf '%s\n' "$*" >>"$GITHUB_STEP_SUMMARY" || true; }
compose() { docker compose -p "$PROJECT" --project-directory "$DEPLOY_DIR" -f "$REPO_DIR/docker-compose.prod.yml" "$@"; }
# Trạng thái (cột 3) của dòng cuối logs/deploy-history.log do deploy.sh ghi
last_status() { tail -n 1 "$DEPLOY_DIR/logs/deploy-history.log" 2>/dev/null | cut -f 3; }
running_frontend() {
	local id
	id="$(compose ps -q frontend 2>/dev/null | head -n 1)"
	[ -n "$id" ] && docker inspect --format '{{.Config.Image}}' "$id" || true
}

cleanup() {
	local code=$?
	if [ "$code" -ne 0 ] || [ "${#errors[@]}" -gt 0 ]; then
		echo "── Log backend (100 dòng cuối)"
		compose logs --tail 100 backend 2>/dev/null || true
		echo "── Log frontend (30 dòng cuối)"
		compose logs --tail 30 frontend 2>/dev/null || true
	fi
	compose down -v --remove-orphans >/dev/null 2>&1 || true
	docker rm -f "$PG" "$REG_CT" "$CHROME" >/dev/null 2>&1 || true
	rm -rf "$WORK"
}
trap cleanup EXIT

rand() { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
SU_PW="$(rand)" MIG_PW="$(rand)" APP_PW="$(rand)"

step "Registry tạm + đẩy image (deploy.sh kéo image từ registry như trên server)"
docker rm -f "$PG" "$REG_CT" >/dev/null 2>&1 || true
docker run -d --name "$REG_CT" -p "127.0.0.1:$REG_PORT:5000" "$REGISTRY_IMAGE" >/dev/null
for i in $(seq 1 30); do curl -fsS "http://127.0.0.1:$REG_PORT/v2/" >/dev/null 2>&1 && break; sleep 1; done
docker tag "$BACKEND_SRC_IMAGE" "$REGISTRY/hospital_rms-backend:$SHA"
docker tag "$FRONTEND_SRC_IMAGE" "$REGISTRY/hospital_rms-frontend:$SHA"
# Bản cố tình hỏng: migrate vẫn chạy được (lệnh riêng), nhưng server thoát ngay khi khởi động.
# Kèm 1 migration thử CÓ bản hoàn tác: deploy.sh tự quay lại phải hoàn tác nó (bảng thử biến
# mất, schema_migrations không còn dòng) trước khi dựng lại bản cũ.
PROBE_MIGRATION=2999-12-31_smoke_hoan_tac.sql
{
	printf 'FROM %s\n' "$BACKEND_SRC_IMAGE"
	printf 'RUN echo "CREATE TABLE smoke_rollback_probe (id int);" > database/migrations/%s' "$PROBE_MIGRATION"
	printf ' && echo "DROP TABLE smoke_rollback_probe;" > database/rollback/%s\n' "$PROBE_MIGRATION"
	printf 'CMD ["node", "-e", "console.error(\\"smoke: ban hong co chu dich\\"); process.exit(1)"]\n'
} | docker build -q -t "$REGISTRY/hospital_rms-backend:$BAD_SHA" - >/dev/null
docker tag "$FRONTEND_SRC_IMAGE" "$REGISTRY/hospital_rms-frontend:$BAD_SHA"
# Bản làm compose up lỗi giữa chừng: backend tốt (được thay trước), frontend không chạy nổi
# tiến trình chính → docker compose up thoát khác 0 SAU khi backend đã bị thay
docker tag "$BACKEND_SRC_IMAGE" "$REGISTRY/hospital_rms-backend:$UPFAIL_SHA"
printf 'FROM %s\nENTRYPOINT ["/smoke-khong-ton-tai"]\n' "$FRONTEND_SRC_IMAGE" |
	docker build -q -t "$REGISTRY/hospital_rms-frontend:$UPFAIL_SHA" - >/dev/null
for tag in "$SHA" "$BAD_SHA" "$UPFAIL_SHA"; do
	for app in backend frontend; do docker push -q "$REGISTRY/hospital_rms-$app:$tag" >/dev/null; done
done

step "PostgreSQL có SSL (chứng chỉ tự ký, như DB_ENCRYPT=true trên production)"
# Cổng mở 0.0.0.0: container backend tới DB qua host.docker.internal (host-gateway) như trên server
docker run -d --name "$PG" -p "$PG_PORT:5432" -e POSTGRES_PASSWORD="$SU_PW" "$PG_IMAGE" bash -c '
	set -e
	mkdir -p /certs
	openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=rms-smoke \
		-keyout /certs/server.key -out /certs/server.crt 2>/dev/null
	chown postgres:postgres /certs/server.key /certs/server.crt
	chmod 600 /certs/server.key
	exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/certs/server.crt -c ssl_key_file=/certs/server.key
' >/dev/null
# Lúc khởi tạo, server tạm chỉ nghe socket — chờ tới khi nghe TCP
for i in $(seq 1 60); do
	docker exec -e PGPASSWORD="$SU_PW" "$PG" psql -h 127.0.0.1 -U postgres -tAc 'select 1' >/dev/null 2>&1 && break
	[ "$i" -lt 60 ] || { echo "PostgreSQL không khởi động" >&2; docker logs "$PG" | tail -20; exit 1; }
	sleep 1
done
docker exec -i -e PGPASSWORD="$SU_PW" "$PG" psql -h 127.0.0.1 -U postgres -d postgres -q -v ON_ERROR_STOP=1 \
	-v migrate_password="$MIG_PW" -v app_password="$APP_PW" -f - <"$REPO_DIR/infra/postgresql/01_tao_db_va_role.sql"

step "Thư mục deploy giống server (backend/.env.production, .env của compose)"
mkdir -p "$DEPLOY_DIR/backend"
cat >"$DEPLOY_DIR/backend/.env.production" <<EOF
NODE_ENV=production
DB_SERVER=host.docker.internal
DB_PORT=$PG_PORT
DB_DATABASE=rms_hospital
DB_USER=rms_app
DB_PASSWORD=$APP_PW
EOF
cat >"$DEPLOY_DIR/.env" <<EOF
BACKEND_BIND=127.0.0.1:$BACKEND_PORT
FRONTEND_BIND=127.0.0.1:$FRONTEND_PORT
WEB_CONCURRENCY=2
EOF

step "Tạo mạng compose, chờ container trong mạng đó tới được DB qua host.docker.internal"
# Như server: DB nằm ngoài compose, backend tới qua host-gateway. Thử trên CHÍNH mạng
# compose (Docker Desktop có lúc chưa thông ngay ở mạng mới tạo)
BACKEND_IMAGE=x FRONTEND_IMAGE=x compose create --quiet-pull redis >/dev/null 2>&1
NET="${PROJECT}_default"
probe='require("net").connect(+process.argv[1], "host.docker.internal").on("connect", () => process.exit(0)).on("error", () => process.exit(1))'
for i in $(seq 1 30); do
	docker run --rm --network "$NET" --add-host host.docker.internal:host-gateway --entrypoint node \
		"$BACKEND_SRC_IMAGE" -e "$probe" "$PG_PORT" && break
	[ "$i" -lt 30 ] || { echo "Container không tới được host.docker.internal:$PG_PORT" >&2; exit 1; }
	sleep 2
done

step "Dựng schema bằng image prod (migrate init, role rms_migrate, SSL)"
docker run --rm --network "$NET" --add-host host.docker.internal:host-gateway \
	-e DB_SERVER=host.docker.internal -e DB_PORT="$PG_PORT" -e DB_USER=rms_migrate -e DB_PASSWORD="$MIG_PW" \
	-e DB_ENCRYPT=true "$REGISTRY/hospital_rms-backend:$SHA" node scripts/migrate.js init

export DEPLOY_DIR BACKEND_URL FRONTEND_URL COMPOSE_PROJECT="$PROJECT" SOAK_SECONDS="${SOAK_SECONDS:-20}" \
	MIGRATION_DB_USER=rms_migrate MIGRATION_DB_PASSWORD="$MIG_PW" MIGRATION_DB_PORT="$PG_PORT"
unset MIGRATION_BACKUP_DIR

step "scripts/deploy.sh $SHA (đường chính)"
if ! "$REPO_DIR/scripts/deploy.sh" "$SHA" "$REGISTRY"; then
	echo "::error::scripts/deploy.sh hỏng với bản production của commit này — xem log ở trên"
	exit 1
fi
summary "- ✅ deploy.sh: kéo image, migration, khởi động, smoke test (/health đúng version, /health/db, trang chủ, không restart)"

# ---------- kiểm tra thêm ----------
hdr() { curl -sS -o /dev/null -D - --max-time 10 "$1" | tr -d '\r'; }
has_header() { grep -qi "^$2:" <<<"$1"; }
status() { curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "$1"; }

step "Backend"
h="$(hdr "$BACKEND_URL/health")"
has_header "$h" 'x-powered-by' && fail "backend lộ header X-Powered-By"
has_header "$h" 'x-content-type-options' || fail "backend thiếu X-Content-Type-Options"
code="$(status "$BACKEND_URL/api/v1/activity-logs/")"
[ "$code" = 401 ] || fail "route cần đăng nhập /api/v1/activity-logs/ trả $code, cần 401"
code="$(status "$BACKEND_URL/api-docs/")"
[ "$code" != 200 ] || fail "Swagger /api-docs mở ở production"
bid="$(compose ps -q backend)"
user="$(docker exec "$bid" stat -c %U /proc/1 2>/dev/null || echo '?')"
[ "$user" = node ] || fail "tiến trình backend chạy bằng user '$user', cần 'node'"
if errs="$(compose logs --no-log-prefix backend 2>/dev/null | grep -E '"level":(50|60)|Unhandled|uncaught' | head -5)" && [ -n "$errs" ]; then
	echo "::warning::Backend ghi log lỗi lúc khởi động:"
	printf '%s\n' "$errs"
fi

step "Frontend (nginx)"
h="$(hdr "$FRONTEND_URL/")"
has_header "$h" 'content-security-policy' || fail "trang chủ thiếu Content-Security-Policy"
has_header "$h" 'x-frame-options' || fail "trang chủ thiếu X-Frame-Options"
has_header "$h" 'x-content-type-options' || fail "trang chủ thiếu X-Content-Type-Options"
grep -qi '^server: nginx/[0-9]' <<<"$h" && fail "nginx lộ phiên bản (server_tokens off)"
index="$(curl -fsS --max-time 10 "$FRONTEND_URL/")"
mapfile -t assets < <(grep -oE '(src|href)="/assets/[^"]+\.(js|css)"' <<<"$index" | sed -E 's/^(src|href)="//; s/"$//' | sort -u)
[ "${#assets[@]}" -gt 0 ] || fail "index.html không tham chiếu file /assets/*.js|css nào"
for a in "${assets[@]}"; do
	ct="$(curl -fsS -o /dev/null -w '%{content_type}' --max-time 10 "$FRONTEND_URL$a" || echo LỖI)"
	case "$a:$ct" in
		*.js:*javascript* | *.css:text/css*) ;;
		*) fail "$a trả content-type '$ct'" ;;
	esac
done
code="$(status "$FRONTEND_URL/assets/khong-ton-tai-$RANDOM.js")"
[ "$code" = 404 ] || fail "file JS không tồn tại trả $code, cần 404 (trả index.html thay JS → trang trắng)"
deep="$(curl -fsS --max-time 10 "$FRONTEND_URL/admin/smoke/link-sau")" || deep=""
grep -q '<div id="root"' <<<"$deep" || fail "link sâu /admin/... không trả trang SPA (thiếu try_files /index.html)"
code="$(status "$FRONTEND_URL/api/v1/activity-logs/")"
[ "$code" = 401 ] || fail "nginx proxy /api tới backend trả $code, cần 401"
for a in "${assets[@]}"; do
	[ "$(status "$FRONTEND_URL$a.map")" != 200 ] || fail "lộ source map $a.map"
done

step "Tài khoản thử cho luồng sau đăng nhập (chỉ trong DB smoke, mật khẩu sinh lúc chạy)"
# Vai trò hệ thống bằng init-system.js — đúng đường setup-server.sh dựng server mới. Nó
# tạo kèm tài khoản superadmin + in mật khẩu tạm: DB dùng 1 lần, vẫn bỏ dòng đó khỏi log.
# Tài khoản thử dùng vai trò Giám đốc: vào được /admin, xem mọi đề tài, KHÔNG có quyền
# critical → không thuộc diện bắt 2FA; mật khẩu tự đặt (không phải mật khẩu tạm) → không
# bị bắt đổi. Đăng nhập không có captcha/OTP; lá chắn chống dò chỉ bật khi có dấu hiệu dò
# (sai nhiều lần) và form tự giải → không cần tắt / nới gì, production giữ nguyên.
SMOKE_LOGIN_USER="smoke_giamdoc"
SMOKE_LOGIN_PASSWORD="$(rand)"
r="$(rand)"
SMOKE_TOPIC_TITLE="Đề tài smoke ${r::10}"
seeded=false
if ! docker run --rm --network "$NET" --add-host host.docker.internal:host-gateway \
	-e DB_SERVER=host.docker.internal -e DB_PORT="$PG_PORT" -e DB_USER=rms_migrate -e DB_PASSWORD="$MIG_PW" \
	-e DB_ENCRYPT=true "$REGISTRY/hospital_rms-backend:$SHA" node scripts/init-system.js --no-admin-account 2>&1 |
	sed '/Mật khẩu tạm/d'; then
	fail "scripts/init-system.js (tạo vai trò hệ thống cho server mới) lỗi"
# Băm bằng bcrypt của chính image backend; mật khẩu qua biến môi trường, không qua argv
elif ! pw_hash="$(PW="$SMOKE_LOGIN_PASSWORD" docker run --rm -e PW --entrypoint node "$BACKEND_SRC_IMAGE" \
	-e 'require("bcrypt").hash(process.env.PW, 10).then((h) => console.log(h))')" || [ -z "$pw_hash" ]; then
	fail "không băm được mật khẩu tài khoản thử bằng bcrypt của image backend"
elif ! docker exec -i -e PGPASSWORD="$SU_PW" "$PG" psql -h 127.0.0.1 -U postgres -d rms_hospital -q -v ON_ERROR_STOP=1 \
	-v login="$SMOKE_LOGIN_USER" -v pw_hash="$pw_hash" -v topic_title="$SMOKE_TOPIC_TITLE" -f - <<'SQL'; then
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM roles WHERE code = 'director') THEN
		RAISE EXCEPTION 'thiếu vai trò director — init-system.js không tạo vai trò hệ thống?';
	END IF;
END $$;
BEGIN;
INSERT INTO users (id, username, password, full_name, role_id, password_changed_at)
SELECT 'NVSMOKE01', :'login', :'pw_hash', 'Tài khoản smoke', id, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') FROM roles WHERE code = 'director';
INSERT INTO round_types (id, name) VALUES ('RT99', 'Smoke') ON CONFLICT (id) DO NOTHING;
INSERT INTO research_rounds (id, name, year, round_number, start_date, end_date, status, public_token, created_by, round_type_id)
VALUES ('DOT99001', 'Đợt smoke', extract(year FROM CURRENT_DATE)::int, 1, CURRENT_DATE, CURRENT_DATE + 30, 'open',
	md5(random()::text), 'NVSMOKE01', 'RT99');
INSERT INTO topics (id, title, round_id, status, created_by)
VALUES ('DTSMOKE0001', :'topic_title', 'DOT99001', 'approved', 'NVSMOKE01');
COMMIT;
SQL
	fail "không chèn được tài khoản thử / đề tài mẫu vào DB smoke"
else
	seeded=true
fi

step "Trình duyệt thật (Chrome headless): trang trắng, lỗi JS, CSP chặn, thiếu chunk, màn sau đăng nhập"
# Chrome + script dùng mạng host để tới 127.0.0.1:$FRONTEND_PORT; script chạy bằng
# node của image backend (đọc từ stdin — không cần bind mount, không cài gói npm).
# Luồng đăng nhập chỉ chạy khi đã chèn được dữ liệu (lỗi chèn đã ghi ở trên)
login_env=()
if [ "$seeded" = true ]; then
	export SMOKE_LOGIN_USER SMOKE_LOGIN_PASSWORD SMOKE_LOGIN_EXPECT="$SMOKE_TOPIC_TITLE" SMOKE_LOGIN_PATH=/admin/topics
	login_env=(-e SMOKE_LOGIN_USER -e SMOKE_LOGIN_PASSWORD -e SMOKE_LOGIN_EXPECT -e SMOKE_LOGIN_PATH)
fi
docker rm -f "$CHROME" >/dev/null 2>&1 || true
docker run -d --name "$CHROME" --network host --shm-size 256m "$CHROME_IMAGE" \
	--remote-debugging-address=127.0.0.1 --remote-debugging-port="$CDP_PORT" >/dev/null
if ! docker run --rm -i --network host "${login_env[@]}" --entrypoint node "$BACKEND_SRC_IMAGE" --input-type=module - \
	"http://127.0.0.1:$CDP_PORT" "$FRONTEND_URL" "${BROWSER_PATHS[@]}" <"$REPO_DIR/scripts/ci/browser-smoke.mjs"; then
	fail "trình duyệt gặp lỗi khi mở trang / đăng nhập (chi tiết ở trên)"
elif [ "$seeded" = true ]; then
	summary "- ✅ Đăng nhập qua form thật (tài khoản thử chỉ có trong DB smoke), màn Đề tài hiện bản ghi chèn sẵn"
fi
docker rm -f "$CHROME" >/dev/null 2>&1 || true

step "Tự rollback: deploy bản cố tình hỏng $BAD_SHA"
# Lỗi ở bước này là CHỦ ĐÍCH → đổi ::error:: của deploy.sh thành chữ thường để GitHub không gắn cờ đỏ
set +e
bad_log="$(mktemp)"
SMOKE_TIMEOUT=45 "$REPO_DIR/scripts/deploy.sh" "$BAD_SHA" "$REGISTRY" 2>&1 | sed 's/::error::/(lỗi mong đợi) /' | tee "$bad_log"
bad_exit="${PIPESTATUS[0]}"
set -e
if [ "$bad_exit" -eq 0 ]; then
	fail "deploy.sh báo thành công với bản hỏng — smoke test của deploy không bắt được lỗi"
else
	version="$(curl -fsS --max-time 5 "$BACKEND_URL/health" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' || true)"
	if [ "$version" = "$SHA" ]; then
		summary "- ✅ Tự rollback: bản hỏng bị phát hiện, đã quay lại \`${SHA::7}\` và vẫn phục vụ"
	else
		fail "sau khi deploy bản hỏng, /health trả version '$version' — rollback không về được $SHA"
	fi
	tail -n 2 "$DEPLOY_DIR/logs/deploy-history.log" || true
fi
[ "$(last_status)" = ROLLED-BACK ] || fail "deploy bản hỏng: lịch sử ghi '$(last_status)', cần ROLLED-BACK"
grep -q "  $PROBE_MIGRATION" "$bad_log" ||
	fail "deploy bản hỏng không chạy migration thử $PROBE_MIGRATION — bài thử hoàn tác vô nghĩa"
probe="$(docker exec -e PGPASSWORD="$SU_PW" "$PG" psql -h 127.0.0.1 -U postgres -d rms_hospital -tAc \
	"SELECT to_regclass('public.smoke_rollback_probe') IS NULL, (SELECT count(*) FROM schema_migrations WHERE filename = '$PROBE_MIGRATION')")"
if [ "$probe" = "t|0" ]; then
	summary "- ✅ Tự rollback hoàn tác migration có bản hoàn tác (bảng thử bị xoá, schema_migrations sạch)"
else
	fail "tự rollback không hoàn tác migration thử $PROBE_MIGRATION (bảng đã xoá? | số dòng = '$probe', cần t|0)"
fi
rm -f "$bad_log"

step "Tự rollback khi docker compose up lỗi giữa chừng ($UPFAIL_SHA: backend thay được, frontend không khởi động)"
set +e
SMOKE_TIMEOUT=45 "$REPO_DIR/scripts/deploy.sh" "$UPFAIL_SHA" "$REGISTRY" 2>&1 | sed 's/::error::/(lỗi mong đợi) /'
upfail_exit="${PIPESTATUS[0]}"
set -e
if [ "$upfail_exit" -eq 0 ]; then
	fail "deploy.sh báo thành công khi frontend không khởi động được"
elif [ "$(last_status)" != ROLLED-BACK ]; then
	fail "compose up lỗi: lịch sử ghi '$(last_status)', cần ROLLED-BACK (set -e thoát trước nhánh phục hồi?)"
elif [ "$(running_frontend)" != "$REGISTRY/hospital_rms-frontend:$SHA" ] || ! curl -fsS --max-time 5 -o /dev/null "$FRONTEND_URL/"; then
	fail "compose up lỗi: frontend không về lại bản $SHA (đang chạy '$(running_frontend)')"
else
	summary "- ✅ Tự rollback khi \`docker compose up\` lỗi giữa chừng (1 service đã bị thay)"
fi

step "Bản cũ cũng không khoẻ → ROLLBACK-FAILED, không ghi ROLLED-BACK"
# Trỏ smoke test vào cổng chết: bản mới lẫn bản cũ đều "hỏng" trong mắt deploy.sh
set +e
BACKEND_URL="http://127.0.0.1:9" SMOKE_TIMEOUT=10 "$REPO_DIR/scripts/deploy.sh" "$SHA" "$REGISTRY" 2>&1 |
	sed 's/::error::/(lỗi mong đợi) /'
rbfail_exit="${PIPESTATUS[0]}"
set -e
if [ "$rbfail_exit" -eq 0 ]; then
	fail "deploy.sh báo thành công khi smoke test không tới được backend"
elif [ "$(last_status)" != ROLLBACK-FAILED ]; then
	fail "bản cũ không khoẻ: lịch sử ghi '$(last_status)', cần ROLLBACK-FAILED"
else
	summary "- ✅ Bản cũ cũng hỏng → ghi ROLLBACK-FAILED"
fi

if [ "${#errors[@]}" -gt 0 ]; then
	summary "- ❌ ${#errors[@]} lỗi:" "$(printf '  - %s\n' "${errors[@]}")"
	for e in "${errors[@]}"; do echo "::error::$e"; done
	exit 1
fi
summary "- ✅ Header bảo mật, file tĩnh, link sâu, proxy /api, 401, user node, không Swagger"
echo "OK — bản production chạy được, deploy + rollback đúng"
