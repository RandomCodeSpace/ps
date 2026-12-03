import { env } from 'cloudflare:workers';
import { getChatGPTUser } from '@/app/chatgpt-auth';
import { apiError, json } from '../../response';

export const dynamic = 'force-dynamic';

const probeTimeoutMs = 20_000;
const repeatWindowMs = 25_000;
let nextProbeAt = 0;

function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

const probes = [
  {
    path: '/v1/systemone',
    request: {
      model: 'clef',
      state: 'I was charged twice. Please refund the extra payment.',
      questions: {
        team: {
          type: 'choice',
          instructions: 'Which team should handle this ticket?',
          criteria: {
            billing: 'Payments and refunds',
            technical: 'Bugs and integrations',
            other: 'None of the above',
          },
        },
      },
    },
    verify: (value: unknown) => {
      const team = field(field(value, 'answers'), 'team');
      return (
        field(team, 'type') === 'choice' && field(team, 'choice') === 'billing'
      );
    },
    success: 'The synthetic ticket matched the expected category.',
    mismatch: 'The synthetic ticket did not return the expected category.',
  },
  {
    path: '/api/chat',
    request: {
      model: 'deepseek-v4.1-flash:1017',
      messages: [
        { role: 'user', content: 'Reply with the single word READY.' },
      ],
      stream: false,
      think: false,
      options: { num_predict: 64, temperature: 0 },
    },
    verify: (value: unknown) => {
      const content = field(field(value, 'message'), 'content');
      return typeof content === 'string' && content.trim().length > 0;
    },
    success: 'The synthetic chat returned a reply.',
    mismatch: 'The synthetic chat did not return a reply.',
  },
] as const;

function providerMessage(status: number): string {
  switch (status) {
    case 401:
    case 403:
      return 'Ollama rejected the credential or model access.';
    case 402:
      return 'Ollama requires plan access or credits for this model.';
    case 404:
      return 'Ollama could not find this model.';
    case 429:
      return 'Ollama rate-limited this check.';
    default:
      return 'Ollama could not complete the check.';
  }
}

async function runProbe(probe: (typeof probes)[number], key: string) {
  const model = probe.request.model;
  const signal = AbortSignal.timeout(probeTimeoutMs);
  try {
    const response = await fetch(`https://ollama.com${probe.path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(probe.request),
      redirect: 'manual',
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { model, ok: false, message: providerMessage(response.status) };
    }

    const ok = probe.verify(await response.json());
    return { model, ok, message: ok ? probe.success : probe.mismatch };
  } catch {
    return {
      model,
      ok: false,
      message: signal.aborted
        ? 'Ollama did not respond in time.'
        : 'The Ollama check could not be completed.',
    };
  }
}

async function hasEmptyObject(request: Request): Promise<boolean> {
  const reader = request.body?.getReader();
  if (!reader) return false;

  let body = '';
  let bytes = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 32) {
        await reader.cancel();
        return false;
      }
      body += decoder.decode(value, { stream: true });
    }
    const payload: unknown = JSON.parse(body + decoder.decode());
    return (
      payload !== null &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      Object.keys(payload).length === 0
    );
  } catch {
    return false;
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!(await getChatGPTUser())) {
    return apiError(
      401,
      'unauthenticated',
      'Sign in with ChatGPT to run the check.',
    );
  }
  if (
    request.headers.get('Origin') !== new URL(request.url).origin ||
    request.headers.get('Sec-Fetch-Site') === 'cross-site'
  ) {
    return apiError(403, 'forbidden', 'Start the check from this site.');
  }
  const contentType = request.headers
    .get('Content-Type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== 'application/json') {
    return apiError(
      415,
      'unsupported_media_type',
      'Send the request as application/json.',
    );
  }
  if (!(await hasEmptyObject(request))) {
    return apiError(
      400,
      'invalid_input',
      'The check accepts an empty JSON object.',
    );
  }

  const key = env.OLLAMA_API_KEY;
  if (!key)
    return apiError(
      503,
      'ollama_unconfigured',
      'The Ollama connection is unavailable.',
    );
  if (Date.now() < nextProbeAt) {
    return apiError(
      429,
      'check_recently_requested',
      'Wait a moment before running the check again.',
    );
  }
  // Suppress duplicate runs on this isolate without storing user IDs or using D1.
  nextProbeAt = Date.now() + repeatWindowMs;

  const results = await Promise.all(
    probes.map((probe) => runProbe(probe, key)),
  );
  return json({ results });
}
