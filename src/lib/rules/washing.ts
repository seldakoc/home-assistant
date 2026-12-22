// Turns the model's washing-machine output into the final result, enforcing:
// colour separation, label-vs-suggestion sources, real panel program names only,
// spin speed only when fabric and program are known, and questions for missing info.
import type { WashingOutput } from "../model-schemas";
import type { AnalysisResponse, AnalysisResult, AnalyzeRequest, ResultDetail } from "../types";
import {
  applyCorrections,
  clip,
  cleanList,
  cleanObservations,
  correctedName,
  mergeQuestions,
  userText,
} from "./shared";

type Group = "light" | "dark" | "colors" | "unknown";

const GROUP_INFO: Record<Group, { title: string; note: string }> = {
  light: { title: "Whites and light colors", note: "Whites and light colors" },
  dark: { title: "Dark colors", note: "Dark colors" },
  colors: { title: "Bright colors", note: "Bright colors can bleed" },
  unknown: { title: "Color not clear", note: "Check the color and add it to the closest group" },
};

/** Typical maximum spin speeds per program type. A general guide, not label data. */
const SPIN_GUIDE: Record<string, string> = {
  Cotton: "800–1200 rpm",
  Synthetics: "600–800 rpm",
  Mixed: "800–1000 rpm",
  Delicates: "400–600 rpm",
  Wool: "400–800 rpm",
  "Hand wash": "400 rpm or lower",
  "Quick wash": "800–1000 rpm",
};

const FABRIC_WORDS =
  /\b(cotton|polyester|wool|silk|linen|synthetic|viscose|rayon|denim|nylon|polyamide|acrylic|elastane|spandex|cashmere|merino|lyocell|modal)\b/i;

