// Turns the model's refrigerator output into one result per product. Never states that food
// is fresh, safe or when it expires. Asks for confirmation when storage depends on the package.
import type { RefrigeratorOutput } from "../model-schemas";
import type { AnalysisResponse, AnalysisResult, AnalyzeRequest, ResultDetail } from "../types";
import {
  applyCorrections,
  clip,
  cleanList,
  cleanObservations,
  correctedName,
  mergeQuestions,
  removeUnsafeClaims,
} from "./shared";

/** Small safety net for obvious products a small model sometimes gets wrong. */
function obviousStorage(item: string): { storage: string; reason: string } | null {
  if (/\bice(\s|-)?cubes?\b|\bice\b(?! tea)|ice cream|gelato|popsicle|ice lolly|sorbet|frozen/i.test(item)) {
    return { storage: "Freezer", reason: "It must stay frozen (−18 °C / 0 °F) or it will melt." };
  }
  if (/\b(cola|coke|soda|soft drink|lemonade|fizzy)\b/i.test(item) && !/opened/i.test(item)) {
    return {
      storage: "Refrigerator compartment",
      reason: "Put it in the fridge to get it cold. A closed can or bottle can also be kept at room temperature.",
    };
  }
  return null;
}

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

/** True when most words of `text` appear in what the model read from the photos. */
function isTranscribed(text: string, readableText: string[]): boolean {
  const read = new Set(words(readableText.join(" ")));
  const w = words(text);
  if (!w.length) return false;
  return w.filter((x) => read.has(x)).length / w.length >= 0.7;
}

export function buildRefrigeratorResponse(
  out: RefrigeratorOutput,
  request: AnalyzeRequest,
  model: string,
): AnalysisResponse {
  const corrections = request.corrections;
  const appQuestions: string[] = [];
  const whatToCheck: string[] = [];
  const results: AnalysisResult[] = [];
  const seen = new Set<string>();

  for (const r of out.results.slice(0, 10)) {
    const item = clip(correctedName(r.item, corrections), 80);
    if (!item || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());

    const corrected = item.toLowerCase() !== r.item.trim().toLowerCase();
    const obvious = obviousStorage(item);
    // When the user corrected the name, the model's old reason may describe the wrong product.
    let storage: string = r.storage;
    let reason = corrected ? "" : removeUnsafeClaims(clip(applyCorrections(r.reason, corrections), 250));
    if (obvious && (storage !== obvious.storage || !reason)) {
      storage = obvious.storage;
      reason = obvious.reason;
    }

    const details: ResultDetail[] = [];
    // Only show package text the model actually transcribed (it sometimes invents "Freeze" etc.).
    const candidate = clip(r.packageStorageText, 200);
    const packageText = candidate && isTranscribed(candidate, out.readableText) ? candidate : "";
    if (packageText) details.push({ label: "Package says", value: packageText, source: "package" });
    if (r.opened !== "not applicable") {
      details.push({ label: "Opened?", value: r.opened === "unknown" ? "Not clear from the photo" : r.opened, source: r.opened === "unknown" ? "missing" : "suggested" });
    }

    const depends = storage === "Depends on package or opened state";
    if ((depends || r.needsConfirmation) && !packageText) {
      appQuestions.push(
        `Is the ${item} opened? If the package has a storage instruction (e.g. “Refrigerate after opening”), add a close-up photo of it.`,
      );
    }

    results.push({
      title: item,
      items: [item],
      recommendation: `${depends ? "Storage depends on the package or whether it is opened" : storage}${reason ? ` — ${reason}` : ""}`,
      details: [{ label: "Store in", value: depends ? "Needs confirmation" : storage, source: depends ? "missing" : packageText ? "package" : "suggested" }, ...details],
    });
  }

  // Products the user named in a correction without a "from" are added if the model missed them.
  for (const c of corrections ?? []) {
    const name = clip(c.to, 80);
    if (c.from.trim() || !name || seen.has(name.toLowerCase())) continue;
    const obvious = obviousStorage(name);
    seen.add(name.toLowerCase());
    results.push({
      title: name,
      items: [name],
      recommendation: obvious ? `${obvious.storage} — ${obvious.reason}` : "Check the package for a storage instruction.",
      details: [{ label: "Store in", value: obvious?.storage ?? "Needs confirmation", source: obvious ? "suggested" : "missing" }],
    });
  }

  // Re-add obvious products from the previous result that the model dropped this time.
  const correctedFrom = new Set((corrections ?? []).map((c) => c.from.trim().toLowerCase()));
  for (const prev of request.previousItems ?? []) {
    const name = clip(prev, 80);
    const key = name.toLowerCase();
    if (!name || seen.has(key) || correctedFrom.has(key)) continue;
    const obvious = obviousStorage(name);
    if (!obvious) continue;
    seen.add(key);
    results.push({
      title: name,
      items: [name],
      recommendation: `${obvious.storage} — ${obvious.reason}`,
      details: [{ label: "Store in", value: obvious.storage, source: "suggested" }],
    });
  }

  if (!results.length) {
    appQuestions.push("I couldn't identify a food or drink in the photos. What product is it?");
  }
  whatToCheck.push("Check the date and storage instructions printed on each package.");

  return {
    device: "refrigerator",
    model,
    observations: cleanObservations(out.observations, corrections, true),
    readableText: cleanList(out.readableText, 12, 200),
    results,
    followUpQuestions: mergeQuestions(appQuestions, out.followUpQuestions, request, [/opened/i]),
    whatToCheck,
    warnings: cleanList(
      [
        "I can't tell from a photo whether food is spoiled or safe to eat, or what its exact expiry date is.",
        ...out.warnings.map((w) => removeUnsafeClaims(applyCorrections(w, corrections))),
      ],
      6,
    ),
  };
}
