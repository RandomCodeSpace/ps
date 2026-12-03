export const TASK_STATUSES = ['pending', 'completed'] as const;
export const TASK_PRIORITIES = ['low', 'medium', 'high'] as const;
export const TASK_TITLE_MAX_LENGTH = 120;
export const TASK_DESCRIPTION_MAX_LENGTH = 2_000;

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export type TaskInput = {
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
};

export type Task = Required<TaskInput> & {
  id: string;
  createdAt: string;
  updatedAt: string;
};

export type TaskCounts = { total: number; pending: number; completed: number };

export type TaskList = { tasks: Task[]; counts: TaskCounts };
