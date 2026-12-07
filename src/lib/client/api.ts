export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

async function handle<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error || `Request failed (${res.status})`, body.code);
  return body as T;
}

export const fetcher = <T = unknown>(url: string) => fetch(url, { credentials: "same-origin" }).then((r) => handle<T>(r));

export function api<T = unknown>(url: string, method: "POST" | "PATCH" | "DELETE" = "POST", body?: unknown) {
  return fetch(url, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).then((r) => handle<T>(r));
}
