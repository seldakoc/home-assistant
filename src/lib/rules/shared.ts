// Helpers shared by the device rule modules.
import type { AnalyzeRequest, Correction, FollowUpQuestion, Observation } from "../types";

export function clip(value: string, max = 300): string {
  // "Â°" is a common mis-encoding of the degree sign in model output.
  const text = value.replace(/Â°/g, "°").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function cleanList(values: string[], maxItems: number, maxLength = 300): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = clip(raw, maxLength);
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** Everything the user typed: note, answers and corrections. Used to detect facts like watts. */
export function userText(request: AnalyzeRequest): string {
  const parts = [request.note ?? ""];
  for (const qa of request.answers ?? []) parts.push(qa.answer);
  for (const c of request.corrections ?? []) parts.push(c.to);
  return parts.join(" \n ");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Replaces item names the user corrected, so a corrected product never shows under its old name. */
export function applyCorrections(value: string, corrections: Correction[] | undefined): string {
  let out = value;
  for (const c of corrections ?? []) {
    if (!c.from.trim()) continue;
    out = out.replace(new RegExp(escapeRegExp(c.from.trim()), "gi"), c.to.trim());
  }
  return out;
}

/** Returns the corrected name when the item matches a correction exactly. */
export function correctedName(name: string, corrections: Correction[] | undefined): string {
  const key = name.trim().toLowerCase();
  for (const c of corrections ?? []) {
    if (c.from.trim().toLowerCase() === key) return c.to.trim();
  }
  return applyCorrections(name, corrections);
}

// Sentences that claim food is safe, fresh or give a precise expiry are removed:
// that cannot be judged from a photo.
const UNSAFE_CLAIM =
  /(safe to (eat|consume|drink)|is (still )?(fresh|good|edible|safe)|not (spoiled|expired|bad)|has(n't| not) (spoiled|gone bad)|(expires|expiry date is|use by|best before)\s+(on\s+)?\d)/i;

export function removeUnsafeClaims(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  return sentences.filter((s) => !UNSAFE_CLAIM.test(s)).join(" ").trim();
}

export function cleanObservations(
  observations: { text: string; certainty: "observed" | "uncertain" }[],
  corrections: Correction[] | undefined,
  foodMode: boolean,
): Observation[] {
  const out: Observation[] = [];
  const seen = new Set<string>();
  for (const o of observations) {
    // Observations describe what the model literally saw (e.g. the word "Cola" printed on a can),
    // so corrections are not substituted here; they are applied to the result cards instead.
    void corrections;
    let text = clip(o.text);
    if (foodMode) text = removeUnsafeClaims(text);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push({ text, certainty: o.certainty === "uncertain" ? "uncertain" : "observed" });
    if (out.length >= 10) break;
  }
  return out;
}

function questionId(text: string): string {
  let hash = 0;
  for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return `q${(hash >>> 0).toString(36)}`;
}

/**
 * Combines app-generated questions (always kept) with model questions, dropping model
 * questions that were already answered or overlap a topic the app already asks about.
 */
export function mergeQuestions(
  appQuestions: string[],
  modelQuestions: string[],
  request: AnalyzeRequest,
  blockedTopics: RegExp[],
): FollowUpQuestion[] {
  const answered = new Set((request.answers ?? []).map((a) => a.question.trim().toLowerCase()));
  // An app question that was already answered is not asked again, even if the answer did
  // not settle it (e.g. "I don't know"); the missing value stays marked in the result instead.
  const result: string[] = appQuestions.filter((q) => !answered.has(q.trim().toLowerCase()));
  for (const raw of modelQuestions) {
    const q = clip(raw, 250);
    if (!q || !q.includes("?")) continue;
    if (answered.has(q.toLowerCase())) continue;
    if (blockedTopics.some((topic) => topic.test(q))) continue;
    result.push(q);
  }
  return cleanList(result, 4, 250).map((question) => ({ id: questionId(question), question }));
}
