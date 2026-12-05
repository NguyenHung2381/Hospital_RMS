// Tài khoản phụ gửi email xoay vòng (Cấu hình hệ thống → Email → Tài khoản phụ): giải pháp tạm khi
// chưa có máy chủ mail riêng — mỗi tài khoản Gmail chỉ gửi ~500 người nhận / ngày. Mỗi tài khoản
// đảm nhận các việc được tick (OTP, thông báo chung…). Chỉ có tác dụng khi công tắc
// MAIL_MULTI_ACCOUNT ("Gửi bằng nhiều tài khoản") bật; tắt thì ẩn cả danh sách cho đỡ rối.
// Xem: system_settings:manage; thêm / sửa / xóa: chỉ superuser (máy chủ cũng chặn).
import { useCallback, useEffect, useState } from 'react';
import { CheckCircleSvg, InfoSvg, MailSvg, PlusSvg, SendSvg, XCircleSvg } from '@/assets/icons';
import { Badge, Button, ConfirmDeleteModal, ErrorState, HelpTip, Modal, ModalActions, ToggleField } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { FormField } from '@/shared/components/Input/FormField';
import { PasswordInput } from '@/shared/components/Input/PasswordInput';
import { SkeletonTable } from '@/shared/components/Loading';
import { RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import base from '@/shared/components/Table/CrudPage.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { showToast } from '@/shared/utils/feedback';
import { errorMessage } from '@/shared/utils/errorMessage';
import { cx } from '@/shared/utils/cx';
import {
	mailAccountsApi,
	type MailAccount,
	type MailAccountForm,
	type MailAccountsData,
	type MailTask,
} from '../api/settingsApi';
import styles from './MailAccounts.module.css';

type Tone = 'green' | 'amber' | 'red' | 'gray';
type Status = MailAccount['status'];

const GMAIL = { host: 'smtp.gmail.com', port: 587, secure: '' };
const portFor = (secure: string) => (secure === 'ssl' ? 465 : 587);

// Điền sẵn máy chủ theo đuôi email (chỉ khi người dùng chưa tự sửa ô máy chủ)
const PRESETS: [RegExp, { host: string; port: number; secure: string }][] = [
	[/^(gmail|googlemail)\.com$/, GMAIL],
	[/^(yahoo|ymail)\.[a-z.]+$/, { host: 'smtp.mail.yahoo.com', port: 465, secure: 'ssl' }],
	[/^zoho(mail)?\.[a-z.]+$/, { host: 'smtp.zoho.com', port: 465, secure: 'ssl' }],
];
const presetOf = (email: string) => {
	const domain = email.trim().toLowerCase().split('@')[1] ?? '';
	return PRESETS.find(([re]) => re.test(domain))?.[1] ?? null;
};

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

const stateOf = (status: Status, active: boolean, enabled: boolean): { tone: Tone; label: string; note?: string } => {
	if (!active) return { tone: 'gray', label: 'Tạm ngưng' };
	const r = status.resting;
	if (r?.kind === 'auth')
		return { tone: 'red', label: 'Sai mật khẩu', note: `Máy chủ từ chối đăng nhập — thử lại lúc ${timeOf(r.until)}` };
	if (r?.kind === 'quota') return { tone: 'amber', label: 'Hết hạn mức', note: `Gửi lại từ ${timeOf(r.until)}` };
	if (r?.kind === 'throttled') return { tone: 'amber', label: 'Bị tạm hãm', note: `Gửi lại từ ${timeOf(r.until)}` };
	if (status.daily_limit != null && status.sent_24h >= status.daily_limit) return { tone: 'amber', label: 'Đủ hạn mức hôm nay' };
	// Công tắc chưa lưu: chưa gửi gì — đừng hiện "Sẵn sàng" màu xanh dễ tưởng đang gửi
	if (!enabled) return { tone: 'gray', label: 'Chưa dùng' };
	return { tone: 'green', label: 'Sẵn sàng' };
};

function UsageCell({ status }: { status: Status }) {
	if (status.daily_limit == null)
		return (
			<div className={styles.usage}>
				{status.sent_24h} người nhận
				<div className={tbl.cellSub}>Hạn mức theo gói dịch vụ</div>
			</div>
		);
	const pct = Math.min(100, Math.round((status.sent_24h / status.daily_limit) * 100));
	return (
		<>
			<div className={styles.usage}>
				{status.sent_24h} / {status.daily_limit} người nhận
			</div>
			<div
				className={styles.meter}
				role='presentation'
			>
				<div
					className={cx(styles.meterFill, pct >= 90 && styles.meterWarn)}
					style={{ width: `${pct}%` }}
				/>
			</div>
		</>
	);
}

export function MailAccountsTool({
	superuser,
	on,
	enabled,
}: {
	superuser: boolean;
	/** Công tắc đang bật trên form (có thể chưa lưu) — tắt thì ẩn danh sách */
	on: boolean;
	/** Công tắc đã lưu — máy chủ đang thật sự gửi xoay vòng */
	enabled: boolean;
}) {
	const [data, setData] = useState<MailAccountsData | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [editing, setEditing] = useState<MailAccount | 'new' | null>(null);
	const [deleting, setDeleting] = useState<MailAccount | null>(null);
	const [testing, setTesting] = useState<MailAccount | null>(null);
	const [busy, setBusy] = useState<number | 'form' | null>(null);

	const load = useCallback(
		() =>
			mailAccountsApi
				.list()
				.then((d) => {
					setData(d);
					setLoadError(null);
				})
				.catch((e) => setLoadError(errorMessage(e, 'Lỗi máy chủ')))
				.finally(() => setLoading(false)),
		[],
	);
	useEffect(() => {
		void load();
	}, [load]);

	const taskLabel = (key: string) => data?.tasks.find((t) => t.key === key)?.label ?? key;

	const save = async (form: MailAccountForm) => {
		setBusy('form');
		try {
			if (editing && editing !== 'new') {
				const { password, ...rest } = form;
				await mailAccountsApi.update(editing.id, password.trim() ? form : rest);
				showToast('success', `Đã lưu tài khoản ${form.email}`);
			} else {
				await mailAccountsApi.create(form);
				showToast('success', `Đã thêm ${form.email} — bấm "Gửi thử" để kiểm tra mật khẩu`);
			}
			setEditing(null);
			load();
		} catch (e) {
			showToast('error', errorMessage(e, 'Lưu thất bại'));
		} finally {
			setBusy(null);
		}
	};

	const toggleActive = async (a: MailAccount) => {
		setBusy(a.id);
		try {
			await mailAccountsApi.update(a.id, { is_active: !a.is_active });
			showToast('success', a.is_active ? `Đã tạm ngưng ${a.email}` : `Đã bật lại ${a.email}`);
			load();
		} catch (e) {
			showToast('error', errorMessage(e, 'Không đổi được trạng thái'));
		} finally {
			setBusy(null);
		}
	};

	const remove = async () => {
		if (!deleting) return;
		setBusy(deleting.id);
		try {
			await mailAccountsApi.remove(deleting.id);
			showToast('success', `Đã xóa tài khoản gửi ${deleting.email}`);
			setDeleting(null);
			load();
		} catch (e) {
			showToast('error', errorMessage(e, 'Xóa thất bại'));
		} finally {
			setBusy(null);
		}
	};

	// Công tắc tắt: chỉ dùng tài khoản chính — không vẽ danh sách (dữ liệu vẫn giữ)
	if (!on) return null;

	if (loadError && !data)
		return (
			<div className={styles.wrap}>
				<ErrorState
					title='Không tải được danh sách tài khoản phụ'
					desc={loadError}
					retrying={loading}
					onRetry={() => {
						setLoading(true);
						void load();
					}}
				/>
			</div>
		);

	const accounts = data?.accounts ?? [];
	const activeCount = accounts.filter((a) => a.is_active).length;
	const COLS = 4;

	// Chỉ nhắc khi cần làm gì đó; bình thường công tắc + dòng đếm đã đủ
	const note = !enabled ? (
		<p className={styles.note}>
			<InfoSvg aria-hidden='true' />
			Công tắc chưa lưu — bấm Lưu ở cuối trang để bắt đầu gửi xoay vòng.
		</p>
	) : !loading && accounts.length > 0 && activeCount === 0 ? (
		<p className={cx(styles.note, styles.noteWarn)}>
			<InfoSvg aria-hidden='true' />
			Chưa có tài khoản phụ nào đang bật — email vẫn gửi bằng tài khoản chính.
		</p>
	) : null;

	return (
		<div className={styles.wrap}>
			{note}
			<div className={styles.toolbar}>
				<p className={styles.summary}>
					{loading ? (
						'Đang tải…'
					) : accounts.length ? (
						<>
							<strong>{accounts.length}</strong> tài khoản phụ · {activeCount} đang bật
						</>
					) : (
						'Chưa có tài khoản phụ'
					)}
				</p>
				{superuser && (
					<Button
						variant='secondary'
						icon={<PlusSvg />}
						onClick={() => setEditing('new')}
					>
						Thêm tài khoản
					</Button>
				)}
			</div>

			{(loading || accounts.length > 0) && (
				<div className={base.tableWrap}>
					<table className={base.table}>
						<thead>
							<tr>
								<th className={cx(base.th, styles.colAccount)}>Tài khoản</th>
								<th className={base.th}>Việc giao</th>
								<th className={cx(base.th, styles.colUsage)}>24 giờ qua</th>
								<th className={`${base.th} ${base.thRight}`}>Thao tác</th>
							</tr>
						</thead>
						<tbody>
							{loading ? (
								<SkeletonTable
									rows={2}
									cols={COLS}
								/>
							) : (
								accounts.map((a) => {
									const st = stateOf(a.status, a.is_active, enabled);
									const own = a.tasks.filter((t) => t !== data?.default_task);
									const alsoGeneral = a.tasks.includes(data?.default_task ?? 'DEFAULT');
									const host = a.smtp_host && a.smtp_host !== GMAIL.host ? a.smtp_host : null;
									return (
										<tr
											key={a.id}
											className={base.tr}
										>
											<td className={base.td}>
												<div className={base.itemCell}>
													<div className={cx(base.itemAvatar, styles.avatar)}>
														<MailSvg />
													</div>
													<div>
														<div className={cx(base.itemName, styles.emailCell)}>{a.email}</div>
														<div className={tbl.cellSub}>
															<Badge
																tone={st.tone}
																dot
															>
																{st.label}
															</Badge>
															{host && <> · {host}</>}
															{(st.note || a.note) && <> · {st.note ?? a.note}</>}
														</div>
													</div>
												</div>
											</td>
											<td className={base.td}>
												{own.length ? (
													<div className={styles.tasks}>
														{own.map((t) => (
															<Badge
																key={t}
																tone='blue'
															>
																{taskLabel(t)}
															</Badge>
														))}
														{alsoGeneral && <Badge tone='gray'>Việc chưa giao riêng</Badge>}
													</div>
												) : (
													<span className={styles.general}>Các việc chưa giao riêng</span>
												)}
											</td>
											<td className={base.td}>
												<UsageCell status={a.status} />
											</td>
											<td className={`${base.td} ${base.tdActions}`}>
												<RowActions
													itemName={a.email}
													onEdit={superuser ? () => setEditing(a) : undefined}
													onDelete={superuser ? () => setDeleting(a) : undefined}
												>
													<RowAction
														title='Gửi thử'
														aria-label={`Gửi thư thử qua ${a.email}`}
														disabled={busy !== null}
														onClick={() => setTesting(a)}
													>
														<SendSvg />
													</RowAction>
													{superuser &&
														(a.is_active ? (
															<RowAction
																title='Tạm ngưng'
																aria-label={`Tạm ngưng gửi qua ${a.email}`}
																tone='warn'
																disabled={busy !== null}
																onClick={() => toggleActive(a)}
															>
																<XCircleSvg />
															</RowAction>
														) : (
															<RowAction
																title='Bật lại'
																aria-label={`Bật lại gửi qua ${a.email}`}
																tone='success'
																disabled={busy !== null}
																onClick={() => toggleActive(a)}
															>
																<CheckCircleSvg />
															</RowAction>
														))}
												</RowActions>
											</td>
										</tr>
									);
								})
							)}
						</tbody>
					</table>
				</div>
			)}

			{editing && data && (
				<MailAccountFormModal
					account={editing === 'new' ? null : editing}
					tasks={data.tasks}
					defaultTask={data.default_task}
					defaultLimit={data.default_daily_limit}
					loading={busy === 'form'}
					onClose={() => setEditing(null)}
					onSave={save}
				/>
			)}
			{testing && (
				<MailTestModal
					account={testing}
					onClose={() => setTesting(null)}
					onSent={load}
				/>
			)}
			{deleting && (
				<ConfirmDeleteModal
					title='Xóa tài khoản phụ?'
					subtitle={deleting.email}
					loading={busy === deleting.id}
					onClose={() => setDeleting(null)}
					onConfirm={remove}
				>
					Các việc đang giao cho tài khoản này sẽ chuyển sang tài khoản khác. Tài khoản email gốc không bị ảnh hưởng.
				</ConfirmDeleteModal>
			)}
		</div>
	);
}

function MailAccountFormModal({
	account,
	tasks,
	defaultTask,
	defaultLimit,
	loading,
	onClose,
	onSave,
}: {
	account: MailAccount | null;
	tasks: MailTask[];
	defaultTask: string;
	defaultLimit: number;
	loading: boolean;
	onClose: () => void;
	onSave: (f: MailAccountForm) => void;
}) {
	const secure0 = account?.smtp_secure ?? GMAIL.secure;
	const initial: MailAccountForm = {
		email: account?.email ?? '',
		password: '',
		tasks: account?.tasks ?? [],
		daily_limit: account?.daily_limit ?? null,
		note: account?.note ?? '',
		smtp_host: account?.smtp_host || GMAIL.host,
		smtp_port: account?.smtp_port ?? portFor(secure0),
		smtp_secure: secure0,
	};
	const [form, setForm] = useState<MailAccountForm>(initial);
	// Sửa tài khoản có sẵn: không tự đổi máy chủ theo email nữa
	const [serverTouched, setServerTouched] = useState(!!account);
	const dirty = JSON.stringify(form) !== JSON.stringify(initial);
	const set = <K extends keyof MailAccountForm>(k: K, v: MailAccountForm[K]) => setForm((f) => ({ ...f, [k]: v }));
	const toggleTask = (key: string) =>
		set('tasks', form.tasks.includes(key) ? form.tasks.filter((t) => t !== key) : [...form.tasks, key]);
	const own = form.tasks.filter((t) => t !== defaultTask);
	const missing = !form.email.trim() || !form.smtp_host.trim() || (!account && !form.password.trim());
	const isGmail = form.smtp_host.trim().toLowerCase() === GMAIL.host;

	const setEmail = (email: string) => {
		const p = serverTouched ? null : presetOf(email);
		setForm((f) => ({ ...f, email, ...(p && { smtp_host: p.host, smtp_port: p.port, smtp_secure: p.secure }) }));
	};
	const setServer = (patch: Partial<MailAccountForm>) => {
		setServerTouched(true);
		setForm((f) => ({ ...f, ...patch }));
	};
	// Đổi kiểu kết nối: cổng đang là cổng mặc định của kiểu cũ thì đổi theo
	const setSecure = (secure: string) =>
		setServer({
			smtp_secure: secure,
			...(form.smtp_port === portFor(form.smtp_secure) && { smtp_port: portFor(secure) }),
		});

	const opt = (key: string, label: string, wide = false) => (
		<ToggleField
			key={key}
			className={wide ? styles.taskWide : undefined}
			label={label}
			checked={form.tasks.includes(key)}
			onChange={() => toggleTask(key)}
		/>
	);

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			title={account ? 'Sửa tài khoản phụ' : 'Thêm tài khoản phụ'}
			subtitle={account ? account.email : undefined}
			className={base.modal}
			bodyClassName={base.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() =>
						onSave({ ...form, email: form.email.trim(), note: form.note.trim(), smtp_host: form.smtp_host.trim() })
					}
					loading={loading}
					disabled={missing}
					confirmLabel={account ? 'Lưu thay đổi' : 'Thêm tài khoản'}
				/>
			}
		>
			<div className={styles.formGrid}>
				<FormField
					label='Địa chỉ email'
					required
				>
					<input
						className={base.formInput}
						type='email'
						value={form.email}
						onChange={(e) => setEmail(e.target.value)}
						placeholder='thongbao.benhvien@gmail.com'
						autoComplete='off'
						maxLength={254}
						autoFocus={!account}
					/>
				</FormField>
				<FormField
					label={isGmail ? 'App password' : 'Mật khẩu'}
					required={!account}
					help={
						account
							? 'Để trống nếu không đổi.'
							: isGmail
								? 'Mật khẩu ứng dụng 16 ký tự, không phải mật khẩu Gmail. Tạo ở myaccount.google.com/apppasswords (cần bật xác minh 2 bước cho tài khoản Gmail).'
								: undefined
					}
				>
					<PasswordInput
						value={form.password}
						onChange={(v) => set('password', v)}
						placeholder={account ? 'Giữ mật khẩu cũ' : isGmail ? 'abcd efgh ijkl mnop' : ''}
						autoComplete='new-password'
					/>
				</FormField>
			</div>
			<div className={styles.serverGrid}>
				<FormField
					label='Máy chủ SMTP'
					required
				>
					<input
						className={base.formInput}
						value={form.smtp_host}
						onChange={(e) => setServer({ smtp_host: e.target.value })}
						placeholder={GMAIL.host}
						maxLength={255}
						spellCheck={false}
					/>
				</FormField>
				<FormField label='Cổng'>
					<input
						className={base.formInput}
						type='number'
						min={1}
						max={65535}
						value={form.smtp_port ?? ''}
						onChange={(e) => setServer({ smtp_port: e.target.value === '' ? null : Number(e.target.value) })}
						placeholder={String(portFor(form.smtp_secure))}
					/>
				</FormField>
				<FormField label='Kiểu kết nối'>
					<select
						className={base.formInput}
						value={form.smtp_secure}
						onChange={(e) => setSecure(e.target.value)}
					>
						<option value=''>STARTTLS</option>
						<option value='ssl'>SSL/TLS</option>
					</select>
				</FormField>
			</div>
			<div className={m.formGroup}>
				<span className={m.formLabelRow}>
					<span
						id='mail-account-tasks'
						className={m.formLabel}
					>
						Việc giao
					</span>
					<HelpTip>
						{own.length
							? 'Việc đã bật chỉ gửi qua tài khoản được bật; hết hạn mức thì chuyển sang tài khoản làm việc chưa giao riêng.'
							: 'Không bật việc nào = tài khoản này gửi chung các việc chưa giao riêng.'}
					</HelpTip>
				</span>
				<div
					className={m.toggleGrid}
					role='group'
					aria-labelledby='mail-account-tasks'
				>
					{tasks.map((t) => opt(t.key, t.label))}
					{own.length > 0 && opt(defaultTask, 'Cả các việc chưa giao riêng', true)}
				</div>
			</div>
			<div className={styles.formGrid}>
				<FormField
					label='Hạn mức mỗi 24 giờ'
					help={`Trống = ${defaultLimit} người nhận. Gmail chặn ở khoảng 500.`}
				>
					<input
						className={base.formInput}
						type='number'
						min={1}
						max={100000}
						value={form.daily_limit ?? ''}
						onChange={(e) => set('daily_limit', e.target.value === '' ? null : Number(e.target.value))}
						placeholder={String(defaultLimit)}
					/>
				</FormField>
				<FormField label='Ghi chú'>
					<input
						className={base.formInput}
						value={form.note}
						onChange={(e) => set('note', e.target.value)}
						placeholder='VD: tài khoản của phòng Đào tạo'
						maxLength={500}
					/>
				</FormField>
			</div>
		</Modal>
	);
}

