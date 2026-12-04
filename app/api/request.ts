import { getChatGPTUser } from '@/app/chatgpt-auth';
import { apiError } from './response';

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function invalidInput(message: string): never {
  throw new RequestError(400, 'invalid_input', message);
}

export async function withUser(
  request: Request,
  action: (ownerId: string) => Promise<Response>,
): Promise<Response> {
  try {
    const user = await getChatGPTUser();
    if (!user)
      return apiError(401, 'unauthenticated', 'Sign in with ChatGPT first.');

    if (request.method !== 'GET') {
      const origin = request.headers.get('Origin');
      const site = request.headers.get('Sec-Fetch-Site');
      if (
        (origin && origin !== new URL(request.url).origin) ||
        site === 'cross-site'
      ) {
        return apiError(403, 'forbidden', 'Changes must come from this site.');
      }
    }

    return await action(user.userId);
  } catch (error) {
    if (error instanceof RequestError)
      return apiError(error.status, error.code, error.message);
    console.error(
      'Request failed',
      request.method,
      error instanceof Error ? error.name : 'Error',
    );
    return apiError(
      500,
      'internal_error',
      'The request could not be completed.',
    );
  }
}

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
    throw new RequestError(
      415,
      'unsupported_media_type',
      'Send the request as application/json.',
    );
  }

  const reader = request.body?.getReader();
  if (!reader) invalidInput('Send a JSON object.');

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
        throw new RequestError(
          413,
          'payload_too_large',
          'The request is too large.',
        );
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof RequestError) throw error;
    return invalidInput('The request body must be valid JSON.');
  }
}
