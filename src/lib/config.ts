// Server-side configuration read from environment variables (.env.local).

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function getConfig() {
  return {
    /** Base URL of the local Ollama server. */
    ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, ""),
    /** Vision-capable model installed in Ollama. */
    model: process.env.VISION_MODEL || "qwen3-vl:2b-instruct",
    /** Context window passed to Ollama. Several photos need more context. */
    numCtx: intFromEnv("OLLAMA_NUM_CTX", 16384),
    /** How long one analysis may take before it is cancelled. */
    timeoutMs: intFromEnv("OLLAMA_TIMEOUT_MS", 240000),
  };
}
