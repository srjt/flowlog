// Server-side AI calls — provider-dispatched.
//
// Transcription: Whisper (OpenAI) OR Gemini, chosen by env TRANSCRIPTION_PROVIDER.
// Analysis (extract/coach): Claude OR Gemini, chosen by env AI_PROVIDER.
// All secrets come from the function environment (Deno.env) and never reach the
// client. Mirrors the client providers in `src/providers/`.

import type { ServerSportContext } from './sports.ts';
// Single-sourced with the client: the two must build the same prompt.
import { groundingSection } from '../../../src/sports/grounding.ts';
import type {
  CoachingOutput,
  CoachingRecord,
  ExtractionOutput,
  TranscriptionResult,
} from './types.ts';
import {
  answeredModel,
  DEFAULT_GEMINI_DIAGRAM_MODEL,
  DEFAULT_GEMINI_FALLBACK_MODEL,
  DEFAULT_GEMINI_MODEL,
  GEMINI_FALLBACK_THINKING_LEVEL,
} from '../../../src/config/geminiModels.ts';
import type { SentPrompt } from '../../../src/services/promptLog.ts';
import type { SpecRequest } from '../../../src/visualization/diagramStage.ts';

const OPENAI_TRANSCRIPTION_URL =
  'https://api.openai.com/v1/audio/transcriptions';
const WHISPER_MODEL = 'whisper-1';

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const CLAUDE_MODEL = 'claude-sonnet-4-6';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const STRICT_RETRY_SUFFIX = `

RETRY — the previous cue was rejected for being too long, too generic, or too low-confidence. Rewrite it UNDER the word limit, hyper-specific to one mechanical detail, and directly tied to the key mistake. Do not output generic motivational advice.`;

