import { apiClient } from '../../../shared/api/axios';
import type { TrainingStats } from '../types/trainingDashboard.type';
import type { ProgramStats } from '../types/programStats.type';

export const getTrainingStats = () => apiClient.get<TrainingStats>('/dashboard/training-stats');
export const getProgramStats = () => apiClient.get<ProgramStats>('/dashboard/program-stats');
