"use client";

import { useState } from "react";
import type { AnalysisResponse, Correction, QuestionAnswer, ValueSource } from "@/lib/types";

interface Props {
  result: AnalysisResponse;
  busy: boolean;
  onAnswer: (answers: QuestionAnswer[]) => void;
  onCorrect: (correction: Correction) => void;
  onAddPhoto: () => void;
}

const SOURCE_LABEL: Record<ValueSource, string> = {
  "care-label": "From care label",
  package: "From package",
  panel: "From machine panel",
  user: "From you",
  suggested: "Suggestion",
  missing: "Needs info",
};

export function ResultsView({ result, busy, onAnswer, onCorrect, onAddPhoto }: Props) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState("");
  const [missingItem, setMissingItem] = useState("");

  const showCheck = result.followUpQuestions.length > 0 || result.whatToCheck.length > 0;
  const answered = result.followUpQuestions
    .map((q) => ({ question: q.question, answer: (drafts[q.id] ?? "").trim() }))
    .filter((a) => a.answer);

  function startCorrection(item: string) {
    setCorrecting(item);
    setCorrectionText("");
  }

  function sendCorrection(from: string) {
    const to = correctionText.trim();
    if (!to) return;
    setCorrecting(null);
    onCorrect({ from, to });
  }

  return (
    <div className="results">
      {/* ---------------------------------------------------------------- What I See */}
      <section className="result-section">
        <h2 className="section-title">What I See</h2>
        {result.observations.length ? (
          <ul className="observations">
            {result.observations.map((o) => (
              <li key={o.text}>
                <span className={`badge ${o.certainty === "observed" ? "badge-ok" : "badge-unsure"}`}>
                  {o.certainty === "observed" ? "Seen" : "Not certain"}
                </span>
                {o.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">The model did not describe the photos.</p>
        )}
        {result.readableText.length > 0 && (
          <div className="readable">
            <span className="field-label">Text I could read</span>
            <ul>
              {result.readableText.map((t) => (
                <li key={t}>
                  <q>{t}</q>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* ---------------------------------------------------------------- Recommendation */}
      <section className="result-section">
        <h2 className="section-title">Recommendation</h2>
        {result.warnings.length > 0 && (
          <div className="alert alert-warning">
            <ul className="plain">
              {result.warnings.map((w) => (
                <li key={w}>⚠ {w}</li>
              ))}
            </ul>
          </div>
        )}
        {result.results.length === 0 && <p className="muted">No recommendation yet. Please answer the questions below.</p>}
        {result.results.map((r, index) => (
          <article key={`${r.title}-${index}`} className="result-card">
            <h3 className="result-title">{r.title}</h3>
            <p className="result-text">{r.recommendation}</p>
            {r.details.length > 0 && (
              <dl className="details">
                {r.details.map((d) => (
                  <div key={d.label} className={`detail detail-${d.source}`}>
                    <dt>{d.label}</dt>
                    <dd>
                      <span>{d.value}</span>
                      <span className={`source source-${d.source}`}>{SOURCE_LABEL[d.source]}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {r.items.length > 0 && (
              <div className="correct">
                {r.items.map((item) =>
                  correcting === item ? (
                    <form
                      key={item}
                      className="correct-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        sendCorrection(item);
                      }}
                    >
                      <label>
                        “{item}” is actually:
                        <input
                          autoFocus
                          value={correctionText}
                          maxLength={120}
                          onChange={(e) => setCorrectionText(e.target.value)}
                          placeholder="e.g. grey sweater"
                        />
                      </label>
                      <button className="button button-primary button-small" disabled={busy || !correctionText.trim()}>
                        Update
                      </button>
                      <button type="button" className="link-button" onClick={() => setCorrecting(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <button key={item} className="link-button" disabled={busy} onClick={() => startCorrection(item)}>
                      Not “{item}”? Correct it
                    </button>
                  ),
                )}
              </div>
            )}
          </article>
        ))}

        <form
          className="missing-form"
          onSubmit={(e) => {
            e.preventDefault();
            const to = missingItem.trim();
            if (!to) return;
            setMissingItem("");
            onCorrect({ from: "", to });
          }}
        >
          <label>
            <span className="muted small">Something missing or recognized wrongly? Tell me what the photos show:</span>
            <input value={missingItem} maxLength={120} onChange={(e) => setMissingItem(e.target.value)} placeholder="e.g. a can of cola" />
          </label>
          <button className="button button-secondary button-small" disabled={busy || !missingItem.trim()}>
            Update Analysis
          </button>
        </form>
      </section>

      {/* ---------------------------------------------------------------- What to Check */}
      {showCheck && (
        <section className="result-section">
          <h2 className="section-title">What to Check</h2>
          {result.followUpQuestions.length > 0 && (
            <form
              className="questions"
              onSubmit={(e) => {
                e.preventDefault();
                if (!answered.length) return;
                setDrafts({});
                onAnswer(answered);
              }}
            >
              {result.followUpQuestions.map((q) => (
                <label key={q.id} className="question">
                  <span className="question-text">{q.question}</span>
                  <input
                    value={drafts[q.id] ?? ""}
                    maxLength={300}
                    onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                    placeholder="Your answer"
                  />
                </label>
              ))}
              <div className="question-actions">
                <button className="button button-primary" disabled={busy || answered.length === 0}>
                  Update Analysis
                </button>
                <button type="button" className="button button-secondary" disabled={busy} onClick={onAddPhoto}>
                  Add a Photo
                </button>
                <span className="muted small">Your current photos are kept.</span>
              </div>
            </form>
          )}
          {result.whatToCheck.length > 0 && (
            <ul className="check-list">
              {result.whatToCheck.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <p className="muted small model-note">Analyzed locally with {result.model}.</p>
    </div>
  );
}
