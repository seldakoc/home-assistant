// Turns the model's microwave output into the final result. A time is shown only when
// package instructions are readable, or when the goal, oven power, portion and food state
// are all known. Raw meat and poultry never get a photo-based time.
// Food-safety basics follow USDA FSIS guidance (see README, "Food safety sources").
import type { MicrowaveOutput } from "../model-schemas";
import type { AnalysisResponse, AnalyzeRequest, ResultDetail } from "../types";
import {
  applyCorrections,
  clip,
  cleanList,
  cleanObservations,
  correctedName,
  mergeQuestions,
  removeUnsafeClaims,
  userText,
} from "./shared";

type Goal = "reheat" | "cook" | "defrost";

const RAW_MEAT_WORDS = /\b(raw|uncooked)\b.*\b(chicken|poultry|turkey|duck|beef|pork|lamb|meat|mince|sausage|fish|seafood|egg)s?\b/i;
const MEAT_WORDS = /\b(chicken|poultry|turkey|duck|beef|pork|lamb|meat|mince|sausage|fish|seafood|steak|burger)s?\b/i;

function goalFromText(text: string): Goal | null {
  if (/\b(defrost|thaw)/i.test(text)) return "defrost";
  if (/\b(reheat|re-heat|warm (it )?up|heat (it )?up|leftover)/i.test(text)) return "reheat";
  if (/\bcook/i.test(text)) return "cook";
  return null;
}

function wattsFromText(text: string): number | null {
  const m = text.match(/\b(\d{3,4})\s*(w|watts?)\b/i);
  if (!m) return null;
  const watts = Number(m[1]);
  return watts >= 100 && watts <= 2000 ? watts : null;
}

const PORTION_WORDS =
  /\b\d+(\.\d+)?\s*(g|gr|grams?|kg|oz|ounces?|lbs?|pounds?|ml|l|cups?|bowls?|plates?|portions?|servings?|slices?|pieces?|pcs)\b|\b(one|two|three|a|half a|small|large|medium|single|full|double)\s+(cup|bowl|plate|portion|serving|slice|piece)s?\b/i;

const STATE_WORDS = /\b(frozen|from the freezer|chilled|from the fridge|cold from|room temperature|refrigerated)\b/i;

