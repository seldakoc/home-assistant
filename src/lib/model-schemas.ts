// Structured output the local model must return for each device.
// The same zod schemas are (1) sent to Ollama as a JSON Schema to constrain generation
// and (2) used on the server to validate what the model actually returned.
import { z } from "zod";

const shortText = z.string();

const observation = z.object({
  text: shortText,
  certainty: z.enum(["observed", "uncertain"]),
});

const common = {
  observations: z.array(observation),
  readableText: z.array(shortText),
  followUpQuestions: z.array(shortText),
  warnings: z.array(shortText),
};

export const PROGRAM_TYPES = [
  "Cotton",
  "Synthetics",
  "Mixed",
  "Delicates",
  "Wool",
  "Hand wash",
  "Quick wash",
  "unknown",
] as const;

export const washingSchema = z.object({
  ...common,
  photos: z.array(
    z.object({
      photo: z.number(),
      shows: z.enum(["clothes", "care label", "washing machine panel", "other"]),
    }),
  ),
  garments: z
    .array(
      z.object({
        name: z.string(),
        colorGroup: z.enum(["white", "light", "dark", "bright colors", "unknown"]),
      }),
    ),
  careLabels: z
    .array(
      z.object({
        garment: z.string(),
        readable: z.boolean(),
        text: shortText,
        maxTemperatureC: z.number(),
        method: z.enum(["machine wash", "hand wash", "do not wash", "not readable"]),
        fabric: z.string(),
      }),
    ),
  panel: z.object({
    visible: z.boolean(),
    programNames: z.array(z.string()),
  }),
  programSuggestion: z.object({
    programType: z.enum(PROGRAM_TYPES),
    panelProgramName: z.string(),
    reason: shortText,
  }),
});

export const microwaveSchema = z.object({
  ...common,
  photos: z.array(
    z.object({
      photo: z.number(),
      shows: z.enum(["food", "food package", "package instructions", "container", "microwave", "other"]),
    }),
  ),
  foods: z
    .array(
      z.object({
        name: z.string(),
        state: z.enum(["frozen", "chilled", "room temperature", "unknown"]),
        cooked: z.enum(["cooked", "raw", "unknown"]),
        isRawMeatOrPoultry: z.boolean(),
      }),
    ),
  intent: z.enum(["reheat", "cook", "defrost", "unknown"]),
  intentClearFromPhotos: z.boolean(),
  packageInstructions: z.object({
    readable: z.boolean(),
    text: shortText,
    wattage: z.number(),
    portion: z.string(),
    time: z.string(),
    standTime: z.string(),
  }),
  portion: z.object({
    description: z.string(),
    certainty: z.enum(["clear", "uncertain"]),
  }),
  container: z.object({
    description: z.string(),
    microwaveSafe: z.enum(["marked microwave-safe", "not microwave-safe", "unknown"]),
  }),
  suggestion: z.object({
    powerLevel: z.string(),
    timeRange: z.string(),
    stirOrStand: z.string(),
  }),
});

export const STORAGE_PLACES = [
  "Freezer",
  "Refrigerator compartment",
  "Refrigerator door",
  "Crisper drawer",
  "Room temperature (pantry)",
  "Depends on package or opened state",
] as const;

export const refrigeratorSchema = z.object({
  ...common,
  results: z
    .array(
      z.object({
        item: z.string(),
        storage: z.enum(STORAGE_PLACES),
        reason: shortText,
        opened: z.enum(["opened", "unopened", "unknown", "not applicable"]),
        packageStorageText: shortText,
        needsConfirmation: z.boolean(),
      }),
    ),
});

export type WashingOutput = z.infer<typeof washingSchema>;
export type MicrowaveOutput = z.infer<typeof microwaveSchema>;
export type RefrigeratorOutput = z.infer<typeof refrigeratorSchema>;

/** JSON Schema for Ollama's `format` field. */
export function toOllamaFormat(schema: z.ZodType): object {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json.$schema;
  return json;
}
