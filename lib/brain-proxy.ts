/** The server-side HTTP connection to the Brain. */

import 'server-only';
import { brainAddress, type ServiceAddress } from './brain-address';
import { brainFailureBody, type FailureReason } from './brain-failure';
import { refusesOmittedMessages, withoutOmittedMessages } from './chat-request';

const PROBE_TIMEOUT_MS = 5_000;
/** A Brain stops an answer by itself after 35 seconds, or 240 when it uses OpenAI's slower Flex mode. */
const CHAT_TIMEOUT_MS = 270_000;

function targetFor(path: string, address: ServiceAddress = brainAddress()): string | null {
  const { url } = address;
  if (url === null) return null;
  return `${url}${path.startsWith('/') ? path : `/${path}`}`;
}

function failure(
  status: number,
  error: string,
  reason: FailureReason,
  detail: string,
  retryable: boolean,
  extra: Record<string, unknown> = {}
): Response {
  return Response.json({ error, reason, detail, retryable, ...extra }, { status });
}

async function proxyResponse(upstream: Response, operation: string): Promise<Response> {
  const contentType = upstream.headers.get('content-type') ?? 'application/json';
  const forwarded = new Headers();
  for (const name of ['x-request-id', 'cache-control', 'x-rockygpt-brain-total-us']) {
    const value = upstream.headers.get(name);
    if (value) forwarded.set(name, value);
  }
  if (upstream.ok) {
    forwarded.set('content-type', contentType);
    return new Response(upstream.body, { status: upstream.status, headers: forwarded });
  }

  const rawText = await upstream.text();
  let upstreamResponse: unknown = rawText;
  try {
    upstreamResponse = JSON.parse(rawText) as unknown;
  } catch {
    // Preserve a non-JSON upstream response exactly as text.
  }
  return Response.json(
    brainFailureBody(upstream.status, upstreamResponse, operation),
    {
      status: upstream.status,
      headers: forwarded,
    }
  );
}

function misconfigured(): Response {
  return failure(
    503,
    'The Brain is not configured for this deployment.',
    'misconfigured',
    'Set BRAIN_URL to the Brain service address.',
    false
  );
}

function upstreamFailure(
  error: unknown,
  operation: string,
  timeoutMs = PROBE_TIMEOUT_MS,
  setting = 'BRAIN_URL'
): Response {
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return failure(
      504,
      `The Brain did not respond within ${timeoutMs / 1_000} seconds.`,
      'timeout',
      `${operation} exceeded the Dev UI proxy timeout.`,
      true,
      { timeoutMs }
    );
  }

  return failure(
    503,
    'The Dev UI could not connect to the Brain.',
    'unreachable',
    `Check that the Brain is running and that ${setting} points to it.`,
    true
  );
}

export async function proxyBrainProbe(
  path: string,
  timeoutMs = PROBE_TIMEOUT_MS,
  address: ServiceAddress = brainAddress()
): Promise<Response> {
  const target = targetFor(path, address);
  if (target === null) {
    return misconfigured();
  }

  try {
    const upstream = await fetch(target, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });

    return proxyResponse(upstream, `GET ${path}`);
  } catch (error) {
    return upstreamFailure(error, `GET ${path}`, timeoutMs, address.setting);
  }
}

export async function proxyBrainChat(request: Request): Promise<Response> {
  const target = targetFor('/v1/chat');
  if (target === null) {
    return misconfigured();
  }

  try {
    const headers = new Headers({
      accept: 'application/json',
      'content-type': 'application/json',
    });
    const environmentToken = (process.env.SERVICE_TOKEN || process.env.STAGING_SERVICE_TOKEN)?.trim();
    if (environmentToken) headers.set('x-rockygpt-environment-token', environmentToken);
    // A development Brain then adds its `trace`: every step of the answer. The student app
    // never asks, and a production Brain ignores it.
    headers.set('x-rockygpt-diagnostics', '1');
    // The timeout alone kept a closed Dev tab's turn running on the Brain until it ended;
    // the student route already passes its tab's signal (09-29). Each send gets its own
    // timer, so the 422 retry still has the full time.
    const send = (body: string) =>
      fetch(target, {
        method: 'POST',
        headers,
        body,
        cache: 'no-store',
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(CHAT_TIMEOUT_MS)]),
      });
    const body = await request.text();
    let upstream = await send(body);
    if (upstream.status === 422) {
      // A Brain released before omittedMessages (09-29) refuses the field, and every
      // question past the history window failed; it gets the shortened history instead.
      const refusal = await upstream.text();
      const shortened = refusesOmittedMessages(refusal) ? withoutOmittedMessages(body) : null;
      upstream = shortened
        ? await send(shortened)
        : new Response(refusal, { status: upstream.status, headers: upstream.headers });
    }

    // Awaited so a tab closed (or the timer firing) while an error body is still
    // being read lands in the catch below, not as an unhandled route rejection (09-29).
    return await proxyResponse(upstream, 'POST /v1/chat');
  } catch (error) {
    // A stopped or closed tab is not a Brain that failed to answer: without this it
    // read as "could not connect to the Brain". 499 is nginx's client-closed code;
    // the tab is gone, but the request log still shows why the turn ended.
    if (request.signal.aborted) {
      return Response.json(
        {
          error: 'The request was stopped before the Brain answered.',
          reason: 'cancelled',
          detail: 'The Dev UI tab stopped or closed this request.',
          retryable: true,
        },
        { status: 499 }
      );
    }
    return upstreamFailure(error, 'POST /v1/chat', CHAT_TIMEOUT_MS);
  }
}

export interface BrainRead<T> {
  data?: T;
  problem?: string;
}

export async function readBrainProbe<T>(
  path: '/health' | '/readiness',
  address: ServiceAddress = brainAddress()
): Promise<BrainRead<T>> {
  const target = targetFor(path, address);
  if (target === null) return { problem: 'BRAIN_URL is not set in this environment.' };

  try {
    const response = await fetch(target, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return { problem: `The Brain answered HTTP ${response.status}.` };
    return { data: (await response.json()) as T };
  } catch {
    return { problem: 'The Brain is not reachable.' };
  }
}

/**
 * A development-only Brain route (`/v1/dev/...`). The Brain serves these only when it runs in
 * development and the request asks for diagnostics; a production Brain answers 404.
 */
function devHeaders(): Headers {
  const headers = new Headers({ accept: 'application/json', 'x-rockygpt-diagnostics': '1' });
  const environmentToken = (process.env.SERVICE_TOKEN || process.env.STAGING_SERVICE_TOKEN)?.trim();
  if (environmentToken) headers.set('x-rockygpt-environment-token', environmentToken);
  return headers;
}

export async function proxyBrainDev(
  path: string,
  search = '',
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<Response> {
  const target = targetFor(`${path}${search}`);
  if (target === null) return misconfigured();
  try {
    const upstream = await fetch(target, {
      headers: devHeaders(),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return proxyResponse(upstream, `GET ${path}`);
  } catch (error) {
    return upstreamFailure(error, `GET ${path}`, timeoutMs);
  }
}
