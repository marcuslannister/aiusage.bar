const inflight = new Set<AbortController>();

export function abortInflightRequests(): void {
  for (const controller of inflight) controller.abort();
  inflight.clear();
}

export function sanitizeErrorText(text: string, secrets: readonly string[] = []): string {
  let clean = text;
  for (const secret of secrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 4) clean = clean.replaceAll(trimmed, "•••");
  }
  return clean
    .replace(/\bBearer\s+[^\s"',;)]+/gi, "Bearer •••")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "•••")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "•••")
    .replace(
      /(\\"|")((?:(?:access|refresh|id|api)[_-]?token|api[_-]?key|secret|authorization))(\\"|")\s*:\s*(\\"|")[^"\\]+(\\"|")/gi,
      "$1$2$3:$4•••$5",
    );
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000,
): Promise<Response> {
  init.signal?.throwIfAborted();
  const controller = new AbortController();
  inflight.add(controller);
  const abort = () => controller.abort(init.signal?.reason);
  init.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    // Read the body inside the timeout window so stalled streams cannot hang forever.
    const body = await response.arrayBuffer();
    return new Response(body.byteLength ? body : null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } finally {
    clearTimeout(timer);
    inflight.delete(controller);
    init.signal?.removeEventListener("abort", abort);
  }
}
