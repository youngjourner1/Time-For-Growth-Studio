type RetryOptions = {
  attempts?: number;
  baseDelayMs?: number;
  jitterMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
};

class RetryableResponseError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object" || !("status" in error)) return undefined;
  const status = error.status;
  return typeof status === "number" ? status : undefined;
}

function isQuotaLimit(error: unknown): boolean {
  return (
    error instanceof Error &&
    /exceeded your current quota|billing details|out of credits|insufficient credits/i.test(
      error.message,
    )
  );
}

function shouldRetry(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === undefined) return true;
  if (status === 429) return !isQuotaLimit(error);
  return status === 408 || status >= 500;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withProviderRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 500);
  const jitterMs = Math.max(0, options.jitterMs ?? 250);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 4_000);

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (attempt >= attempts || !shouldRetry(error)) throw error;
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      await sleep(delay + Math.floor(Math.random() * jitterMs));
    }
  }

  throw new Error("The provider request failed without returning an error.");
}

export async function fetchWithProviderRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: RetryOptions = {},
): Promise<Response> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  return withProviderRetry(async (attempt) => {
    const response = await fetch(input, {
      ...init,
      ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
    });
    if (attempt < attempts && (await shouldRetryResponse(response))) {
      const message = (
        await response
          .clone()
          .text()
          .catch(() => "")
      ).slice(0, 240);
      await response.body?.cancel().catch(() => {});
      throw new RetryableResponseError(response.status, message);
    }
    return response;
  }, options);
}

async function shouldRetryResponse(response: Response): Promise<boolean> {
  if (response.status === 429) {
    const body = await response
      .clone()
      .text()
      .catch(() => "");
    return !/exceeded your current quota|billing details|out of credits|insufficient credits/i.test(
      body,
    );
  }
  return response.status === 408 || response.status >= 500;
}

export function openRouterHeaders(apiKey?: string, init?: HeadersInit): Headers {
  const headers = new Headers(init);
  const referer = process.env["OPENROUTER_HTTP_REFERER"]?.trim() || "http://localhost:8080";
  const title = process.env["OPENROUTER_APP_TITLE"]?.trim() || "Time For Growth Studio";

  headers.set("HTTP-Referer", referer);
  headers.set("X-Title", title);
  headers.set("X-OpenRouter-Title", title);
  if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
  return headers;
}