function groupOf(colorGroup: string): Group {
  if (colorGroup === "white" || colorGroup === "light") return "light";
  if (colorGroup === "dark") return "dark";
  if (colorGroup === "bright colors") return "colors";
  return "unknown";
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function the(names: string[]): string {
  return joinNames(names.map((n) => `the ${n}`));
}

function programTypeFromUser(text: string): string | null {
  if (/\bwool\b|cashmere|merino/i.test(text)) return "Wool";
  if (/\bsilk\b|delicate|lace/i.test(text)) return "Delicates";
  if (/hand ?wash/i.test(text)) return "Hand wash";
  if (/polyester|synthetic|nylon|polyamide|acrylic|elastane|spandex/i.test(text)) return "Synthetics";
  if (/cotton|linen|denim/i.test(text)) return "Cotton";
  return null;
}

export function buildWashingResponse(
  out: WashingOutput,
  request: AnalyzeRequest,
  model: string,
): AnalysisResponse {
  const corrections = request.corrections;
  const typed = userText(request);
  const warnings: string[] = [];
  const whatToCheck: string[] = [];
  const appQuestions: string[] = [];

  // --- Garments and colour groups --------------------------------------------------------
  const garments = out.garments
    .map((g) => ({ name: clip(correctedName(g.name, corrections), 80), group: groupOf(g.colorGroup) }))
    .filter((g) => g.name)
    .slice(0, 15);

  const byGroup = new Map<Group, string[]>();
  for (const g of garments) {
    const list = byGroup.get(g.group) ?? [];
    if (!list.includes(g.name)) list.push(g.name);
    byGroup.set(g.group, list);
  }
  const light = byGroup.get("light") ?? [];
  const dark = byGroup.get("dark") ?? [];
  const colors = byGroup.get("colors") ?? [];

  const separation: string[] = [];
  if (light.length && dark.length) separation.push(`Wash ${the(light)} separately from ${the(dark)}.`);
  if (light.length && colors.length) separation.push(`Wash ${the(light)} separately from ${the(colors)}.`);
  if (dark.length && colors.length && !light.length)
    separation.push(`Bright colors can bleed: consider washing ${the(colors)} separately from ${the(dark)}.`);

  // --- Care labels -------------------------------------------------------------------------
  // A small model sometimes "fills in" a care label from general knowledge. Label data is only
  // trusted when a photo was classified as a care label and the values appear in the text it read.
  const hasLabelPhoto = out.photos.some((p) => p.shows === "care label");
  const readText = [...out.readableText, ...out.careLabels.map((l) => l.text)].join(" ");
  const labels = hasLabelPhoto ? out.careLabels.filter((l) => l.readable && l.method !== "not readable") : [];
  const temps = labels
    .map((l) => Math.round(l.maxTemperatureC))
    .filter((t) => t >= 20 && t <= 95 && new RegExp(`\\b${t}\\s*°?\\s*C?\\b`, "i").test(readText));
  const methods = new Set(labels.map((l) => l.method));
  const labelFabric =
    labels.map((l) => l.fabric).find((f) => f && FABRIC_WORDS.test(f)) ??
    (hasLabelPhoto ? readText.match(FABRIC_WORDS)?.[0] : undefined);

  const userTemp = typed.match(/\b(20|30|40|50|60|70|90|95)\s*(°\s*c?|degrees|c\b)/i);
  const userFabric = typed.match(FABRIC_WORDS)?.[0];
  const fabricKnown = Boolean(labelFabric || userFabric);
  const anyLabelInfo = labels.length > 0 || Boolean(userTemp) || Boolean(userFabric);

  if (new Set(temps).size > 1 || methods.size > 1) {
    const described = labels
      .map((l) => `${correctedName(l.garment, corrections) || "one item"}: ${l.maxTemperatureC ? `${l.maxTemperatureC} °C` : l.method}`)
      .join("; ");
    warnings.push(
      `The care labels do not match (${clip(described, 200)}). Wash these items in separate loads, each at the setting on its own label.`,
    );
  }
  if (methods.has("do not wash")) warnings.push("A care label says “do not wash”: do not put that item in the washing machine.");
  if (methods.has("hand wash")) warnings.push("A care label says “hand wash”: use the hand-wash or wool program at low temperature, or wash it by hand.");

  if (!anyLabelInfo) {
    const hadLabelPhoto = hasLabelPhoto;
    appQuestions.push(
      hadLabelPhoto
        ? "I can't read the care label clearly. Can you add a sharper close-up photo of it? If not, what fabric is it, and what washing temperature does the label show?"
        : "Can you add a close-up photo of the care label? If not, what fabric is it, and what washing temperature does the label show?",
    );
    whatToCheck.push("The care label (usually sewn into a side seam or the neck) shows the maximum temperature and fabric.");
  }

  // --- Program -----------------------------------------------------------------------------
  const hasPanelPhoto = out.photos.some((p) => p.shows === "washing machine panel");
  const panelNames = out.panel.visible && hasPanelPhoto ? cleanList(out.panel.programNames, 30, 60) : [];
  const userProgramType = programTypeFromUser(typed);
  let programType: string = out.programSuggestion.programType;
  if (userProgramType) programType = userProgramType;
  else if (programType === "unknown" && labelFabric) programType = programTypeFromUser(labelFabric) ?? "unknown";
  if (!fabricKnown && !userProgramType && labels.length === 0) programType = "unknown";

  const wanted = out.programSuggestion.panelProgramName.trim().toLowerCase();
  const panelMatch = wanted ? panelNames.find((n) => n.toLowerCase() === wanted) : undefined;

  let program: ResultDetail;
  if (panelMatch) {
    program = { label: "Program", value: panelMatch, source: "panel" };
  } else if (programType !== "unknown") {
    program = {
      label: "Program",
      value: `${programType} (general program type${panelNames.length ? "" : "; the name on your machine may differ"})`,
      source: "suggested",
    };
    if (!out.panel.visible) whatToCheck.push("Add a photo of your machine's control panel if you want me to pick the exact program name.");
  } else {
    program = { label: "Program", value: "Needs the fabric type or care label", source: "missing" };
  }

  // --- Temperature -------------------------------------------------------------------------
  // What the user typed wins: the model may echo it back as if it had read it from the label.
  let temperature: ResultDetail;
  if (userTemp) {
    temperature = { label: "Temperature", value: `${userTemp[1]} °C maximum (as you told me)`, source: "user" };
  } else if (temps.length) {
    temperature = { label: "Temperature", value: `${Math.min(...temps)} °C maximum (from the care label)`, source: "care-label" };
  } else {
    temperature = { label: "Temperature", value: "Needs the care label", source: "missing" };
  }

  // --- Spin ----------------------------------------------------------------------------------
  const spin: ResultDetail =
    fabricKnown && programType !== "unknown" && SPIN_GUIDE[programType]
      ? { label: "Spin speed", value: `${SPIN_GUIDE[programType]} (typical for ${programType})`, source: "suggested" }
      : { label: "Spin speed", value: "Needs the fabric type and program", source: "missing" };

  // --- Loads ---------------------------------------------------------------------------------
  const results: AnalysisResult[] = [];
  const groups: Group[] = ["light", "dark", "colors", "unknown"];
  const present = groups.filter((g) => (byGroup.get(g) ?? []).length);
  const reason = clip(applyCorrections(out.programSuggestion.reason, corrections), 250);

  present.forEach((group, index) => {
    const names = byGroup.get(group) ?? [];
    const loadLabel = present.length > 1 ? `Load ${index + 1}: ${GROUP_INFO[group].title}` : "One load";
    const together =
      names.length > 1 ? `These can be washed together: ${joinNames(names)}.` : `Wash: ${names[0]}.`;
    results.push({
      title: loadLabel,
      items: names,
      recommendation: [together, group === "unknown" ? GROUP_INFO.unknown.note + "." : "", index === 0 ? reason : ""]
        .filter(Boolean)
        .join(" "),
      details: [program, temperature, spin],
    });
  });

  if (!garments.length) {
    appQuestions.push("I couldn't identify any clothing. What items are you washing, and what colors are they?");
  }

  // Separation advice goes first so it is the first thing the user reads.
  if (separation.length && results.length) {
    results.unshift({
      title: "Sort before washing",
      items: [],
      recommendation: separation.join(" "),
      details: [],
    });
  }

  const blockedTopics = anyLabelInfo ? [] : [/care label|fabric|temperature/i];
  return {
    device: "washing-machine",
    model,
    observations: cleanObservations(out.observations, corrections, false),
    readableText: cleanList(out.readableText, 12, 200),
    results,
    followUpQuestions: mergeQuestions(appQuestions, out.followUpQuestions, request, blockedTopics),
    whatToCheck: cleanList(whatToCheck, 6),
    warnings: cleanList([...warnings, ...out.warnings.map((w) => applyCorrections(w, corrections))], 6),
  };
}
