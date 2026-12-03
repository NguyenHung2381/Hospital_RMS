import { useEffect, useMemo, useRef, useState, Fragment } from "react";
import { TraineeDocStateBadge } from "../../trainee/components/TraineeDocState";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
	ArrowRSvg,
	BookOpenSvg,
	CalendarSvg,
	CheckSvg,
	DownloadSvg,
	EditSvg,
	FileTextSvg,
	FingerprintSvg,
	LayersSvg,
	LinkSvg,
	PlusSvg,
	TrashSvg,
	UploadSvg,
	UsersSvg,
	XSvg,
} from "@/assets/icons";
import {
  RowAction,
  RowActions,
  SearchInput,
  SelectionCount,
  TableEmpty,
} from "@/shared/components";
import sel from "@/shared/components/Table/RowSelect.module.css";
import {
  BulkButton,
  SelectCheckbox,
} from "@/shared/components/Table/RowSelect";
import { usePermission } from "@/shared/hooks/usePermission";
import { useRowSelection } from "@/shared/hooks/useRowSelection";
import { formatDateOr, formatDateRange } from "@/shared/utils";
import type { EnrollCandidate } from "../hooks/useCourseDetail";
import type { RegisterResult } from "../api/courseApi";
import {
  ENROLLMENT_STATUS_CFG,
  PROGRESS_LABEL,
  type Course,
  type CourseProgramLink,
  type ProgramClass,
  type Enrollment,
  type EnrollmentStatus,
} from "../types/course.type";
import { EnrollmentDetailModal } from "./EnrollmentDetailModal";
import { CourseProposalsModal } from "./CourseProposalsModal";
import { EnrollmentExportModal } from "./EnrollmentExportModal";
import { Badge, TableTools, confirmDialog, type BadgeTone } from "@/shared/components";
import { Tabs } from "@/shared/components/Tabs";
import { AddEnrollmentPanel, type RecentAdd } from "./AddEnrollmentPanel";
import { PracticeBookImportModal } from "./PracticeBookImportModal";
import { EnrollmentImportModal } from "./EnrollmentImportModal";
import { savePracticeBook } from "../utils/practiceDocuments";
import {
  addClass,
  autoArrangeCourse,
  cancelOpenClass,
  moveToClass,
  removeClass,
  removeEnrollment,
} from "../api/courseApi";
import { canAddClass, classesOf, classLabel, classOfEnrollment } from "../utils/programClass";
import { REGISTRATION_FILE_LABELS } from "../api/registrationApi";
import { ClassDatesModal } from "./ClassDatesModal";
import { ClassZaloGroupModal } from "./ClassZaloGroupModal";
import { MoveClassModal } from "./MoveClassModal";
import { WaitlistCandidatesPanel } from "./WaitlistCandidatesPanel";
import { ProgramFilter } from "./ProgramFilter";
import { showToast } from "@/shared/utils/feedback";
import styles from "../pages/Courses.module.css";
import tbl from "@/shared/components/Table/Table.module.css";
import { CustomValuesInline, useFormConfig } from "@/shared/formConfig";
import { useClientPaging } from "@/shared/hooks/useClientPaging";
import { Pagination } from "@/shared/components/Table/Pagination";
import { attendanceDeviceApi } from "@/features/attendance-device/api/attendanceDeviceApi";
import { programLabel } from "@/shared/utils/helper";
import { traineeDetailState } from "../../trainee/utils/detailNav";

/** Bỏ dấu + chữ thường để tìm "nguyen van" khớp "Nguyễn Văn". */
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

/** 1 lựa chọn lọc theo chương trình; key "" = ghi danh chưa chọn / chương trình đã gỡ khỏi khóa. */
type ProgramChip = {
  key: string;
  code: string | null;
  name: string;
  count: number;
  /** Khóa ĐTLT / CTCV: sĩ số lớp của chương trình (xem CourseProgramLink.class_rule). */
  link?: CourseProgramLink;
};

/** Nhóm học viên (select ở hàng lọc): tách người mới đăng ký (chờ duyệt) khỏi người đã được phê duyệt. */
type ListView = EnrollmentStatus | "all";
const LIST_VIEWS: { key: ListView; label: string; /** Ẩn lựa chọn khi không có ai. */ optional?: boolean }[] = [
  { key: "pending", label: "Đăng ký chờ duyệt" },
  { key: "approved", label: "Đã phê duyệt" },
  { key: "waitlisted", label: "Chờ xếp lớp (lớp đã đầy)", optional: true },
  { key: "rejected", label: "Từ chối / Hủy duyệt", optional: true },
  { key: "all", label: "Tất cả" },
];
const isListView = (v: string | null): v is ListView =>
  LIST_VIEWS.some((t) => t.key === v);

/** Bản khai (form /dang-ky-khoa-hoc) còn thiếu hồ sơ bắt buộc — cả nội viện lẫn ngoại viện.
 *  null = không có bản khai, đã đủ hồ sơ, hoặc đơn đã xử lý xong (đã duyệt / từ chối: không
 *  nộp bổ sung được nữa — đơn gửi trước khi bắt buộc hồ sơ không bị gắn nhãn thiếu). */
type RegState = "dossier";
const regMissing = (e: Enrollment): RegState | null => {
  const r = e.registration;
  const open = e.status === "pending" || e.status === "waitlisted";
  return r && open && !r.has_dossier ? "dossier" : null;
};
const REG_STATE_TEXT: Record<RegState, string> = {
  dossier: "Thiếu hồ sơ",
};
/** Đăng ký chờ duyệt tách theo người phải làm tiếp: cán bộ duyệt, hay học viên còn phải nộp hồ sơ
 *  (bản khai thiếu hồ sơ bắt buộc). null = không phải đăng ký chờ duyệt. */
type PendingSplit = "staff" | "trainee";
const pendingSplitOf = (e: Enrollment): PendingSplit | null =>
  e.status !== "pending" ? null : regMissing(e) ? "trainee" : "staff";
const PENDING_SPLITS: { key: PendingSplit | null; label: string }[] = [
  { key: null, label: "Tất cả chờ duyệt" },
  { key: "staff", label: "Cần cán bộ duyệt" },
  { key: "trainee", label: "Chờ học viên nộp hồ sơ" },
];

/** Lọc nguồn học viên: nội viện (nhân viên bệnh viện) / ngoại viện. */
type OriginFilter = "internal" | "external";
const matchOrigin = (e: Enrollment, o: OriginFilter | null) =>
  o === null || e.is_internal === (o === "internal");

/** Lớp đã mở chưa / đủ sĩ số chờ mở — kèm câu giải thích cho dòng gợi ý.
 *  k: 1 lớp của chương trình (chương trình có thể mở thêm lớp — many = có hơn 1 lớp). */
const classState = (l: CourseProgramLink, k: ProgramClass, many: boolean) => {
  const open = !!k.class_opened_at;
  const ready = !open && k.class_approved >= l.class_min;
  const full = l.class_max != null && k.class_approved >= l.class_max;
  const max = l.class_max != null ? `, tối đa ${l.class_max}` : "";
  const fullNote = full
    ? many
      ? " (đã đầy)"
      : " (đã đầy: nội viện duyệt thêm vào danh sách chờ, ngoại viện không nhận thêm)"
    : "";
  const name = many ? `Lớp ${k.class_no}: ` : "";
  return {
    open,
    ready,
    full,
    /** Nhãn ngắn cho badge trạng thái. */
    label: open ? "Đã mở lớp" : ready ? "Đủ sĩ số, chờ mở" : "Chưa mở lớp",
    tone: (open ? "green" : ready ? "amber" : "gray") as BadgeTone,
    /** Sĩ số: đã mở → so với tối đa; chưa mở → so với tối thiểu. */
    count: open
      ? l.class_max != null
        ? `${k.class_approved}/${l.class_max} học viên`
        : `${k.class_approved} học viên`
      : `${k.class_approved}/${l.class_min} học viên tối thiểu${l.class_max != null ? ` · tối đa ${l.class_max}` : ""}`,
    text: open
      ? `${name}Đã mở lớp — ${k.class_approved} học viên${max}${fullNote}`
      : ready
        ? `${name}Đủ sĩ số — ${k.class_approved}/${l.class_min} học viên tối thiểu${max}${fullNote}. Bấm "Mở lớp" để xếp lịch học`
        : `${name}Chưa mở lớp — mới ${k.class_approved}/${l.class_min} học viên tối thiểu, chưa xếp lịch được${max}`,
  };
};

/** Câu trạng thái từng lớp của chương trình (tooltip ô lọc chương trình). */
const classTexts = (l: CourseProgramLink) => {
  const all = classesOf(l);
  return all.map((k) => classState(l, k, all.length > 1).text);
};
/** Trạng thái lớp ngắn gọn cho lựa chọn lọc chương trình. */
const classShort = (l: CourseProgramLink) => {
  const all = classesOf(l);
  if (all.length > 1)
    return `${all.length} lớp, ${all.filter((k) => k.class_opened_at).length} đã mở`;
  const st = classState(l, all[0], false);
  return st.open
    ? "Đã mở lớp"
    : st.ready
      ? "Đủ sĩ số, chờ mở"
      : `Chưa mở ${all[0].class_approved}/${l.class_min}`;
};

