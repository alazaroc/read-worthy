import type { TopicGroup } from '@app/shared';
import { api } from './api';

export interface TopicsResponse {
  groups: TopicGroup[];
  aliases: Record<string, string>;
}

export const fetchTopics = () => api.get<TopicsResponse>('/topics');

export const saveTopicAliases = (aliases: Record<string, string>) =>
  api.put<{ aliases: Record<string, string> }>('/topics/aliases', { aliases });

// One AI call that can take longer than a normal request. It is never retried blindly.
const ORGANIZE_TIMEOUT_MS = 28_000;

export interface TopicProposal {
  themes: Array<{ name: string; topics: string[] }>;
  /** topic key -> theme name, ready to save with {@link saveTopicAliases}. */
  aliases: Record<string, string>;
}

/** One Bedrock call. Returns a proposal; nothing is saved until the user applies it. */
export const proposeTopicThemes = () =>
  api.post<TopicProposal>('/topics/organize', {}, { timeoutMs: ORGANIZE_TIMEOUT_MS, retries: 0 });