function MailTestModal({ account, onClose, onSent }: { account: MailAccount; onClose: () => void; onSent: () => void }) {
	const [to, setTo] = useState('');
	const [sending, setSending] = useState(false);
	const send = async () => {
		setSending(true);
		try {
			await mailAccountsApi.test(account.id, to.trim());
			showToast('success', `Đã gửi thư thử qua ${account.email} tới ${to.trim()}`);
			onSent();
			onClose();
		} catch (e) {
			showToast('error', errorMessage(e, 'Gửi thử thất bại'));
		} finally {
			setSending(false);
		}
	};
	return (
		<Modal
			open
			onClose={onClose}
			title='Gửi thư thử'
			subtitle={`Qua tài khoản ${account.email}`}
			className={base.modalSm}
			bodyClassName={base.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={send}
					loading={sending}
					disabled={!to.trim()}
					confirmLabel='Gửi thử'
				/>
			}
		>
			<FormField label='Gửi tới'>
				<input
					className={base.formInput}
					type='email'
					value={to}
					onChange={(e) => setTo(e.target.value)}
					onKeyDown={(e) => e.key === 'Enter' && to.trim() && !sending && send()}
					placeholder='email-nhan@benhvien.vn'
					autoFocus
				/>
			</FormField>
		</Modal>
	);
}
