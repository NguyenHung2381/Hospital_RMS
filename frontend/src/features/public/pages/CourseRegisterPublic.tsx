import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertSvg, CheckSmSvg, SendSvg, RefreshSvg } from '@/assets/icons';
import type { CustomValues } from '@/shared/formConfig/types';
import { useFormConfig } from '@/shared/formConfig/useFormConfig';
import PublicLayout from '../../../layouts/PublicLayout';
import { programShortName } from '@/features/practice/utils/programText';
import { formatDateOr } from '../../../shared/utils/formatDate';
import {
	attachmentKindsFor,
	checkRegistrationStaff,
	getCourseRegistrationRules,
	getOpenCourses,
	getTraineeTypes,
	registerCourse,
	rulesForKind,
	type CourseKind,
	type CourseRegistrationRules,
	type PublicCourse,
	type RegistrationFileKind,
	type RegistrationSource,
	type TraineeTypeOption,
} from '../api/publicApi';
import {
	getMyRegistrationProfile,
	hasProfileSession,
	updateMyRegistrationProfile,
	type MyRegistrationProfile,
	type MyTraineeRegistrationProfile,
} from '../api/registrationProfileApi';
import { RegisterProvider } from '../components/courseRegister/registerContext';
import { RegisterSuccess, type RegisterDone } from '../components/courseRegister/RegisterSuccess';
import { StepAttach } from '../components/courseRegister/StepAttach';
import { StepConfirm } from '../components/courseRegister/StepConfirm';
import { StepCourse } from '../components/courseRegister/StepCourse';
import { StepInfo } from '../components/courseRegister/StepInfo';
import { StepRules } from '../components/courseRegister/StepRules';
import { StepWho } from '../components/courseRegister/StepWho';
import { PracticeActionBar } from '../components/practiceRegister/PracticeActionBar';
import { PracticeRail } from '../components/practiceRegister/PracticeRail';
import { PracticeRoundPicker } from '../components/practiceRegister/PracticeRoundPicker';
import { PracticeSection } from '../components/practiceRegister/PracticeSection';
import { PracticeSuccess } from '../components/practiceRegister/PracticeSuccess';
import { useActiveSection } from '../hooks/useActiveSection';
import { useCaptcha } from '../hooks/useCaptcha';
import {
	EMPTY_FORM,
	PROFILE_UPDATE_KEYS,
	buildDraftApplication,
	buildPayload,
	clearDraft,
	draftHasInput,
	knownEmpty,
	loadDraft,
	prefillFromAccount,
	prefillFromTraineeAccount,
	saveDraft,
	staffMatches,
	validateInfo,
	type InfoKey,
	type RegForm,
	type StaffMatch,
} from '../utils/courseRegisterFields';
import styles from './PublicPortal.module.css';
import s from './CourseRegisterPublic.module.css';
import p from '../components/practiceRegister/PracticeRegister.module.css';

// Link chia sẻ thẳng tới 1 khóa: /dang-ky-khoa-hoc?khoa=<id> (đợt thực hành: /dang-ky-thuc-hanh?khoa=<id>)
const COURSE_PARAM = 'khoa';
// Trang của từng loại khóa — link ?khoa=… trỏ nhầm trang thì chuyển sang trang đúng
const PAGE_OF: Record<CourseKind, string> = { cme: '/dang-ky-khoa-hoc', gphn: '/dang-ky-thuc-hanh' };
const kindOf = (c: PublicCourse): CourseKind => c.kind ?? 'cme';
// Cổng nhân viên dẫn sang với ?doi-tuong=noi-vien, cổng học viên với ?doi-tuong=ngoai-vien
const SOURCE_PARAM = 'doi-tuong';
const SOURCE_OF_PARAM: Record<string, 'internal' | 'external'> = { 'noi-vien': 'internal', 'ngoai-vien': 'external' };

type Errors = Record<string, string | undefined>;

// Toàn bộ form nằm trên 1 trang, chia 6 mục đánh số theo thứ tự dưới đây. "Thông tin" và
// "Hồ sơ" chỉ mở khi đã xong "Đối tượng" (nội viện cần xác nhận mã nhân viên để điền sẵn thông
// tin từ hồ sơ nhân sự). Nội quy đặt sát cuối: đọc và cam kết ngay trước khi gửi.
type SectionKey = 'course' | 'who' | 'info' | 'attach' | 'rules' | 'confirm';
const SECTIONS: { key: SectionKey; label: string; desc: string }[] = [
	{ key: 'course', label: 'Chọn khóa học', desc: 'Bấm vào khóa học đang mở đăng ký mà bạn muốn tham gia.' },
	{ key: 'who', label: 'Đối tượng đăng ký', desc: 'Cho chúng tôi biết bạn là nhân viên bệnh viện hay đến từ đơn vị khác.' },
	{ key: 'info', label: 'Thông tin học viên', desc: 'Dùng để lập hồ sơ học viên và cấp chứng chỉ — vui lòng nhập chính xác.' },
	{ key: 'attach', label: 'Hồ sơ đính kèm', desc: 'Đính kèm các giấy tờ (PDF, JPG hoặc PNG).' },
	{ key: 'rules', label: 'Nội quy lớp học', desc: 'Đọc kỹ nội quy rồi xác nhận cam kết thực hiện.' },
	{ key: 'confirm', label: 'Xác nhận', desc: 'Tích các cam kết rồi bấm "Gửi đăng ký".' },
];
// Trang đăng ký thực hành GPHN: cùng các mục, đổi chữ
const GPHN_TEXT: Partial<Record<SectionKey, { label: string; desc: string }>> = {
	course: { label: 'Đợt và chương trình', desc: 'Chọn chương trình đúng với văn bằng của bạn trong đợt đang nhận đăng ký.' },
	info: { label: 'Thông tin người thực hành', desc: 'Dùng để lập Sổ thực hành, hợp đồng và giấy xác nhận — vui lòng nhập chính xác.' },
	rules: { label: 'Nội quy thực hành', desc: 'Đọc kỹ nội quy rồi xác nhận cam kết thực hiện.' },
};
const GPHN_SECTIONS = SECTIONS.map((x) => ({ ...x, ...GPHN_TEXT[x.key] }));
const COUNT = SECTIONS.length;
const indexOf = (key: SectionKey) => SECTIONS.findIndex((x) => x.key === key);
const secId = (i: number) => `sec-${i}`;

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

