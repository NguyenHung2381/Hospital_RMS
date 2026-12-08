# CI/CD — Hospital RMS

```
git push ──► hook pre-push (máy dev, npm run verify): lint · Prettier · kiểu · kiến trúc · test backend · bí mật · gitleaks
             · phiên bản · vệ sinh · migration · actionlint/zizmor/shellcheck/hadolint — chỉ phần sắp push, hỏng thì chặn push
push / PR ──► CI (ci.yml, chỉ điều phối) ─┬─ Phụ thuộc   chỉ bản chính thức · nguồn gói · npm audit · chữ ký gói
                                          ├─ Bí mật      file nhạy cảm · chuỗi bí mật · gitleaks
                                          ├─ SAST        Semgrep
                                          ├─ CodeQL      luồng dữ liệu xuyên file JS/TS + Actions → tab Security
                                          ├─ Hạ tầng     actionlint · zizmor · hadolint · shellcheck · compose
                                          ├─ Tuân thủ    giấy phép · migration · vệ sinh repo · vết duyệt (push main)
                                          ├─ Backend     lint/kiểu · kiến trúc · test theo nhóm · coverage · PostgreSQL · nâng cấp DB từ bản trước
                                          ├─ Frontend    lint/kiểu · build                                                (PR: chỉ khi đổi frontend/)
                                          ├─ Chạy thử    image prod + Trivy + compose prod + deploy.sh + tự rollback + Chrome  (PR: khi đổi thứ vào image)
                                          └─ Image prod  (chỉ lịch tuần) Trivy quét lại image production đang chạy
                                                 ▼
                                          CI · kết quả  (check bắt buộc duy nhất)
   (main, xanh) ──► Image: app đổi → build + Trivy (lỗ hổng + bí mật) + SBOM/provenance; app không đổi → gắn tag SHA mới
                        cho image cũ → GHCR ──► ký cosign (khoá riêng, environment image-signing)
                ──► Deploy staging (nếu bật) ──► Deploy production (tự động chỉ khi staging xanh + duyệt; còn lại chạy tay)
Deploy (deploy.yml):
   cổng: SHA nằm trên main + có lần CI push-main xanh + lý do (chạy tay) + đã xanh ở staging (production, khi bật staging)  (GitHub-hosted)
   ──► runner tại server [hook trước job: chỉ nhận ci.yml/deploy.yml trên main]: xác minh chữ ký cosign → kéo đúng digest → scripts/deploy.sh:
       kiểm tra máy chủ (Docker, ổ đĩa, file env, compose) → backup DB + migration → up --no-build → smoke test + theo dõi → hỏng thì tự rollback
   ──► bản ghi kiểm toán JSON (artifact 90 ngày + logs/deploy-audit.jsonl trên máy chủ) + logs/deploy-history.log
   ──► production xanh: bản phát hành prod-YYYY.MM.DD.N (GitHub Release: commit theo loại, migration mới, lý do, người deploy)
PR ──► Tiêu đề PR (check-pr-title.yml, riêng): Conventional Commits
Mỗi 30 phút ──► Theo dõi hàng chờ deploy (monitor-deploy-queue.yml): job runner máy chủ xếp hàng quá lâu → issue runner-offline
```

| File | Vai trò |
|---|---|
| `.github/workflows/ci.yml` | Điều phối: trigger, xác định phần đổi, gọi các workflow con, gom kết quả, build image, gọi deploy, báo lỗi. Không chứa logic kiểm tra |
| `.github/workflows/check-dependencies.yml` | Chỉ bản chính thức (`scripts/ci/check-stable-versions.mjs`), `npm audit` (prod chặn high, dev chặn critical), `npm audit signatures` — mỗi thư mục 1 check |
| `.github/workflows/check-secrets.yml` | Không commit `.env`/khoá/bản dump, chuỗi bí mật (`scripts/ci/check-secret-files.mjs`, chung với hook pre-push), gitleaks |
| `.github/workflows/check-sast.yml` | Semgrep |
| `.github/workflows/check-codeql.yml` | CodeQL (bộ `security-extended`, cấu hình `.github/codeql/codeql-config.yml`) cho JS/TS + workflow Actions → tab Security → Code scanning + Summary. Mặc định chỉ cảnh báo; biến repo `CODEQL_BLOCKING=true` → alert high/critical **đang mở** làm CI đỏ |
| `.github/workflows/check-infra.yml` | actionlint, zizmor (bảo mật workflow), hadolint (`.hadolint.yaml`), shellcheck, `docker compose config` |
| `.github/workflows/check-governance.yml` | Giấy phép thư viện (`scripts/ci/check-licenses.mjs`), quy tắc migration (`scripts/ci/check-migrations.mjs`), vệ sinh repo (`scripts/ci/check-hygiene.mjs`), vết duyệt thay đổi vào main. Báo cáo giấy phép + vết duyệt lưu artifact (repo public: tối đa 90 ngày) |
| `.github/workflows/check-backend.yml` | Lint · Prettier · tsc / kiến trúc + phân quyền route / test theo nhóm / coverage / PostgreSQL thật / nâng cấp DB từ schema bản trước + chạy lại migration mới lần 2 |
| `.github/workflows/check-image.yml` | Build image prod 2 app (đọc cache main, không ghi) → Trivy (`scripts/ci/scan-image.sh`, cùng tiêu chí chặn với main) → `scripts/ci/smoke-prod.sh`: registry tạm, PostgreSQL có SSL, `docker-compose.prod.yml`, `scripts/deploy.sh` đường chính + tự rollback, kiểm tra HTTP/header/quyền, Chrome headless (`scripts/ci/browser-smoke.mjs`). Chạy được trên máy dev có Docker |
| `.github/workflows/scan-production.yml` | Lịch tuần (ci.yml gọi) hoặc chạy tay: Trivy quét lại image của bản phát hành `prod-*` mới nhất (= bản production) — lỗ hổng công bố sau lần build cuối, hoặc lâu không push nên image không được build lại. Hỏng → CI lịch tuần đỏ → issue `ci-hong` |
| `scripts/ci/scan-image.sh` | Quét 1 image bằng Trivy (lỗ hổng + bí mật), ghi báo cáo JSON, chặn CRITICAL có bản vá + bí mật HIGH+. Dùng chung cho `build-image.yml`, `check-image.yml`, `scan-production.yml` |
| `.github/workflows/check-frontend.yml` | Lint + tsc / build production (chặn source map) |
| `.github/workflows/build-image.yml` | Chỉ build app có thay đổi (so với commit trước của lần push); app không đổi thì gắn tag SHA mới cho image cũ trên registry (vài giây). Vẫn build lại khi đổi workflow này, commit trước không có image hoặc image đó không có chữ ký pipeline `git_sha=<commit trước>`, push đè lịch sử, hoặc image gốc quá 7 ngày (lấy bản vá base image). Gắn tag và ký đều theo digest (không theo tag); chữ ký kèm annotation `git_sha` + `workflow`. Chỉ ci.yml gọi được, không chạy tay |
| `.github/workflows/deploy.yml` | Deploy 1 SHA lên 1 môi trường. Chạy tay = deploy production / **rollback**, bắt buộc ghi lý do. Cổng (SHA trên main + CI xanh + thăng cấp staging → production), xác minh chữ ký image, bản ghi kiểm toán, bản phát hành production |
| `.github/workflows/check-pr-title.yml` | Tiêu đề PR theo Conventional Commits (`fix(seminars): …`). Workflow riêng vì phải chạy lại khi sửa tiêu đề |
| `.github/workflows/ci-notify.yml` | Chạy sau khi lần chạy CI (push main / lịch tuần) kết thúc hẳn (`workflow_run`): hỏng → issue `ci-hong` kèm lỗi trích từ annotation/log; cả lần chạy xanh (gồm deploy, kể cả chạy lại job hỏng) → đóng issue. Chỉ đọc API, không checkout, bỏ qua PR / fork |
| `.github/workflows/monitor-deploy-queue.yml` | Mỗi 30 phút: job chạy trên runner máy chủ (`self-hosted`) nằm *Queued* quá `DEPLOY_QUEUE_MAX_MINUTES` phút (biến repo, mặc định 30) → 1 issue `runner-offline`; hết kẹt → tự đóng. Chỉ đọc API, không cần secret |
| `infra/runner/job-started.sh` | Hook chạy trước mỗi job trên runner máy chủ: chỉ cho `ci.yml` / `deploy.yml` trên `main` chạy (chặn workflow lạ từ nhánh khác chạy lệnh trên production). Cài ở máy chủ, không phải trong repo |
| `.github/license-policy.json` | Giấy phép cấm / cần xem xét, ngoại lệ **có hạn** kèm lý do (hết hạn → CI đỏ) |
| `.github/prerelease-allowlist.json` | Gói **gián tiếp** là bản tiền phát hành tạm chấp nhận, kèm lý do. Phụ thuộc trực tiếp không bao giờ được vào đây |
| `scripts/deploy.sh` | Logic deploy/backup/smoke test/rollback (bash). GitHub sự cố vẫn chạy tay được trên server |
| `backend/scripts/migrate.js` | Chạy migration mới theo thứ tự, ghi bảng `schema_migrations` (xem `backend/README.md`, mục Cơ sở dữ liệu) |
| `.github/ci-tools/Dockerfile` | Image công cụ (semgrep, gitleaks, trivy, actionlint, zizmor, hadolint, shellcheck) ghim `tag@sha256`, workflow + `verify.mjs` đọc theo tên stage. Không build — để Dependabot nâng hằng tuần |
| `scripts/ci/verify.mjs`, `.githooks/pre-push` | Kiểm tra tại máy trước khi push (mục *Kiểm tra trước khi push* bên dưới) |
| `.github/dependabot.yml`, `.github/CODEOWNERS`, `.gitleaksignore` | Cập nhật thư viện + image công cụ CI, người review, báo nhầm của gitleaks |

