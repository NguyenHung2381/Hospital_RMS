import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { AlertSvg, SearchSvg } from '@/assets/icons';
import PublicLayout from '../../../layouts/PublicLayout';
import { ENROLLMENT_STATUS_CFG, type EnrollmentStatus } from '../../course/types/course.type';
import { formatDateOr } from '../../../shared/utils/formatDate';
import { lookupByNationalId, type LookupResult } from '../api/publicApi';
import styles from './PublicPortal.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { Pagination } from '@/shared/components/Table/Pagination';
import { DatePicker } from '@/shared/components';

// Tra cứu kết quả học tập & chứng chỉ theo họ tên + CCCD + ngày sinh.
// Theo dõi đơn đăng ký (mã đăng ký + CCCD) là trang riêng /tra-cuu-don-dang-ky.
export default function LearningResultLookup() {
	const [params] = useSearchParams();
	const [fullName, setFullName] = useState('');
	const [nationalId, setNationalId] = useState('');
	const [dob, setDob] = useState('');
	const [results, setResults] = useState<LookupResult[] | null>(null);
	const pg = useClientPaging(results ?? []);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');

	const handleSearch = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!fullName.trim()) return setError('Vui lòng nhập họ và tên');
		if (!nationalId.trim()) return setError('Vui lòng nhập số CCCD/CMND');
		if (!dob) return setError('Vui lòng nhập ngày sinh');
		setLoading(true);
		setError('');
		setResults(null);
		try {
			setResults(await lookupByNationalId(nationalId.trim(), dob, fullName.trim()));
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Tra cứu thất bại, vui lòng thử lại');
		} finally {
			setLoading(false);
		}
	};

	// Link cũ /tra-cuu-ket-qua?ma=… hoặc ?tab=don (trước khi tách trang) → chuyển sang trang tra cứu đơn
	const legacyCode = params.get('ma');
	if (legacyCode || params.get('tab') === 'don')
		return (
			<Navigate
				replace
				to={legacyCode ? `/tra-cuu-don-dang-ky?ma=${encodeURIComponent(legacyCode)}` : '/tra-cuu-don-dang-ky'}
			/>
		);

	return (
		<PublicLayout
			title='Tra cứu điểm và chứng chỉ'
			subtitle='Nhập họ tên, số CCCD/CMND và ngày sinh đã dùng khi đăng ký để xem điểm, kết quả học tập và chứng chỉ của các khóa đã học.'
		>
			{error && (
				<div
					className={`${styles.alertBox} ${styles.alertError}`}
					role='alert'
				>
					<AlertSvg /> {error}
				</div>
			)}

			<form
				onSubmit={handleSearch}
				className={`${styles.searchRow} ${styles.searchRowLabeled}`}
			>
				<label className={styles.searchField}>
					<span className={styles.label}>
						Họ và tên <span className={styles.required}>*</span>
					</span>
					<input
						className={styles.input}
						value={fullName}
						onChange={(e) => setFullName(e.target.value)}
						placeholder='VD: Nguyễn Văn An'
						autoComplete='name'
						maxLength={150}
					/>
				</label>
				<label className={styles.searchField}>
					<span className={styles.label}>
						Số CCCD/CMND <span className={styles.required}>*</span>
					</span>
					<input
						className={styles.input}
						value={nationalId}
						onChange={(e) => setNationalId(e.target.value)}
						placeholder='Nhập số CCCD/CMND...'
						inputMode='numeric'
					/>
				</label>
				<label className={`${styles.searchField} ${styles.searchFieldDate}`}>
					<span className={styles.label}>
						Ngày sinh <span className={styles.required}>*</span>
					</span>
					<DatePicker value={dob} onChange={setDob} max={new Date().toISOString().slice(0, 10)} />
				</label>
				<button
					type='submit'
					className={styles.searchBtn}
					disabled={loading}
				>
					<SearchSvg /> {loading ? 'Đang tra cứu...' : 'Tra cứu'}
				</button>
			</form>
			<p className={styles.searchHint}>
				Nhập họ tên, số CCCD/CMND và ngày sinh (ngày/tháng/năm) trùng với thông tin đã khai khi đăng ký khóa học. Họ tên không phân biệt chữ hoa/thường.
				<br />
				Vừa nộp đơn và muốn biết đơn đang ở bước nào, nộp bổ sung hồ sơ? Dùng{' '}
				<Link to='/tra-cuu-don-dang-ky'>Theo dõi đơn đăng ký</Link> (mã đăng ký + số CCCD).
			</p>

			{results && (
				<>
					{results.length === 0 ? (
						<div className={styles.emptyNotice}>Không tìm thấy dữ liệu đăng ký khớp họ tên, số CCCD/CMND và ngày sinh đã nhập.</div>
					) : (
						<div style={{ overflowX: 'auto' }}>
							<table className={styles.resultTable}>
								<thead>
									<tr>
										<th className={tbl.thIdx}>STT</th>
										<th>Họ tên</th>
										<th>Khóa học</th>
										<th>Trạng thái</th>
										<th>Kết quả</th>
										<th>Chứng chỉ</th>
									</tr>
								</thead>
								<tbody>
									{pg.paged.map((r, i) => {
										const cfg = ENROLLMENT_STATUS_CFG[r.enrollment_status as EnrollmentStatus];
										return (
											<tr key={i}>
												<td className={tbl.tdIdx}>{pg.offset + i + 1}</td>
												<td><span className={tbl.cellTitle}>{r.full_name}</span></td>
												<td>{r.course_name}</td>
												<td>
													{cfg ? (
														<span
															className={styles.badge}
															style={{ color: cfg.color, background: cfg.bg }}
														>
															{cfg.label}
														</span>
													) : (
														r.enrollment_status
													)}
												</td>
												<td>{r.result ?? (r.score != null ? String(r.score) : '—')}</td>
												<td>
													{r.cert_no ? (
														<>
															{r.cert_no}
															{r.issue_date && (
																<div className={tbl.dateText}>
																	Cấp ngày {formatDateOr(r.issue_date)}
																</div>
															)}
														</>
													) : (
														'—'
													)}
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
							<Pagination
								{...pg.pagination}
								itemLabel='kết quả'
							/>
						</div>
					)}
				</>
			)}
		</PublicLayout>
	);
}
