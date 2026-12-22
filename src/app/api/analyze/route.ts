import { analyze } from "@/lib/analyze";
import { AppError } from "@/lib/ollama";
import { parseAnalyzeRequest } from "@/lib/request";
import type { ApiError } from "@/lib/types";

function errorResponse(err: AppError): Response {
  const body: ApiError = { error: { code: err.code, message: err.message, hint: err.hint } };
  return Response.json(body, { status: err.status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(new AppError("INVALID_REQUEST", "The request could not be read.", 400));
  }

  try {
    const analyzeRequest = parseAnalyzeRequest(body);
    const result = await analyze(analyzeRequest, request.signal);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof AppError) return errorResponse(err);
    // Log only the error type, never the request content (photos stay private).
    console.error("Unexpected analysis error:", err instanceof Error ? err.name : typeof err);
    return errorResponse(new AppError("MODEL_ERROR", "Something went wrong while analyzing the photos.", 500, "Click Try Again."));
  }
}