## Cài đặt 1 lần

1. **Branch protection cho `main`** (Settings → Branches, hoặc lệnh dưới). Repo đang **public** nên dùng miễn phí; nếu chuyển sang private thì cần gói GitHub Pro/Team trở lên.
   ```bash
   gh api -X PUT repos/NguyenHung2381/Hospital_RMS/branches/main/protection --input - <<'EOF'
   {"required_status_checks":{"strict":true,"contexts":["CI · kết quả"]},
    "enforce_admins":false,"required_pull_request_reviews":{"required_approving_review_count":1,"require_code_owner_reviews":true,"dismiss_stale_reviews":true},
    "required_conversation_resolution":true,"restrictions":null,"allow_force_pushes":false,"allow_deletions":false}
   EOF
   ```
   Merge PR kiểu *squash* thì thêm `"Tiêu đề PR"` vào `contexts` (tiêu đề PR thành commit trên main → bản phát hành nhóm đúng loại).
   `enforce_admins:false` để admin còn sửa gấp được khi chỉ có 1 người review. Mọi lần vượt (push thẳng, tự merge) đều bị job **Duyệt trước khi vào main** ghi lại (Summary + artifact `review-audit-<sha>`). Khi nhóm có ≥ 2 người: đặt `enforce_admins:true` và biến repo `REQUIRE_REVIEWED_CHANGES=true` → commit vào main không có PR được người **khác** tác giả duyệt thì CI đỏ, không build image, không deploy được.
2. **Runner trên server** (Settings → Actions → Runners → New self-hosted runner, **Linux**). Lúc cài, thêm nhãn `rms-production` (staging: `rms-staging`) và chạy dưới dạng service (`svc.sh install`) bằng user thuộc nhóm `docker`. Server tự kết nối ra GitHub, không cần mở cổng vào. Từng bước: `infra/cai-dat-may-ao-ubuntu.md` mục 15.
   Settings → Actions → General → *Approval for running fork pull request workflows from contributors*: chọn **Require approval for all external contributors** (repo public không tắt hẳn được workflow từ fork; tuỳ chọn "không chạy workflow từ fork" chỉ có ở repo private). Repo public + runner tự host là trường hợp GitHub khuyến cáo tránh, nên lớp chặn thật sự để PR không chạy trên runner máy chủ là hook bên dưới — **chưa cài hook thì đừng để runner chạy**.
   **Bắt buộc cài hook trước job** (`infra/runner/job-started.sh`, cách cài ở đầu file và `infra/cai-dat-may-ao-ubuntu.md` mục 15.1): nhãn `rms-production` chỉ là quy ước — ai có quyền ghi repo cũng đẩy được 1 nhánh có workflow `runs-on: [self-hosted, rms-production]` và chạy lệnh tuỳ ý trên máy chủ, không qua review / environment / cổng deploy (OWASP CICD-SEC-4). Hook nằm trên máy chủ, từ chối mọi job không phải `ci.yml`/`deploy.yml` trên `main` (sự kiện push / workflow_dispatch) và ghi `auth.warning` vào syslog (`journalctl -t rms-runner-hook`). Tài khoản tổ chức có *runner group* giới hạn workflow thì dùng thêm.
3. **Environments** (Settings → Environments) `production` (và `staging` nếu dùng):
   - *Deployment branches*: chỉ `main`.
   - *Required reviewers* (chỉ `production`): **hiện đang tắt** (từ 2026-12-03) — với `AUTO_DEPLOY_PRODUCTION=true`, mỗi commit vào main có CI xanh **tự deploy production**, không chờ ai bấm duyệt. Bước duyệt nằm ở PR (review + check *Duyệt trước khi vào main*); cổng deploy, chữ ký image và tự rollback vẫn giữ. Muốn duyệt từng lần deploy thì bật lại, thêm người duyệt (làm một mình thì **không** tick *Prevent self-review*): job Deploy production dừng ở *Waiting* chờ **Review deployments → Approve and deploy** (repo private cần gói Enterprise cho tính năng này). Muốn deploy hoàn toàn bằng tay thì bỏ biến `AUTO_DEPLOY_PRODUCTION`.
     Bật `ENABLE_STAGING` thì tự deploy production còn đòi **staging đã deploy xanh trong cùng lần chạy CI** (staging đỏ → job Deploy production bị skip, production chỉ deploy bằng tay); chưa bật staging thì Deploy production chạy ngay sau job Image.
   - Biến (*Variables*): `DEPLOY_DIR` (thư mục source trên server, chứa `backend/.env*` và `.env`), `APP_URL`, `MIGRATION_BACKUP_DIR` (thư mục trên server để `pg_dump` trước migration; user runner phải ghi được, máy cần `pg_dump` — cài cùng PostgreSQL).
     Staging cùng máy thì thêm `COMPOSE_PROJECT=hospital_rms_staging`, `BACKEND_URL`/`FRONTEND_URL` với cổng khác, và đặt `BACKEND_BIND`/`FRONTEND_BIND` + `DB_DATABASE` riêng trong `.env`/`backend/.env.production` của thư mục staging.
   - Secret (*Secrets*): `MIGRATION_DB_USER` (`rms_migrate`), `MIGRATION_DB_PASSWORD`. Role chủ DB, chỉ dùng cho bước backup + migration. Không đặt thì `deploy.sh` dùng `rms_migrate` với mật khẩu lấy từ `~/.pgpass` của user chạy runner (dòng `127.0.0.1:5432:*:rms_migrate:<mật khẩu>`); không tìm được mật khẩu thì dừng trước khi backup — migration không bao giờ chạy bằng `rms_app` (thiếu quyền CREATE trên schema public). App vẫn chạy bằng role quyền hẹp `rms_app` trong `.env.production`. Backup kết nối `127.0.0.1:5432/rms_hospital`; khác thì đặt `MIGRATION_DB_HOST` / `MIGRATION_DB_PORT` / `MIGRATION_DB_NAME`.
