'use client';

import { CircleCheckIcon, CircleXIcon, FlaskConicalIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

const models = [
  { id: 'clef', label: 'Clef decision' },
  { id: 'deepseek-v4.1-flash:1017', label: 'DeepSeek Flash 1017' },
] as const;

type ModelResult = {
  model: (typeof models)[number]['id'];
  ok: boolean;
  message: string;
};

type TestState =
  | { status: 'idle' | 'running' }
  | { status: 'complete'; results: ModelResult[] }
  | { status: 'error'; message: string };

export function OllamaTest({
  onOpenChange,
}: {
  onOpenChange?: (open: boolean) => void;
}) {
  const [state, setState] = useState<TestState>({ status: 'idle' });
  const pendingRequest = useRef<AbortController | null>(null);
  const runButton = useRef<HTMLButtonElement>(null);
  const running = state.status === 'running';

  useEffect(() => () => pendingRequest.current?.abort(), []);

  async function runCheck() {
    if (pendingRequest.current) return;
    const request = new AbortController();
    pendingRequest.current = request;
    setState({ status: 'running' });

    try {
      const response = await fetch('/api/ollama/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        redirect: 'manual',
        signal: request.signal,
      });
      const body = (await response.json().catch(() => null)) as {
        results?: ModelResult[];
        error?: { message?: unknown };
      } | null;
      if (request.signal.aborted) return;

      if (response.type === 'opaqueredirect' || response.status === 401) {
        setState({ status: 'error', message: 'Sign in to run the check.' });
        return;
      }
      if (!response.ok) {
        const message = body?.error?.message;
        setState({
          status: 'error',
          message:
            typeof message === 'string'
              ? message
              : 'The Ollama check failed. Try again.',
        });
        return;
      }

      const results = body?.results;
      if (
        !Array.isArray(results) ||
        results.length !== models.length ||
        !results.every(
          (result, index) =>
            result?.model === models[index]?.id &&
            typeof result.ok === 'boolean' &&
            typeof result.message === 'string',
        )
      ) {
        setState({
          status: 'error',
          message: 'The result could not be read. Try again.',
        });
        return;
      }
      setState({ status: 'complete', results });
    } catch {
      if (!request.signal.aborted) {
        setState({
          status: 'error',
          message: 'Could not reach the server. Try again.',
        });
      }
    } finally {
      if (pendingRequest.current === request) pendingRequest.current = null;
    }
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        onOpenChange?.(open);
        if (open || !pendingRequest.current) return;
        pendingRequest.current.abort();
        pendingRequest.current = null;
        setState({ status: 'idle' });
      }}
    >
      <DialogTrigger
        render={
          <Button
            type="button"
            size="icon-lg"
            variant="ghost"
            className="size-11 text-muted-foreground"
          />
        }
        aria-label="Test Ollama"
        title="Test Ollama"
      >
        <FlaskConicalIcon aria-hidden="true" />
      </DialogTrigger>
      <DialogContent
        className="workspace-dialog"
        initialFocus={runButton}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>Test Ollama</DialogTitle>
          <DialogDescription>
            Run sample requests against Clef and DeepSeek V4.1 Flash 1017.
          </DialogDescription>
        </DialogHeader>
        <div aria-live="polite" aria-atomic="true">
          {state.status === 'running' && <p>Running both checks…</p>}
          {state.status === 'error' && (
            <p className="text-destructive">{state.message}</p>
          )}
          {state.status === 'complete' && (
            <ul aria-label="Model results" className="space-y-2">
              {state.results.map(({ model, ok, message }, index) => (
                <li key={model} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2 font-medium">
                    <span>{models[index]?.label}</span>
                    <span
                      className={
                        ok
                          ? 'inline-flex items-center gap-1.5 text-success-ink'
                          : 'inline-flex items-center gap-1.5 text-destructive'
                      }
                    >
                      {ok ? (
                        <CircleCheckIcon
                          aria-hidden="true"
                          className="size-4"
                        />
                      ) : (
                        <CircleXIcon aria-hidden="true" className="size-4" />
                      )}
                      {ok ? 'Passed' : 'Failed'}
                    </span>
                  </div>
                  <p className="mt-1 break-words text-muted-foreground">
                    {message}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>
            Close
          </DialogClose>
          <Button
            ref={runButton}
            type="button"
            aria-disabled={running || undefined}
            onClick={runCheck}
          >
            {running
              ? 'Running…'
              : state.status === 'idle'
                ? 'Run checks'
                : 'Run again'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
