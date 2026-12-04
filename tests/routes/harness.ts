import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unstable_getMiniflareWorkerOptions } from 'wrangler';

const PORT_MIN = 5300;
const PORT_MAX = 5309;
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const SERVER_DIR = path.join(REPO_ROOT, 'dist/server');
const DRIZZLE_DIR = path.join(REPO_ROOT, 'drizzle');

export type TestUser = {
  userId: string;
  email?: string;
  fullName?: string;
};

export type OutboundCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText: string;
  json: unknown;
};

export type StubResponse = {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
};

export type OutboundHandler = (
  call: OutboundCall,
) => StubResponse | Promise<StubResponse>;

type MiniflareRequestLike = {
  url: string;
  method: string;
  headers: {
    forEach(callback: (value: string, key: string) => void): void;
  };
  text(): Promise<string>;
};

type MiniflareResponseCtor = new (
  body: string | null,
  init?: { status?: number; headers?: Record<string, string> },
) => unknown;

type MiniflareInstance = {
  ready: Promise<URL>;
  getD1Database(binding: string): Promise<D1Database>;
  dispose(): Promise<void>;
};

type MiniflareModule = {
  Miniflare: new (options: Record<string, unknown>) => MiniflareInstance;
  Response: MiniflareResponseCtor;
};

let cachedMiniflare: Promise<MiniflareModule> | null = null;

async function loadMiniflare(): Promise<MiniflareModule> {
  if (!cachedMiniflare) {
    cachedMiniflare = (async () => {
      const rootRequire = createRequire(import.meta.url);
      const wranglerEntry = rootRequire.resolve('wrangler');
      const wranglerRequire = createRequire(wranglerEntry);
      const miniflareEntry = wranglerRequire.resolve('miniflare');
      const mod = (await import(
        pathToFileURL(miniflareEntry).href
      )) as Partial<MiniflareModule>;
      if (!mod.Miniflare || !mod.Response) {
        throw new Error('Could not load Miniflare from installed wrangler.');
      }
      return { Miniflare: mod.Miniflare, Response: mod.Response };
    })();
  }
  return cachedMiniflare;
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolve(true));
    });
  });
}

async function listFreePorts(): Promise<number[]> {
  const free: number[] = [];
  for (let port = PORT_MIN; port <= PORT_MAX; port++) {
    if (await canListen(port)) free.push(port);
  }
  if (free.length === 0) {
    throw new Error(
      `No free port available in ${PORT_MIN}-${PORT_MAX} for route tests.`,
    );
  }
  return free;
}

function collectWorkerModules(serverDir: string): {
  type: 'ESModule';
  path: string;
}[] {
  const entry = path.join(serverDir, 'index.js');
  const wranglerConfig = path.join(serverDir, 'wrangler.json');
  if (!fs.existsSync(entry) || !fs.existsSync(wranglerConfig)) {
    throw new Error(
      'Built worker missing in dist/server/. Run `pnpm build` before running route tests.',
    );
  }
  const rest = fs
    .readdirSync(serverDir, { recursive: true })
    .map(String)
    .filter(
      (file) =>
        (file.endsWith('.js') || file.endsWith('.mjs')) && file !== 'index.js',
    )
    .sort();
  return [
    { type: 'ESModule', path: entry },
    ...rest.map((file) => ({
      type: 'ESModule' as const,
      path: path.join(serverDir, file),
    })),
  ];
}