4. Staging: đặt biến repo `ENABLE_STAGING=true` khi đã có runner `rms-staging`.
5. **Database lần đầu**: dựng schema (`migrate init`) hoặc khôi phục từ bản backup PostgreSQL của máy cũ — `infra/cai-dat-may-ao-ubuntu.md` mục 12.2. Từ đó mỗi lần deploy chỉ chạy file mới trong `backend/database/migrations/`.
6. **Ký image (cosign)** — làm 1 lần, trên máy quản trị (cần Docker):
   ```bash
   docker run --rm -it -v "$PWD:/k" -w /k ghcr.io/sigstore/cosign/cosign:v2.6.5 generate-key-pair
   ```
   (hỏi mật khẩu khoá; ra `cosign.key` + `cosign.pub`).
   - Settings → Environments → **New environment** `image-signing`: *Deployment branches* = chỉ `main`. Secret: `COSIGN_PRIVATE_KEY` (nội dung `cosign.key`), `COSIGN_PASSWORD`.
   - Settings → Secrets and variables → Actions → **Variables** (mức repo): `COSIGN_PUBLIC_KEY` = nội dung `cosign.pub`.
   - Cất `cosign.key` + mật khẩu ở kho bí mật của bệnh viện (két / password manager), **xoá** bản trên máy. Không commit.
   - **Production bắt buộc ký**: chưa đặt `COSIGN_PUBLIC_KEY` thì deploy production dừng ở bước *Xác minh image*, trước khi đổi container (staging chỉ cảnh báo). Đã đặt `COSIGN_PUBLIC_KEY` mà job *Ký image* không đọc được `COSIGN_PRIVATE_KEY` (sai environment, quên secret) thì job ký đỏ ngay trên CI, không đợi tới lúc deploy.
   - **Chữ ký gắn với commit, không với tag.** Job *Ký image* chỉ ký digest mà job build / gắn tag của **chính lần chạy đó** xuất ra (không tra lại tag `:<sha>` trên GHCR — tag đổi được), kèm annotation `git_sha=<commit>` và `workflow=<ci.yml@refs/heads/main>`. Deploy xác minh với `-a git_sha=<SHA sẽ deploy>`, nên image có chữ ký của commit khác, hay image ai đó đẩy đè lên tag, đều bị từ chối. App không đổi chỉ được gắn lại tag image của commit trước khi digest đó có chữ ký `git_sha=<commit trước>`; không có thì build lại.
   - Từ lúc đặt `COSIGN_PUBLIC_KEY`, deploy **từ chối** image chưa ký, hoặc đã ký nhưng thiếu annotation `git_sha` khớp commit.
   - **Chuyển tiếp — image ký trước khi có annotation `git_sha`** (mọi image build trước commit đưa annotation vào): deploy sẽ từ chối các image này.
     - Đi tiếp bình thường: commit đầu tiên lên main sau thay đổi này sửa `build-image.yml` nên **build lại cả 2 app** và ký kèm annotation; deploy commit đó và các commit sau như thường.
     - Cần deploy / rollback về một commit cũ hơn: chạy lại **toàn bộ** lần CI push main của commit đó (Actions → CI → lần chạy của commit → *Re-run all jobs*). Job *Phần nào cần build* thấy image commit trước không có chữ ký `git_sha` nên **build lại từ mã nguồn của commit đó** (quét Trivy lại — có thể đỏ nếu base image có lỗ hổng CRITICAL mới), rồi ký kèm annotation. Không còn kiểu "ký bù cái tag đang trỏ tới". Lưu ý: chạy lại CI cũng chạy lại job deploy staging (khi `ENABLE_STAGING=true`) và production tự động (khi `AUTO_DEPLOY_PRODUCTION=true`) cho commit cũ đó — tắt tạm biến tự deploy production nếu không muốn.
     - Kiểm tra 1 image đã có annotation chưa: lệnh *Tự xác minh 1 image* ở mục Vận hành, thêm `-a git_sha=<sha>`.
   - Đổi khoá (lộ khoá, người giữ nghỉ việc): tạo cặp mới, thay cả 3 giá trị, chạy lại toàn bộ CI của commit đang chạy production (như mục chuyển tiếp ở trên: build lại và ký bằng khoá mới).
   Chữ ký không đẩy lên log minh bạch công khai (Rekor): khoá tự quản nên Rekor không thêm bảo đảm đáng kể, và nếu repo chuyển private thì tên repo không lộ ra ngoài. Việc xác minh chỉ dựa vào khoá công khai ở trên.
7. **Token bản phát hành (`RELEASE_TOKEN`)** — để rollback cũng có bản phát hành `prod-*`:
   - Vì sao: tag `prod-*` trỏ vào commit được deploy. Rollback về commit mà `.github/workflows` khác `main` (đã sửa workflow sau đó) thì GitHub coi tạo tag đó là đưa workflow vào repo, đòi quyền `workflows` — `GITHUB_TOKEN` không bao giờ có quyền này → job *Bản phát hành production* lỗi `HTTP 403: Resource not accessible by integration` (deploy vẫn xanh, chỉ thiếu bản phát hành).
   - GitHub → Settings (tài khoản) → Developer settings → **Fine-grained personal access tokens** → *Generate new token*: *Repository access* = **Only select repositories** → repo này; *Permissions* → Repository: **Contents: Read and write**, **Workflows: Read and write** (Metadata: read tự thêm). Không cấp gì khác. Hạn tối đa cho phép; ghi lịch đổi trước ngày hết hạn.
   - Repo → Settings → Environments → **New environment** `release`: *Deployment branches* = chỉ `main`, **không** bật *Required reviewers* (job chạy sau khi production đã được duyệt). Secret: `RELEASE_TOKEN` = PAT vừa tạo. Không đặt ở mức repo: secret repo đọc được từ workflow ở mọi nhánh.
   - PAT chỉ dùng cho lệnh tạo tag + release; các bước đọc vẫn dùng `GITHUB_TOKEN`. Bản phát hành sẽ đứng tên chủ PAT. Chưa đặt secret thì job quay về `GITHUB_TOKEN`: deploy bản mới nhất vẫn có bản phát hành, rollback qua lần sửa workflow thì lỗi kèm hướng dẫn trong Summary.
   - PAT hết hạn / bị thu hồi: job báo lỗi *kiểm tra PAT còn hạn* — tạo PAT mới, thay secret. Bù bản phát hành thiếu bằng tay: tab Releases → *Draft a new release*, tag `prod-YYYY.MM.DD.N` mới, *Target* = SHA đã deploy (bằng tài khoản của bạn thì không vướng 403).

