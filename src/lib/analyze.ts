// Orchestrates one analysis: model check -> model call -> JSON validation -> device rules.
// Nothing (photos, prompts or answers) is written to disk or logged.
import type { z } from "zod";
import { getConfig } from "./config";
import { microwaveSchema, refrigeratorSchema, toOllamaFormat, washingSchema } from "./model-schemas";
import { AppError, chatWithImages, checkModel } from "./ollama";
import { buildSystemPrompt, buildUserPrompt } from "./prompts";
import { buildMicrowaveResponse } from "./rules/microwave";
import { buildRefrigeratorResponse } from "./rules/refrigerator";
import { buildWashingResponse } from "./rules/washing";
import type { AnalysisResponse, AnalyzeRequest } from "./types";

function parseModelJson<T>(raw: string, schema: z.ZodType<T>): T | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    // Some models wrap JSON in a code fence; try the outermost object.
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      value = JSON.parse(raw.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function runModel<T>(request: AnalyzeRequest, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  const system = buildSystemPrompt(request.device);
  const prompt = buildUserPrompt(request);
  const format = toOllamaFormat(schema);
  const images = request.images.map((img) => img.data);

  // A small model occasionally returns incomplete JSON; one automatic retry is cheap compared to a failed analysis.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const raw = await chatWithImages({ system, prompt, images, format, signal });
    const parsed = parseModelJson(raw, schema);
    if (parsed) return parsed;
  }
  throw new AppError(
    "INVALID_MODEL_RESPONSE",
    "The local model returned an answer in an unexpected format.",
    502,
    "Click Try Again. If it keeps happening, try fewer photos or a clearer photo.",
  );
}

export async function analyze(request: AnalyzeRequest, signal?: AbortSignal): Promise<AnalysisResponse> {
  await checkModel();
  const { model } = getConfig();

  switch (request.device) {
    case "washing-machine":
      return buildWashingResponse(await runModel(request, washingSchema, signal), request, model);
    case "microwave":
      return buildMicrowaveResponse(await runModel(request, microwaveSchema, signal), request, model);
    case "refrigerator":
      return buildRefrigeratorResponse(await runModel(request, refrigeratorSchema, signal), request, model);
  }
}
