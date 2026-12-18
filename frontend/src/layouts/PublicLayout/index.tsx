import React, { useEffect, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import Logo from '../../assets/logo.png';
import { MAIN_ID, SkipLink } from '../components/SkipLink';
import { usePublicFeatures } from '../../features/public/hooks/usePublicFeatures';
import styles from './PublicLayout.module.css';

export type PublicSection = 'training' | 'research';

// Mỗi mảng một menu riêng: học viên đăng ký khóa học không thấy mục nghiên cứu
// khoa học và ngược lại. Ba nhãn đào tạo dùng y hệt ở màn đăng nhập và tiêu đề trang
// (Đăng ký khóa học · Theo dõi đơn đăng ký · Tra cứu điểm và chứng chỉ).
const SECTIONS: Record<
	PublicSection,
	{ sub: string; nav: readonly (readonly [string, string])[]; other: readonly [string, string] }
> = {
	training: {
		sub: 'Cổng thông tin đào tạo',
		// Chân trang dẫn sang cổng còn lại — hai cổng công khai không có lối qua lại nhau
		other: ['/de-xuat-de-tai', 'Cổng nghiên cứu khoa học'],
		nav: [
			['/dang-ky-khoa-hoc', 'Đăng ký khóa học'],
			['/dang-ky-thuc-hanh', 'Đăng ký thực hành'],
			['/tra-cuu-don-dang-ky', 'Theo dõi đơn đăng ký'],
			['/tra-cuu-ket-qua', 'Tra cứu điểm và chứng chỉ'],
			['/cong-khai-dao-tao', 'Chương trình và kế hoạch'],
		],
	},
	research: {
		sub: 'Cổng nghiên cứu khoa học',
		other: ['/dang-ky-khoa-hoc', 'Cổng thông tin đào tạo'],
		nav: [
			['/de-xuat-de-tai', 'Đăng ký đề tài'],
			['/tra-cuu-ho-so', 'Tra cứu hồ sơ đề tài'],
			['/thu-vien-de-tai', 'Thư viện đề tài'],
		],
	},
};

interface PublicLayoutProps {
	title: string;
	subtitle?: string;
	/** Mảng của trang — quyết định menu hiển thị (mặc định: đào tạo) */
	section?: PublicSection;
	/** Trang đứng riêng (vd. đăng ký hội nghị qua QR): không menu, không nút đăng nhập */
	bare?: boolean;
	/** Trang tự chia nội dung thành các khối có viền → layout không đóng khung ngoài
	 *  (tránh khối lồng khối), tiêu đề nằm thẳng trên nền trang */
	plain?: boolean;
	children: React.ReactNode;
}

// Layout tối giản cho cổng công khai (đăng ký khóa học, tra cứu kết quả) —
// không sidebar admin, không yêu cầu đăng nhập. Tách hẳn khỏi AdminLayout để
// tránh lộ điều hướng nội bộ cho người ngoài hệ thống.
export default function PublicLayout({ title, subtitle, section = 'training', bare, plain, children }: PublicLayoutProps) {
	const { sub, other } = SECTIONS[section];
	// Công tắc Thông tư 32 tắt ⇒ ẩn trang công khai chương trình và kế hoạch
	const { tt32 } = usePublicFeatures();
	const nav = SECTIONS[section].nav.filter(([to]) => tt32 || to !== '/cong-khai-dao-tao');
	// Điện thoại: hàng tab cuộn ngang ⇒ đưa tab của trang đang mở vào tầm nhìn (trước: "Tra c…" bị khuất)
	const { pathname } = useLocation();
	const navRef = useRef<HTMLElement>(null);
	useEffect(() => {
		const box = navRef.current;
		const el = box?.querySelector<HTMLElement>('[aria-current="page"]');
		if (!box || !el || box.scrollWidth <= box.clientWidth) return;
		const offset = el.getBoundingClientRect().left - box.getBoundingClientRect().left;
		box.scrollLeft += offset - (box.clientWidth - el.offsetWidth) / 2;
	}, [pathname]);
	const brand = (
		<>
			<img
				src={Logo}
				alt='Logo'
				className={styles.brandLogo}
			/>
			<div className={styles.brandText}>
				<div className={styles.brandName}>Bệnh viện Hữu nghị Đa khoa Nghệ An</div>
				<div className={styles.brandSub}>{sub}</div>
			</div>
		</>
	);
	return (
		<div className={styles.wrapper}>
			<SkipLink />
			<header className={styles.header}>
				<div className={styles.headerInner}>
					{bare ? (
						<div className={styles.brand}>{brand}</div>
					) : (
						<>
							<Link
								to='/'
								className={styles.brand}
							>
								{brand}
							</Link>
							<Link
								to='/login'
								className={styles.navLinkPrimary}
							>
								Đăng nhập<span className={styles.hideXs}> hệ thống</span>
							</Link>
							<nav
								ref={navRef}
								className={styles.nav}
							>
								{nav.map(([to, label]) => (
									<NavLink
										key={to}
										to={to}
										className={({ isActive }) =>
											isActive ? `${styles.navLink} ${styles.navLinkActive}` : styles.navLink
										}
									>
										{label}
									</NavLink>
								))}
							</nav>
						</>
					)}
				</div>
			</header>

			<main
				id={MAIN_ID}
				tabIndex={-1}
				className={styles.main}
			>
				<div className={plain ? `${styles.card} ${styles.cardPlain}` : styles.card}>
					<h1 className={styles.title}>{title}</h1>
					{subtitle && <p className={styles.subtitle}>{subtitle}</p>}
					{children}
				</div>
			</main>

			<footer className={styles.footer}>
				© {new Date().getFullYear()} Bệnh viện Hữu nghị Đa khoa Nghệ An — Phòng CNTT
				{!bare && (
					<>
						{' · '}
						<Link
							to={other[0]}
							className={styles.footerLink}
						>
							{other[1]}
						</Link>
					</>
				)}
			</footer>
		</div>
	);
}
