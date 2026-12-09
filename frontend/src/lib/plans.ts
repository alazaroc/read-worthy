import type { ReadingPlan } from '@app/shared';
import { api } from './api';

export interface PlanResponse {
  plan: ReadingPlan;
  stale: boolean;
  goalDeleted?: boolean;
}

export interface PlanSummary {
  planId: string;
  goalId: string;
  goalText: string;
  total: number;
  done: number;
  totalMinutes: number;
  updatedAt: string;
}

export const fetchPlans = () => api.get<{ plans: PlanSummary[] }>('/plans');
export const createPlan = (goalId: string) => api.post<PlanResponse>('/plans', { goalId });
export const fetchPlan = (planId: string) => api.get<PlanResponse>(`/plans/${planId}`);
export const refreshPlan = (planId: string) =>
  api.post<PlanResponse>(`/plans/${planId}/refresh`, {});
export const setPlanProgress = (planId: string, documentId: string, done: boolean) =>
  api.put<{ done: string[] }>(`/plans/${planId}/progress`, { documentId, done });
export const deletePlan = (planId: string) => api.delete(`/plans/${planId}`);

/** Markdown notes for a goal (one per document plus the plan index). */
export const fetchGoalMarkdown = (goalId: string) =>
  api.get<{ files: Array<{ path: string; content: string }> }>(
    `/export/markdown?goalId=${encodeURIComponent(goalId)}`
  );