## Kiểm tra trước khi push (máy dev)

Repo đang push thẳng vào `main`: CI chỉ báo lỗi **sau** khi code đã lên (main đỏ, thêm commit `fix(ci)`), và bí mật lỡ commit đã công khai trước khi CI kịp chặn. Hook `pre-push` chạy đúng các kiểm tra của CI cho phần sắp push, hỏng thì chặn push.

- **Bật**: `npm install` ở thư mục gốc (script `prepare` đặt `git config core.hooksPath .githooks`), hoặc `npm run verify -- --install-hooks`. Cần `backend/node_modules`, `frontend/node_modules` (thiếu thì bỏ phần đó kèm cảnh báo). Docker bật thì chạy thêm gitleaks, actionlint, zizmor, shellcheck, hadolint (cùng image với CI).
- **Chạy tay**: `npm run verify` (so với `origin/main`, gồm cả thay đổi chưa commit) · `-- --quick` bỏ test · `-- --full` thêm build frontend · `-- --all` mọi phần · `-- --fix` tự sửa Prettier/ESLint trên file đã đổi.
- **Chọn phần như CI**: đổi `backend/` → lint, Prettier, tsc, phân quyền route, require, hướng phụ thuộc, test (~40s); đổi `frontend/` → tsc + ESLint (~35s); đổi workflow / `scripts/ci/` → tất cả. Bí mật, phiên bản, vệ sinh, migration, gitleaks luôn chạy (vài giây).
- **Bỏ qua 1 lần** khi thật gấp: `git push --no-verify` (CI vẫn chạy sau push). Chỉ chạy nhanh: `VERIFY_QUICK=1 git push`.
- Không thay CI: test PostgreSQL thật, nâng cấp DB, chạy thử image production, Semgrep, CodeQL, `npm audit` chỉ có trên CI.

## Vận hành

- **Deploy production (bằng tay)**: Actions → *Deploy* → Run workflow → `production` + commit SHA (SHA lấy ở trang tóm tắt lần chạy CI, mục Image) + **lý do** (≥ 10 ký tự: số phiếu thay đổi / sự cố / nội dung — vào bản ghi kiểm toán và bản phát hành). Bật staging thì SHA phải đã deploy xanh ở staging trước.
- **Rollback**: giống hệt, nhập SHA của bản cũ (tab *Releases*: mỗi tag `prod-*` là 1 bản từng chạy production; bản đã từng chạy production luôn được deploy lại, không cần qua staging). Image cũ còn nguyên trên GHCR (Packages) và trong Docker của server. Không có GitHub thì chạy trên server:
  `scripts/deploy.sh <sha> ghcr.io/nguyenhung2381` (cần `docker login ghcr.io` bằng PAT có quyền `read:packages`; đặt `DEPLOY_DIR`, `MIGRATION_*` như trên).
- **Kiểm tra máy chủ** (đầu `scripts/deploy.sh`, cả khi chạy tay): Docker chạy được, ổ chứa dữ liệu Docker còn ≥ `MIN_FREE_GB` (mặc định 3), có `backend/.env.production`, `docker-compose.prod.yml` hợp lệ với `.env` thật, `MIGRATION_BACKUP_DIR` ghi được + có `pg_dump`. Hỏng → dừng trước khi kéo image, bản đang chạy không bị đụng (`FAILED-PREFLIGHT` trong `deploy-history.log`). Biến khai báo trong `backend/.env.example` mà máy chưa đặt → cảnh báo.
- **Cổng deploy** (job *Điều kiện deploy*, cả khi chạy tay): SHA phải đủ 40 ký tự, nằm trên `main`, và có lần chạy CI do **push vào main** với *CI · kết quả* xanh. Không deploy được nhánh khác, commit chưa merge, hay commit CI đỏ. Chạy tay phải có lý do. Production khi `ENABLE_STAGING=true`: SHA phải có lần deploy staging xanh (CI tự deploy, hoặc lần chạy tay tên `Deploy staging · <sha>` **chạy từ nhánh `main`**, đúng file `.github/workflows/deploy.yml`, có job *Deploy staging* xanh) hoặc đã từng chạy production (rollback, cùng điều kiện). Chỉ tên lần chạy thì không đủ: tên lấy từ `run-name` của file ở nhánh được chạy, bản sao `deploy.yml` trên nhánh khác đặt tên giả được.
- **Bản phát hành** (job *Bản phát hành production*): mỗi lần production đổi sang bản khác → GitHub Release + tag `prod-YYYY.MM.DD.N` (giờ VN) trỏ đúng commit: commit nhóm theo loại (Tính năng / Sửa lỗi / Hiệu năng / Hoàn tác / Khác — theo tiền tố Conventional Commits), migration mới, lý do, người deploy, link lần deploy + CI. Rollback → bản phát hành "rollback về …" liệt kê commit bị gỡ. Deploy lại đúng bản đang chạy thì không tạo. Lỗi tạo bản phát hành chỉ cảnh báo, không làm đỏ lần deploy đã xong.
- **Tự rollback**: `docker compose up` lỗi (kể cả khi đã thay xong 1 trong 2 service) hoặc smoke test (`/health` đúng version, `/health/db`, trang chủ, không restart trong 60s) hỏng thì script tự quay lại image trước đó, và job báo đỏ. `deploy-history.log` ghi `ROLLED-BACK` chỉ khi bản cũ chạy lại và qua smoke test; bản cũ không khởi động được hoặc cũng hỏng thì ghi `ROLLBACK-FAILED` — hệ thống đang hỏng, phải xử lý tay.
- **Migration**: rollback ứng dụng chỉ hoàn tác schema của migration có file `backend/database/rollback/<tên>.sql`. Vì vậy:
  - Migration phải tương thích ngược: thêm cột/bảng thì được; xoá hoặc đổi tên thì để 1 bản phát hành sau, khi code cũ không còn dùng.
  - Migration code cũ không chạy được với nó (đổi kiểu cột...) phải kèm file hoàn tác. `deploy.sh` chạy file này khi smoke test bản mới hỏng (trước khi trả image cũ) và khi deploy một bản cũ hơn (hoàn tác file image đích không có, bằng image đang chạy). Rollback tay qua `deploy.yml` về tag trước khi có cơ chế này vẫn hoàn tác được: workflow chạy `deploy.sh` của commit chứa workflow với `UNDO_MIGRATIONS_ONLY=true` trước. Chạy tay trên server: `docker compose ... run --rm backend node scripts/migrate.js down --keep $(docker run --rm --entrypoint ls <image đích> database/migrations)` bằng image đang chạy.
  - Viết idempotent như các file hiện có.
  - Migration hỏng thì deploy dừng **trước** khi đổi container (bản cũ vẫn chạy). Cần khôi phục thì `pg_restore` file `.dump` mới nhất trong `MIGRATION_BACKUP_DIR` (tên có 8 ký tự đầu của SHA).
