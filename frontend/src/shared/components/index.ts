/* Barrel dùng chung cho toàn bộ component tái sử dụng.
 * Import gọn:  import { Badge, EmptyState, Pagination } from '@/shared/components'; */

export { Badge } from './Badge';
export { badgeTone } from './Badge/badgeTone';
export type { BadgeTone } from './Badge/badgeTone';

export { EmptyState, TableEmpty } from './EmptyState';
export { ErrorState, TableError } from './ErrorState';
export { Tabs } from './Tabs';
export type { TabItem, TabsProps } from './Tabs';
export { Card } from './Card';

export { Button } from './Button';
export { Modal, ModalActions, ModalCancelButton, ConfirmDeleteModal } from './Modal';
export { UnsavedChangesModal } from './Modal/UnsavedChangesModal';
export { Drawer, DrawerSection, DrawerFields } from './Drawer';
export {
	ConfirmDialog,
	PromptDialog,
	DialogHost,
	confirmDialog,
	alertDialog,
	promptDialog,
} from './Dialog';
export type {
	ConfirmDialogProps,
	PromptDialogProps,
	ConfirmDialogOptions,
	AlertDialogOptions,
	PromptDialogOptions,
} from './Dialog';
export { Can } from './Can';

/* Nặng (docx-preview / dompurify / html5-qrcode) — import trực tiếp theo đường dẫn, không qua barrel:
 *   import { FileViewerModal } from '@/shared/components/FileViewerModal';
 *   import RichTextEditor from '@/shared/components/RichTextEditor';
 *   import { QrScanner } from '@/shared/components/QrScanner'; */

export { FormField } from './Input/FormField';
export { markFieldControl } from './Input/fieldControl';
export type { FieldControlProps } from './Input/fieldControl';
export { Toggle } from './Input/Toggle';
export { ToggleField } from './Input/ToggleField';
export { HelpTip } from './HelpTip';
export { DatePicker } from './Input/DatePicker';
export { TimePicker } from './Input/TimePicker';
export { MultiSelect } from './Input/MultiSelect';
export { SearchableSelect } from './Input/SearchableSelect';
export { FileDropzone } from './Input/FileDropzone';
export { QuestionImageField, QuestionImageView } from './QuestionImage';
export { QuestionText } from './QuestionImage/QuestionText';

export { Pagination } from './Table/Pagination';
export {
	SelectCheckbox,
	SelectionBar,
	BulkButton,
	BulkDeleteModal,
	BulkBar,
} from './Table/RowSelect';
export type { RowSelectionLike } from './Table/RowSelect';
export { SearchInput, SelectionCount, RowAction, RowActions } from './Table/TableToolbar';
export { ToolButton, TableTools, ToolMenu } from './Table/TableTools';
export type { ToolItem, ToolButtonProps } from './Table/TableTools';

export {
	Skeleton,
	SkeletonTable,
	SkeletonCard,
	InlineLoading,
} from './Loading/Skeleton';
export { default as PageLoading } from './Loading';

export { FileCheckNote } from './FileCheckNote';
export { FILE_CHECK_DISCLAIMER } from './FileCheckNote/fileCheck.constants';
export type { DocCheckLevel, DocFileCheck, DocSignatureCheck, SignatureWarningCode } from './FileCheckNote';
