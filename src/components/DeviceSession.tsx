"use client";

import { useEffect, useRef, useState } from "react";
import { PhotoError, preparePhoto, type PreparedPhoto } from "@/lib/client-images";
import { ACCEPTED_EXTENSIONS, MAX_IMAGES } from "@/lib/limits";
import type {
  AnalysisResponse,
  AnalyzeRequest,
  ApiError,
  Correction,
  DeviceId,
  MicrowaveGoal,
  QuestionAnswer,
} from "@/lib/types";
import { DEVICE_BY_ID } from "./devices";
import { ResultsView } from "./ResultsView";

type Analysis =
  | { status: "idle" }
  | { status: "loading"; startedAt: number }
  | { status: "done"; result: AnalysisResponse; photoIds: string[] }
  | { status: "error"; error: ApiError["error"] };

interface Props {
  device: DeviceId;
  onBack: () => void;
  onModelStatusChanged: () => void;
}

const GOALS: { id: MicrowaveGoal; label: string }[] = [
  { id: "reheat", label: "Reheat" },
  { id: "cook", label: "Cook" },
  { id: "defrost", label: "Defrost" },
  { id: "not-sure", label: "Not sure" },
];

export function DeviceSession({ device, onBack, onModelStatusChanged }: Props) {
  const info = DEVICE_BY_ID[device];
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [photoErrors, setPhotoErrors] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [note, setNote] = useState("");
  const [goal, setGoal] = useState<MicrowaveGoal | undefined>(undefined);
  const [answers, setAnswers] = useState<QuestionAnswer[]>([]);
  const [corrections, setCorrections] = useState<Correction[]>([]);
  const [analysis, setAnalysis] = useState<Analysis>({ status: "idle" });
  const [lastResult, setLastResult] = useState<{ result: AnalysisResponse; photoIds: string[] } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  const addInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const photosRef = useRef(photos);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  // Free preview URLs when the session is closed.
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl)), []);

  useEffect(() => {
    if (analysis.status !== "loading") return;
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - analysis.startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [analysis]);

  // ---------------------------------------------------------------------------- photos
  async function addFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (!list.length) return;
    const room = MAX_IMAGES - photos.length;
    const errors: string[] = [];
    if (room <= 0) {
      setPhotoErrors([`You can use up to ${MAX_IMAGES} photos in one analysis. Remove a photo first.`]);
      return;
    }
    if (list.length > room) errors.push(`Only ${room} more photo(s) can be added (maximum ${MAX_IMAGES}).`);
    setPreparing(true);
    const added: PreparedPhoto[] = [];
    for (const file of list.slice(0, room)) {
      try {
        added.push(await preparePhoto(file));
      } catch (err) {
        errors.push(err instanceof PhotoError ? err.message : `“${file.name}” could not be added.`);
      }
    }
    setPreparing(false);
    setPhotos((p) => [...p, ...added]);
    setPhotoErrors(errors);
  }

  function removePhoto(id: string) {
    setPhotos((p) => {
      const target = p.find((x) => x.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return p.filter((x) => x.id !== id);
    });
    setPhotoErrors([]);
  }

  async function replacePhoto(file: File | undefined) {
    const targetId = replaceTargetRef.current;
    replaceTargetRef.current = null;
    if (!file || !targetId) return;
    try {
      const next = await preparePhoto(file);
      setPhotos((p) =>
        p.map((x) => {
          if (x.id !== targetId) return x;
          URL.revokeObjectURL(x.previewUrl);
          return next;
        }),
      );
      setPhotoErrors([]);
    } catch (err) {
      setPhotoErrors([err instanceof PhotoError ? err.message : `“${file.name}” could not be added.`]);
    }
  }

  // ---------------------------------------------------------------------------- analysis
  async function runAnalysis(overrides: { answers?: QuestionAnswer[]; corrections?: Correction[] } = {}) {
    if (!photos.length) {
      setPhotoErrors(["Add at least one photo first."]);
      return;
    }
    const request: AnalyzeRequest = {
      device,
      images: photos.map(({ data, mimeType, name }) => ({ data, mimeType, name })),
      note: note.trim() || undefined,
      microwaveGoal: device === "microwave" ? goal : undefined,
      answers: overrides.answers ?? answers,
      corrections: overrides.corrections ?? corrections,
      previousItems: lastResult ? [...new Set(lastResult.result.results.flatMap((r) => r.items))].slice(0, 20) : undefined,
    };
    const photoIds = photos.map((p) => p.id);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setElapsed(0);
    setAnalysis({ status: "loading", startedAt: Date.now() });

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => null)) as AnalysisResponse | ApiError | null;
      if (!res.ok || !body || "error" in body) {
        const error =
          body && "error" in body
            ? body.error
            : { code: "MODEL_ERROR" as const, message: `The app server returned an error (HTTP ${res.status}).`, hint: "Click Try Again." };
        setAnalysis({ status: "error", error });
        if (["MODEL_SERVER_OFFLINE", "MODEL_NOT_INSTALLED", "MODEL_NO_VISION"].includes(error.code)) onModelStatusChanged();
        return;
      }
      if (!isAnalysisResponse(body)) {
        setAnalysis({
          status: "error",
          error: { code: "INVALID_MODEL_RESPONSE", message: "The analysis result was incomplete.", hint: "Click Try Again." },
        });
        return;
      }
      setAnalysis({ status: "done", result: body, photoIds });
      setLastResult({ result: body, photoIds });
      onModelStatusChanged(); // the model answered, so refresh the status bar (e.g. after Ollama was restarted)
    } catch (err) {
      if (controller.signal.aborted) {
        setAnalysis(lastResult ? { status: "done", ...lastResult } : { status: "idle" });
        return;
      }
      setAnalysis({
        status: "error",
        error: {
          code: "MODEL_ERROR",
          message: "Could not reach the Home Assistant app server.",
          hint: "Make sure the app is still running in PowerShell (npm run start), then click Try Again.",
        },
      });
      void err;
    }
  }

  function cancel() {
    abortRef.current?.abort();
  }

  function submitAnswers(newAnswers: QuestionAnswer[]) {
    const merged = [...answers.filter((a) => !newAnswers.some((n) => n.question === a.question)), ...newAnswers];
    setAnswers(merged);
    void runAnalysis({ answers: merged });
  }

  function submitCorrection(correction: Correction) {
    const merged = [
      ...corrections.filter((c) => c.from.toLowerCase() !== correction.from.toLowerCase() || !correction.from),
      correction,
    ];
    setCorrections(merged);
    void runAnalysis({ corrections: merged });
  }

  function removeAnswer(index: number) {
    setAnswers((a) => a.filter((_, i) => i !== index));
  }
  function removeCorrection(index: number) {
    setCorrections((c) => c.filter((_, i) => i !== index));
  }

  const loading = analysis.status === "loading";
  const shown = analysis.status === "done" ? analysis : analysis.status === "loading" ? lastResult : null;
  const photosChanged =
    shown !== null &&
    (shown.photoIds.length !== photos.length || shown.photoIds.some((id, i) => photos[i]?.id !== id));

  return (
    <section className="session">
      <div className="session-header">
        <button className="link-button" onClick={onBack}>
          ← All appliances
        </button>
        <h1 className="session-title">
          <span className="session-icon">{info.icon}</span> {info.name}
        </h1>
      </div>

      <div className="session-grid">
        {/* ------------------------------------------------------------ left: inputs */}
        <div className="panel">
          <h2 className="panel-title">Photos</h2>
          <p className="muted small">Helpful photos:</p>
          <ul className="tips">
            {info.photoTips.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>

          <div
            className={`dropzone${dragOver ? " dropzone-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void addFiles(e.dataTransfer.files);
            }}
          >
            <button
              className="button button-secondary"
              onClick={() => addInputRef.current?.click()}
              disabled={loading || preparing || photos.length >= MAX_IMAGES}
            >
              {photos.length ? "Add More Photos" : "Upload Photos"}
            </button>
            <span className="muted small">
              or drag photos here · JPEG, PNG or WebP · up to {MAX_IMAGES} photos
            </span>
          </div>
          <input
            ref={addInputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS}
            multiple
            hidden
            onChange={(e) => {
              void addFiles(e.target.files ?? []);
              e.target.value = "";
            }}
          />
          <input
            ref={replaceInputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS}
            hidden
            onChange={(e) => {
              void replacePhoto(e.target.files?.[0]);
              e.target.value = "";
            }}
          />

          {preparing && <p className="muted small">Preparing photos…</p>}
          {photoErrors.length > 0 && (
            <div className="alert alert-warning" role="alert">
              {photoErrors.map((e) => (
                <div key={e}>{e}</div>
              ))}
            </div>
          )}

          {photos.length > 0 && (
            <ul className="photo-grid">
              {photos.map((p, i) => (
                <li key={p.id} className="photo">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                  <img src={p.previewUrl} alt={`Photo ${i + 1}: ${p.name}`} />
                  <div className="photo-meta">
                    <span className="photo-label">Photo {i + 1}</span>
                    <span className="photo-name" title={p.name}>
                      {p.name}
                    </span>
                  </div>
                  <div className="photo-actions">
                    <button
                      className="link-button"
                      disabled={loading}
                      onClick={() => {
                        replaceTargetRef.current = p.id;
                        replaceInputRef.current?.click();
                      }}
                    >
                      Replace
                    </button>
                    <button className="link-button danger" disabled={loading} onClick={() => removePhoto(p.id)}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {device === "microwave" && (
            <fieldset className="field">
              <legend className="field-label">What do you want to do?</legend>
              <div className="chips">
                {GOALS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`chip${goal === g.id ? " chip-active" : ""}`}
                    aria-pressed={goal === g.id}
                    onClick={() => setGoal(goal === g.id ? undefined : g.id)}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          <label className="field">
            <span className="field-label">Anything to add? (optional)</span>
            <textarea
              value={note}
              maxLength={500}
              rows={2}
              placeholder={
                device === "washing-machine"
                  ? "e.g. The shirt is 100% cotton"
                  : device === "microwave"
                    ? "e.g. My microwave is 800 W, one plate of leftover pasta"
                    : "e.g. The juice is already opened"
              }
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          {(answers.length > 0 || corrections.length > 0) && (
            <div className="context">
              <span className="field-label">Used in this analysis</span>
              <ul>
                {corrections.map((c, i) => (
                  <li key={`c${i}`}>
                    <span>
                      Correction: {c.from ? <>“{c.from}” → </> : null}“{c.to}”
                    </span>
                    <button className="link-button danger" disabled={loading} onClick={() => removeCorrection(i)} aria-label="Remove correction">
                      ×
                    </button>
                  </li>
                ))}
                {answers.map((a, i) => (
                  <li key={`a${i}`}>
                    <span>
                      {a.question} <strong>{a.answer}</strong>
                    </span>
                    <button className="link-button danger" disabled={loading} onClick={() => removeAnswer(i)} aria-label="Remove answer">
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <button
            className="button button-primary button-wide"
            onClick={() => void runAnalysis()}
            disabled={loading || preparing || photos.length === 0}
          >
            {loading ? "Analyzing…" : shown ? "Analyze Photos Again" : "Analyze Photos"}
          </button>
        </div>

        {/* ------------------------------------------------------------ right: results */}
        <div className="panel results-panel" aria-live="polite">
          {analysis.status === "loading" && (
            <div className="loading">
              <div className="spinner" aria-hidden="true" />
              <div>
                <div className="loading-title">Analyzing {photos.length} photo{photos.length === 1 ? "" : "s"} with the local model…</div>
                <div className="muted small">
                  {elapsed}s elapsed. This usually takes 10–60 seconds on a laptop; the first run is slower while the model loads.
                </div>
              </div>
              <button className="button button-secondary" onClick={cancel}>
                Cancel
              </button>
            </div>
          )}

          {analysis.status === "error" && (
            <div className="alert alert-error" role="alert">
              <div className="alert-title">{analysis.error.message}</div>
              {analysis.error.hint && <div className="alert-hint">{analysis.error.hint}</div>}
              <div className="alert-actions">
                <button className="button button-primary" onClick={() => void runAnalysis()} disabled={photos.length === 0}>
                  Try Again
                </button>
                {lastResult && (
                  <button className="button button-secondary" onClick={() => setAnalysis({ status: "done", ...lastResult })}>
                    Show Previous Result
                  </button>
                )}
              </div>
            </div>
          )}

          {analysis.status === "idle" && !shown && (
            <div className="empty">
              <p>Add one or more photos, then click <strong>Analyze Photos</strong>.</p>
              <p className="muted small">The analysis runs on this computer with a local AI model. Photos are not saved.</p>
            </div>
          )}

          {shown && analysis.status !== "error" && (
            <div className={loading ? "dimmed" : undefined}>
              {photosChanged && !loading && (
                <div className="alert alert-info">
                  Your photos changed since this result. Click <strong>Analyze Photos Again</strong> to update it.
                </div>
              )}
              <ResultsView
                result={shown.result}
                busy={loading}
                onAnswer={submitAnswers}
                onCorrect={submitCorrection}
                onAddPhoto={() => addInputRef.current?.click()}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function isAnalysisResponse(value: unknown): value is AnalysisResponse {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.observations) &&
    Array.isArray(v.results) &&
    Array.isArray(v.followUpQuestions) &&
    Array.isArray(v.warnings) &&
    Array.isArray(v.whatToCheck) &&
    Array.isArray(v.readableText)
  );
}
