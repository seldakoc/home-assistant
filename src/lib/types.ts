// Types shared by the browser UI and the server-side analysis endpoint.

export type DeviceId = "washing-machine" | "microwave" | "refrigerator";

export type MicrowaveGoal = "reheat" | "cook" | "defrost" | "not-sure";

/** Where a displayed value came from, so the UI can separate facts from suggestions. */
export type ValueSource =
  | "care-label" // read from the garment care label
  | "package" // read from food packaging
  | "panel" // read from the appliance panel / dial
  | "user" // provided by the user in an answer or correction
  | "suggested" // general suggestion by the assistant (not read from a photo)
  | "missing"; // could not be determined; more information needed

export interface ResultDetail {
  label: string;
  value: string;
  source: ValueSource;
}

export interface AnalysisResult {
  /** Short heading, e.g. "Load 1 – whites" or "Ice cubes". */
  title: string;
  /** Item names in this result; used by the UI to offer corrections. */
  items: string[];
  /** One or two sentences of plain advice. */
  recommendation: string;
  details: ResultDetail[];
}

export interface Observation {
  text: string;
  certainty: "observed" | "uncertain";
}

export interface FollowUpQuestion {
  id: string;
  question: string;
}

export interface AnalysisResponse {
  device: DeviceId;
  model: string;
  observations: Observation[];
  /** Text the model transcribed from labels, packages or panels. */
  readableText: string[];
  results: AnalysisResult[];
  followUpQuestions: FollowUpQuestion[];
  whatToCheck: string[];
  warnings: string[];
}

export interface UploadedImage {
  /** Base64 data without the data: prefix. */
  data: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  name: string;
}

export interface QuestionAnswer {
  question: string;
  answer: string;
}

export interface Correction {
  /** Name the model used. */
  from: string;
  /** What the item actually is, according to the user. */
  to: string;
}

export interface AnalyzeRequest {
  device: DeviceId;
  images: UploadedImage[];
  note?: string;
  microwaveGoal?: MicrowaveGoal;
  answers?: QuestionAnswer[];
  corrections?: Correction[];
  /** Item names from the previous result, so a re-analysis keeps items the user did not change. */
  previousItems?: string[];
}

export type ErrorCode =
  | "MODEL_SERVER_OFFLINE"
  | "MODEL_NOT_INSTALLED"
  | "MODEL_NO_VISION"
  | "MODEL_TIMEOUT"
  | "MODEL_ERROR"
  | "IMAGE_UNREADABLE"
  | "INVALID_MODEL_RESPONSE"
  | "INVALID_REQUEST";

export interface ApiError {
  error: { code: ErrorCode; message: string; hint?: string };
}

export interface HealthResponse {
  ok: boolean;
  model: string;
  baseUrl: string;
  error?: ApiError["error"];
}