export function buildMicrowaveResponse(
  out: MicrowaveOutput,
  request: AnalyzeRequest,
  model: string,
): AnalysisResponse {
  const corrections = request.corrections;
  const typed = userText(request);
  const warnings: string[] = [];
  const whatToCheck: string[] = [];
  const appQuestions: string[] = [];
  const blockedTopics: RegExp[] = [];

  const foods = out.foods
    .map((f) => ({ ...f, name: clip(correctedName(f.name, corrections), 80) }))
    .filter((f) => f.name)
    .slice(0, 8);
  const foodNames = foods.map((f) => f.name);
  const foodLabel = foodNames.length ? foodNames.join(", ") : "the food";

  // --- Facts that decide whether a time may be shown ---------------------------------------
  const chosenGoal = request.microwaveGoal && request.microwaveGoal !== "not-sure" ? request.microwaveGoal : null;
  const goal: Goal | null =
    chosenGoal ?? goalFromText(typed) ?? (out.intent !== "unknown" && out.intentClearFromPhotos ? out.intent : null);

  // Package instructions are trusted only if a photo shows a package and the time's numbers
  // appear in the text the model transcribed (guards against invented instructions).
  const pkg = out.packageInstructions;
  const hasPackagePhoto = out.photos.some((p) => p.shows === "package instructions" || p.shows === "food package");
  const transcribed = [...out.readableText, pkg.text].join(" ");
  const timeNumbers = pkg.time.match(/\d+/g) ?? [];
  const packageTimeTrusted =
    hasPackagePhoto && pkg.readable && timeNumbers.length > 0 && timeNumbers.every((n) => new RegExp(`\\b${n}\\b`).test(transcribed));
  const packageTime = packageTimeTrusted ? clip(pkg.time, 100) : "";
  const packageWatts = packageTimeTrusted && pkg.wattage >= 100 && pkg.wattage <= 2000 ? Math.round(pkg.wattage) : null;
  const ovenWatts = wattsFromText(typed) ?? wattsFromText(out.readableText.join(" "));

  const portionFromUser = PORTION_WORDS.test(typed);
  const portionKnown = portionFromUser || out.portion.certainty === "clear";
  const stateKnown = STATE_WORDS.test(typed) || foods.some((f) => f.state !== "unknown");

  // Raw meat/poultry: the user's word wins; a "ready meal / cooked" package overrides a photo guess.
  // If only the photo suggests raw meat, the app treats it as raw (safe side) and asks.
  const userSaysRaw = RAW_MEAT_WORDS.test(typed) || /\braw\b/i.test(typed);
  const userSaysCooked = !userSaysRaw && /\b(cooked|ready[- ]?meal|leftovers?|pre-?cooked)\b/i.test(typed);
  const packageSaysCooked = /\b(ready[- ]?meal|fully cooked|pre-?cooked|cooked)\b/i.test(out.readableText.join(" "));
  const photoSaysRaw = foods.some(
    (f) => (f.isRawMeatOrPoultry && f.cooked !== "cooked") || (f.cooked === "raw" && MEAT_WORDS.test(f.name)),
  );
  const rawMeat = userSaysRaw || (photoSaysRaw && !userSaysCooked && !packageSaysCooked);

  // --- Questions for missing facts -------------------------------------------------------
  if (rawMeat && !userSaysRaw && !packageTime) {
    appQuestions.push("Is the meat or poultry raw, or already cooked (for example leftovers or a ready meal)?");
    blockedTopics.push(/\braw\b|cooked/i);
  }
  if (!goal) {
    appQuestions.push("Do you want to reheat, cook or defrost this food?");
    blockedTopics.push(/reheat|defrost|thaw|cook or/i);
  }
  if (!packageTime) {
    if (!ovenWatts) {
      appQuestions.push("What is your microwave's power in watts? It is usually on a sticker inside the door or on the back.");
      blockedTopics.push(/watt|power/i);
    }
    if (!portionKnown) {
      appQuestions.push("How much food is it (for example grams, or one plate / one bowl)?");
      blockedTopics.push(/how much|portion|amount|grams|size/i);
    }
    if (!stateKnown) {
      appQuestions.push("Is the food frozen, or from the fridge?");
      blockedTopics.push(/frozen|fridge|chilled/i);
    }
  }

  // --- Container -----------------------------------------------------------------------------
  const container = clip(out.container.description, 120);
  let containerDetail: ResultDetail;
  if (out.container.microwaveSafe === "not microwave-safe") {
    containerDetail = {
      label: "Container",
      value: `${container || "This container"} looks unsuitable. Move the food to a microwave-safe glass or ceramic dish`,
      source: "suggested",
    };
    warnings.push("Do not put metal, aluminium foil or dishes with metal trim in the microwave.");
  } else if (out.container.microwaveSafe === "marked microwave-safe" && /microwave[\s-]?safe/i.test(out.readableText.join(" "))) {
    containerDetail = { label: "Container", value: `${container || "Container"} (microwave-safe mark seen)`, source: "package" };
  } else {
    containerDetail = {
      label: "Container",
      value: "Use a dish marked microwave-safe (glass or ceramic without metal trim)",
      source: "suggested",
    };
    whatToCheck.push(
      "Check the bottom of the container for a “microwave safe” mark or symbol. If there is none, move the food to a microwave-safe glass or ceramic dish.",
    );
  }

  // --- Time ----------------------------------------------------------------------------------
  const details: ResultDetail[] = [
    {
      label: "Goal",
      value: goal ? goal.charAt(0).toUpperCase() + goal.slice(1) : "Not known yet",
      source: goal ? (chosenGoal || goalFromText(typed) ? "user" : "suggested") : "missing",
    },
  ];

  let recommendation: string;
  if (packageTime) {
    const forWhat = [packageWatts ? `${packageWatts} W` : "", pkg.portion.trim() ? clip(pkg.portion, 80) : ""]
      .filter(Boolean)
      .join(", ");
    details.push({ label: "Time", value: `${packageTime}${forWhat ? ` (package instructions for ${forWhat})` : " (package instructions)"}`, source: "package" });
    if (pkg.standTime.trim()) details.push({ label: "Stand time", value: clip(pkg.standTime, 100), source: "package" });
    // Show all printed steps (e.g. "stir, then heat 1 more minute"), not only the first time.
    const steps = clip(pkg.text, 400) || clip(out.readableText.filter((t) => /\d|stir|pierce|stand|heat/i.test(t)).join(" "), 400);
    if (steps) details.push({ label: "Package steps", value: steps, source: "package" });
    if (packageWatts && ovenWatts && packageWatts !== ovenWatts) {
      whatToCheck.push(
        `The package time is for a ${packageWatts} W microwave but yours is ${ovenWatts} W: ${ovenWatts < packageWatts ? "add time" : "use less time"} and check the food.`,
      );
    } else if (packageWatts && !ovenWatts) {
      whatToCheck.push(`The package time is for a ${packageWatts} W microwave. Check your microwave's wattage and adjust if it is different.`);
    }
    if (!packageWatts) whatToCheck.push("The package does not show which microwave power the time is for. Check the food before serving.");
    recommendation = "Follow the microwave instructions printed on the package.";
  } else if (rawMeat) {
    details.push({ label: "Time", value: "Not given: raw meat or poultry needs package instructions", source: "missing" });
    recommendation =
      "I won't give a microwave time for raw meat or poultry based on a photo. Follow the package instructions or cook it another way, and check it with a food thermometer.";
    warnings.push(
      "Raw meat and poultry must be cooked to a safe internal temperature: 74 °C (165 °F) for poultry. Use a food thermometer in the thickest part.",
    );
    whatToCheck.push("If the package has microwave instructions, add a close-up photo of them.");
  } else if (goal && ovenWatts && portionKnown && stateKnown && out.suggestion.timeRange.trim()) {
    details.push({ label: "Power", value: `${clip(out.suggestion.powerLevel, 60) || "Full power"} on a ${ovenWatts} W microwave`, source: "suggested" });
    details.push({ label: "Time", value: `${clip(out.suggestion.timeRange, 60)} (estimate; check and add time if needed)`, source: "suggested" });
    recommendation = `Estimated settings for ${foodLabel}, based on your ${ovenWatts} W microwave and the portion size.`;
  } else if (goal && goal !== "cook" && ovenWatts && portionKnown && stateKnown) {
    // All facts are known but the model gave no estimate: give a safe step-by-step method, not a fixed time.
    details.push({ label: "Power", value: goal === "defrost" ? "Defrost setting (about 30%)" : `Full power on your ${ovenWatts} W microwave`, source: "suggested" });
    details.push({
      label: "Time",
      value:
        goal === "defrost"
          ? "Defrost in 2-minute steps, turning and separating pieces between steps"
          : "Heat in 1–2 minute steps, stirring between steps, until steaming hot throughout",
      source: "suggested",
    });
    recommendation = `I can't give a reliable exact time for ${foodLabel}, so heat it step by step and check it between steps.`;
  } else {
    const missing = [
      !goal && "what you want to do",
      !ovenWatts && "your microwave's power (watts)",
      !portionKnown && "the portion size",
      !stateKnown && "whether it is frozen or chilled",
    ].filter(Boolean) as string[];
    details.push({
      label: "Time",
      value: missing.length ? `Not given yet: I need ${missing.join(", ")}` : "Not given yet: not enough information for a safe estimate",
      source: "missing",
    });
    recommendation = missing.length
      ? "I need a bit more information before I can suggest a time. Please answer the questions below."
      : "I can't estimate a reliable time from these photos. Add a photo of the package instructions if there are any.";
  }

  details.push(containerDetail);
  if (out.suggestion.stirOrStand.trim() && !rawMeat) {
    details.push({ label: "Stir / stand", value: clip(out.suggestion.stirOrStand, 150), source: "suggested" });
  } else if (!rawMeat) {
    details.push({ label: "Stir / stand", value: "Stir or turn halfway, then let it stand 1–2 minutes", source: "suggested" });
  }

  if (goal === "defrost") warnings.push("Cook food that was defrosted in the microwave right away; do not put it back in the fridge raw.");
  if (goal === "reheat" || goal === "cook") {
    whatToCheck.push("Food should be steaming hot all the way through (74 °C / 165 °F). Microwaves heat unevenly, so stir and check several spots.");
  }

  return {
    device: "microwave",
    model,
    observations: cleanObservations(out.observations, corrections, true),
    readableText: cleanList(out.readableText, 12, 200),
    results: [
      {
        title: foodNames.length ? `Microwave: ${clip(foodNames.join(", "), 80)}` : "Microwave",
        items: foodNames,
        recommendation,
        details,
      },
    ],
    followUpQuestions: mergeQuestions(appQuestions, out.followUpQuestions, request, blockedTopics),
    whatToCheck: cleanList(whatToCheck, 6),
    warnings: cleanList(
      [...warnings, ...out.warnings.map((w) => removeUnsafeClaims(applyCorrections(w, corrections)))],
      6,
    ),
  };
}