async function applyMigrations(db: D1Database): Promise<void> {
  const files = fs
    .readdirSync(DRIZZLE_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  if (files.length === 0) {
    throw new Error(`No SQL migrations found in ${DRIZZLE_DIR}.`);
  }
  for (const file of files) {
    const sqlText = fs.readFileSync(path.join(DRIZZLE_DIR, file), 'utf8');
    const statements = sqlText
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    for (const statement of statements) {
      await db.prepare(statement).run();
    }
  }
}

export function authHeaders(user: TestUser): Record<string, string> {
  const headers: Record<string, string> = {
    'oai-authenticated-user-id': user.userId,
    'oai-authenticated-user-email': user.email ?? `${user.userId}@example.test`,
  };
  if (user.fullName) {
    headers['oai-authenticated-user-full-name'] = encodeURIComponent(
      user.fullName,
    );
    headers['oai-authenticated-user-full-name-encoding'] =
      'percent-encoded-utf-8';
  }
  return headers;
}

export type RouteHarness = {
  url: URL;
  origin: string;
  db: D1Database;
  outboundCalls: OutboundCall[];
  setOutbound(handler: OutboundHandler | null): void;
  clearOutbound(): void;
  request(
    pathname: string,
    options?: {
      method?: string;
      user?: TestUser | null;
      body?: unknown;
      rawBody?: string;
      headers?: Record<string, string>;
      origin?: string | null;
    },
  ): Promise<Response>;
  dispose(): Promise<void>;
};

export async function createRouteHarness(options?: {
  ollamaApiKey?: string;
  outbound?: OutboundHandler;
}): Promise<RouteHarness> {
  process.env.WRANGLER_WRITE_LOGS ??= 'false';

  const { Miniflare, Response: MfResponse } = await loadMiniflare();
  const modules = collectWorkerModules(SERVER_DIR);
  const { workerOptions } = unstable_getMiniflareWorkerOptions(
    path.join(SERVER_DIR, 'wrangler.json'),
  );

  const persistDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'aloft-route-tests-'),
  );

  const outboundCalls: OutboundCall[] = [];
  let outboundHandler: OutboundHandler | null = options?.outbound ?? null;

  const baseBindings = (workerOptions.bindings ?? {}) as Record<
    string,
    unknown
  >;
  const bindings: Record<string, unknown> = { ...baseBindings };
  if (options?.ollamaApiKey !== undefined) {
    bindings.OLLAMA_API_KEY = options.ollamaApiKey;
  } else {
    delete bindings.OLLAMA_API_KEY;
  }

  let mf: MiniflareInstance | null = null;
  let url: URL | null = null;
  let lastError: unknown;

  for (const port of await listFreePorts()) {
    const candidate = new Miniflare({
      ...workerOptions,
      host: '127.0.0.1',
      port,
      d1Persist: path.join(persistDir, 'd1'),
      modulesRoot: SERVER_DIR,
      modules,
      bindings,
      async outboundService(req: MiniflareRequestLike) {
        const headers: Record<string, string> = {};
        req.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        const bodyText = await req.text();
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(bodyText);
        } catch {
          parsed = null;
        }
        const call: OutboundCall = {
          url: req.url,
          method: req.method,
          headers,
          bodyText,
          json: parsed,
        };
        outboundCalls.push(call);
        if (!outboundHandler) {
          return new MfResponse(
            JSON.stringify({
              error: `Unexpected outbound fetch to ${req.url}`,
            }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          );
        }
        const stub = await outboundHandler(call);
        const payload =
          typeof stub.body === 'string' ? stub.body : JSON.stringify(stub.body);
        return new MfResponse(payload, {
          status: stub.status ?? 200,
          headers: {
            'content-type': 'application/json',
            ...stub.headers,
          },
        });
      },
    });

    try {
      url = await candidate.ready;
      mf = candidate;
      break;
    } catch (error) {
      lastError = error;
      await candidate.dispose().catch(() => undefined);
    }
  }

  if (!mf || !url) {
    fs.rmSync(persistDir, { recursive: true, force: true });
    throw lastError instanceof Error
      ? lastError
      : new Error('Failed to start Miniflare worker for route tests.');
  }

  try {
    const db = await mf.getD1Database('DB');
    await applyMigrations(db);
    const activeUrl = url;
    const activeMf = mf;

    return {
      url: activeUrl,
      origin: activeUrl.origin,
      db,
      outboundCalls,
      setOutbound(handler) {
        outboundHandler = handler;
      },
      clearOutbound() {
        outboundCalls.length = 0;
      },
      request(pathname, reqOptions = {}) {
        const method = reqOptions.method ?? 'POST';
        const headers: Record<string, string> = {};
        if (reqOptions.user) {
          Object.assign(headers, authHeaders(reqOptions.user));
        }
        if (method !== 'GET' && reqOptions.origin !== null) {
          headers.Origin = reqOptions.origin ?? activeUrl.origin;
        }
        let body: string | undefined;
        if (reqOptions.rawBody !== undefined) {
          body = reqOptions.rawBody;
        } else if (reqOptions.body !== undefined) {
          headers['Content-Type'] = 'application/json';
          body = JSON.stringify(reqOptions.body);
        }
        Object.assign(headers, reqOptions.headers);
        return fetch(new URL(pathname, activeUrl), {
          method,
          headers,
          body,
        });
      },
      async dispose() {
        try {
          await activeMf.dispose();
        } finally {
          fs.rmSync(persistDir, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await mf.dispose().catch(() => undefined);
    fs.rmSync(persistDir, { recursive: true, force: true });
    throw error;
  }
}