- **Lịch sử deploy**: tab *Releases* (bản production, kèm thay đổi), `logs/deploy-history.log` trên server, artifact `deploy-audit-<môi trường>-<run>` (JSON: thời điểm UTC, commit, digest 2 image, đã xác minh chữ ký chưa, người kích hoạt, **lý do**, lần chạy CI, kết quả), và tên lần chạy `Deploy <môi trường> · <sha>` ở tab Actions. Tab *Environments* ghi SHA của **nhánh lúc chạy** (main), không phải SHA được deploy khi chạy tay một bản cũ — đừng dùng nó để tra bản đang chạy.
- **Bằng chứng kiểm tra** (artifact — workflow đặt 365 ngày nhưng repo public bị GitHub cắt còn **tối đa 90 ngày**; tải ở trang lần chạy hoặc `gh run download`): `trivy-<app>-<sha>` (báo cáo quét image đầy đủ), `license-report-<sha>` (danh mục giấy phép), `review-audit-<sha>` (commit nào qua PR, ai duyệt), `deploy-audit-*` (bản ghi này còn được ghi thêm vào `$DEPLOY_DIR/logs/deploy-audit.jsonl` trên máy chủ và Summary của lần chạy — máy chủ không tải được artifact lên GitHub thì job chỉ cảnh báo, không đỏ). Thời hạn thực tế không vượt cài đặt repo (Settings → Actions → General → *Artifact and log retention*); cần giữ lâu hơn thì tải về lưu trữ của bệnh viện định kỳ.
- **Tự xác minh 1 image**: `docker run --rm -e COSIGN_PUBLIC_KEY="$(cat cosign.pub)" ghcr.io/sigstore/cosign/cosign:v2.6.5 verify --key env://COSIGN_PUBLIC_KEY --insecure-ignore-tlog=true -a git_sha=<sha> ghcr.io/nguyenhung2381/hospital_rms-backend:<sha>` (cần `docker login ghcr.io`; bỏ `-a git_sha=<sha>` để xem image chỉ có chữ ký kiểu cũ, chưa có annotation).
- **Truy vết**: production → `GET /health` trả `version` = commit SHA đã build image backend (bằng SHA deploy, hoặc commit gần nhất đổi `backend/` nếu image được gắn lại tag) → image `ghcr.io/…:<sha>` (label `org.opencontainers.image.url` trỏ về lần chạy CI có kết quả test, coverage, quét) → commit.

## Quy tắc phiên bản (check-dependencies.yml)

Chạy local trước khi push: `npm run check:versions` (ở thư mục gốc, không cần cài gì).

- **package.json**: chỉ khoảng semver của bản chính thức (`^1.2.3`, `~6.0.3`). Cấm `1.0.0-beta.1`/`-rc`/`-alpha`/`-next`..., dist-tag (`latest`, `next`, `beta`), `*`, cài từ git/URL/thư mục. Áp dụng cả `overrides`.
- **package-lock.json**: mọi gói (kể cả gián tiếp) phải là bản chính thức, tải từ `registry.npmjs.org`, có integrity `sha512`. Gói gián tiếp bị thư viện cha khoá cứng vào bản tiền phát hành: thử nâng thư viện cha hoặc ép bằng `overrides` trước; bất khả kháng mới thêm vào `.github/prerelease-allowlist.json` (tên, phiên bản, đi qua đâu, lý do + cách gỡ) — file này có Code Owner review.
- **Docker image**: phải có tag phiên bản; cấm `latest` và tag `beta`/`rc`/`nightly`/`edge`/`dev`. Tag không có số (`alpine`, `stable`) chỉ cảnh báo.
- **GitHub Actions**: action bên ngoài ghim theo commit SHA kèm chú thích bản chính thức (`@<sha> # v5.1.0`). Image công cụ chạy bằng `docker run` (gitleaks, semgrep, trivy, actionlint, zizmor, hadolint, shellcheck) ghim `tag@sha256:digest` trong `.github/ci-tools/Dockerfile` (bắt buộc có digest + `AS <tên>`). Dependabot cập nhật SHA cho action và tag + digest cho image công cụ; cosign nâng tay (lấy digest: `docker buildx imagetools inspect <image:tag>`).
- **Dependabot** chỉ đề xuất bản đã phát hành ≥ 7 ngày (major ≥ 14 ngày) để tránh gói bị chiếm tài khoản vừa đẩy lên.
- **Node.js**: image production dùng bản **LTS** (major chẵn) và đúng major với `NODE_VERSION` trong các workflow — CI test bản nào thì production chạy bản đó. Nâng major: sửa cả 2 Dockerfile + `NODE_VERSION` trong 1 PR (Dependabot không đề xuất major Node).

## Giấy phép thư viện (check-governance.yml)

Chạy local: `node scripts/ci/check-licenses.mjs`.

- Chỉ xét gói **production** (vào image backend / bundle frontend). Cấm: AGPL, GPL, SSPL, BUSL, CC-BY-NC, Commons Clause, UNLICENSED. Cảnh báo: LGPL, MPL, EPL, CDDL, giấy phép riêng. `A OR B` đạt khi một vế đạt (vd jszip `MIT OR GPL-3.0` → dùng theo MIT).
- Bất khả kháng: thêm ngoại lệ vào `.github/license-policy.json` với lý do, đường đi và **`expires`**. Quá hạn → CI đỏ, buộc xem lại; còn ≤ 14 ngày → cảnh báo.
- **Đang có 1 ngoại lệ chờ quyết định**: `mupdf` (AGPL-3.0, backend docCheck), hạn 2027-01-31 — xem lý do trong file.

## Quy tắc migration (check-governance.yml)

Chạy local trước khi push: `node scripts/ci/check-migrations.mjs origin/main`.

- Không sửa file đã có trong `backend/database/migrations/` (khác khoảng trắng cuối dòng thì được). Không xoá/đổi tên, trừ khi gộp (file gộp có `-- @migration <tên cũ>.sql`).
- File mới: `YYYY-MM-DD_mo_ta.sql`, xếp **sau** mọi file đã có.
- File mới thêm cột `NOT NULL` không `DEFAULT` vào bảng đã có → CI đỏ (hỏng ngay nếu bảng có dòng). Cách đúng: thêm cột NULL → `UPDATE` → `SET NOT NULL`; đã chắc bảng trống thì ghi `-- ci:da-kiem-du-lieu: <cách đã kiểm>`. `SET NOT NULL`, thêm UNIQUE/PK, CHECK/FK không `NOT VALID`, `CREATE UNIQUE INDEX` → cảnh báo trong Summary: chạy thử trên bản sao DB production trước.
- Job *PostgreSQL (nâng cấp từ bản trước)*: dựng DB bằng migration của commit gốc rồi chạy `migrate` của bản mới (đúng lệnh deploy), chạy lại phải "Không có migration mới", và mỗi file mới chạy lại lần 2 không lỗi (idempotent).
- File mới có `DROP TABLE` (trừ bảng tạm), `DROP COLUMN`, `TRUNCATE`, `RENAME` cột/bảng, đổi kiểu cột, `DELETE` không `WHERE` → CI đỏ. Đúng chủ ý (code cũ đã thôi dùng từ bản trước) thì thêm dòng `-- ci:cho-phep-pha-huy: <lý do>` vào file — lý do hiện ở Summary cho người review.

