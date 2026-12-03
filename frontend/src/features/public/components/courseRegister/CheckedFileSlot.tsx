import type { ComponentProps } from 'react';
import type { RegistrationFileKind } from '../../api/publicApi';
import { useFilePrecheck } from '../../hooks/useFilePrecheck';
import { FileSlot } from './FileSlot';
import { PrecheckNote } from './PrecheckNote';

type Props = ComponentProps<typeof FileSlot> & {
	kind: RegistrationFileKind;
	/** Số CCCD đã khai — máy so với mã QR khi kiểm file CCCD (không đủ 12 số thì bỏ qua) */
	nationalId?: string;
};

/** Ô file + máy đọc ngay file vừa chọn, báo nếu có vẻ nộp nhầm (không chặn gửi) */
export function CheckedFileSlot({ nationalId = '', ...props }: Props) {
	const precheck = useFilePrecheck(props.kind, props.file, /^\d{12}$/.test(nationalId) ? nationalId : '');
	return (
		<FileSlot
			{...props}
			check={<PrecheckNote state={precheck} />}
		/>
	);
}
