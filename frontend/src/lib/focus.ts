import type { ContextualResult, FocusState, LearningGoal } from '@app/shared';
import { api } from './api';

export type GoalRecommendations = ContextualResult & { goal: LearningGoal };

export const fetchFocus = () => api.get<FocusState>('/focus');

export const createGoal = (text: string) => api.post<FocusState>('/focus/goals', { text });

export const editGoal = (goalId: string, text: string) =>
  api.patch<FocusState>(`/focus/goals/${goalId}`, { text });

export const deleteGoal = (goalId: string) => api.delete(`/focus/goals/${goalId}`);

export const setActiveGoal = (goalId: string | null) =>
  api.put<FocusState>('/focus/active', { goalId });

export const fetchGoalRecommendations = (goalId: string) =>
  api.get<GoalRecommendations>(`/focus/recommendations?goalId=${encodeURIComponent(goalId)}`);
