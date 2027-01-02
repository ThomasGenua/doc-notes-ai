import { apiPost } from './api/client';
export interface TaskHandoff {
  id: string; taskId: string; title: string; instructions: string; practiceId: string; assigneeId: string | null;
  dueDate: string | null; state: 'assigned' | 'acknowledged' | 'needs_attention' | 'submitted' | 'accepted' | 'cancelled';
  version: number; isOwner: boolean; overdue: boolean; sourceCurrent: boolean;
}
export interface HandoffPage { items: TaskHandoff[]; nextCursor: string | null }
export interface HandoffOptions {
  members: Array<{ practice_id: string; practice_name: string; user_id: string; display_name: string }>;
  tasks: Array<{ id: string; title: string; patient_name: string | null }>; limited: boolean;
}
export const readHandoffs = (cursor?: string | null) => apiPost<HandoffPage>('/clinical/task-handoffs/list', cursor ? { cursor } : {});
export const readHandoff = (id:string) => apiPost<HandoffPage>('/clinical/task-handoffs/read',{id});
export const handoffOptions = (taskId?:string) => apiPost<HandoffOptions>('/clinical/task-handoffs/options', taskId ? {taskId} : {});
export function changeHandoff(action: string, body: Record<string, unknown>) {
  return apiPost<{ item: TaskHandoff }>(`/clinical/task-handoffs/${action}`, body);
}
