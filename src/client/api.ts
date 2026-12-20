export class RequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
export async function api<T>(path: string, body?: unknown, secret?: string): Promise<T> {
  const headers = new Headers();
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (secret) headers.set('Authorization', 'Bearer ' + secret);
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(38_000),
  });
  const result = await response.json();
  if (!response.ok) throw new RequestError(result.error ?? 'Request failed. Try again.', response.status);
  return result as T;
}
export function errorText(error: unknown) {
  if (error instanceof RequestError) return error.message;
  if (error instanceof DOMException && error.name === 'TimeoutError') return 'Request timed out. Try again.';
  if (error instanceof TypeError) return 'Could not reach BlindPost. Check your connection and try again.';
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}