## Vệ sinh repo (check-governance.yml)

Chạy local: `node scripts/ci/check-hygiene.mjs origin/main`.

Dấu xung đột merge còn sót · 2 file chỉ khác hoa/thường · file > 5 MB, `node_modules`/`dist`/`coverage` bị commit · file dữ liệu (`xlsx`, `csv`, `dump`, `zip`...) ngoài `backend/templates/`, `*/fixtures/`, `frontend/public/` · `.sh` không LF, hoặc được workflow/`package.json` gọi thẳng mà thiếu quyền chạy (`git update-index --chmod=+x`) · JSON hỏng · `test.only` · **biến môi trường mới** đọc trong `backend/src` mà chưa có trong `backend/.env.example`.

## Chạy thử bản production trên máy dev

Cần Docker. Ở thư mục gốc (Git Bash / Linux):
```bash
SHA=$(git rev-parse HEAD)
docker build --target prod --build-arg GIT_SHA=$SHA -t rms-smoke-backend:local backend
docker build --target prod --build-arg GIT_SHA=$SHA -t rms-smoke-frontend:local frontend
docker run --rm --network host -v /var/run/docker.sock:/var/run/docker.sock -v "$PWD:/repo" -w /repo \
  -e BACKEND_SRC_IMAGE=rms-smoke-backend:local -e FRONTEND_SRC_IMAGE=rms-smoke-frontend:local -e SHA=$SHA \
  docker:cli sh -c 'apk add -q bash curl && bash scripts/ci/smoke-prod.sh'
```
Cổng dùng: 25432, 5055, 13001, 18081, 19222 (đổi bằng `PG_PORT`, `REG_PORT`, `BACKEND_PORT`, `FRONTEND_PORT`, `CDP_PORT`). Tự dọn container + volume khi xong.

## Lỗi thường gặp → nơi bắt

| Lỗi | Bắt ở đâu | Lúc nào |
|---|---|---|
| Lỗi cú pháp / kiểu, quên format, vòng phụ thuộc module | Hook pre-push (`npm run verify`) · Backend · Frontend (ESLint, Prettier, tsc, `check:deps`) | trước push · PR |
| Sai nghiệp vụ, hỏng phân quyền route | Test theo nhóm, contract `routes.snapshot.txt`, `check:routes` | PR |
| `require` sai đường dẫn (Windows không phân biệt hoa/thường) | `check:requires` trên Linux · vệ sinh repo (trùng tên khác hoa/thường) | PR |
| Quên xoá `test.only`, còn dấu xung đột merge, JSON hỏng | Vệ sinh repo | PR |
| Commit nhầm `.env`, khoá, bản dump, danh sách nhân sự | Hook pre-push (trước khi lên repo public) · Bí mật (gitleaks, chặn file) · vệ sinh repo (file dữ liệu, file lớn) | trước push · PR |
| Dữ liệu người dùng chảy qua nhiều hàm tới SQL / đường dẫn file / HTML / lệnh hệ thống | CodeQL (luồng dữ liệu xuyên file) · Semgrep (mẫu từng file) | PR · main |
| Công cụ quét cũ, thiếu luật mới (gitleaks, semgrep, trivy…) | Dependabot nâng `.github/ci-tools/Dockerfile` hằng tuần, PR chạy đủ CI | hằng tuần |
| Thêm biến môi trường mà không khai báo → server thiếu biến | Vệ sinh repo (`.env.example`) · kiểm tra máy chủ trong deploy.sh (cảnh báo) | PR · deploy |
| Thư viện beta/rc, nguồn lạ, có lỗ hổng, giấy phép cấm | Phụ thuộc · Tuân thủ (giấy phép) · Dependabot · Trivy | PR · hằng tuần |
| Migration sửa file cũ, chen thứ tự, phá dữ liệu | Quy tắc migration | PR |
| Migration chạy được trên DB trống nhưng hỏng trên DB đang chạy | Nâng cấp DB từ bản trước · quy tắc NOT NULL/UNIQUE · chạy lại lần 2 | PR |
| Image build được nhưng không khởi động (thiếu file do `.dockerignore`, thiếu thư viện hệ thống, sai env production, sai quyền thư mục) | Chạy thử production | PR |
| `docker-compose.prod.yml` hỏng, nginx không tới được backend, `mem_limit` quá thấp | Chạy thử production · kiểm tra máy chủ (`compose config` với `.env` thật) | PR · deploy |
| Frontend trang trắng: lỗi JS lúc chạy, CSP chặn, thiếu chunk, JS thiếu bị trả về HTML | Chạy thử production (Chrome headless + kiểm tra file tĩnh) | PR |
| Thiếu header bảo mật, lộ Swagger / X-Powered-By / source map, chạy bằng root | Chạy thử production · build frontend | PR |
| `deploy.sh` hỏng (đường chính hoặc đường tự rollback) | Chạy thử production (deploy thật + deploy bản cố tình hỏng) | PR |
| Script `.sh` mất quyền chạy / bị CRLF khi commit từ Windows | Vệ sinh repo · shellcheck | PR |
| Node production khác bản CI test, Node không LTS | Phụ thuộc (`check-stable-versions.mjs`) | PR |
| Image có lỗ hổng CRITICAL / bí mật | Trivy (`scripts/ci/scan-image.sh`) | PR · main · hằng tuần (image production đang chạy) |
| Deploy nhầm commit chưa merge / CI đỏ, image giả | Cổng deploy · xác minh chữ ký cosign | deploy |
| Máy chủ đầy ổ, mất file env, thư mục backup không ghi được, Docker tắt | Kiểm tra máy chủ (đầu deploy.sh) | deploy |
| Bản mới khởi động rồi crash, không kết nối DB | Smoke test + theo dõi trong deploy.sh → tự rollback | deploy |
| Pipeline main hỏng mà không ai biết | Issue `ci-hong` (gom 1 issue, ghi job + bước hỏng kèm thông báo lỗi, tự đóng khi cả lần chạy — gồm deploy — xanh lại; `ci-notify.yml`) | main · hằng tuần |
| Runner máy chủ offline → deploy nằm chờ, production đứng ở bản cũ | Theo dõi hàng chờ deploy → issue `runner-offline` (`monitor-deploy-queue.yml`) | 30 phút / lần |
| Workflow lạ (nhánh khác) chạy lệnh trên máy chủ production qua runner | Hook trước job trên runner (`infra/runner/job-started.sh`) | mọi job tới runner |
| Đưa thẳng lên production bản chưa thử ở staging | Cổng deploy (thăng cấp, khi bật staging) | deploy |
| Deploy tay không rõ vì sao / không biết production đang chạy gì, đổi gì | Lý do bắt buộc · bản phát hành `prod-*` | deploy |

**Chưa tự động được** (cần làm tay / công cụ khác): lỗi chỉ xảy ra với dữ liệu production (chạy migration trên bản sao DB trước khi deploy migration lớn); hiệu năng / tải; trang sau đăng nhập trong trình duyệt (cần tài khoản thử); chứng chỉ HTTPS sắp hết hạn.

## Thêm / sửa kiểm tra