// Khóa lỗi → id phần tử: ô thường f-<khóa>, trường tùy chỉnh cf-<khóa>
const idFor = (key: string) => {
	if (key === 'staff') return 'f-staff_number';
	if (key === 'program') return 'f-course';
	return document.getElementById(`f-${key}`) ? `f-${key}` : `cf-${key}`;
};

interface SectionProps {
	index: number;
	title: string;
	desc: string;
	done: boolean;
	/** Trang đăng ký thực hành: mục nằm trên 1 tờ liền, không phải thẻ rời */
	sheet: boolean;
	/** Lý do mục chưa mở (chỉ kiểu tờ liền — trang khóa học hiện ghi chú trong thẻ) */
	locked?: string;
	children: ReactNode;
}

function Section({ index, title, desc, done, sheet, locked, children }: SectionProps) {
	if (sheet)
		return (
			<PracticeSection
				id={secId(index)}
				index={index}
				title={title}
				desc={desc}
				done={done}
				locked={locked}
			>
				{children}
			</PracticeSection>
		);
	return (
		<section
			id={secId(index)}
			className={s.panel}
			aria-labelledby={`${secId(index)}-title`}
		>
			<header className={s.panelHead}>
				<span
					className={`${s.secNum} ${done ? s.secNumDone : ''}`}
					aria-hidden='true'
				>
					{done ? <CheckSmSvg /> : index + 1}
				</span>
				<div className={s.panelHeadText}>
					<h2
						id={`${secId(index)}-title`}
						tabIndex={-1}
						className={s.panelTitle}
					>
						{title}
						{done && <span className={s.srOnly}> (đã xong)</span>}
					</h2>
					<p className={s.panelDesc}>{desc}</p>
				</div>
			</header>
			{children}
		</section>
	);
}

