// Minimal client for the local Ollama HTTP API, with English error messages.
import { getConfig } from "./config";
import type { ErrorCode } from "./types";

export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public status: number,
    public hint?: string,
  ) {
    super(message);
  }
}

function offlineError(baseUrl: string): AppError {
  return new AppError(
    "MODEL_SERVER_OFFLINE",
    "The local AI model server (Ollama) is not running or cannot be reached.",
    503,
    `Start Ollama (open the Ollama app or run "ollama serve"), then click Try Again. Expected address: ${baseUrl}`,
  );
}

function isConnectionError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const cause = (err as Error & { cause?: { code?: string } }).cause;
  const code = cause?.code ?? "";
  return (
    err.name === "TypeError" ||
    ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EHOSTUNREACH", "UND_ERR_SOCKET"].includes(code)
  );
}

interface ShowResponse {
  capabilities?: string[];
}

/** Checks that Ollama is reachable, the model is installed and it accepts images. */
export async function checkModel(): Promise<void> {
  const { ollamaBaseUrl, model } = getConfig();
  let res: Response;
  try {
    res = await fetch(`${ollamaBaseUrl}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "TimeoutError") {
      throw new AppError(
        "MODEL_SERVER_OFFLINE",
        "The local AI model server (Ollama) did not respond in time.",
        503,
        "Make sure Ollama is running, then click Try Again.",
      );
    }
    throw offlineError(ollamaBaseUrl);
  }

  if (res.status === 404) {
    throw new AppError(
      "MODEL_NOT_INSTALLED",
      `The model "${model}" is not installed in Ollama.`,
      503,
      `Run "ollama list" to see installed models. Install it with "ollama pull ${model}", or set VISION_MODEL in .env.local to an installed vision model and restart the app.`,
    );
  }
  if (!res.ok) {
    throw new AppError("MODEL_ERROR", `Ollama returned an error (HTTP ${res.status}).`, 502);
  }

  const info = (await res.json()) as ShowResponse;
  if (Array.isArray(info.capabilities) && !info.capabilities.includes("vision")) {
    throw new AppError(
      "MODEL_NO_VISION",
      `The model "${model}" cannot read images (it is a text-only model).`,
      503,
      "Set VISION_MODEL in .env.local to a vision model such as qwen3-vl:2b-instruct and restart the app.",
    );
  }
}

export interface ChatOptions {
  system: string;
  prompt: string;
  images: string[];
  format: object;
  signal?: AbortSignal;
}

/** Sends photos and a prompt to the local model and returns the raw JSON text it produced. */
export async function chatWithImages({ system, prompt, images, format, signal }: ChatOptions): Promise<string> {
  const { ollamaBaseUrl, model, numCtx, timeoutMs } = getConfig();
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let res: Response;
  try {
    res = await fetch(`${ollamaBaseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: combined,
      body: JSON.stringify({
        model,
        stream: false,
        format,
        keep_alive: "15m",
        // num_predict caps the answer length so a model stuck repeating itself stops quickly.
        options: { temperature: 0.1, num_ctx: numCtx, num_predict: 1500 },
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt, images },
        ],
      }),
    });
  } catch (err) {
    if (timeout.aborted) {
      throw new AppError(
        "MODEL_TIMEOUT",
        "The local model took too long to analyze the photos.",
        504,
        "Try again with fewer photos, or close other programs that use the GPU.",
      );
    }
    if (signal?.aborted) {
      throw new AppError("MODEL_ERROR", "The analysis was cancelled.", 499);
    }
    if (isConnectionError(err)) throw offlineError(ollamaBaseUrl);
    throw new AppError("MODEL_ERROR", "The request to the local model failed.", 502);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = "";
    try {
      message = (JSON.parse(text) as { error?: string }).error ?? "";
    } catch {
      message = text;
    }
    if (res.status === 404 || /not found/i.test(message)) {
      throw new AppError(
        "MODEL_NOT_INSTALLED",
        `The model "${model}" is not installed in Ollama.`,
        503,
        `Run "ollama pull ${model}" or set VISION_MODEL in .env.local to an installed vision model.`,
      );
    }
    if (/image|decode|vision/i.test(message)) {
      throw new AppError(
        "IMAGE_UNREADABLE",
        "The local model could not read one of the photos.",
        422,
        "Remove or replace the photo (JPEG, PNG or WebP), then try again.",
      );
    }
    if (/memory|cuda|oom/i.test(message)) {
      throw new AppError(
        "MODEL_ERROR",
        "The local model ran out of memory while analyzing the photos.",
        503,
        "Try again with fewer photos, or close other programs that use the GPU.",
      );
    }
    throw new AppError("MODEL_ERROR", `The local model returned an error (HTTP ${res.status}).`, 502);
  }

  const data = (await res.json()) as { message?: { content?: string } };
  const content = data.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new AppError("INVALID_MODEL_RESPONSE", "The local model returned an empty answer.", 502, "Click Try Again.");
  }
  return content;
}
