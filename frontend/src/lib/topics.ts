import type { TopicGroup } from '@app/shared';
import { api } from './api';

export interface TopicsResponse {
  groups: TopicGroup[];
  aliases: Record<string, string>;
}

export const fetchTopics = () => api.get<TopicsResponse>('/topics');

export const saveTopicAliases = (aliases: Record<string, string>) =>
  api.put<{ aliases: Record<string, string> }>('/topics/aliases', { aliases });