- Mỗi phần là 1 file `check-*.yml` (có `workflow_call` + `workflow_dispatch` → chạy tay riêng được ở tab Actions). Sửa 1 phần không đụng phần khác.
- Thêm phần mới: tạo `check-<tên>.yml`, gọi trong `ci.yml` và thêm vào `needs` của job `result` (**CI · kết quả**). Không cần đổi branch protection.
- Kiểm tra chạy được tại máy (script Node / lệnh npm / image Docker) thì thêm luôn vào `scripts/ci/verify.mjs`, để hook pre-push bắt trước CI.
- Image công cụ mới: thêm dòng `FROM <image:tag@sha256:…> AS <tên>` vào `.github/ci-tools/Dockerfile`, workflow đọc bằng `awk '$1 == "FROM" && $4 == "<tên>" { print $2 }'`.
- Workflow mới phải qua `check-infra.yml`: actionlint + zizmor (không `${{ }}` trong `run:` — đưa qua `env:`; `persist-credentials: false`; `permissions` tối thiểu).

## Trách nhiệm

| Sự cố | Người xử lý |
|---|---|
| CI hỏng trên PR | Tác giả PR |
| CI/deploy hỏng trên `main` | Người push / người chạy deploy. Workflow tự mở issue giao cho người đó |
| Deploy production, rollback, restore DB | Người quản trị hệ thống (Code Owner `@NguyenHung2381`) |

## Đối chiếu checklist

| Mục | Trạng thái |
|---|---|
| **1. Source & Trigger** | Push/PR vào `main` + lịch tuần · branch protection + CODEOWNERS (cài ở bước 1) · ESLint frontend, `tsc` cả hai phía · gitleaks + chặn file `.env`/khoá · PR huỷ lần chạy cũ, `main` không huỷ, deploy xếp hàng theo môi trường, deploy lại SHA cũ được |
| **2. Build & Dependencies** | `npm ci` trên runner sạch, Node 24 = bản trong Dockerfile · lockfile + `npm audit` + `npm audit signatures` + Dependabot (cooldown 7 ngày) · chỉ bản chính thức, chỉ từ registry npm · build hỏng thì dừng · image tag = commit SHA · 1 image dùng cho mọi môi trường (`up --no-build`) |
| **3. Testing & Quality Gate** | `node --test` theo nhóm, kết quả vào Summary · coverage tối thiểu 45% dòng (nâng dần) · Semgrep · nâng cấp DB từ bản trước · chạy thử bản production (compose + deploy.sh + rollback + Chrome) ngay trên PR · mọi kiểm tra phải xanh mới build/deploy. *Job `PostgreSQL` (check-backend.yml) chạy test tích hợp với PostgreSQL thật; smoke test sau deploy bù phần còn lại* |
| **4. Security** | SAST Semgrep + CodeQL (luồng dữ liệu) · hook pre-push chặn bí mật trước khi lên repo public · SCA `npm audit` + chữ ký registry + Dependabot · gitleaks · Trivy quét image (chặn CRITICAL có bản vá + bí mật HIGH+ trong image) · action ghim SHA, image công cụ ghim digest · zizmor + actionlint cho workflow, hadolint, shellcheck · `permissions` tối thiểu từng job, secret theo environment, khoá ký chỉ ở environment `image-signing` (nhánh main), PR từ fork không có secret và không chạy trên runner · SBOM + provenance gắn vào image · **ký image cosign, deploy xác minh chữ ký** · Node production là bản LTS, cùng bản CI test |
| **5. Deployment** | cổng: chỉ SHA trên main có CI push-main xanh · staging / production theo environment · duyệt (required reviewers hoặc chạy tay) · biến/secret theo environment + file `.env` riêng trên từng server · migration có theo dõi + backup · smoke test · *rolling/blue-green: chưa, 1 server nên có downtime vài giây lúc tạo lại container* |
| **6. Rollback & Recovery** | Tự rollback + rollback tay theo SHA · image cũ còn trên GHCR · migration tương thích ngược + backup · `timeout-minutes` mọi job, pull có retry · bảng trách nhiệm ở trên |
| **7. Monitoring & Audit** | Log Actions tự che secret · issue + email khi hỏng · lịch sử deploy (Environments + `deploy-history.log` + bản ghi kiểm toán JSON: artifact 90 ngày, bản lâu dài trên máy chủ) · truy vết SHA ↔ digest ↔ chữ ký ↔ lần chạy CI · vết duyệt từng commit vào main. *Error rate/latency sau deploy: chỉ có theo dõi restart 60s; dashboard cần Loki/Grafana ở prod (hiện chỉ có ở dev)* |
| **8. Tuân thủ & kiểm duyệt** | Giấy phép thư viện (chặn copyleft, ngoại lệ có hạn) · quy tắc migration (không sửa file đã chạy, lệnh phá huỷ phải ghi lý do) · PR template có mục dữ liệu cá nhân / phân quyền / rủi ro + rollback · CODEOWNERS cho DB, hạ tầng, Dockerfile, CI · vết duyệt mọi commit vào main (bật chặn bằng `REQUIRE_REVIEWED_CHANGES`) · bằng chứng lưu artifact 90 ngày (lâu hơn: tải về định kỳ) |

## Đối chiếu chuẩn ngành

Các khung tham chiếu mà dự án lớn thường dùng để đánh giá CI/CD, và chỗ pipeline này đáp ứng:

| Khung | Ý chính | Ở đây |
|---|---|---|
| **OWASP Top 10 CI/CD Security Risks** | SEC-1 kiểm soát luồng · SEC-2 danh tính/quyền · SEC-3 chuỗi phụ thuộc · SEC-4 pipeline bị đầu độc (PPE) · SEC-5 quyền pipeline · SEC-6 bí mật · SEC-7 cấu hình hệ thống · SEC-8 dịch vụ bên thứ 3 · SEC-9 toàn vẹn artifact · SEC-10 nhật ký | SEC-1: branch protection + cổng deploy + thăng cấp staging. SEC-3: chỉ bản chính thức, chữ ký npm, cooldown Dependabot. **SEC-4/SEC-7: hook runner** (chỉ mã trên main chạy trên máy chủ), PR fork không có secret. SEC-5: `permissions` từng job, khoá ký ở environment riêng. SEC-6: gitleaks, Trivy secret. SEC-8: action/công cụ ghim SHA/digest, zizmor. SEC-9: cosign + xác minh digest. SEC-10: bản ghi kiểm toán, vết duyệt, bản phát hành |
| **SLSA v1 (Build track)** | L1 có provenance · L2 provenance do nền tảng build được host sinh và ký · L3 build cô lập, khoá ký ngoài tầm tay bước build | Provenance `mode=max` + SBOM do BuildKit sinh trên runner GitHub, ký cả image index (gồm attestation) bằng cosign, deploy xác minh → tương đương **L2**. L3 cần builder cô lập (vd. reusable workflow tin cậy + artifact attestations — repo public dùng được, xem bảng dưới) |
| **NIST SSDF (SP 800-218)** | PO chuẩn bị · PS bảo vệ phần mềm · PW làm ra phần mềm an toàn · RV xử lý lỗ hổng | PS: ký image, ghim phụ thuộc, lưu bằng chứng (artifact 90 ngày, bản ghi deploy lâu dài trên máy chủ). PW: review bắt buộc, SAST, test, kiểm migration. RV: audit hằng tuần, Trivy, build lại image > 7 ngày |
| **DORA** (tần suất deploy, thời gian từ commit tới production, tỷ lệ deploy hỏng, thời gian khôi phục, tỷ lệ deploy sửa gấp) | Đo năng lực giao hàng: nhanh mà ổn định | Dữ liệu có sẵn: tab Releases (tần suất, commit trong mỗi bản → lead time), bản phát hành rollback + deploy hỏng trong bản ghi kiểm toán (tỷ lệ hỏng, thời gian khôi phục). Chưa có trang tổng hợp số liệu |
| **Trunk-based + 1 artifact cho mọi môi trường** | Nhánh ngắn, main luôn deploy được, build 1 lần, thăng cấp qua môi trường, rollback = deploy bản cũ | PR vào main, image tag = SHA, `up --no-build`, cổng thăng cấp staging → production, rollback theo SHA |
| **Quản lý thay đổi (ITIL / ISO 27001 A.8.32)** | Mỗi thay đổi có yêu cầu, người duyệt, lý do, ghi nhận, khả năng quay lại | PR template (dữ liệu cá nhân, rủi ro, rollback) · review + CODEOWNERS · **lý do bắt buộc khi deploy tay** · bản phát hành ghi thay đổi từng lần production |

