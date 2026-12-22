// Validation of the browser's analysis request, including image signature checks.
import { z } from "zod";
import {
  ACCEPTED_MIME_TYPES,
  MAX_ANSWERS,
  MAX_CORRECTIONS,
  MAX_IMAGES,
  MAX_TEXT_LENGTH,
  MAX_UPLOAD_IMAGE_BYTES,
} from "./limits";
import { AppError } from "./ollama";
import type { AnalyzeRequest } from "./types";

const text = z.string().trim().max(MAX_TEXT_LENGTH);

const requestSchema = z.object({
  device: z.enum(["washing-machine", "microwave", "refrigerator"]),
  images: z
    .array(
      z.object({
        data: z.string().min(1),
        mimeType: z.enum(ACCEPTED_MIME_TYPES),
        name: z.string().max(200),
      }),
    )
    .min(1, "Add at least one photo.")
    .max(MAX_IMAGES, `Use at most ${MAX_IMAGES} photos.`),
  note: text.optional(),
  microwaveGoal: z.enum(["reheat", "cook", "defrost", "not-sure"]).optional(),
  answers: z.array(z.object({ question: text, answer: text })).max(MAX_ANSWERS).optional(),
  corrections: z.array(z.object({ from: text, to: text.min(1) })).max(MAX_CORRECTIONS).optional(),
  previousItems: z.array(z.string().trim().max(120)).max(20).optional(),
});

function detectImageType(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "image/png";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  return null;
}

export function parseAnalyzeRequest(body: unknown): AnalyzeRequest {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new AppError("INVALID_REQUEST", first?.message || "The request was not valid.", 400);
  }
  const request = parsed.data;

  request.images.forEach((image, index) => {
    const label = `Photo ${index + 1}${image.name ? ` (${image.name})` : ""}`;
    if (!/^[A-Za-z0-9+/]+=*$/.test(image.data)) {
      throw new AppError("IMAGE_UNREADABLE", `${label} could not be read.`, 400, "Remove it and add the photo again.");
    }
    const bytes = Buffer.from(image.data, "base64");
    if (bytes.length > MAX_UPLOAD_IMAGE_BYTES) {
      throw new AppError("INVALID_REQUEST", `${label} is too large after resizing.`, 413, "Use a smaller photo.");
    }
    const detected = detectImageType(bytes);
    if (!detected) {
      throw new AppError(
        "IMAGE_UNREADABLE",
        `${label} is not a valid JPEG, PNG or WebP image.`,
        415,
        "Remove it and add a JPEG, PNG or WebP photo.",
      );
    }
  });

  return request;
}
