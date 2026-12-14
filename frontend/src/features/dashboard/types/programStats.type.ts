/** GET /dashboard/program-stats — dashboardProgramStats.js */
export type DossierStatus = 'draft' | 'appraising' | 'issued' | 'suspended';

export interface ProgramStatRow {
	id: string;
	code: string | null;
	name: string;
	version: string | null;
	training_type_id: string | null;
	training_type_name: string | null;
	dossier_status: DossierStatus;
	lessons: number;
	theory_hours: number;
	practice_hours: number;
	courses: number;
	open_courses: number;
	trainees: number;
	documents: number;
	downloads: number;
}

export interface ProgramStats {
	kpi: {
		programs: number;
		programs_in_use: number;
		programs_open: number;
		programs_without_docs: number;
		programs_without_lessons: number;
		lessons: number;
		lessons_active: number;
		lessons_unlinked: number;
		theory_hours: number;
		practice_hours: number;
		program_documents: number;
		course_documents: number;
		documents: number;
		downloads: number;
	};
	by_type: { id: string | null; name: string; programs: number; courses: number; trainees: number }[];
	by_status: { status: DossierStatus; cnt: number }[];
	programs: ProgramStatRow[];
	top_documents: {
		kind: 'program' | 'course';
		id: string;
		title: string;
		downloads: number;
		owner_id: string;
		owner_name: string;
	}[];
}
