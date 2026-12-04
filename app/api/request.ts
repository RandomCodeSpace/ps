import { and, eq } from 'drizzle-orm';
import { getChatGPTUser } from '@/app/chatgpt-auth';
import { tasks } from '@/db/schema';
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH,
  type TaskInput,
} from '@/lib/tasks';
import { apiError } from '../response';

export const taskFields = {
  id: tasks.id,
  title: tasks.title,
  description: tasks.description,
  status: tasks.status,
  priority: tasks.priority,
  createdAt: tasks.createdAt,
  updatedAt: tasks.updatedAt,
};

export function ownedTask(id: string, ownerId: string) {
  return and(eq(tasks.id, id), eq(tasks.ownerId, ownerId));
}

export function taskNotFound(): Response {
  return apiError(404, 'task_not_found', 'Task not found.');
}

export class TaskRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function invalidInput(message: string): never {
  throw new TaskRequestError(400, 'invalid_input', message);
}

export function isOption<const T extends readonly string[]>(
  options: T,
  value: unknown,
): value is T[number] {
  return typeof value === 'string' && options.includes(value);
}

export async function withTaskUser(
  request: Request,
  action: (ownerId: string) => Promise<Response>,
): Promise<Response> {
  try {
    const user = await getChatGPTUser();
    if (!user)
      return apiError(
        401,
        'unauthenticated',
        'Sign in with ChatGPT to manage tasks.',
      );

    if (request.method !== 'GET') {
      const origin = request.headers.get('Origin');
      const site = request.headers.get('Sec-Fetch-Site');
      if (
        (origin && origin !== new URL(request.url).origin) ||
        site === 'cross-site'
      ) {
        return apiError(
          403,
          'forbidden',
          'Task changes must come from this site.',
        );
      }
    }

    return await action(user.userId);
  } catch (error) {
    if (error instanceof TaskRequestError)
      return apiError(error.status, error.code, error.message);
    console.error(
      'Task request failed',
      request.method,
      error instanceof Error ? error.name : 'Error',
    );
    return apiError(
      500,
      'internal_error',
      'The task request could not be completed.',
    );
  }
}

const inputFields = new Set(['title', 'description', 'status', 'priority']);
export async function readJson(
  request: Request,
  maxBodyBytes = 16_384,
): Promise<unknown> {
  const contentType = request.headers
    .get('Content-Type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== 'application/json') {
    throw new TaskRequestError(
      415,
      'unsupported_media_type',
      'Send the request as application/json.',
    );
  }

  const reader = request.body?.getReader();
  if (!reader) invalidInput('Send a JSON object with the task fields.');

  const decoder = new TextDecoder();
  let size = 0;
  let body = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBodyBytes) {
        await reader.cancel();
        throw new TaskRequestError(
          413,
          'payload_too_large',
          'The task request is too large.',
        );
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof TaskRequestError) throw error;
    return invalidInput('The request body must be valid JSON.');
  }
}

export async function readTaskInput(
  request: Request,
): Promise<Partial<TaskInput>> {
  const body = await readJson(request);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    invalidInput('Send a JSON object with the task fields.');
  }

  const fields = Object.keys(body);
  if (fields.some((field) => !inputFields.has(field))) {
    invalidInput(
      'Only title, description, status and priority can be changed.',
    );
  }
  if (fields.length === 0) invalidInput('Provide at least one task field.');

  const input: Partial<TaskInput> = {};
  if ('title' in body) {
    if (
      typeof body.title !== 'string' ||
      !body.title.trim() ||
      body.title.trim().length > TASK_TITLE_MAX_LENGTH
    ) {
      invalidInput(
        `Title must be between 1 and ${TASK_TITLE_MAX_LENGTH} characters.`,
      );
    }
    input.title = body.title.trim();
  }
  if ('description' in body) {
    if (
      typeof body.description !== 'string' ||
      body.description.trim().length > TASK_DESCRIPTION_MAX_LENGTH
    ) {
      invalidInput(
        `Description must be ${TASK_DESCRIPTION_MAX_LENGTH} characters or fewer.`,
      );
    }
    input.description = body.description.trim();
  }
  if ('status' in body) {
    if (!isOption(TASK_STATUSES, body.status))
      invalidInput('Status must be pending or completed.');
    input.status = body.status;
  }
  if ('priority' in body) {
    if (!isOption(TASK_PRIORITIES, body.priority))
      invalidInput('Priority must be low, medium or high.');
    input.priority = body.priority;
  }

  return input;
}
