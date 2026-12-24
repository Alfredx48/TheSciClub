interface ResponseLike {
  status?: number;
  error: { code?: string } | null;
}

// A token identifies one send, including when a committed response is lost.
// Never retry a refusal or a rate limit. Preserve uncertainty if a later
// attempt is refused so the caller won't delete a committed photo.
export async function retrySend<T extends ResponseLike>(
  run: (token: string, attemptSignal: AbortSignal) => PromiseLike<T>,
  signal?: AbortSignal,
  token: string = crypto.randomUUID(),
  previouslyUnconfirmed = false,
): Promise<T | null> {
  let uncertain = previouslyUnconfirmed;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) return null;
    const controller = new AbortController();
    const abort = () => {
      controller.abort();
    };
    signal?.addEventListener('abort', abort, { once: true });
    const deadline = setTimeout(abort, 12000);
    const result = await Promise.resolve()
      .then(() => run(token, controller.signal))
      .catch(() => null);
    clearTimeout(deadline);
    signal?.removeEventListener('abort', abort);
    if (result && !result.error) return result;
    const status = result?.status ?? 0;
    const code = result?.error?.code;
    if (code === '22023') return result;
    if (status === 429 || status === 401 || status === 403) return uncertain ? null : result;
    const rolledBack =
      code === '57014' ||
      code === 'PGRST003' ||
      code === '40P01' ||
      code === '40001' ||
      code === '53300' ||
      code === '53400' ||
      code === 'PGRST000';
    // Another request with this token may be committing right now.
    if (code === '55P03') uncertain = true;
    else if (!rolledBack) {
      if (status !== 0 && status !== 408 && status < 500) return uncertain ? null : result;
      uncertain = true;
    }
    if (attempt === 2) return uncertain ? null : result;
    await new Promise((resolve) => setTimeout(resolve, (500 + Math.random() * 400) * 2 ** attempt));
  }
  return null;
}
