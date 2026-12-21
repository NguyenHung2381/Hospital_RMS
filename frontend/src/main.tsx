import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './app/App';
import { initMobileTableCards } from './shared/utils/mobileTableCards';
import { reloadOnce } from './shared/utils/reloadOnce';
import { initSelectAutoWidth } from './shared/utils/selectAutoWidth';
import './styles/global.css';

// Stylesheet chèn bằng JS không chặn vẽ trang: Google Fonts chậm/bị chặn thì
// trang vẫn hiện ngay với font dự phòng, font thật đổi vào khi tải xong (swap).
const fontLink = document.createElement('link');
fontLink.rel = 'stylesheet';
fontLink.href =
	'https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Literata:opsz,wght@7..72,600&display=swap';
document.head.append(fontLink);

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element not found');

// Chunk ngoài các trang (thư viện nạp lúc bấm nút) bị cũ; chunk của trang: app/router/routePrefetch
window.addEventListener('unhandledrejection', (event) => {
	if (
		!/Failed to fetch dynamically imported module/i.test(
			String(event.reason?.message ?? event.reason),
		)
	)
		return;
	reloadOnce();
});

initMobileTableCards();
initSelectAutoWidth();

createRoot(rootElement).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