/** kind = 'gphn': trang /dang-ky-thuc-hanh — chỉ đợt thực hành GPHN, form 'practice_registration' */
export default function CourseRegisterPublic({ kind = 'cme' }: { kind?: CourseKind }) {
	const gphn = kind === 'gphn';
	const sections = gphn ? GPHN_SECTIONS : SECTIONS;
	const sectionOf = (key: SectionKey) => sections[indexOf(key)];
	const pageTitle = gphn ? 'Đăng ký thực hành giấy phép hành nghề' : 'Đăng ký khóa học';
	const navigate = useNavigate();
	const [params, setParams] = useSearchParams();
	// Bản nháp: chỉ khôi phục khi link không trỏ tới khóa khác
	const [draft] = useState(() => {
		const d = loadDraft(kind);
		const wanted = params.get(COURSE_PARAM);
		return d && draftHasInput(d) && (!wanted || wanted === d.courseId) ? d : null;
	});
	const [restored, setRestored] = useState(!!draft);

	const [courses, setCourses] = useState<PublicCourse[]>([]);
	const [traineeTypes, setTraineeTypes] = useState<TraineeTypeOption[]>([]);
	const [courseId, setCourseId] = useState(draft?.courseId ?? '');
	const [programId, setProgramId] = useState(draft?.programId ?? '');
	const [courseQuery, setCourseQuery] = useState('');
	const [attachments, setAttachments] = useState<Partial<Record<RegistrationFileKind, File>>>({});
	const captcha = useCaptcha();
	const [form, setForm] = useState<RegForm>(() => ({
		...(draft?.form ?? EMPTY_FORM),
		source: draft?.form.source || (SOURCE_OF_PARAM[params.get(SOURCE_PARAM) ?? ''] ?? ''),
	}));
	const [staff, setStaff] = useState<StaffMatch | null>(draft?.staff ?? null);
	const [checkingStaff, setCheckingStaff] = useState(false);
	const [staffError, setStaffError] = useState('');
	// Form mới nhất cho kết quả "Kiểm tra" về muộn đối chiếu; số lượt để bỏ lượt kiểm tra cũ
	const formRef = useRef(form);
	useLayoutEffect(() => {
		formRef.current = form;
	});
	const staffCheckSeq = useRef(0);
	// Nhân viên đang đăng nhập: hồ sơ trong CSDL (hồ sơ học viên, bản khai gần nhất, tài khoản)
	// để điền sẵn; gửi đăng ký xong thì cập nhật lại hồ sơ học viên theo thông tin vừa khai.
	const [account, setAccount] = useState<MyRegistrationProfile | null>(null);
	// Tài khoản học viên ngoại viện: hồ sơ học viên + bản khai gần nhất để điền sẵn form ngoại viện
	const [traineeAccount, setTraineeAccount] = useState<MyTraineeRegistrationProfile | null>(null);
	// Ô đã có trong hồ sơ mà người đăng ký bấm "nhập lại"
	const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
	const [prefilled, setPrefilled] = useState(false);
	const [invoiceOpen, setInvoiceOpen] = useState(
		() => !!draft && ['invoice_org_name', 'invoice_org_address', 'invoice_tax_code', 'invoice_budget_code', 'invoice_email'].some((k) => draft.form[k as keyof RegForm]),
	);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState('');
	// Link ?khoa=… trỏ tới khóa không còn mở đăng ký (hết hạn, chuyển nội bộ, đã hủy)
	const [linkMissing, setLinkMissing] = useState(false);
	const [rules, setRules] = useState<CourseRegistrationRules | null>(null);
	const [rulesError, setRulesError] = useState('');
	const [submitting, setSubmitting] = useState(false);
	const [errorsState, setErrors] = useState<Errors>({});
	const [serverError, setServerError] = useState('');
	const [done, setDone] = useState<RegisterDone | null>(null);
	// Nhãn / bắt buộc / giới hạn / trường tùy chỉnh theo Cấu hình form
	const cfg = useFormConfig(gphn ? 'practice_registration' : 'course_registration', 'public');
	const [custom, setCustomState] = useState<CustomValues>(draft?.custom ?? {});
	const [focusTick, setFocusTick] = useState(0);
	// Trang thực hành: đợt trong link chia sẻ lúc mở trang (chọn đợt khác thì ?khoa= đổi theo, link gốc thì không)
	const [linkedId] = useState(() => params.get(COURSE_PARAM));
	const activeIndex = useActiveSection(gphn, COUNT, secId);
	// Mục mà nút "Tiếp tục" vừa đưa tới — bấm lần nữa mà chưa xong thì chỉ ra ô còn thiếu
	const jumpedTo = useRef(-1);

	// Đã tích ô xác nhận thì không hiện lỗi captcha cũ nữa
	const errors: Errors = captcha.payload && errorsState.captcha ? { ...errorsState, captcha: undefined } : errorsState;
	const course = courses.find((c) => c.id === courseId);
	const program = course?.programs.find((p) => p.id === programId);
	// Trang thực hành: bộ giấy tờ của đợt GPHN ngay cả khi chưa chọn đợt (không hiện nhầm ô CCHN)
	const courseKind: CourseKind | undefined = gphn ? 'gphn' : course?.kind;
	const courseReady = !!course && (!course.programs.length || !!program);
	const internal = form.source === 'internal';
	const staffOk = internal && staffMatches(staff, form);
	// Mục 4–5 mở khi đã chọn đối tượng (nội viện: đã xác nhận mã nhân viên)
	const whoReady = !!form.source && (!internal || staffOk);
	// Đang khai đúng cho tài khoản đang đăng nhập ⇒ gửi xong cập nhật lại hồ sơ của tài khoản đó
	const fromAccount = !!account && staffOk && staff?.staff_number === account.staff_number;
	// Nội viện đã xác nhận: ô trống mà hồ sơ đã có ⇒ không bắt nhập (máy chủ tự điền)
	const skipKnown = knownEmpty(staffOk ? staff : null, form);
	const isKnown = (key: string) => skipKnown(key) && !revealed.has(key) && !errorsState[key];

	const clearError = (...keys: string[]) =>
		setErrors((e) => (keys.some((k) => e[k]) ? { ...e, ...Object.fromEntries(keys.map((k) => [k, undefined])) } : e));

	const setField = useCallback((key: keyof RegForm, value: string) => {
		setForm((f) => ({ ...f, [key]: value }) as RegForm);
		setErrors((e) => {
			const clear = [key as string, ...(['dob', 'gender', 'national_id'].includes(key) ? ['national_id'] : [])];
			return clear.some((k) => e[k]) ? { ...e, ...Object.fromEntries(clear.map((k) => [k, undefined])) } : e;
		});
	}, []);

	const setCustom = (next: CustomValues) => {
		Object.keys(next).forEach((k) => next[k] !== custom[k] && clearError(k));
		setCustomState(next);
	};

	// ─── Chọn khóa / chương trình ─────────────────────────────────────────────

	// Chọn khóa (+ chương trình). Chương trình đã ghi đối tượng ⇒ điền sẵn
	// "Đối tượng học viên" nếu người dùng chưa chọn.
	const choose = (c: PublicCourse | null, pid: string, types = traineeTypes) => {
		setCourseId(c?.id ?? '');
		setProgramId(pid);
		const typeName = c?.programs.find((p) => p.id === pid)?.trainee_type_name;
		const match = typeName && types.find((t) => t.name === typeName);
		if (match) setForm((f) => (f.trainee_type_id ? f : { ...f, trainee_type_id: match.id }));
	};
	// Khóa chỉ có 1 chương trình thì tự chọn luôn
	// Lớp ĐTLT / CTCV đã đủ sĩ số thì không tự chọn — người ngoài viện không đăng ký được (12b)
	const autoProgram = (c: PublicCourse | null) => {
		const only = c?.programs.length === 1 ? c.programs[0] : null;
		return only && !(only.class_rule && only.class_max != null && only.class_approved >= only.class_max) ? only.id : '';
	};

	const pickCourse = (c: PublicCourse | null, pid = autoProgram(c)) => {
		choose(c, pid);
		setLinkMissing(false);
		clearError('course', 'program');
		setParams(
			(p) => {
				const n = new URLSearchParams(p);
				if (c) n.set(COURSE_PARAM, c.id);
				else n.delete(COURSE_PARAM);
				return n;
			},
			{ replace: true },
		);
	};

	useEffect(() => {
		Promise.all([getOpenCourses(), getTraineeTypes()])
			.then(([all, t]) => {
				const wanted = params.get(COURSE_PARAM);
				// Link tới khóa của loại kia (link cũ /dang-ky-khoa-hoc?khoa=<đợt GPHN>) ⇒ sang trang đúng, giữ tham số
				const other = wanted ? all.find((x) => x.id === wanted && kindOf(x) !== kind) : undefined;
				if (other) {
					navigate(`${PAGE_OF[kindOf(other)]}?${params.toString()}`, { replace: true });
					return;
				}
				const c = all.filter((x) => kindOf(x) === kind);
				setCourses(c);
				setTraineeTypes(t);
				// Thứ tự ưu tiên: link ?khoa=… → khóa trong bản nháp → chỉ có đúng 1 khóa đang mở
				const linked = wanted ? c.find((x) => x.id === wanted) : undefined;
				if (wanted && !linked) setLinkMissing(true);
				const drafted = !wanted && draft?.courseId ? c.find((x) => x.id === draft.courseId) : undefined;
				if (draft && !linked && !drafted) {
					// Khóa trong bản nháp đã đóng: chọn lại khóa, giữ nguyên chữ đã nhập
					setCourseId('');
					setProgramId('');
				}
				if (drafted) {
					const pid = draft?.programId && drafted.programs.some((p) => p.id === draft.programId) ? draft.programId : autoProgram(drafted);
					choose(drafted, pid, t);
					return;
				}
				const initial = linked ?? (c.length === 1 && !wanted ? c[0] : null);
				if (initial) choose(initial, autoProgram(initial), t);
			})
			.catch((err) => setLoadError(err instanceof Error ? err.message : 'Không thể tải dữ liệu'))
			.finally(() => setLoading(false));
		// eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ đọc link / bản nháp lúc mở trang
	}, []);

	// Tăng để tải lại nội quy khi bấm "Thử lại"
	const [rulesTry, setRulesTry] = useState(0);
	useEffect(() => {
		let alive = true;
		getCourseRegistrationRules()
			.then((r) => alive && setRules(r))
			.catch((err) => alive && setRulesError(err instanceof Error ? err.message : 'Không tải được nội quy lớp học'));
		return () => {
			alive = false;
		};
	}, [rulesTry]);
	const loadRules = () => {
		setRulesError('');
		setRulesTry((n) => n + 1);
	};

	// ─── Hồ sơ của tài khoản đang đăng nhập ───────────────────────────────────

	// Điền sẵn 1 lần khi đang khai nội viện (chưa chọn đối tượng ⇒ chọn nội viện); đang khai ngoại
	// viện thì chờ tới lúc đổi sang nội viện. Bản nháp đang khai cho mã NV khác thì để nguyên.
	// Ô đã có chữ không bị đè (prefillFromAccount).
	const applyAccount = (p: MyRegistrationProfile, current: RegForm) => {
		if (current.source === 'external') return;
		setPrefilled(true);
		const sn = current.staff_number.trim();
		if (sn && sn !== p.staff_number) {
			setForm((f) => ({ ...f, source: 'internal' }));
			return;
		}
		setForm((f) => prefillFromAccount({ ...f, source: 'internal' }, p));
		setStaff({ staff_number: p.staff_number, full_name: p.staff.full_name, info: p.staff });
		setStaffError('');
		clearError('staff');
	};

	// Tài khoản học viên: điền sẵn 1 lần khi đang khai ngoại viện (chưa chọn đối tượng ⇒ chọn ngoại
	// viện); đang khai nội viện thì chờ tới lúc đổi sang ngoại viện.
	const applyTrainee = (p: MyTraineeRegistrationProfile, current: RegForm) => {
		if (current.source === 'internal') return;
		setPrefilled(true);
		setForm((f) => prefillFromTraineeAccount(f, p));
	};

	type AnyProfile = MyRegistrationProfile | MyTraineeRegistrationProfile;
	const keepProfile = (p: AnyProfile) => (p.kind === 'trainee' ? setTraineeAccount(p) : setAccount(p));
	const applyProfile = (p: AnyProfile, current: RegForm) =>
		p.kind === 'trainee' ? applyTrainee(p, current) : applyAccount(p, current);

	useEffect(() => {
		if (!hasProfileSession()) return;
		let alive = true;
		getMyRegistrationProfile()
			.then((p) => {
				if (!alive || !p) return;
				keepProfile(p);
				applyProfile(p, form);
			})
			// Không lấy được thì vẫn đăng ký bình thường bằng mã NV + họ tên
			.catch(() => {});
		return () => {
			alive = false;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ tải 1 lần lúc mở trang
	}, []);

	// ─── Bản nháp ─────────────────────────────────────────────────────────────

	useEffect(() => {
		if (done) return;
		const t = window.setTimeout(() => saveDraft({ courseId, programId, form, custom, staff }, kind), 400);
		return () => window.clearTimeout(t);
	}, [done, courseId, programId, form, custom, staff, kind]);

	// ─── Kiểm tra & báo lỗi ───────────────────────────────────────────────────

	// Sau khi báo lỗi: tới ô lỗi đầu tiên theo thứ tự trên trang
	useLayoutEffect(() => {
		if (!focusTick) return;
		const els = Object.keys(errors)
			.filter((k) => errors[k])
			.map((k) => document.getElementById(idFor(k)))
			.filter((el): el is HTMLElement => !!el);
		els.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
		const el = els[0];
		if (!el) return;
		const target = el.matches('input,select,textarea,button') ? el : el.querySelector<HTMLElement>('input,select,textarea,button');
		el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
		target?.focus({ preventScroll: true });
		// eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy khi có lượt báo lỗi mới
	}, [focusTick]);

	const fail = (errs: Errors) => {
		setErrors(errs);
		setFocusTick((t) => t + 1);
	};

	/** Lỗi của 1 mục (rỗng = hợp lệ) */
	const sectionErrors = (key: SectionKey): Errors => {
		const e: Errors = {};
		if (key === 'course') {
			if (!courseId) e.course = gphn ? 'Vui lòng chọn đợt thực hành muốn đăng ký' : 'Vui lòng chọn khóa học muốn đăng ký';
			else if (course?.programs.length && !programId) e.program = 'Vui lòng chọn 1 chương trình trong khóa';
		} else if (key === 'rules') {
			if (!rules) e.rules = 'Chưa tải được nội quy, vui lòng thử lại';
			else if (!form.rules_accepted) e.rules = 'Bạn cần xác nhận đã đọc và cam kết thực hiện nội quy';
		} else if (key === 'who') {
			if (!form.source) e.source = 'Vui lòng chọn nội viện hoặc ngoại viện';
			else if (form.source === 'internal' && !staffOk)
				e.staff = form.staff_number.trim() && form.full_name.trim()
					? 'Bấm "Kiểm tra" để xác nhận mã nhân viên và họ tên'
					: 'Vui lòng nhập mã nhân viên và họ tên';
		} else if (key === 'info') {
			Object.assign(e, validateInfo(cfg, form, custom, skipKnown, kind));
		} else if (key === 'attach') {
			if (!rules) e.attachments = 'Chưa tải được danh sách hồ sơ, vui lòng thử lại';
			else
				for (const k of attachmentKindsFor(rules.attachments, form.source as RegistrationSource, courseKind))
					if (k.required && !attachments[k.key]) e[`file_${k.key}`] = `Vui lòng đính kèm ${k.label.toLowerCase()}`;
		} else if (key === 'confirm') {
			if (!form.declared_true) e.declared_true = 'Bạn cần xác nhận cam kết thông tin đúng sự thật để gửi đăng ký';
			if (!form.data_consent) e.data_consent = 'Bạn cần đồng ý cho Bệnh viện xử lý dữ liệu cá nhân để xét duyệt đăng ký';
			if (!captcha.payload) e.captcha = 'Vui lòng tích ô xác nhận trước khi gửi';
		}
		return e;
	};

	const checkStaff = async () => {
		const sn = form.staff_number.trim();
		const name = form.full_name.trim();
		if (!sn || !name) return fail({ staff: 'Vui lòng nhập mã nhân viên và họ tên' });
		setCheckingStaff(true);
		setStaffError('');
		clearError('staff');
		const seq = ++staffCheckSeq.current;
		// Người dùng sửa mã NV / họ tên (hoặc bắt đầu lại) khi yêu cầu còn chạy thì kết quả này
		// không còn ứng với ô đang nhập — bỏ, không ghi đè họ tên vừa sửa
		const stillCurrent = () =>
			seq === staffCheckSeq.current &&
			formRef.current.source === 'internal' &&
			formRef.current.staff_number.trim() === sn &&
			formRef.current.full_name.trim() === name;
		try {
			const info = await checkRegistrationStaff(sn, name);
			if (!stillCurrent()) return;
			setStaff({ staff_number: sn, full_name: info.full_name, info });
			setRevealed(new Set());
			// Dùng đúng họ tên trong hồ sơ nhân sự cho các mục sau
			setForm((f) => ({ ...f, full_name: info.full_name }));
		} catch (err) {
			if (!stillCurrent()) return;
			setStaff(null);
			setStaffError(err instanceof Error ? err.message : 'Không kiểm tra được, vui lòng thử lại');
		} finally {
			if (seq === staffCheckSeq.current) setCheckingStaff(false);
		}
	};

	// Bấm mục ở cột tóm tắt: cuộn tới mục đó, đưa focus về tiêu đề (bàn phím / đọc màn hình)
	const scrollToSection = (i: number) => {
		document.getElementById(secId(i))?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
		document.getElementById(`${secId(i)}-title`)?.focus({ preventScroll: true });
	};

	// Nút "Tiếp tục" (trang thực hành): tới mục i; đang ở mục đó rồi thì báo lỗi các ô còn thiếu
	const goNext = (i: number) => {
		if (activeIndex === i || jumpedTo.current === i) return fail(sectionErrors(SECTIONS[i].key));
		jumpedTo.current = i;
		scrollToSection(i);
	};

	// ─── Gửi đăng ký ──────────────────────────────────────────────────────────

	const submit = async () => {
		setServerError('');
		// Kiểm mọi mục một lượt; "Thông tin" / "Hồ sơ" chưa mở thì lỗi của mục "Đối tượng" đã đủ chỉ chỗ cần làm
		const all: Errors = {};
		for (const { key } of SECTIONS) if (whoReady || (key !== 'info' && key !== 'attach')) Object.assign(all, sectionErrors(key));
		if (Object.keys(all).length) return fail(all);
		if (!captcha.payload || !course) return;

		setSubmitting(true);
		try {
			const payload = buildPayload(cfg, form, staffOk ? staff : null, {
				course_id: courseId,
				program_id: programId || undefined,
				custom,
				...captcha.payload,
			}, kind);
			// Máy chủ trả cùng 1 hình dạng cho mọi trường hợp (không lộ CCCD / mã nhân viên đã có hay chưa)
			// Chỉ gửi loại thuộc bộ hồ sơ hiện tại: file chọn trước khi đổi sang khóa / đối tượng khác
			// (vd CCHN của khóa ĐTLT rồi chuyển sang đợt GPHN) máy chủ sẽ từ chối cả lượt
			const wanted = new Set(
				rules ? attachmentKindsFor(rules.attachments, form.source as RegistrationSource, courseKind).map((k) => k.key) : [],
			);
			const sendFiles = Object.fromEntries(
				Object.entries(attachments).filter(([k]) => wanted.has(k as RegistrationFileKind)),
			) as Partial<Record<RegistrationFileKind, File>>;
			const res = await registerCourse(payload, sendFiles);
			// Đơn đăng ký học điền sẵn để tải lại ở màn "thành công" (form sắp bị xóa trắng)
			const application = buildDraftApplication(cfg, form, staffOk ? staff : null, {
				course_id: courseId,
				program_id: programId || undefined,
			}, kind);
			clearDraft(kind);
			// Đăng ký đã ghi xong; cập nhật hồ sơ học viên lỗi thì chỉ báo, không làm hỏng đăng ký
			let profileUpdate: RegisterDone['profileUpdate'];
			if (fromAccount) {
				const sent = payload as unknown as Record<string, string | number | undefined>;
				const data = Object.fromEntries(PROFILE_UPDATE_KEYS.filter((k) => sent[k] !== undefined).map((k) => [k, sent[k] as string | number]));
				try {
					const r = await updateMyRegistrationProfile(data);
					profileUpdate = r
						? { ok: true, skipped: r.skipped.map((x) => x.reason) }
						: { ok: false, message: 'phiên đăng nhập đã hết hạn.' };
				} catch (err) {
					profileUpdate = { ok: false, message: err instanceof Error ? err.message : 'vui lòng thử lại sau.' };
				}
			}
			setDone({
				source: form.source as RegistrationSource,
				name: payload.full_name,
				// Nội viện có email trong hồ sơ nhân sự: thư đi tới email đó (đã che), không phải email nhập trên form
				email: (internal && staffOk && staff?.info.email_masked) || form.email.trim(),
				application,
				course: course.name,
				program: program?.name ?? null,
				start: course.start_date,
				filesFailed: (res.files_failed ?? []).map((f) => f.label),
				zaloUrl: res.zalo_group_url ?? null,
				profileUpdate,
			});
			setForm(EMPTY_FORM);
			setCustomState({});
			setAttachments({});
			setStaff(null);
			window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
		} catch (err) {
			setServerError(err instanceof Error ? err.message : 'Đăng ký thất bại, vui lòng thử lại');
		} finally {
			captcha.reload();
			setSubmitting(false);
		}
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!submitting) void submit();
	};

	// Form dài: Enter trong ô nhập không được gửi cả trang (chỉ nút "Gửi đăng ký" mới gửi)
	const blockEnterSubmit = (e: React.KeyboardEvent<HTMLFormElement>) => {
		const t = e.target as HTMLElement;
		if (e.key === 'Enter' && t instanceof HTMLInputElement && !['submit', 'button', 'checkbox', 'radio'].includes(t.type)) e.preventDefault();
	};

	const restart = () => {
		clearDraft(kind);
		setDone(null);
		setAttachments({});
		setErrors({});
		setServerError('');
		setStaffError('');
		// Đăng ký khóa khác: điền sẵn lại từ hồ sơ (đã cập nhật) của tài khoản
		setPrefilled(false);
		const known = account ?? traineeAccount;
		if (known)
			void getMyRegistrationProfile()
				.catch(() => null)
				.then((p) => {
					if (p) keepProfile(p);
					applyProfile(p ?? known, EMPTY_FORM);
				});
		pickCourse(null);
		window.scrollTo({ top: 0 });
	};

	const discardDraft = () => {
		clearDraft(kind);
		setRestored(false);
		setForm({ ...EMPTY_FORM, source: '' });
		setCustomState({});
		setStaff(null);
		setStaffError('');
		setErrors({});
		setInvoiceOpen(false);
		setAttachments({});
		setPrefilled(false);
		if (account) applyAccount(account, EMPTY_FORM);
		else if (traineeAccount) applyTrainee(traineeAccount, EMPTY_FORM);
		pickCourse(null);
	};

	const changeSource = (source: RegistrationSource) => {
		setForm((f) => ({ ...f, source }));
		if (source === 'internal' && account && !prefilled) applyAccount(account, { ...form, source });
		if (source === 'external' && traineeAccount && !prefilled) applyTrainee(traineeAccount, { ...form, source });
		// Hồ sơ theo từng đối tượng — đổi đối tượng thì bỏ file đã chọn
		setAttachments({});
		// Bộ ô cần khai khác hẳn nhau ⇒ lỗi báo theo đối tượng cũ không còn đúng
		setErrors({});
		setStaffError('');
	};

	if (done) {
		const Success = gphn ? PracticeSuccess : RegisterSuccess;
		return (
			<PublicLayout
				title={pageTitle}
				plain={gphn}
			>
				<Success
					done={done}
					onRestart={restart}
				/>
			</PublicLayout>
		);
	}

	// ─── Giao diện ────────────────────────────────────────────────────────────

	const doneBy: Record<SectionKey, boolean> = {
		course: courseReady,
		who: whoReady,
		info: whoReady && !Object.keys(sectionErrors('info')).length,
		attach: whoReady && !!rules && !Object.keys(sectionErrors('attach')).length,
		rules: form.rules_accepted,
		confirm: !Object.keys(sectionErrors('confirm')).length,
	};
	const sectionDone = SECTIONS.map((x) => doneBy[x.key]);
	const doneCount = sectionDone.filter(Boolean).length;
	const lockedText = internal
		? `Mở sau khi bạn xác nhận mã nhân viên ở mục ${indexOf('who') + 1}.`
		: `Mở sau khi bạn chọn đối tượng ở mục ${indexOf('who') + 1}.`;
	const sec = (key: SectionKey) => ({
		index: indexOf(key),
		title: sectionOf(key).label,
		desc:
			gphn && key === 'attach' && rules
				? `Mỗi ô 1 file PDF, JPG hoặc PNG, tối đa ${rules.attachments.max_size_mb} MB. Phòng Đào tạo dùng các file này để xét duyệt và lưu vào hồ sơ thực hành của bạn.`
				: sectionOf(key).desc,
		done: doneBy[key],
		sheet: gphn,
		locked: (key === 'info' || key === 'attach') && !whoReady ? lockedText : undefined,
	});
	// Mục chưa xong đầu tiên — tô đậm ở cột tóm tắt
	const nextIndex = sectionDone.findIndex((d) => !d);
	const errorCount = Object.values(errors).filter(Boolean).length;
	const courseDesc = course && !gphn
		? course.programs.length > 1
			? 'Khóa học có nhiều chương trình — chọn 1 chương trình bạn muốn theo học.'
			: 'Kiểm tra thông tin khóa học đã chọn.'
		: sectionOf('course').desc;
	// Nội quy + câu cam kết theo loại khóa (trang thực hành: Nội quy thực hành)
	const shownRules = rules && rulesForKind(rules, kind);
	const lockedNote = (
		<div className={s.note}>
			Hoàn tất mục {indexOf('who') + 1} «{sectionOf('who').label}» để điền tiếp phần này
			{form.source === 'internal' ? ' (bấm "Kiểm tra" để xác nhận mã nhân viên).' : '.'}
		</div>
	);

	// Honeypot: field ẩn, người dùng thật không thấy nên luôn để trống
	const honeypot = (
		<div
			className={styles.hp}
			aria-hidden='true'
		>
			<label htmlFor='website'>Website</label>
			<input
				id='website'
				name='website'
				type='text'
				tabIndex={-1}
				autoComplete='off'
				value={form.website}
				onChange={(e) => setField('website', e.target.value)}
			/>
		</div>
	);
	const restoreNotice = restored && (
			<div
				className={s.restoreNotice}
				role='status'
			>
				<span>
					Đã khôi phục thông tin bạn nhập dở trước khi tải lại trang. File đính kèm không được giữ lại — vui lòng chọn lại ở
					mục "Hồ sơ đính kèm".
				</span>
				<button
					type='button'
					className={s.linkBtn}
					onClick={discardDraft}
				>
					Xóa và nhập lại từ đầu
				</button>
			</div>
		);
	const body = (
		<RegisterProvider
			value={{
				cfg,
				form,
				errors,
				setField,
				traineeTypes,
				isKnown,
				kind,
				practiceDurations: rules?.by_course_kind?.gphn?.practice_durations,
			}}
		>
			<div className={gphn ? undefined : s.sections}>
				<Section
					{...sec('course')}
					title={course && !gphn ? 'Khóa học & chương trình' : sectionOf('course').label}
					desc={courseDesc}
				>
					{gphn ? (
						<PracticeRoundPicker
							rounds={courses}
							loading={loading}
							loadError={loadError}
							linkMissing={linkMissing}
							linkedId={linkedId}
							roundId={courseId}
							programId={programId}
							onPick={pickCourse}
							error={errors.course ?? errors.program}
						/>
					) : (
						<StepCourse
							courses={courses}
							loading={loading}
							loadError={loadError}
							linkMissing={linkMissing}
							course={course}
							programId={programId}
							query={courseQuery}
							onQuery={setCourseQuery}
							onPickCourse={pickCourse}
							onPickProgram={(id) => {
								if (course) choose(course, id);
								clearError('program');
							}}
							error={errors.course ?? errors.program}
						/>
					)}
				</Section>

				<Section {...sec('who')}>
					<StepWho
						kind={kind}
						form={form}
						onSource={changeSource}
						onField={(key, value) => {
							setField(key, value);
							setStaffError('');
							clearError('staff');
						}}
						staff={staff}
						staffOk={staffOk}
						fromAccount={fromAccount}
						checking={checkingStaff}
						onCheck={() => void checkStaff()}
						staffError={staffError}
						errors={errors}
					/>
				</Section>

				<Section {...sec('info')}>
					{whoReady ? (
						<StepInfo
							staff={staffOk ? staff : null}
							fromAccount={fromAccount}
							onReveal={(k: InfoKey) => {
								setRevealed((r) => new Set(r).add(k));
								// Mở ô rồi đưa con trỏ vào luôn
								window.setTimeout(() => document.getElementById(`f-${k}`)?.focus(), 0);
							}}
							idIssuePlaces={rules?.id_issue_places ?? []}
							custom={custom}
							onCustom={setCustom}
							invoiceOpen={invoiceOpen}
							onInvoiceOpen={setInvoiceOpen}
						/>
					) : (
						lockedNote
					)}
				</Section>

				<Section {...sec('attach')}>
					{!whoReady ? (
						lockedNote
					) : !rules ? (
						<div
							id='f-attachments'
							className={s.note}
							role={errors.attachments || rulesError ? 'alert' : 'status'}
						>
							{rulesError || errors.attachments || 'Đang tải danh sách hồ sơ...'}{' '}
							{rulesError && (
								<button
									type='button'
									className={s.linkBtn}
									onClick={loadRules}
								>
									<span className='icon-label'><RefreshSvg aria-hidden='true' />Thử lại</span></button>
							)}
						</div>
					) : (
						<>
							{internal && !courseReady && (
								<div className={s.note}>
									Chọn {gphn ? 'đợt thực hành' : 'khóa học'} ở mục {indexOf('course') + 1} để tải giấy tờ đã điền sẵn thông tin của bạn.
								</div>
							)}
							<StepAttach
								source={form.source as RegistrationSource}
								courseKind={courseKind}
								rules={rules.attachments}
								files={attachments}
								onFile={(kind, file) => {
									setAttachments((a) => {
										const next = { ...a };
										if (file) next[kind] = file;
										else delete next[kind];
										return next;
									});
									clearError(`file_${kind}`);
								}}
								errors={errors}
								nationalId={form.national_id}
								application={
									courseReady && (internal ? staffOk : !!form.full_name.trim())
										? buildDraftApplication(
												cfg,
												form,
												staffOk ? staff : null,
												{
													course_id: courseId,
													program_id: programId || undefined,
												},
												kind,
											)
										: undefined
								}
								proposal={
									staffOk && staff && courseReady
										? {
												course_id: courseId,
												program_id: programId || undefined,
												staff_number: staff.staff_number,
												full_name: staff.info.full_name,
												dob: form.dob || undefined,
											}
										: undefined
								}
							/>
						</>
					)}
				</Section>

				<Section {...sec('rules')}>
					<StepRules
						rules={shownRules}
						title={gphn ? 'Nội quy thực hành' : undefined}
						flat={gphn}
						loadError={rulesError}
						onRetry={loadRules}
						accepted={form.rules_accepted}
						onAccept={(v) => {
							setForm((f) => ({ ...f, rules_accepted: v }));
							clearError('rules');
						}}
						error={errors.rules}
					/>
				</Section>

				<Section {...sec('confirm')}>
					<StepConfirm
						form={form}
						captchaField={captcha.field}
						consent={shownRules?.consent ?? null}
						onChange={(patch) => {
							setForm((f) => ({ ...f, ...patch }));
							clearError(...Object.keys(patch));
						}}
						errors={errors}
					/>
				</Section>
			</div>
		</RegisterProvider>
	);

	if (gphn) {
		const missingInfo = whoReady ? Object.keys(sectionErrors('info')).length : 0;
		const fileKinds = rules && whoReady ? attachmentKindsFor(rules.attachments, form.source as RegistrationSource, 'gphn').filter((k) => k.required) : [];
		const confirmLeft = Object.keys(sectionErrors('confirm')).length;
		// Mục lục: câu trả lời đang có của từng mục, chưa có thì nói còn thiếu gì
		const railValue: Record<SectionKey, string> = {
			course: program ? programShortName(program.name) : course && courseReady ? course.name : 'Chưa chọn',
			who: !form.source
				? 'Chưa chọn'
				: !internal
					? 'Ngoại viện'
					: staffOk
						? `Nội viện, ${form.full_name.trim()}`
						: 'Nội viện, chưa xác nhận mã',
			info: !whoReady ? 'Chưa mở' : missingInfo ? `Còn ${missingInfo} ô cần điền` : form.full_name.trim() || 'Đủ thông tin',
			attach: !whoReady
				? 'Chưa mở'
				: `${fileKinds.filter((k) => attachments[k.key]).length}/${fileKinds.length} giấy tờ bắt buộc`,
			rules: form.rules_accepted ? 'Đã cam kết' : 'Chưa cam kết',
			confirm: confirmLeft ? `Còn ${confirmLeft} ô cần tích` : 'Sẵn sàng gửi',
		};
		const next = nextIndex >= 0 && nextIndex < COUNT - 1 ? { index: nextIndex, label: sections[nextIndex].label } : null;
		return (
			<PublicLayout
				plain
				title={pageTitle}
			>
				<div className={p.layout}>
					<PracticeRail
						items={sections.map((x, i) => ({ key: x.key, label: x.label, value: railValue[x.key], done: sectionDone[i] }))}
						active={activeIndex}
						onGo={scrollToSection}
					/>
					<form
						onSubmit={(e) => {
							e.preventDefault();
							if (submitting) return;
							if (next) goNext(next.index);
							else void submit();
						}}
						onKeyDown={blockEnterSubmit}
						noValidate
						className={`${s.wizard} ${s.sheet} ${p.sheet}`}
					>
						{honeypot}
						{restoreNotice}
						{body}
						<PracticeActionBar
							done={sectionDone}
							next={next}
							submitting={submitting}
							serverError={serverError}
							errorCount={errorCount}
						/>
					</form>
				</div>
			</PublicLayout>
		);
	}

	return (
		<PublicLayout
			plain
			title={pageTitle}
			subtitle='Điền các mục trên cùng một trang rồi bấm "Gửi đăng ký". Thông tin bạn nhập được giữ lại nếu lỡ tải lại trang.'
		>
			<div className={s.layout}>
				<form
					onSubmit={handleSubmit}
					onKeyDown={blockEnterSubmit}
					noValidate
					className={s.wizard}
				>
					{honeypot}

					<div className={s.stepTop}>
						<div className={s.stepCount}>
							Đã xong {doneCount} / {COUNT} mục
						</div>
						<div
							className={s.progress}
							role='progressbar'
							aria-label='Tiến độ đăng ký'
							aria-valuemin={0}
							aria-valuemax={COUNT}
							aria-valuenow={doneCount}
							aria-valuetext={`Đã xong ${doneCount} trên ${COUNT} mục`}
						>
							<div
								className={s.progressBar}
								style={{ width: `${(doneCount / COUNT) * 100}%` }}
							/>
						</div>
					</div>

					{restoreNotice}

					{body}

					<div className={s.actionBar}>
						{serverError && (
							<div
								className={s.serverError}
								role='alert'
							>
								<AlertSvg /> {serverError}
							</div>
						)}
						{!serverError && errorCount > 0 && (
							<div
								className={s.errorSummary}
								role='alert'
							>
								<AlertSvg /> Còn {errorCount} mục chưa đúng. Các ô có chữ đỏ cần được sửa.
							</div>
						)}
						<div className={s.actionRow}>
							{/* Còn mục chưa xong (trừ mục ký cuối): lối tắt tới mục đó — trước chỉ có nút "Gửi đăng ký",
							    bấm sớm thì chỉ nhận một loạt lỗi mà không biết bắt đầu sửa ở đâu */}
							{nextIndex >= 0 && nextIndex < COUNT - 1 ? (
								<button
									type='button'
									className={s.nextLink}
									onClick={() => scrollToSection(nextIndex)}
								>
									Còn {COUNT - doneCount} mục · Tới mục {nextIndex + 1}: {sections[nextIndex].label}
								</button>
							) : (
								<span className={s.submitNote}>
									Mục có dấu <span className={styles.required}>*</span> là bắt buộc.
								</span>
							)}
							<button
								type='submit'
								className={s.submitBtn}
								disabled={submitting}
							>
								<SendSvg />
								{submitting ? 'Đang gửi...' : 'Gửi đăng ký'}
							</button>
						</div>
					</div>
				</form>

				<aside
					className={s.summary}
					aria-label='Tóm tắt đăng ký'
				>
					<h2 className={s.summaryTitle}>Tóm tắt đăng ký</h2>
					<dl className={s.summaryList}>
						<div>
							<dt>Khóa học</dt>
							<dd className={course ? '' : s.muted}>{course?.name ?? 'Chưa chọn'}</dd>
						</div>
						{!!course?.programs.length && (
							<div>
								<dt>Chương trình</dt>
								<dd className={program ? '' : s.muted}>{program?.name ?? 'Chưa chọn'}</dd>
							</div>
						)}
						{course?.start_date && (
							<div>
								<dt>Khai giảng</dt>
								<dd>{formatDateOr(course.start_date)}</dd>
							</div>
						)}
						{course?.enrollment_end_date && (
							<div>
								<dt>Hạn đăng ký</dt>
								<dd>{formatDateOr(course.enrollment_end_date)}</dd>
							</div>
						)}
						{!!program?.tuition_fee && (
							<div>
								<dt>Học phí</dt>
								<dd>{Number(program.tuition_fee).toLocaleString('vi-VN')} đ</dd>
							</div>
						)}
						<div>
							<dt>Học viên</dt>
							<dd className={form.full_name.trim() ? '' : s.muted}>{form.full_name.trim() || 'Chưa nhập'}</dd>
						</div>
					</dl>
					<ol className={s.checklist}>
						{sections.map((st, i) => {
							const ok = sectionDone[i];
							return (
								<li
									key={st.label}
									className={`${s.checkItem} ${ok ? s.checkDone : ''} ${i === nextIndex ? s.checkCurrent : ''}`}
								>
									<button
										type='button'
										className={s.checkBtn}
										onClick={() => scrollToSection(i)}
									>
										<span className={s.checkDot}>{ok && <CheckSmSvg />}</span>
										{st.label}
										{ok && <span className={s.srOnly}> (đã xong)</span>}
									</button>
								</li>
							);
						})}
					</ol>
				</aside>
			</div>
		</PublicLayout>
	);
}