export function EnrollmentsTab({
  enrollments: allEnrollments,
  scopeProgramId,
  trainees,
  course,
  programLinks,
  busy,
  onRegister,
  onDecide,
  onDecideBulk,
  onRemove,
  onSaved,
}: {
  enrollments: Enrollment[];
  /** Đang làm việc trong 1 chương trình (trang chi tiết khóa → chọn chương trình): danh sách, số đếm
   *  và ghi danh chỉ trong chương trình này; ẩn bộ lọc chương trình. */
  scopeProgramId?: string;
  trainees: EnrollCandidate[];
  course: Course | null;
  /** Chương trình của khóa — học viên chọn 1 khi ghi danh. */
  programLinks: CourseProgramLink[];
  busy: boolean;
  onRegister: (
    traineeId: string,
    programId?: string,
    label?: string,
  ) => Promise<{ ok: true; result: RegisterResult } | { ok: false; error: string }>;
  onDecide: (enrollmentId: string, status: EnrollmentStatus) => void;
  /** Trả về id các đăng ký xử lý thất bại (được giữ lại trong lựa chọn để thử lại). */
  onDecideBulk: (
    enrollmentIds: string[],
    status: EnrollmentStatus,
  ) => Promise<string[]>;
  onRemove: (enrollmentId: string) => void;
  /** Gọi sau khi sửa hồ sơ ghi danh — nạp lại danh sách. */
  onSaved: () => void;
}) {
  const enrollments = useMemo(
    () =>
      scopeProgramId
        ? allEnrollments.filter((e) => e.program_id === scopeProgramId)
        : allEnrollments,
    [allEnrollments, scopeProgramId],
  );
  const [detailId, setDetailId] = useState<string | null>(null);
  // Mở hồ sơ thẳng vào tab Vòng thực hành (nút "Xếp lịch" trên dòng chưa xếp)
  const [detailTab, setDetailTab] = useState<"rotations" | "registration" | undefined>();
  const navigate = useNavigate();
  // Khóa GPHN: hồ sơ làm ở trang "Hồ sơ thực hành GPHN" (tự lưu, chọn danh mục) — không mở modal
  const openDetail = (id: string, tab?: "rotations" | "registration") => {
    if (course?.is_rolling) {
      navigate(`/admin/practice-records/${id}${tab ? `?tab=${tab}` : ""}`);
      return;
    }
    setDetailTab(tab);
    setDetailId(id);
  };
  const canViewTrainee = usePermission().has("trainees:read");
  const [bookOpen, setBookOpen] = useState(false);
  // Nhập danh sách học viên từ Excel: dòng chưa có hồ sơ sẽ tạo hồ sơ ⇒ cần thêm quyền nhập học viên
  const perms = usePermission();
  const canImportList = perms.has("courses:update") && perms.has("trainees:import");
  const canImportBook = canImportList && perms.has("trainees:read_sensitive");
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Máy chấm công vân tay: gửi học viên đã duyệt xuống máy ngay (không chờ job 5 phút)
  const canSyncDevices = usePermission().has("attendance_devices:manage");
  const [syncingDevices, setSyncingDevices] = useState(false);
  const syncDevices = async () => {
    setSyncingDevices(true);
    try {
      const r = await attendanceDeviceApi.syncAll();
      showToast(
        "success",
        r.queued
          ? `Đã xếp ${r.queued} lệnh — máy chấm công nhận trong ít phút`
          : "Máy chấm công đã có đủ học viên",
      );
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : "Đồng bộ máy chấm công thất bại");
    } finally {
      setSyncingDevices(false);
    }
  };
  const [arranging, setArranging] = useState(false);
  const [proposalsOpen, setProposalsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  // Nhóm chờ duyệt: lọc theo người phải làm tiếp (cán bộ duyệt / học viên nộp hồ sơ)
  const [regFilter, setRegFilter] = useState<PendingSplit | null>(null);
  const [adding, setAdding] = useState(enrollments.length === 0);
  const detail = enrollments.find((e) => e.id === detailId) ?? null;
  const [search, setSearch] = useState("");
  const counts = useMemo(() => {
    const c: Partial<Record<EnrollmentStatus, number>> = {};
    for (const en of enrollments) c[en.status] = (c[en.status] ?? 0) + 1;
    return c;
  }, [enrollments]);
  const viewCount = (v: ListView) =>
    v === "all" ? enrollments.length : (counts[v] ?? 0);
  // Nhóm đang xem nằm trên URL (?list=) để tải lại trang vẫn giữ.
  // Mặc định: Đã phê duyệt; khóa chưa duyệt ai mà có người chờ thì mở nhóm chờ duyệt.
  const [params, setParams] = useSearchParams();
  const listParam = params.get("list");
  const view: ListView = isListView(listParam)
    ? listParam
    : !counts.approved && counts.pending
      ? "pending"
      : "approved";
  const viewOptions = LIST_VIEWS.filter(
    (t) => !t.optional || viewCount(t.key) > 0 || t.key === view,
  );
  // Lọc chương trình cũng nằm trên URL (?program=) — chọn chương trình ở phần tóm tắt khóa sẽ mở sẵn.
  // null = mọi chương trình; "" = chưa chọn chương trình (URL: _none)
  const programParam = params.get("program");
  const programFilter =
    scopeProgramId ??
    (programParam === null ? null : programParam === "_none" ? "" : programParam);
  const setUrlParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        if (value === null) p.delete(key);
        else p.set(key, value);
        return p;
      },
      { replace: true },
    );
  const setProgramFilter = (v: string | null) => {
    if (!scopeProgramId)
      setParams(
        (p) => {
          if (v === null) p.delete("program");
          else p.set("program", v === "" ? "_none" : v);
          // Lớp thuộc chương trình cũ ⇒ bỏ lọc lớp
          p.delete("class");
          return p;
        },
        { replace: true },
      );
  };
  // Lọc theo lớp (?class=2) — chỉ có nghĩa khi đang xem 1 chương trình (có nhiều lớp),
  // hoặc khóa chỉ có 1 chương trình
  const classParam = params.get("class");
  const classFilter =
    (programFilter || programLinks.length === 1) && classParam && Number(classParam) > 0
      ? Number(classParam)
      : null;
  const matchClass = (e: Enrollment, no: number | null) =>
    no === null || (e.class_no ?? null) === no;
  // Lọc nội / ngoại viện (?origin=internal|external)
  const originParam = params.get("origin");
  // Trả về chuỗi hằng (không trả lại originParam) để React Compiler biết đây là giá trị nguyên thủy —
  // nếu không nó coi originFilter có thể bị matchOrigin() sửa và bỏ qua useMemo bên dưới.
  const originFilter: OriginFilter | null =
    originParam === "internal" ? "internal" : originParam === "external" ? "external" : null;

  // Ghi danh chưa chọn chương trình / chương trình đã gỡ khỏi khóa gom vào key ""
  const programKey = useMemo(() => {
    const linked = new Set(programLinks.map((p) => p.program_id));
    return (e: Enrollment) =>
      e.program_id && linked.has(e.program_id) ? e.program_id : "";
  }, [programLinks]);
  // Số trên select nhóm theo chương trình đang lọc, để khớp số dòng trong bảng.
  const scopedCount = (v: ListView) =>
    enrollments.filter(
      (e) =>
        (programFilter === null || programKey(e) === programFilter) &&
        matchOrigin(e, originFilter) &&
        (v === "all" || e.status === v),
    ).length;

  // Chương trình ghi danh = chương trình đang lọc ở bảng (khóa chỉ 1 chương trình thì chọn sẵn):
  // chọn lớp ở khung thêm học viên thì bảng lọc theo lớp đó ⇒ thấy ngay người vừa thêm.
  const programId =
    programLinks.length === 1
      ? programLinks[0].program_id
      : programLinks.some((l) => l.program_id === programFilter)
        ? (programFilter as string)
        : "";

  // Lọc theo nhóm + từ khóa (chưa lọc nguồn / chương trình).
  const searched = useMemo(() => {
    const q = normalize(search.trim());
    return enrollments.filter(
      (en) =>
        (view === "all" || en.status === view) &&
        (!regFilter || pendingSplitOf(en) === regFilter) &&
        (!q ||
          normalize(
            `${en.trainee_name} ${en.trainee_id} ${en.practice_code ?? ""} ${en.trainee_phone ?? ""} ${en.trainee_email ?? ""}`,
          ).includes(q)),
    );
  }, [enrollments, search, view, regFilter]);
  // Đếm đăng ký chờ duyệt theo người phải làm tiếp — cùng phạm vi chương trình / nguồn với số ở ô chọn nhóm
  const splitCount = (k: PendingSplit | null) =>
    k === null
      ? scopedCount("pending")
      : enrollments.filter(
          (e) =>
            pendingSplitOf(e) === k &&
            (programFilter === null || programKey(e) === programFilter) &&
            matchOrigin(e, originFilter),
        ).length;
  // Nhắc cạnh tiêu đề (đang xem nhóm khác): ưu tiên số đơn cán bộ phải duyệt
  const staffPending = enrollments.filter((e) => pendingSplitOf(e) === "staff").length;
  const hasInternalRegistrations = enrollments.some(
    (e) => e.registration?.source === "internal",
  );
  // Số trên select nội / ngoại viện: theo nhóm + từ khóa + chương trình đang lọc.
  const originCount = (o: OriginFilter | null) =>
    searched.filter(
      (e) =>
        matchOrigin(e, o) &&
        (programFilter === null || programKey(e) === programFilter),
    ).length;
  // + lọc nguồn (chưa lọc chương trình) — dùng để đếm số trên từng chip.
  const matches = useMemo(
    () => searched.filter((e) => matchOrigin(e, originFilter)),
    [searched, originFilter],
  );

  const filtered = useMemo(
    () =>
      programFilter === null && classFilter === null
        ? matches
        : matches.filter(
            (e) =>
              (programFilter === null || programKey(e) === programFilter) &&
              matchClass(e, classFilter),
          ),
    [matches, programFilter, programKey, classFilter],
  );

  // Lựa chọn lọc theo chương trình kèm số học viên khớp từ khóa/trạng thái.
  const chips = useMemo(() => {
    const count = (key: string) =>
      matches.filter((e) => programKey(e) === key).length;
    const list: ProgramChip[] = programLinks.map((p) => ({
      key: p.program_id,
      code: p.program_code,
      name: p.program_name,
      count: count(p.program_id),
      link: p.class_rule ? p : undefined,
    }));
    if (enrollments.some((e) => programKey(e) === ""))
      list.push({ key: "", code: null, name: "Chưa chọn chương trình", count: count("") });
    return list;
  }, [programLinks, matches, enrollments, programKey]);
  // Chương trình có học viên lên trước.
  const sortedChips = [...chips].sort((a, b) => +(b.count > 0) - +(a.count > 0));
  const selectedChip = chips.find((c) => c.key === programFilter);
  const showPrograms = chips.length > 1 && !scopeProgramId;
  // Chương trình cố định (scopeProgramId) không tính là "đang lọc".
  const programFiltered = programFilter !== null && !scopeProgramId;
  const filterActive =
    !!search.trim() ||
    programFiltered ||
    originFilter !== null ||
    regFilter !== null;
  const onlyProgramFilter =
    programFiltered && !search.trim() && originFilter === null;
  // Chỉ đang chọn 1 nhánh của nhóm chờ duyệt (không tìm / lọc nguồn) ⇒ báo nhánh đó trống
  const onlySplitFilter = regFilter !== null && !search.trim() && originFilter === null;
  // Nhóm chỉ có 1 trạng thái thì cột Trạng thái thừa — chỉ giữ ở "Danh sách chờ" (vị trí chờ) và "Tất cả".
  const showStatusCol = view === "waitlisted" || view === "all";
  // Đang lọc 1 chương trình (hoặc khóa chỉ 1 chương trình) thì bỏ cột Chương trình — tiến độ dời xuống dưới tên.
  const showProgramCol = chips.length > 1 && programFilter === null;
  // Chờ duyệt / chờ xếp lớp: cần ngày đăng ký + tình trạng hồ sơ; đã phê duyệt: lớp + thời gian học.
  const showRegDateCol = view !== "approved";
  const showDocCol = view === "pending" || view === "waitlisted";
  const showStudyCol = view === "approved" || view === "all";
  const colCount =
    5 +
    (showProgramCol ? 1 : 0) +
    (showRegDateCol ? 1 : 0) +
    (showDocCol ? 1 : 0) +
    (showStudyCol ? 1 : 0) +
    (showStatusCol ? 1 : 0);
  const classRule = programLinks.some((l) => l.class_rule);
  const anyManyClasses = programLinks.some((l) => l.class_rule && classesOf(l).length > 1);
  // Lớp đang xem: đang lọc 1 chương trình, hoặc khóa chỉ có 1 chương trình.
  const focusLink =
    programLinks.length === 1
      ? programLinks[0]
      : programLinks.find((l) => l.program_id === programFilter);
  const focusClasses = focusLink?.class_rule ? classesOf(focusLink) : [];
  const manyClasses = focusClasses.length > 1;
  // Mọi lớp đã đầy ⇒ được "Mở thêm lớp"
  const allFull = !!focusLink && canAddClass(focusLink);
  const perm = usePermission();
  const canOpenClass = perm.has("courses:update");
  const canMoveClass = perm.has("courses:approve");
  // Hộp thoại mở lớp / sửa ngày học của 1 lớp đang xem
  const [classModal, setClassModal] = useState<{
    mode: "open" | "dates";
    cls: ProgramClass;
  } | null>(null);
  // Hộp thoại nhóm Zalo của 1 lớp đang xem
  const [zaloClass, setZaloClass] = useState<ProgramClass | null>(null);
  /** Lớp của học viên — chỉ ghi khi chương trình có nhiều lớp ("Lớp 2"). */
  const classTagOf = (en: Enrollment) => {
    if (en.status !== "approved" || !en.program_id) return null;
    const l = programLinks.find((x) => x.program_id === en.program_id);
    if (!l?.class_rule || classesOf(l).length < 2) return null;
    return classOfEnrollment(l, en.class_id);
  };
  /** Thời gian học của 1 học viên: ngày riêng của hồ sơ (GPHN) → ngày học của lớp → ngày khóa.
   *  Chương trình xét lớp mà lớp chưa đặt ngày / chưa biết lớp nào ⇒ chưa có (không mượn ngày khóa). */
  const studyPeriodOf = (
    en: Enrollment,
  ): { start: string | null; end: string | null; source: string | null } => {
    if (en.start_date || en.end_date)
      return { start: en.start_date, end: en.end_date, source: "Lịch riêng của hồ sơ" };
    const none = { start: null, end: null, source: null };
    if (course?.is_rolling) return none;
    const l = en.program_id ? programLinks.find((x) => x.program_id === en.program_id) : undefined;
    if (l) {
      // Nhiều lớp mà chưa duyệt thì chưa vào lớp nào
      const known = en.status === "approved" || classesOf(l).length < 2;
      const k = known ? classOfEnrollment(l, en.class_id) : null;
      if (k && (k.class_start || k.class_end))
        return {
          start: k.class_start,
          end: k.class_end,
          source: classesOf(l).length > 1 ? `Ngày học của lớp ${k.class_no}` : "Ngày học của lớp",
        };
      if (l.class_rule) return none;
    }
    return { start: course?.start_date ?? null, end: course?.end_date ?? null, source: "Ngày của khóa" };
  };
  /** Chương trình của học viên khi đổi lớp được: đã duyệt, chương trình có từ 2 lớp. */
  const moveLinkOf = (en: Enrollment) => {
    if (!canMoveClass || en.status !== "approved" || !en.program_id) return null;
    const l = programLinks.find((x) => x.program_id === en.program_id);
    return l?.class_rule && classesOf(l).length > 1 ? l : null;
  };
  // Hộp thoại đổi lớp của 1 học viên
  const [moveTarget, setMoveTarget] = useState<{
    en: Enrollment;
    link: CourseProgramLink;
  } | null>(null);

  const pg = useClientPaging(filtered);
  const visibleIds = useMemo(() => pg.paged.map((e) => e.id), [pg.paged]);
  const rowSel = useRowSelection(visibleIds);
  const resetPage = () => pg.setPage(1);
  const changeView = (v: ListView) => {
    setUrlParam("list", v);
    if (v !== "pending") setRegFilter(null);
    rowSel.clearSelection();
    resetPage();
  };

  // ── Thêm học viên: cột "Vừa ghi danh" + đưa dòng vừa thêm ra cho thấy ──
  const [recent, setRecent] = useState<RecentAdd[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  // Dòng đang tô sáng; jumpId = còn chờ nhảy tới trang chứa dòng (danh sách có thể chưa nạp lại xong).
  const [flash, setFlash] = useState<{ id: string; scroll: boolean } | null>(null);
  const [jumpId, setJumpId] = useState<string | null>(null);
  if (jumpId) {
    const idx = filtered.findIndex((e) => e.id === jumpId);
    if (idx >= 0) {
      setJumpId(null);
      const page = pg.pageSize ? Math.floor(idx / pg.pageSize) + 1 : 1;
      if (page !== pg.safePage) pg.setPage(page);
    }
  }
  useEffect(() => {
    if (!flash || jumpId) return;
    if (flash.scroll)
      document
        .querySelector(`[data-enrollment-id="${flash.id}"]`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
    const t = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(t);
  }, [flash, jumpId]);
  useEffect(() => {
    if (adding) panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [adding]);

  /** Đổi bộ lọc ít nhất có thể để đăng ký hiện trong bảng, nhảy tới trang chứa nó và tô sáng. */
  const reveal = (
    t: { id: string; programKey: string; status: EnrollmentStatus; isInternal: boolean; text: string },
    scroll: boolean,
  ) => {
    setParams(
      (p) => {
        if (programFilter !== null && programFilter !== t.programKey)
          p.set("program", t.programKey || "_none");
        if (view !== "all" && view !== t.status) p.set("list", t.status);
        if (originFilter !== null && (originFilter === "internal") !== t.isInternal)
          p.delete("origin");
        return p;
      },
      { replace: true },
    );
    const q = normalize(search.trim());
    if (q && !normalize(t.text).includes(q)) setSearch("");
    setJumpId(t.id);
    setFlash({ id: t.id, scroll });
  };
  const revealEnrollment = (id: string) => {
    const en = enrollments.find((e) => e.id === id);
    if (!en) return;
    reveal(
      {
        id,
        programKey: programKey(en),
        status: en.status,
        isInternal: en.is_internal,
        text: `${en.trainee_name} ${en.trainee_id} ${en.practice_code ?? ""} ${en.trainee_phone ?? ""} ${en.trainee_email ?? ""}`,
      },
      true,
    );
  };

  const addCandidate = async (c: EnrollCandidate) => {
    const prog = programLinks.find((l) => l.program_id === programId);
    const res = await onRegister(
      c.id,
      programId || undefined,
      prog ? `${c.full_name} → ${prog.program_code ?? prog.program_name}` : c.full_name,
    );
    setRecent((r) => [
      {
        key: `${Date.now()}-${c.id}`,
        name: c.full_name,
        programText: prog ? programLabel(prog) : null,
        ...(res.ok
          ? {
              enrollmentId: res.result.id,
              status: res.result.status,
              waitlistPosition: res.result.waitlist_position,
            }
          : { error: res.error }),
      },
      ...r,
    ]);
    // Đang thêm liên tục ⇒ không cuộn trang (giữ ô tìm kiếm trong tầm mắt), chỉ tô sáng dòng mới.
    if (res.ok)
      reveal(
        {
          id: res.result.id,
          programKey: prog ? programId : "",
          status: res.result.status,
          isInternal: c.is_internal,
          text: `${c.full_name} ${c.sub}`,
        },
        false,
      );
  };

  // Hàng loạt: duyệt áp cho người chờ duyệt / bị từ chối; từ chối (hủy duyệt) áp cho người chưa bị từ chối.
  const selectedWith = (statuses: EnrollmentStatus[]) =>
    enrollments
      .filter((e) => statuses.includes(e.status) && rowSel.selectedIds.has(e.id))
      .map((e) => e.id);
  const selectedToApprove = selectedWith(["pending", "rejected"]);
  const selectedToReject = selectedWith(["pending", "approved", "waitlisted"]);
  // Tên nút theo người đang chọn: toàn người đã duyệt ⇒ "Hủy duyệt"; toàn người bị từ chối ⇒ "Duyệt lại".
  const allSelected = (ids: string[], status: EnrollmentStatus) =>
    ids.length > 0 &&
    ids.every((id) => enrollments.find((e) => e.id === id)?.status === status);
  const approveVerb = allSelected(selectedToApprove, "rejected") ? "Duyệt lại" : "Duyệt";
  const rejectVerb = allSelected(selectedToReject, "approved") ? "Hủy duyệt" : "Từ chối";

  const bulkDecide = async (status: "approved" | "rejected") => {
    const ids = status === "approved" ? selectedToApprove : selectedToReject;
    const verb = status === "approved" ? approveVerb : rejectVerb;
    const ok = await confirmDialog({
      title: `${verb} học viên đã chọn?`,
      message: `${verb} ${ids.length} học viên đã chọn?`,
      confirmLabel: verb,
      tone: status === "rejected" ? "danger" : "default",
    });
    if (!ok) return;
    const failed = await onDecideBulk(ids, status);
    rowSel.clearSelection();
    failed.forEach(rowSel.toggleSelect);
  };

  /** Hủy duyệt người đã duyệt (đăng ký cho vui / không đến học) — hỏi lại vì học viên sẽ nhận email. */
  const unapprove = async (en: Enrollment) => {
    const ok = await confirmDialog({
      title: "Hủy duyệt học viên?",
      message: `Hủy duyệt ${en.trainee_name}? Học viên chuyển sang nhóm "Từ chối / Hủy duyệt" và nhận email thông báo (nếu có email).`,
      confirmLabel: "Hủy duyệt",
      tone: "danger",
    });
    if (ok) onDecide(en.id, "rejected");
  };

  /** Xóa một ghi danh — kéo theo điểm danh/điểm của học viên trong khóa, không hoàn tác được. */
  const confirmRemove = async (en: Enrollment) => {
    const ok = await confirmDialog({
      title: "Xóa ghi danh?",
      message: `Xóa ${en.trainee_name} khỏi khóa học? Điểm danh và dữ liệu học tập của học viên trong khóa này cũng bị xóa, không khôi phục được.`,
      confirmLabel: "Xóa ghi danh",
      tone: "danger",
    });
    if (ok) onRemove(en.id);
  };

  /** Từ chối một đăng ký — học viên nhận email thông báo nên hỏi lại trước. */
  const confirmReject = async (en: Enrollment) => {
    const ok = await confirmDialog({
      title: "Từ chối đăng ký?",
      message: `Từ chối ${en.trainee_name}? Học viên nhận email thông báo (nếu có email).`,
      confirmLabel: "Từ chối",
      tone: "danger",
    });
    if (ok) onDecide(en.id, "rejected");
  };

  const bulkRemove = async (ids: string[]) => {
    let failed = 0;
    // Giữ lý do của lỗi đầu tiên (vd đã cấp giấy chứng nhận nên không xóa được)
    let reason = "";
    for (const id of ids)
      await removeEnrollment(id).catch((err) => {
        failed++;
        if (!reason && err instanceof Error) reason = ` — ${err.message}`;
      });
    if (failed)
      showToast(
        "error",
        `Không xóa được ${failed}/${ids.length} đăng ký${reason}`,
      );
    onSaved();
  };

  // Khóa GPHN: duyệt xong mới xếp lịch — hồ sơ đã duyệt, đang học, có chương trình mà chưa có vòng.
  const needsSchedule = (en: Enrollment) =>
    !!course?.is_rolling &&
    en.status === "approved" &&
    en.progress_status === "in_progress" &&
    !!en.program_id &&
    en.rotation_total === 0;
  const unscheduled = enrollments.filter(needsSchedule).length;

  const autoArrange = async () => {
    if (!course) return;
    setArranging(true);
    try {
      const { arranged, failed } = await autoArrangeCourse(course.id);
      showToast(
        failed.length ? "error" : "success",
        [
          arranged
            ? `Đã xếp lịch ${arranged} hồ sơ`
            : "Không có hồ sơ đã duyệt nào chưa xếp lịch",
          ...failed.slice(0, 3),
          failed.length > 3 ? `… và ${failed.length - 3} hồ sơ khác` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      );
      if (arranged) onSaved();
    } catch (err) {
      showToast(
        "error",
        err instanceof Error ? err.message : "Tự xếp thất bại",
      );
    } finally {
      setArranging(false);
    }
  };

  /** Hủy mở lớp (bấm nhầm / lớp không tổ chức được): lớp về "chờ mở", học viên giữ nguyên. */
  const [cancellingClass, setCancellingClass] = useState(false);
  const cancelClass = async (k: ProgramClass) => {
    if (!course || !focusLink) return;
    const label = classLabel(focusLink, k);
    const ok = await confirmDialog({
      title: "Hủy mở lớp?",
      message: `Hủy mở lớp ${label}? Lớp quay về trạng thái chờ mở, học viên vẫn giữ chỗ và nhận email báo tạm hoãn (nếu có email).`,
      confirmLabel: "Hủy mở lớp",
      tone: "danger",
    });
    if (!ok) return;
    setCancellingClass(true);
    try {
      await cancelOpenClass(course.id, focusLink.program_id, k.id);
      showToast("success", `Đã hủy mở lớp ${label}`);
      onSaved();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Hủy mở lớp thất bại");
    } finally {
      setCancellingClass(false);
    }
  };

  /** Mở thêm lớp: mọi lớp của chương trình đã đầy ⇒ thêm lớp, người chờ của khóa chuyển vào. */
  const [classBusy, setClassBusy] = useState(false);
  const addExtraClass = async () => {
    if (!course || !focusLink) return;
    const label = focusLink.program_code ?? focusLink.program_name;
    const waiting = focusLink.class_course_waiting ?? 0;
    const ok = await confirmDialog({
      title: "Mở thêm lớp?",
      message: `Mở lớp ${focusClasses.length + 1} cho chương trình ${label}.${
        waiting
          ? ` ${Math.min(waiting, focusLink.class_max ?? waiting)} người trong danh sách chờ của khóa sẽ được chuyển vào lớp mới (ai chờ lâu vào trước) và nhận email báo.`
          : " Hiện chưa có ai trong danh sách chờ của khóa — người được duyệt tiếp theo sẽ vào lớp mới."
      } Lớp mới cũng phải đủ sĩ số tối thiểu rồi bấm "Mở lớp" mới xếp lịch được.`,
      confirmLabel: "Mở thêm lớp",
    });
    if (!ok) return;
    setClassBusy(true);
    try {
      const r = await addClass(course.id, focusLink.program_id);
      showToast(
        "success",
        `Đã mở thêm lớp ${r.class_no}${r.moved ? ` — chuyển ${r.moved} người chờ vào lớp` : ""}`,
      );
      onSaved();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Mở thêm lớp thất bại");
    } finally {
      setClassBusy(false);
    }
  };
  /** Xóa lớp mở thêm (chưa mở): học viên của lớp về danh sách chờ rồi được xếp vào lớp còn chỗ. */
  const removeExtraClass = async (k: ProgramClass) => {
    if (!course || !focusLink) return;
    const ok = await confirmDialog({
      title: `Xóa lớp ${k.class_no}?`,
      message: k.class_approved
        ? `${k.class_approved} học viên của lớp ${k.class_no} sẽ quay về danh sách chờ (giữ thứ tự chờ) — lớp khác còn chỗ thì được xếp vào lại.`
        : `Lớp ${k.class_no} chưa có học viên.`,
      confirmLabel: "Xóa lớp",
      tone: "danger",
    });
    if (!ok) return;
    setClassBusy(true);
    try {
      const r = await removeClass(course.id, k.id);
      showToast(
        "success",
        r.waitlisted
          ? `Đã xóa lớp — ${r.waitlisted} học viên về danh sách chờ${r.moved ? `, ${r.moved} người được xếp lại` : ""}`
          : "Đã xóa lớp",
      );
      onSaved();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Xóa lớp thất bại");
    } finally {
      setClassBusy(false);
    }
  };
  /** Học viên đã duyệt đang chọn (chương trình đang xem) chưa ở lớp k. */
  const selectedToMove = (k: ProgramClass) =>
    focusLink
      ? enrollments
          .filter(
            (e) =>
              rowSel.selectedIds.has(e.id) &&
              e.status === "approved" &&
              e.program_id === focusLink.program_id &&
              classOfEnrollment(focusLink, e.class_id).id !== k.id,
          )
          .map((e) => e.id)
      : [];
  const bulkMoveClass = async (k: ProgramClass) => {
    if (!course) return;
    setClassBusy(true);
    try {
      const r = await moveToClass(course.id, k.id, selectedToMove(k));
      showToast("success", `Đã chuyển ${r.moved} học viên sang lớp ${r.class_no}`);
      rowSel.clearSelection();
      onSaved();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Chuyển lớp thất bại");
    } finally {
      setClassBusy(false);
    }
  };

  /** Dòng trạng thái + thao tác của 1 lớp (Mở lớp / ngày học / Hủy mở / Xóa lớp mở thêm). */
  const renderClassNote = (l: CourseProgramLink, k: ProgramClass) => {
    const st = classState(l, k, manyClasses);
    const dates = formatDateRange(k.class_start, k.class_end);
    // Ghi chú phụ (dòng 2): khi đầy ở chương trình 1 lớp, hoặc chưa đủ sĩ số
    const hint =
      st.full && !manyClasses
        ? "Đã đầy: nội viện duyệt thêm vào danh sách chờ, ngoại viện không nhận thêm."
        : !st.open && !st.ready
          ? "Chưa đủ sĩ số tối thiểu nên chưa xếp lịch học được."
          : null;
    // Nhóm Zalo đặt được ở mọi trạng thái lớp ⇒ cán bộ sửa được khóa là luôn có thao tác
    const hasActions = canOpenClass;
    const hasZalo = !!(k.zalo_group_url || k.zalo_qr);
    return (
      <div key={k.id} className={styles.classBar}>
        <div className={styles.classBarMain}>
          <div className={styles.classBarInfo}>
            {manyClasses && <span className={styles.classBarName}>Lớp {k.class_no}</span>}
            <Badge tone={st.tone} dot>
              {st.label}
            </Badge>
            <span className={styles.classFact}>
              <UsersSvg aria-hidden />
              {st.count}
              {st.full && <Badge tone="amber">Đã đầy</Badge>}
            </span>
            {(dates || st.open) && (
              <span className={`${styles.classFact} ${dates ? "" : styles.classFactMuted}`}>
                <CalendarSvg aria-hidden />
                {/* formatDateRange có thể trả "Từ …"/"Đến …" — hạ chữ đầu khi ghép sau "Học" */}
                {dates ? `Học ${dates.replace(/^(Từ|Đến) /, (m) => m.toLowerCase())}` : "Chưa đặt ngày học"}
              </span>
            )}
            {hasZalo && (
              <span className={styles.classFact}>
                <LinkSvg aria-hidden />
                Có nhóm Zalo
              </span>
            )}
          </div>
          {hint && <div className={styles.classBarHint}>{hint}</div>}
        </div>
        {hasActions && (
          <div className={styles.classBarActions}>
            {st.ready && (
              <button
                type="button"
                className={styles.classOpenBtn}
                onClick={() => setClassModal({ mode: "open", cls: k })}
              >
                Mở lớp{manyClasses ? ` ${k.class_no}` : ""}
              </button>
            )}
            {st.open && (
              <button
                type="button"
                className={styles.classActBtn}
                onClick={() => setClassModal({ mode: "dates", cls: k })}
              >
                {k.class_start ? <EditSvg aria-hidden /> : <CalendarSvg aria-hidden />}
                {k.class_start ? "Sửa ngày học" : "Đặt ngày học"}
              </button>
            )}
            {st.open && (
              <button
                type="button"
                className={styles.classActBtnDanger}
                disabled={cancellingClass}
                onClick={() => cancelClass(k)}
              >
                <XSvg aria-hidden />
                {cancellingClass ? "Đang hủy…" : "Hủy mở lớp"}
              </button>
            )}
            <button
              type="button"
              className={styles.classActBtn}
              onClick={() => setZaloClass(k)}
            >
              {hasZalo ? <EditSvg aria-hidden /> : <PlusSvg aria-hidden />}
              {hasZalo ? "Sửa nhóm Zalo" : "Thêm nhóm Zalo"}
            </button>
            {!st.open && k.class_no > 1 && (
              <button
                type="button"
                className={styles.classActBtnDanger}
                disabled={classBusy}
                onClick={() => removeExtraClass(k)}
              >
                <TrashSvg aria-hidden />
                Xóa lớp
              </button>
            )}
          </div>
        )}
      </div>
    );
  };
  /** Người chờ của khóa / lớp đã đầy. withAdd: kèm nút "Mở thêm lớp" (chương trình 1 lớp —
   *  nhiều lớp thì nút nằm cuối thanh tab lớp). */
  const renderWaitingNote = (l: CourseProgramLink, withAdd: boolean) => (
    <div className={styles.classNote}>
      {l.class_course_waiting > 0
        ? `${l.class_course_waiting} người của khóa đang trong danh sách chờ`
        : "Đã đủ sĩ số tối đa"}
      {l.class_waiting > l.class_course_waiting &&
        ` (${l.class_waiting} người chờ chương trình này ở mọi khóa)`}
      {allFull
        ? " — có thể mở thêm lớp cho đợt này."
        : " — lớp còn chỗ sẽ tự gọi người chờ vào."}
      {withAdd && allFull && canOpenClass && (
        <button
          type="button"
          className={styles.classOpenBtn}
          disabled={classBusy}
          onClick={addExtraClass}
        >
          <PlusSvg /> Mở thêm lớp
        </button>
      )}
    </div>
  );

  const exportBook = async () => {
    if (!course) return;
    setExporting(true);
    await savePracticeBook(course.id, course.name);
    setExporting(false);
  };

  // Trường tùy chỉnh của hồ sơ ghi danh (Cấu hình form 'enrollment')
  const customCfg = useFormConfig("enrollment", course?.is_rolling ? "practice" : "course");
  /** Nhãn "Đã sửa n lần" của bản khai — bấm mở lịch sử sửa. */
  const amendTag = (en: Enrollment) =>
    en.registration?.amendments ? (
      <button
        type="button"
        className={styles.regTagBtn}
        title="Người đăng ký đã tự sửa bản khai — bấm để xem lịch sử sửa"
        onClick={() => openDetail(en.id, "registration")}
      >
        <Badge tone="blue">Đã sửa {en.registration.amendments} lần</Badge>
      </button>
    ) : null;
  /** Ô "Tình trạng hồ sơ" (nhóm chờ duyệt / chờ xếp lớp): bản khai còn thiếu gì + hồ sơ PDF của học viên. */
  const dossierCell = (en: Enrollment) => {
    const missing = regMissing(en) && en.registration
      ? en.registration.files_missing.map((k) => REGISTRATION_FILE_LABELS[k] ?? k).join(", ")
      : null;
    return (
      <div className={styles.dossierCell}>
        {missing !== null ? (
          <button
            type="button"
            className={styles.dossierBtn}
            title="Bấm để mở đơn đăng ký"
            onClick={() => openDetail(en.id, "registration")}
          >
            <Badge tone="amber">Chờ học viên nộp hồ sơ</Badge>
            {missing && <span className={tbl.cellSub}>Còn thiếu: {missing}</span>}
          </button>
        ) : en.registration ? (
          <span className={tbl.cellSub}>Đơn đã đủ hồ sơ</span>
        ) : null}
        <span className={styles.dossierTags}>
          <TraineeDocStateBadge state={en.trainee_doc_state} withSubject />
          {amendTag(en)}
        </span>
      </div>
    );
  };
  const renderRow = (en: Enrollment, stt: number, showProgram: boolean) => {
    const cfg = ENROLLMENT_STATUS_CFG[en.status];
    const decidedLabel =
      en.status === "approved"
        ? "Duyệt"
        : en.status === "rejected"
          ? "Từ chối"
          : null;
    const progress = (
      <div className={tbl.cellSub}>
        {en.lesson_total > 0
          ? `${en.lesson_done}/${en.lesson_total} bài · `
          : ""}
        {PROGRESS_LABEL[en.progress_status] ?? ""}
        {needsSchedule(en) && (
          <span className={styles.unscheduled}> · Chưa xếp lịch</span>
        )}
      </div>
    );
    return (
      <tr
        key={en.id}
        data-enrollment-id={en.id}
        className={`${tbl.tr} ${rowSel.isSelected(en.id) ? sel.rowSelected : ""} ${flash?.id === en.id ? styles.rowFlash : ""}`}
      >
        <td className={sel.checkCol}>
          <SelectCheckbox
            title={`Chọn ${en.trainee_name}`}
            checked={rowSel.isSelected(en.id)}
            onChange={() => rowSel.toggleSelect(en.id)}
          />
        </td>
        <td className={`${tbl.td} ${tbl.tdIdx}`}>{stt}</td>
        <td className={tbl.td}>
          <button
            type="button"
            className={styles.nameBtn}
            title={
              canViewTrainee
                ? "Mở hồ sơ học viên (giấy tờ, điểm danh, kết quả các khóa)"
                : "Mở hồ sơ ghi danh"
            }
            onClick={() =>
              canViewTrainee
                ? navigate(`/admin/trainees/${en.trainee_id}`, {
                    state: traineeDetailState("Về danh sách học viên của khóa"),
                  })
                : openDetail(en.id)
            }
          >
            {en.trainee_name}
          </button>
          {(() => {
            // Đang xem 1 tab lớp (hoặc có cột Lớp · Thời gian học) thì nhãn lớp từng dòng là thừa
            const k = classFilter === null && !showStudyCol ? classTagOf(en) : null;
            return k ? (
              <span className={styles.originTag} title="Lớp của học viên trong chương trình">
                Lớp {k.class_no}
              </span>
            ) : null;
          })()}
          <span
            className={`${styles.originTag} ${en.is_internal ? styles.originInternal : styles.originExternal}`}
            title={
              en.is_internal
                ? "Nội viện — nhân viên bệnh viện"
                : "Ngoại viện — học viên ngoài bệnh viện"
            }
          >
            {en.is_internal ? "Nội viện" : "Ngoại viện"}
          </span>
          {!showDocCol && (() => {
            const st = regMissing(en);
            if (!st || !en.registration) return null;
            const missing = en.registration.files_missing
              .map((k) => REGISTRATION_FILE_LABELS[k] ?? k)
              .join(", ");
            return (
              <button
                type="button"
                className={styles.regTagBtn}
                title={`Còn thiếu: ${missing} — bấm để mở đơn đăng ký`}
                onClick={() => openDetail(en.id, "registration")}
              >
                <Badge tone="amber">
                  {REG_STATE_TEXT[st]}
                </Badge>
              </button>
            );
          })()}
          {!showDocCol && amendTag(en)}
          {!showDocCol && (
            <span className={styles.docStateTag}>
              <TraineeDocStateBadge state={en.trainee_doc_state} withSubject />
            </span>
          )}
          {en.practice_code && (
            <div className={tbl.cellSub}>Mã thực hành {en.practice_code}</div>
          )}
          <div className={tbl.cellSub}>
            {en.registration && `Mã đăng ký ${en.registration.code} · `}
            {/* Bản khai / hồ sơ của riêng khóa này — khác hồ sơ cá nhân (bấm tên) */}
            <button
              type="button"
              className={styles.viewFormBtn}
              onClick={() => openDetail(en.id, en.registration ? "registration" : undefined)}
            >
              {en.registration
                ? "Xem đơn"
                : course?.is_rolling
                  ? "Xem hồ sơ thực hành"
                  : "Xem hồ sơ ghi danh"}
            </button>
          </div>
          <CustomValuesInline
            cfg={customCfg}
            data={en.custom}
            className={tbl.cellSub}
          />
          {!showProgram && progress}
        </td>
        {showProgram && (
          <td className={tbl.td}>
            {en.program_name ? (
              <div
                className={styles.progCell}
                title={`${en.program_code ? `${en.program_code} — ` : ""}${en.program_name}`}
              >
                {en.program_code && <b>{en.program_code}</b>} {en.program_name}
              </div>
            ) : (
              "—"
            )}
            {progress}
          </td>
        )}
        <td className={tbl.td}>
          <div>{en.trainee_phone ?? "—"}</div>
          {en.trainee_email && (
            <div className={tbl.cellSub}>{en.trainee_email}</div>
          )}
        </td>
        {showRegDateCol && (
        <td className={tbl.td}>
          {formatDateOr(en.registered_at)}
          {decidedLabel && en.decided_at && (
            <div
              className={tbl.cellSub}
              style={{ whiteSpace: "nowrap" }}
              title={
                [
                  en.decided_by_name && `Người xử lý: ${en.decided_by_name}`,
                  en.note && `Ghi chú: ${en.note}`,
                ]
                  .filter(Boolean)
                  .join("\n") || undefined
              }
            >
              {decidedLabel} {formatDateOr(en.decided_at)}
            </div>
          )}
        </td>
        )}
        {showDocCol && <td className={tbl.td}>{dossierCell(en)}</td>}
        {showStudyCol &&
          (() => {
            const p = studyPeriodOf(en);
            const none = course?.is_rolling ? "Chưa xếp lịch" : "Lớp chưa đặt ngày học";
            const range = formatDateRange(p.start, p.end);
            const k = classFilter === null ? classTagOf(en) : null;
            return (
              <td className={tbl.td} title={p.source ?? none}>
                {k && <div className={styles.studyClass}>Lớp {k.class_no}</div>}
                {/* Xuống dòng (nếu chật, vd thẻ điện thoại) chỉ ở mũi tên — mỗi ngày giữ liền */}
                <div>
                  {range
                    ? range.split(" → ").map((part, i, all) => (
                        <Fragment key={i}>
                          <span style={{ whiteSpace: "nowrap" }}>
                            {part}
                            {i < all.length - 1 ? " →" : ""}
                          </span>
                          {i < all.length - 1 ? " " : ""}
                        </Fragment>
                      ))
                    : <span className={styles.studyNone}>{none}</span>}
                </div>
              </td>
            );
          })()}
        {showStatusCol && (
          <td className={tbl.td}>
            <span
              className={styles.badge}
              style={{ background: cfg.bg, color: cfg.color }}
              title={
                en.decided_by_name
                  ? `Người xử lý: ${en.decided_by_name}`
                  : undefined
              }
            >
              {cfg.label}
            </span>
            {en.waitlist_position != null && (
              <div className={tbl.cellSub}>
                {classRule ? "Chờ khóa sau · " : ""}
                vị trí {en.waitlist_position}
              </div>
            )}
          </td>
        )}
        <td className={`${tbl.td} ${tbl.tdActions}`}>
          <RowActions
            onEdit={() => openDetail(en.id)}
            onDelete={() => void confirmRemove(en)}
          >
            {needsSchedule(en) && (
              <RowAction
                title="Xếp lịch thực hành (khoa, ngày, người hướng dẫn)"
                onClick={() => openDetail(en.id, "rotations")}
              >
                <CalendarSvg />
              </RowAction>
            )}
            {(() => {
              const l = moveLinkOf(en);
              return l ? (
                <RowAction
                  title="Đổi lớp"
                  aria-label={`Đổi lớp cho ${en.trainee_name}`}
                  disabled={busy || classBusy}
                  onClick={() => setMoveTarget({ en, link: l })}
                >
                  <LayersSvg />
                </RowAction>
              ) : null;
            })()}
            {(en.status === "pending" || en.status === "rejected") && (
              <RowAction
                title={en.status === "rejected" ? "Duyệt lại" : "Duyệt"}
                disabled={busy}
                onClick={() => onDecide(en.id, "approved")}
              >
                <CheckSvg />
              </RowAction>
            )}
            {(en.status === "pending" || en.status === "waitlisted") && (
              <RowAction
                title="Từ chối"
                danger
                disabled={busy}
                onClick={() => void confirmReject(en)}
              >
                <XSvg />
              </RowAction>
            )}
            {en.status === "approved" && (
              <RowAction
                title="Hủy duyệt (đăng ký nhưng không đi học)"
                danger
                disabled={busy}
                onClick={() => unapprove(en)}
              >
                <XSvg />
              </RowAction>
            )}
          </RowActions>
        </td>
      </tr>
    );
  };

  return (
    <>
      {adding && (
        <div ref={panelRef}>
          <AddEnrollmentPanel
            candidates={trainees}
            enrollments={allEnrollments}
            programLinks={
              scopeProgramId
                ? programLinks.filter((l) => l.program_id === scopeProgramId)
                : programLinks
            }
            programId={programId}
            onProgramChange={(id) => {
              setProgramFilter(id);
              rowSel.clearSelection();
              resetPage();
            }}
            busy={busy}
            isRolling={course?.is_rolling}
            recent={recent}
            onAdd={addCandidate}
            onReveal={revealEnrollment}
            onClose={() => {
              setAdding(false);
              setRecent([]);
            }}
          />
        </div>
      )}

      {/* Khóa ĐTLT / CTCV: nội viện chờ ở đợt trước cùng chương trình — cán bộ chọn chuyển sang */}
      {classRule && course && <WaitlistCandidatesPanel courseId={course.id} onMoved={onSaved} />}

      <div className={tbl.tableCard}>
        <div className={tbl.tableHeader}>
          <div className={tbl.tableHeaderLeft}>
            <span className={tbl.tableTitle}>Danh sách học viên</span>
            {/* Đang xem nhóm khác mà vẫn có người chờ duyệt ⇒ nhắc, bấm để mở nhóm chờ duyệt */}
            {view !== "pending" && !!counts.pending && (
              <button
                type="button"
                className={styles.pendingAlert}
                onClick={() => changeView("pending")}
              >
                <span className="icon-label">
                  {staffPending
                    ? `${staffPending} đăng ký cần cán bộ duyệt`
                    : `${counts.pending} đăng ký chờ học viên nộp hồ sơ`}
                  <ArrowRSvg aria-hidden="true" />
                </span>
              </button>
            )}
            <SelectionCount
              rowSel={rowSel}
              itemLabel="học viên"
              loading={busy}
              onBulkDelete={bulkRemove}
              extraActions={
                (selectedToApprove.length > 0 ||
                  selectedToReject.length > 0) && (
                  <>
                    {/* Chương trình đang xem có nhiều lớp: chuyển người đã duyệt sang lớp khác */}
                    {manyClasses &&
                      canMoveClass &&
                      focusClasses.map((k) => {
                        const n = selectedToMove(k).length;
                        return n > 0 ? (
                          <BulkButton
                            key={k.id}
                            disabled={busy || classBusy}
                            onClick={() => bulkMoveClass(k)}
                          >
                            Chuyển {n} sang lớp {k.class_no}
                          </BulkButton>
                        ) : null;
                      })}
                    {selectedToApprove.length > 0 && (
                      <BulkButton
                        tone="success"
                        disabled={busy}
                        onClick={() => bulkDecide("approved")}
                      >
                        <CheckSvg /> {approveVerb} đã chọn
                      </BulkButton>
                    )}
                    {selectedToReject.length > 0 && (
                      <BulkButton
                        danger
                        disabled={busy}
                        onClick={() => bulkDecide("rejected")}
                      >
                        <XSvg /> {rejectVerb} đã chọn
                      </BulkButton>
                    )}
                  </>
                )
              }
            >
              {filterActive
                ? `${filtered.length}/${viewCount(view)} học viên`
                : `${viewCount(view)} học viên`}
            </SelectionCount>
          </div>
          <div className={tbl.tableControls}>
            {/* Thao tác phụ là nút icon (tooltip có giải thích), ít dùng thì vào menu "…" */}
            <TableTools
              items={[
                course?.is_rolling && {
                  key: "arrange",
                  label: arranging
                    ? "Đang xếp lịch…"
                    : unscheduled
                      ? `Xếp lịch ${unscheduled} hồ sơ đã duyệt`
                      : "Xếp lịch (không có hồ sơ chờ)",
                  hint: "Mọi hồ sơ đã duyệt, đang học mà chưa có vòng: sinh vòng, xếp lịch so le, chọn khoa và người hướng dẫn đang kèm ít người nhất, sinh mã thực hành",
                  icon: <CalendarSvg />,
                  dot: unscheduled > 0,
                  loading: arranging,
                  disabled: busy || unscheduled === 0,
                  menu: unscheduled === 0,
                  onClick: autoArrange,
                },
                canImportList &&
                  course &&
                  course.status !== "cancelled" && {
                    key: "import",
                    label: "Nhập danh sách Excel",
                    hint: "Ghi danh hàng loạt từ file Excel: khớp học viên có sẵn theo CCCD / mã NV / họ tên, chưa có thì tạo hồ sơ",
                    icon: <UploadSvg />,
                    disabled: busy,
                    onClick: () => setImportOpen(true),
                  },
                course && {
                  key: "export",
                  label: "Xuất danh sách",
                  hint: "Xuất danh sách học viên ra Excel (toàn khóa hoặc theo từng chương trình)",
                  icon: <DownloadSvg />,
                  disabled: busy,
                  onClick: () => setExportOpen(true),
                },
                canSyncDevices &&
                  course && {
                    key: "sync",
                    label: syncingDevices ? "Đang đồng bộ…" : "Đồng bộ máy chấm công",
                    hint: "Gửi học viên đã duyệt của các khóa đang học xuống máy chấm công vân tay (hệ thống cũng tự làm 5 phút/lần)",
                    icon: <FingerprintSvg />,
                    loading: syncingDevices,
                    disabled: busy,
                    onClick: syncDevices,
                  },
                // Sổ khớp học viên theo CCCD ⇒ backend đòi thêm quyền xem CCCD (như xuất sổ)
                course?.is_rolling &&
                  canImportBook && {
                  key: "book-import",
                  label: "Nhập sổ thực hành (Excel)",
                  hint: "Dòng mới chỉ cần thông tin học viên + ngày bắt đầu — hệ thống tự xếp vòng, khoa, người hướng dẫn",
                  icon: <BookOpenSvg />,
                  disabled: busy,
                  menu: true,
                  onClick: () => setBookOpen(true),
                },
                course?.is_rolling && {
                  key: "book-export",
                  label: exporting ? "Đang xuất sổ…" : "Xuất sổ thực hành (Excel)",
                  hint: "Đúng bố cục sổ cũ (gồm cột Ngày/Tháng/Năm, TH1–TH11) để trộn thư như trước",
                  icon: <DownloadSvg />,
                  loading: exporting,
                  disabled: busy || enrollments.length === 0,
                  menu: true,
                  onClick: exportBook,
                },
                hasInternalRegistrations &&
                  course && {
                    key: "proposals",
                    label: "Tờ trình theo khoa",
                    hint: "Nhân viên nội viện đăng ký qua form, gom theo khoa — tải Tờ trình của từng khoa",
                    icon: <FileTextSvg />,
                    menu: true,
                    onClick: () => setProposalsOpen(true),
                  },
              ]}
              primary={
                <button
                  type="button"
                  className={styles.btnPrimary}
                  onClick={() => {
                    if (adding) setRecent([]);
                    setAdding((v) => !v);
                  }}
                >
                  <PlusSvg /> {adding ? "Đóng khung thêm" : "Thêm học viên"}
                </button>
              }
            />
          </div>
        </div>

        {/* Hàng lọc: ô tìm kiếm rộng + nhóm học viên + chương trình */}
        <div className={styles.enrFilters}>
          <div className={styles.enrFilterRow}>
            <div className={styles.enrSearch}>
              <SearchInput
                value={search}
                onChange={(v) => {
                  setSearch(v);
                  resetPage();
                }}
                placeholder="Tìm theo tên, mã học viên, mã thực hành, SĐT, email..."
              />
            </div>
            {/* Tách người mới đăng ký (có thể đăng ký cho vui / không đến) khỏi danh sách đã phê duyệt */}
            <select
              className={`${tbl.filterSelect} ${styles.enrViewSelect}`}
              aria-label="Nhóm học viên"
              value={view}
              onChange={(e) => changeView(e.target.value as ListView)}
            >
              {viewOptions.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label} ({scopedCount(t.key)})
                </option>
              ))}
            </select>
            <select
              className={`${tbl.filterSelect} ${originFilter !== null ? tbl.filterActive : ""}`}
              data-active={originFilter !== null ? "true" : undefined}
              aria-label="Lọc nội viện / ngoại viện"
              value={originFilter ?? "*"}
              onChange={(e) => {
                setUrlParam("origin", e.target.value === "*" ? null : e.target.value);
                rowSel.clearSelection();
                resetPage();
              }}
            >
              <option value="*">Nội + ngoại viện ({originCount(null)})</option>
              <option value="internal">Nội viện ({originCount("internal")})</option>
              <option value="external">Ngoại viện ({originCount("external")})</option>
            </select>
            {showPrograms && (
              <ProgramFilter
                title={
                  selectedChip &&
                  [
                    selectedChip.code ? `${selectedChip.code} — ${selectedChip.name}` : selectedChip.name,
                    ...(selectedChip.link ? classTexts(selectedChip.link) : []),
                  ]
                    .filter(Boolean)
                    .join("\n")
                }
                // key "" (chưa chọn chương trình) đổi thành "_none" — SearchableSelect coi id rỗng là ô trống
                value={programFilter === "" ? "_none" : programFilter}
                onChange={(v) => {
                  setProgramFilter(v === "_none" ? "" : v);
                  resetPage();
                }}
                allLabel={`Tất cả chương trình (${matches.length})`}
                options={sortedChips.map((c) => ({
                  id: c.key || "_none",
                  name: `${c.code ? `${c.code} — ${c.name}` : c.name} (${c.count})${
                    c.link ? ` · ${classShort(c.link)}` : ""
                  }`,
                }))}
              />
            )}
            {filterActive && (
              <button
                type="button"
                className={styles.enrClear}
                onClick={() => {
                  setSearch("");
                  setRegFilter(null);
                  setParams(
                    (p) => {
                      if (!scopeProgramId) p.delete("program");
                      p.delete("origin");
                      return p;
                    },
                    { replace: true },
                  );
                  resetPage();
                }}
              >
                <span className='icon-label'><XSvg aria-hidden='true' />Xóa lọc</span></button>
            )}
          </div>
          {view === "pending" && !!counts.pending && (
            <div
              className={styles.regSummary}
              role="group"
              aria-label="Lọc đăng ký chờ duyệt theo việc cần làm tiếp"
            >
              {PENDING_SPLITS.map((o) => (
                <button
                  key={o.key ?? "all"}
                  type="button"
                  aria-pressed={regFilter === o.key}
                  className={`${styles.regPill} ${regFilter === o.key ? styles.regPillActive : ""}`}
                  onClick={() => {
                    setRegFilter(o.key);
                    rowSel.clearSelection();
                    resetPage();
                  }}
                >
                  {o.label} ({splitCount(o.key)})
                </button>
              ))}
            </div>
          )}
          {/* Chương trình 1 lớp: dòng trạng thái lớp ngay dưới bộ lọc (như trước) */}
          {focusLink && !manyClasses && focusClasses.map((k) => renderClassNote(focusLink, k))}
          {focusLink && !manyClasses && focusClasses.length > 0 && (allFull || focusLink.class_course_waiting > 0) &&
            renderWaitingNote(focusLink, true)}
        </div>

        {/* Chương trình có nhiều lớp (mở thêm lớp): mỗi lớp 1 tab — bảng chỉ còn học viên của lớp đang chọn */}
        {focusLink && manyClasses && (
          <>
            <div className={styles.classTabs}>
              <Tabs
                aria-label="Các lớp của chương trình"
                value={classFilter === null ? "all" : String(classFilter)}
                onChange={(id) => {
                  setUrlParam("class", id === "all" ? null : id);
                  rowSel.clearSelection();
                  resetPage();
                }}
                items={[
                  {
                    id: "all",
                    label: "Tất cả lớp",
                    badge: focusClasses.reduce((n, k) => n + k.class_approved, 0),
                  },
                  ...focusClasses.map((k) => {
                    const st = classState(focusLink, k, true);
                    return {
                      id: String(k.class_no),
                      label: (
                        <>
                          Lớp {k.class_no}
                          <span
                            className={`${styles.classTabDot} ${st.open ? styles.classTabDotOpen : st.ready ? styles.classTabDotReady : ""}`}
                            aria-label={st.open ? "đã mở" : st.ready ? "đủ sĩ số, chờ mở" : "chưa đủ sĩ số"}
                          />
                        </>
                      ),
                      badge: `${k.class_approved}/${focusLink.class_max ?? "∞"}`,
                    };
                  }),
                ]}
              />
              {allFull && canOpenClass && (
                <button
                  type="button"
                  className={styles.classAddBtn}
                  disabled={classBusy}
                  onClick={addExtraClass}
                >
                  <PlusSvg /> Mở thêm lớp
                </button>
              )}
            </div>
            <div className={styles.classPanel}>
              {classFilter === null ? (
                <div className={`${styles.classNote} ${styles.classNoteInfo}`}>
                  {focusClasses.length} lớp · {focusClasses.filter((k) => k.class_opened_at).length} đã mở ·{" "}
                  {focusClasses.reduce((n, k) => n + k.class_approved, 0)} học viên
                  {focusLink.class_max != null && `, tối đa ${focusLink.class_max}/lớp`}. Chọn tab một lớp
                  để mở lớp, đặt ngày học hoặc xóa lớp.
                </div>
              ) : (
                focusClasses
                  .filter((k) => k.class_no === classFilter)
                  .map((k) => renderClassNote(focusLink, k))
              )}
              {focusLink.class_course_waiting > 0 && renderWaitingNote(focusLink, false)}
            </div>
          </>
        )}

        <div className={tbl.tableWrap}>
          <table className={tbl.table}>
            <thead>
              <tr>
                <th className={sel.checkCol}>
                  <SelectCheckbox
                    title="Chọn tất cả đăng ký đang hiển thị"
                    checked={rowSel.allPageSelected}
                    indeterminate={rowSel.somePageSelected}
                    onChange={rowSel.toggleSelectAll}
                  />
                </th>
                <th className={`${tbl.th} ${tbl.thIdx}`}>STT</th>
                <th className={tbl.th}>Học viên</th>
                {showProgramCol && <th className={tbl.th}>Chương trình</th>}
                <th className={tbl.th}>Liên hệ</th>
                {showRegDateCol && <th className={tbl.th}>Ngày đăng ký</th>}
                {showDocCol && <th className={tbl.th}>Tình trạng hồ sơ</th>}
                {showStudyCol && (
                  <th className={tbl.th}>
                    {anyManyClasses && classFilter === null ? "Lớp · Thời gian học" : "Thời gian học"}
                  </th>
                )}
                {showStatusCol && <th className={tbl.th}>Trạng thái</th>}
                <th className={`${tbl.th} ${tbl.thRight}`}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <TableEmpty
                  colSpan={colCount}
                  title={
                    enrollments.length === 0
                      ? "Chưa có học viên"
                      : onlySplitFilter
                        ? regFilter === "trainee"
                          ? "Không có đơn nào chờ học viên nộp hồ sơ"
                          : "Không có đăng ký nào cần cán bộ duyệt"
                      : filterActive && !onlyProgramFilter
                        ? "Không tìm thấy học viên"
                        : view === "pending"
                          ? "Không có đăng ký nào chờ duyệt"
                          : view === "approved"
                            ? "Chưa phê duyệt học viên nào"
                            : onlyProgramFilter
                              ? "Chương trình chưa có học viên"
                              : "Không có học viên"
                  }
                  desc={
                    enrollments.length === 0
                      ? `Bấm “Thêm học viên” để ghi danh học viên vào ${scopeProgramId ? "chương trình" : "khóa"}.`
                      : onlySplitFilter
                        ? undefined
                      : filterActive && !onlyProgramFilter
                        ? "Thử đổi từ khóa hoặc bộ lọc."
                        : view === "approved" && counts.pending
                          ? `Có ${counts.pending} đăng ký đang chờ ở nhóm “Đăng ký chờ duyệt”.`
                          : onlyProgramFilter && view !== "pending"
                            ? "Bấm “Thêm học viên” — chương trình đang chọn được chọn sẵn."
                            : undefined
                  }
                />
              ) : (
                pg.paged.map((en, idx) =>
                  renderRow(en, pg.offset + idx + 1, showProgramCol),
                )
              )}
            </tbody>
          </table>
        </div>
        <Pagination {...pg.pagination} itemLabel="học viên" />
      </div>
      {bookOpen && course && (
        <PracticeBookImportModal
          courseId={course.id}
          onClose={() => setBookOpen(false)}
          onImported={onSaved}
        />
      )}
      {importOpen && course && (
        <EnrollmentImportModal
          courseId={course.id}
          courseName={course.name}
          programLinks={
            scopeProgramId
              ? programLinks.filter((l) => l.program_id === scopeProgramId)
              : programLinks
          }
          programId={scopeProgramId ?? programId ?? null}
          onClose={() => setImportOpen(false)}
          onImported={onSaved}
        />
      )}
      {classModal && course && focusLink && (
        <ClassDatesModal
          courseId={course.id}
          link={focusLink}
          cls={classModal.cls}
          mode={classModal.mode}
          onClose={() => setClassModal(null)}
          onSaved={onSaved}
        />
      )}
      {zaloClass && course && focusLink && (
        <ClassZaloGroupModal
          courseId={course.id}
          link={focusLink}
          cls={zaloClass}
          onClose={() => setZaloClass(null)}
          onSaved={onSaved}
        />
      )}
      {moveTarget && course && (
        <MoveClassModal
          courseId={course.id}
          link={moveTarget.link}
          enrollment={moveTarget.en}
          onClose={() => setMoveTarget(null)}
          onSaved={onSaved}
        />
      )}
      {exportOpen && course && (
        <EnrollmentExportModal
          courseId={course.id}
          courseName={course.name}
          programs={programLinks.map((l) => ({
            id: l.program_id,
            code: l.program_code ?? null,
            name: l.program_name,
          }))}
          onClose={() => setExportOpen(false)}
        />
      )}
      {proposalsOpen && course && (
        <CourseProposalsModal
          courseId={course.id}
          courseName={course.name}
          onClose={() => setProposalsOpen(false)}
        />
      )}
      {detail && (
        <EnrollmentDetailModal
          enrollment={detail}
          initialTab={detailTab}
          course={course}
          programLinks={programLinks}
          onClose={() => setDetailId(null)}
          onSaved={onSaved}
        />
      )}
    </>
  );
}