**Chưa làm — có chủ đích hoặc cần điều kiện ngoài repo:**

| Việc | Vì sao chưa |
|---|---|
| Artifact attestations | **Repo public dùng được miễn phí — nên làm tiếp.** `actions/attest-build-provenance` cho image + deploy xác minh bằng `gh attestation verify` → tiến gần SLSA L3. Chưa thêm vì cần chạy thử trên GitHub. Nếu repo chuyển private thì mất (cần Enterprise). CodeQL đã có (`check-codeql.yml`); repo private thì cần GitHub Advanced Security |
| CodeQL chặn CI | Lần chạy đầu chưa biết có bao nhiêu phát hiện sẵn có. Xem tab Security → Code scanning, sửa / *Dismiss* báo nhầm, rồi đặt biến repo `CODEQL_BLOCKING=true`. Nếu từng bật *Default setup* của CodeQL thì chuyển sang *Advanced* (GitHub từ chối kết quả từ workflow khi default setup đang bật) |
| Merge queue (`merge_group`) | Chỉ có ở repo thuộc tổ chức (organization), repo của tài khoản cá nhân không bật được dù public; hiện dùng `strict: true` (nhánh phải cập nhật với main). Chuyển sang tổ chức thì thêm trigger `merge_group` vào `ci.yml` |
| Runner group giới hạn workflow | Chỉ có với tài khoản tổ chức. Đang thay bằng hook runner |
| Lưu bằng chứng quá 90 ngày | Repo public: GitHub giữ artifact tối đa 90 ngày (workflow đặt 365 nhưng bị cắt). Bản ghi deploy đã có bản lâu dài trên máy chủ (`logs/deploy-audit.jsonl`); báo cáo Trivy / giấy phép / vết duyệt thì phải tải về định kỳ (`gh run download`) nếu quy định đòi giữ lâu hơn |
| Test đơn vị frontend, E2E sau đăng nhập | Frontend chưa có bộ test (chưa có script `test`); E2E cần tài khoản thử trên môi trường thử. Khi thêm Vitest / Playwright: gọi trong `check-frontend.yml` |
| Tự nâng cosign, image registry / headless-shell của chạy thử production | cosign dùng để xác minh chữ ký lúc deploy → nâng tay có kiểm soát; 2 image của `smoke-prod.sh` giữ trong script để chạy được ngoài repo. Các công cụ quét còn lại đã sang `.github/ci-tools/Dockerfile` (Dependabot nâng) |
| Khung giờ deploy / tạm khoá deploy | Chưa có quy định của bệnh viện; deploy production đang chạy tay nên người chạy tự chọn giờ ít người dùng |
| Trang số liệu DORA | Dữ liệu đã đủ (Releases + bản ghi kiểm toán); làm khi cần báo cáo định kỳ |

## Đối chiếu nhóm yêu cầu quy định

Bảng dưới là **bằng chứng kỹ thuật** pipeline cung cấp cho các nhóm yêu cầu thường gặp khi kiểm tra an toàn thông tin / bảo vệ dữ liệu cá nhân (hồ sơ cấp độ theo Nghị định 85/2016/NĐ-CP + TCVN 11930:2017; Luật Bảo vệ dữ liệu cá nhân và văn bản hướng dẫn; quy định CNTT của Bộ Y tế). Không phải ý kiến pháp lý — cấp độ hệ thống và điều khoản áp dụng cụ thể do bộ phận ATTT / pháp chế của bệnh viện xác định.

| Nhóm yêu cầu | Pipeline đáp ứng bằng | Còn phải làm ngoài CI/CD |
|---|---|---|
| Quản lý thay đổi (đề xuất → duyệt → triển khai có kiểm soát) | PR + CODEOWNERS · vết duyệt từng commit · cổng deploy chỉ nhận mã trên main đã qua CI · production chạy tay/duyệt | Phiếu yêu cầu thay đổi nếu đơn vị bắt buộc — dùng link PR làm số hiệu |
| Nhật ký, truy vết | Bản ghi kiểm toán deploy, `deploy-history.log`, lịch sử Environments, SHA ↔ digest ↔ lần chạy CI | Đưa log ứng dụng + hệ điều hành về nơi lưu tập trung, thời hạn lưu theo quy định |
| Quản lý điểm yếu, bản vá | `npm audit` + Dependabot hằng tuần · Trivy mỗi lần build, build lại khi image > 7 ngày · Semgrep · lịch quét tuần | Quét / kiểm thử xâm nhập định kỳ ứng dụng đang chạy (DAST, pentest) |
| Toàn vẹn phần mềm, chuỗi cung ứng | Chỉ bản chính thức từ registry npm + kiểm chữ ký gói · action/công cụ ghim SHA/digest · SBOM + provenance · ký image + xác minh trước deploy | Cất giữ khoá ký, quy trình đổi khoá |
| Kiểm soát truy cập môi trường vận hành | Quyền token tối thiểu từng job · secret theo environment · khoá ký chỉ nhánh main · runner chỉ nhận job deploy, không chạy PR | Rà soát định kỳ ai có quyền admin repo / server / GHCR |
| Bảo vệ bí mật | gitleaks, chặn file `.env`/khoá/dump · Trivy chặn bí mật trong image · log Actions tự che secret | Xoay vòng secret định kỳ (`scripts/rotate-jwt-secrets.sh`) |
| Dữ liệu cá nhân trong thiết kế | Mục bắt buộc trong PR template (thu thập gì, ai xem, giữ bao lâu, log/xuất file) · chặn commit file dữ liệu (`.dump`, `.bak`, CSV nhập liệu) | Đánh giá tác động xử lý dữ liệu cá nhân, sổ hoạt động xử lý — tài liệu riêng |
| Sao lưu, khôi phục | `pg_dump` trước mỗi migration, rollback tự động/thủ công theo SHA | Sao lưu định kỳ + diễn tập khôi phục (`infra/cai-dat-may-ao-ubuntu.md`) |
| Giấy phép phần mềm | Danh mục giấy phép mỗi commit, chặn copyleft, ngoại lệ có hạn | Quyết định cho `mupdf` (AGPL) trước 2027-01-31 |