function envOr(name: string, fallback = ''): string {
  return Deno.env.get(name) ?? fallback;
}
function requireSecret(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing function secret: ${name}`);
  return value;
}
function transcriptionProvider(): string {
  return envOr('TRANSCRIPTION_PROVIDER', 'whisper');
}
function aiProvider(): string {
  return envOr('AI_PROVIDER', 'claude');
}
function geminiModel(): string {
  return envOr('GEMINI_MODEL', DEFAULT_GEMINI_MODEL);
}

/**
 * The model that writes cues.
 *
 * Split from `GEMINI_MODEL` because the evidence only implicates coaching.
 * Replaying real logged prompts, `gemini-2.5-flash` restated the goal — "secure
 * a cross-collar grip" for an athlete whose mistake was *reaching for the
 * collar* — while a Pro model answered "stop reaching, pull your knees to your
 * chest". Same prompt, same records; the reasoning differed.
 *
 * Extraction is a structured-field task on a much longer prompt (the whole
 * transcript) and shows no such failure, so it stays on `GEMINI_MODEL` and
 * keeps its cost. Mirrors `GEMINI_TRANSCRIPTION_MODEL`, which already pins
 * transcription independently.
 */
function geminiCoachingModel(): string {
  return envOr('GEMINI_COACHING_MODEL', geminiModel());
}

/**
 * Where to go when the primary model is unavailable.
 *
 * The coaching model is a *preview* model. Preview capacity is the first thing
 * to go under load — mining hit `503 UNAVAILABLE` repeatedly on exactly this
 * model — and a 503 here is not an abstraction: it is an athlete who recorded
 * a session and got "the analysis service hiccuped".
 *
 * A slightly worse cue beats no cue. Falling back costs cue quality for one
 * session; failing costs the recording.
 *
 * Must accept `thinkingConfig.thinkingLevel` (Gemini 3 or later).
 */
function geminiFallbackModel(): string {
  return envOr('GEMINI_FALLBACK_MODEL', DEFAULT_GEMINI_FALLBACK_MODEL);
}

/**
 * The model that picks a diagram's arrows from a cue.
 *
 * Pinned on its own because the choice was measured on its own. On 18 unseen
 * cues, 4 tries each (2026-12-30), Helium answered 63 of 72 fully right; the
 * model behind `gemini-2.5-flash` managed 54, and drew twice as many wrong
 * pictures. It must accept `thinkingConfig.thinkingLevel` (Gemini 3 or later).
 */
function geminiDiagramModel(): string {
  return envOr('GEMINI_DIAGRAM_MODEL', DEFAULT_GEMINI_DIAGRAM_MODEL);
}

/** Transient on the provider's side: worth one retry elsewhere, not a defect. */
function isTransient(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503;
}
function geminiTranscriptionModel(): string {
  // Transcription accuracy gates everything downstream (extraction and the
  // coaching cue), so it can run a stronger model than the text stages
  // without touching their cost. Falls back to the shared model.
  return envOr('GEMINI_TRANSCRIPTION_MODEL', geminiModel());
}

/**
 * Gemini's audio API accepts wav/mp3/aiff/aac/ogg/flac. Native recordings
 * upload as `audio/m4a` (AAC in an MPEG-4 container), which is NOT on that
 * list — normalize container mimes to the codec mime Gemini understands.
 */
function geminiAudioMime(blobType: string): string {
  const type = (blobType || '').toLowerCase();
  if (type === 'audio/m4a' || type === 'audio/x-m4a' || type === 'audio/mp4') {
    return 'audio/aac';
  }
  return type || 'audio/aac';
}

// ── Transcription ───────────────────────────────────────────────────────────
export async function transcribe(
  audio: Blob,
  vocabulary: string[],
): Promise<TranscriptionResult> {
  if (transcriptionProvider() === 'gemini') {
    return geminiTranscribe(audio, vocabulary);
  }
  return whisperTranscribe(audio, vocabulary);
}

/**
 * OpenAI infers the audio container from the upload's FILENAME extension, so
 * it must match the actual bytes — native recordings are m4a, web uploads are
 * 16 kHz WAV. A mismatched name (e.g. `.wav` on AAC bytes) makes the decoder
 * misparse the file.
 */
function whisperFilename(blobType: string): string {
  const type = (blobType || '').toLowerCase();
  if (type.includes('wav')) return 'session.wav';
  if (type.includes('mp3') || type.includes('mpeg')) return 'session.mp3';
  if (type.includes('ogg')) return 'session.ogg';
  if (type.includes('flac')) return 'session.flac';
  if (type.includes('webm')) return 'session.webm';
  return 'session.m4a'; // m4a/mp4/aac and the native-recording default
}

async function whisperTranscribe(
  audio: Blob,
  vocabulary: string[],
): Promise<TranscriptionResult> {
  const apiKey = requireSecret('OPENAI_API_KEY');
  const form = new FormData();
  form.append('file', audio, whisperFilename(audio.type));
  form.append('model', WHISPER_MODEL);
  form.append('response_format', 'verbose_json');
  if (vocabulary.length > 0) {
    form.append(
      'prompt',
      `This is a sports training reflection. Relevant terminology: ${vocabulary
        .slice(0, 120)
        .join(', ')}.`,
    );
  }
  const res = await fetch(OPENAI_TRANSCRIPTION_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!res.ok) {
    const detail = await safeText(res);
    console.error(
      'whisper transcription failed:',
      res.status,
      detail.slice(0, 500),
    );
    throw new Error(`Whisper failed: ${res.status} ${detail}`);
  }
  const data = await res.json();
  const transcript = (data.text ?? '').trim();
  return {
    transcript,
    confidence: 0.85,
    detectedTerms: detect(transcript, vocabulary),
    durationSeconds: data.duration ?? 0,
  };
}

async function geminiTranscribe(
  audio: Blob,
  vocabulary: string[],
): Promise<TranscriptionResult> {
  const base64 = await blobToBase64(audio);
  const mimeType = geminiAudioMime(audio.type);
  const prompt =
    'Transcribe the speech in this audio. It is a short post-training voice ' +
    'reflection recorded by an athlete on a phone, possibly with gym ' +
    'background noise. Reference spellings for sport terms the speaker ' +
    `might use: ${vocabulary.slice(0, 120).join(', ')}. ` +
    'Use those spellings ONLY where the speaker clearly says that term — ' +
    'never insert, substitute, or guess a sport term that was not distinctly ' +
    'spoken. Where the audio is unclear, transcribe the closest ordinary ' +
    'words you hear instead of guessing a sport term. Transcribe in the ' +
    'original spoken language; do not translate, summarize, or correct the ' +
    'speaker. Omit filler sounds ("um", "uh"). Return ONLY the transcript ' +
    'text — no labels, no timestamps, no commentary.';
  const text = await geminiGenerate(
    [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64 } }],
    4096,
    false,
    // Verbatim transcription wants determinism, not creativity — and it runs
    // on the (potentially stronger) transcription model.
    { model: geminiTranscriptionModel(), temperature: 0 },
  );
  const transcript = text.trim();
  return {
    transcript,
    confidence: 0.9,
    detectedTerms: detect(transcript, vocabulary),
    durationSeconds: 0,
  };
}

// ── Extraction (Stage 1) ────────────────────────────────────────────────────
export async function extract(
  transcript: string,
  sport: ServerSportContext,
  skillLevel: string,
): Promise<ExtractionOutput> {
  const prompt = fillTemplate(sport.extractionPrompt, {
    TRANSCRIPT: transcript,
    BELT_LEVEL: skillLevel,
    SKILL_LEVEL: skillLevel,
    SENTIMENT_LABELS: sport.sentimentLabels.join(', '),
  });
  const text =
    aiProvider() === 'gemini'
      ? await geminiGenerate([{ text: prompt }], 8192, true)
      : await claude(prompt, 1024);
  const parsed = parseJson(text);
  const sentiment = sport.sentimentLabels.includes(parsed.sentiment)
    ? parsed.sentiment
    : 'neutral';
  return {
    positionsVisited: Array.isArray(parsed.positionsVisited)
      ? parsed.positionsVisited
      : [],
    keyMistake: parsed.keyMistake ?? '',
    opponentAction: parsed.opponentAction ?? '',
    sentiment,
    rawTranscript: transcript,
    // Constrain to accepted values — anything else becomes 'unknown', which
    // makes the position resolve to no id and grounding abstain (issue #48).
    perspective:
      parsed.perspective === 'top' || parsed.perspective === 'bottom'
        ? parsed.perspective
        : 'unknown',
    // Same contract (issue #60). A claim here is additionally confirmed
    // against the transcript before it can override the recorder's toggle.
    statedGi:
      parsed.statedGi === 'gi' || parsed.statedGi === 'no-gi'
        ? parsed.statedGi
        : 'unknown',
    ...judgeSufficiency(
      transcript,
      parsed.hasCoachableContent,
      parsed.insufficientReason,
    ),
  };
}

/**
 * Sufficiency (issue #44) — mirrors `ExtractionService.judgeSufficiency` on the
 * client. Two independent checks, both must pass before a cue is generated:
 * the model's own verdict, and a word-count backstop that cannot be talked out
 * of its answer. A missing model verdict degrades to `true` (prior behaviour);
 * the backstop still applies.
 */
export const MIN_TRANSCRIPT_WORDS = 8;

export function judgeSufficiency(
  transcript: string,
  modelVerdict: boolean | undefined,
  modelReason: string | undefined,
  minWords: number = MIN_TRANSCRIPT_WORDS,
): { hasCoachableContent: boolean; insufficientReason: string } {
  const trimmed = transcript.trim();
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;

  if (words < minWords) {
    return {
      hasCoachableContent: false,
      insufficientReason:
        modelVerdict === false && modelReason?.trim()
          ? modelReason.trim()
          : 'the recording was too short to work from',
    };
  }
  if (modelVerdict === false) {
    return {
      hasCoachableContent: false,
      insufficientReason: modelReason?.trim() || 'no training was described',
    };
  }
  return { hasCoachableContent: true, insufficientReason: '' };
}

// ── Coaching (Stage 2) ──────────────────────────────────────────────────────
export async function generateCoaching(
  extraction: ExtractionOutput,
  sport: ServerSportContext,
  recentMistakes: string[],
  skillLevel: string,
  dominantWeakness: string | null,
  maxWords: number,
  strict: boolean,
  groundingRecords: CoachingRecord[] = [],
): Promise<CoachingOutput & { sent: SentPrompt }> {
  const base = fillTemplate(sport.coachingPrompt, {
    SKILL_LEVEL: skillLevel,
    KEY_MISTAKE: extraction.keyMistake,
    OPPONENT_ACTION: extraction.opponentAction,
    POSITIONS_VISITED: extraction.positionsVisited.join(', ') || 'none',
    RECENT_MISTAKES: recentMistakes.join('; ') || 'none recorded',
    // The door the whole mining pipeline exists to reach. Omitting this key
    // does NOT fail: `fillTemplate` only replaces what it is given, so the
    // prompt goes to the model carrying the literal characters `{{GROUNDING}}`
    // and no mechanics, while `sessions.grounding` still records `grounded`
    // with the injected ids. Selection succeeded, the treatment was never
    // applied, and nothing anywhere reported a problem — see
    // `tests/unit/promptPlaceholders.test.ts`, which now makes an unfilled
    // placeholder a test failure rather than a silent no-op.
    GROUNDING: groundingSection(groundingRecords),
    DOMINANT_WEAKNESS: dominantWeakness ?? 'not yet established',
    MAX_WORDS: String(maxWords),
  });
  const prompt = base + (strict ? STRICT_RETRY_SUFFIX : '');
  // Kept exactly as sent (#121): the prompt cannot be rebuilt later, because
  // several of its inputs are never stored and record text is edited in place.
  const provider = aiProvider();
  // Seeded with the intended model, then corrected to whatever answered — a
  // fallback must be visible in the log, not inferred later from a bad cue.
  let model = provider === 'gemini' ? geminiCoachingModel() : CLAUDE_MODEL;
  const text =
    provider === 'gemini'
      ? await geminiGenerate([{ text: prompt }], 4096, true, {
          model: geminiCoachingModel(),
          onModelUsed: (m) => {
            model = m;
          },
        })
      : await claude(prompt, 512);
  const parsed = parseJson(text);
  return {
    cue: (parsed.cue ?? '').trim(),
    targetPosition: parsed.targetPosition ?? '',
    confidenceScore:
      typeof parsed.confidenceScore === 'number' ? parsed.confidenceScore : 0,
    isGeneric: parsed.isGeneric === true,
    sent: { prompt, provider, model },
  };
}

// ── Cue -> diagram spec (#135) ──────────────────────────────────────────────
/**
 * Send a cue -> spec prompt (built by `runDiagramStage`) and return the
 * model's raw text. NEVER throws: on any failure (no key, network, HTTP, an
 * empty body, or `request.timeoutMs` elapsing, which aborts the request) it
 * returns null, and the stage records `unavailable`. Mirrors
 * `IAIProvider.generateDiagramSpec` on the client.
 *
 * On Gemini it runs on its own model (`GEMINI_DIAGRAM_MODEL`), so extraction
 * and coaching are left exactly as they were. Thinking is set to `low`: at its
 * default the model takes about 13 s, past the stage's deadline. There is no
 * fallback model: a weaker one draws more wrong pictures, and a wrong picture
 * is worse than the cue as text.
 *
 * ── Why JSON mode and not a native schema ──
 * `request.schema` is NOT sent. Gemini's `responseSchema` takes a restricted
 * OpenAPI subset that rejects `additionalProperties`, which the schema uses to
 * forbid extra keys, and Claude's equivalent (tool use with the schema as the
 * tool's input schema) has not been checked against the live API. A request
 * field the API refuses would fail every call. So: JSON mode where the
 * provider has one, the constraints in the prompt (the base's role enum and
 * the grammar, from `buildSpecPrompt`), and `parseSpecResponse` +
 * `validateSpec` as the floor in code for every answer. Sending the schema
 * natively is a later change, once it is verified there.
 */
export async function generateDiagramSpec(
  request: SpecRequest,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs);
  try {
    // 8192 as for extraction, though the answer is short: a thinking model
    // spends part of the budget before it writes, and running out yields no
    // text at all.
    return aiProvider() === 'gemini'
      ? await geminiGenerate([{ text: request.prompt }], 8192, true, {
          model: geminiDiagramModel(),
          thinkingLevel: 'low',
          noFallback: true,
          // The same cue should give the same spec: it is a classification
          // onto named roles, and the re-render A/B (#15) compares specs.
          temperature: 0,
          signal: controller.signal,
        })
      : await claude(request.prompt, 1024, controller.signal);
  } catch (err) {
    console.warn(
      '[flowlog] diagram spec call failed; the cue shows as text:',
      (err as Error)?.message,
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ── Claude ──────────────────────────────────────────────────────────────────
async function claude(
  prompt: string,
  maxTokens: number,
  signal?: AbortSignal,
): Promise<string> {
  const apiKey = requireSecret('ANTHROPIC_API_KEY');
  const res = await fetch(ANTHROPIC_MESSAGES_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal,
  });
  if (!res.ok) {
    const detail = await safeText(res);
    console.error('claude call failed:', res.status, detail.slice(0, 500));
    throw new Error(`Claude failed: ${res.status} ${detail}`);
  }
  const data = await res.json();
  const block = (data.content ?? []).find(
    (b: { type: string; text?: string }) => b.type === 'text',
  );
  if (!block?.text) throw new Error('Claude returned no text content.');
  return block.text;
}

// ── Gemini ──────────────────────────────────────────────────────────────────
// deno-lint-ignore no-explicit-any
async function geminiGenerate(
  parts: any[],
  maxOutputTokens: number,
  jsonMode: boolean,
  opts: {
    model?: string;
    temperature?: number;
    /**
     * Receives the model that actually answered, from the response's own
     * `modelVersion`, not the name we asked for. The prompt log records which
     * model produced a cue (#121), and a silent fallback would make that log
     * lie — which is precisely the record used to diagnose a bad cue.
     */
    onModelUsed?: (model: string) => void;
    /** Aborts the request, fallback included (the spec stage's deadline). */
    signal?: AbortSignal;
    /** How much a thinking model may think. Omitted: the model's default. */
    thinkingLevel?: 'low';
    /** Fail on a transient error instead of retrying on the fallback model. */
    noFallback?: boolean;
  } = {},
): Promise<string> {
  const apiKey = requireSecret('GEMINI_API_KEY');
  const primary = opts.model ?? geminiModel();
  const fallback = opts.noFallback ? '' : geminiFallbackModel();

  // deno-lint-ignore no-explicit-any
  const baseConfig: any = {
    maxOutputTokens,
    temperature: opts.temperature ?? 0.4,
  };
  if (jsonMode) baseConfig.responseMimeType = 'application/json';
  if (opts.thinkingLevel) {
    baseConfig.thinkingConfig = { thinkingLevel: opts.thinkingLevel };
  }

  // deno-lint-ignore no-explicit-any
  const call = async (model: string, generationConfig: any) => {
    const url = `${GEMINI_BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    return await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts }], generationConfig }),
      signal: opts.signal,
    });
  };

  let model = primary;
  let res = await call(model, baseConfig);

  if (!res.ok && isTransient(res.status) && fallback && fallback !== primary) {
    console.warn(
      `gemini ${primary} returned ${res.status}; retrying on ${fallback}`,
    );
    model = fallback;
    res = await call(model, {
      ...baseConfig,
      thinkingConfig: { thinkingLevel: GEMINI_FALLBACK_THINKING_LEVEL },
    });
  }

  if (!res.ok) {
    const detail = await safeText(res);
    console.error('gemini call failed:', res.status, detail.slice(0, 500));
    throw new Error(`Gemini failed: ${res.status} ${detail}`);
  }
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no text content.');
  const answered = answeredModel(data, model);
  if (answered === model) {
    console.log(`[flowlog] gemini answered: ${answered}`);
  } else {
    // An alias resolving, or a retired name being rerouted (2026-12-01).
    console.warn(`[flowlog] gemini asked for ${model}, answered: ${answered}`);
  }
  opts.onModelUsed?.(answered);
  return text;
}

// ── Helpers ─────────────────────────────────────────────────────────────────
function fillTemplate(
  template: string,
  values: Record<string, string>,
): string {
  return Object.entries(values).reduce(
    (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, v),
    template,
  );
}

// deno-lint-ignore no-explicit-any
function parseJson(text: string): any {
  const fenced = text.replace(/```json|```/g, '');
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`AI returned malformed JSON: ${text.slice(0, 200)}`);
  }
  return JSON.parse(fenced.slice(start, end + 1));
}

function detect(transcript: string, vocabulary: string[]): string[] {
  const hay = transcript.toLowerCase();
  return vocabulary.filter((t) => hay.includes(t.toLowerCase()));
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '<no body>';
  }
}
