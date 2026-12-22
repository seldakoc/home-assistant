import { connection } from "next/server";
import { getConfig } from "@/lib/config";
import { AppError, checkModel } from "@/lib/ollama";
import type { HealthResponse } from "@/lib/types";

// Reports whether Ollama is running and the configured model is installed and accepts images.
export async function GET(): Promise<Response> {
  await connection(); // always run at request time, never prerendered
  const { model, ollamaBaseUrl } = getConfig();
  const body: HealthResponse = { ok: true, model, baseUrl: ollamaBaseUrl };
  try {
    await checkModel();
  } catch (err) {
    body.ok = false;
    body.error =
      err instanceof AppError
        ? { code: err.code, message: err.message, hint: err.hint }
        : { code: "MODEL_ERROR", message: "Could not check the local model." };
  }
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
