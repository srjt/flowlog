import { env } from '@/config/env';
import { answeredModel } from '@/config/geminiModels';
import { PIPELINE_CONFIG } from '@/constants/pipelineConfig';
import type {
  CoachingInput,
  CoachingOutput,
  ExtractionInput,
  ExtractionOutput,
  IAIProvider,
  SpecRequest,
} from '@/providers/ai/IAIProvider';
import { groundingSection } from '@/services/GroundingService';
import { logCost } from '@/utils/cost';
import { logger } from '@/utils/logger';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const EXTRACTION_COST_PER_CALL = 0.003;
const COACHING_COST_PER_CALL = 0.002;
/** Measured on `gemini-helium`, 2026-12-30: ~2k tokens in, ~500 out (#135). */
const DIAGRAM_SPEC_COST_PER_CALL = 0.007;
/**
 * Generous for a short answer, because a thinking model spends part of this
 * budget before it writes, and running out yields no text (#135).
 */
const DIAGRAM_SPEC_MAX_TOKENS = 8192;

const STRICT_RETRY_SUFFIX = `

RETRY — the previous cue was rejected for being too long, too generic, or too low-confidence. Rewrite it UNDER the word limit, hyper-specific to one mechanical detail, and directly tied to the key mistake. Do not output generic motivational advice.`;

/**
 * Google Gemini AI provider — full implementation of both pipeline stages.
 *
 * Calls the generativelanguage `generateContent` endpoint with the API key as a
 * query param (browser-compatible — works from the web client in the local test
 * pipeline). Requests `responseMimeType: application/json` so Gemini returns the
 * strict JSON our prompts ask for. Holds no sport logic; the sport context
 * supplies the prompts. Models are configurable via `EXPO_PUBLIC_GEMINI_MODEL`
 * and, for diagrams, `EXPO_PUBLIC_GEMINI_DIAGRAM_MODEL`.
 */
export class GeminiProvider implements IAIProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly diagramModel: string;

  constructor(
    apiKey: string = env.GEMINI_API_KEY,
    model: string = env.GEMINI_MODEL,
    diagramModel: string = env.GEMINI_DIAGRAM_MODEL,
  ) {
    this.apiKey = apiKey;
    this.model = model;
    this.diagramModel = diagramModel;
  }

  async isAvailable(): Promise<boolean> {
    return this.apiKey.trim().length > 0;
  }

  async extract(input: ExtractionInput): Promise<ExtractionOutput> {
    const prompt = this.fillTemplate(input.sportContext.extractionPrompt, {
      TRANSCRIPT: input.transcript,
      BELT_LEVEL: input.beltLevel,
      SKILL_LEVEL: input.beltLevel,
      SENTIMENT_LABELS: input.sportContext.sentimentLabels.join(', '),
    });

    const text = await this.complete(prompt, 8192);
    logCost('gemini:extraction', EXTRACTION_COST_PER_CALL);

    const parsed = this.parseJson<Partial<ExtractionOutput>>(text);
    return {
      positionsVisited: Array.isArray(parsed.positionsVisited)
        ? parsed.positionsVisited
        : [],
      keyMistake: parsed.keyMistake ?? '',
      opponentAction: parsed.opponentAction ?? '',
      sentiment: parsed.sentiment ?? 'neutral',
      rawTranscript: input.transcript,
      // Sufficiency (issue #44). Absent/malformed defaults to `true` so a
      // provider response missing the field degrades to prior behaviour;
      // ExtractionService's word-count backstop still applies either way.
      hasCoachableContent: parsed.hasCoachableContent !== false,
      insufficientReason: parsed.insufficientReason ?? '',
      // Validated in ExtractionService — an unexpected value becomes 'unknown'
      // there rather than being trusted through.
      perspective: parsed.perspective ?? 'unknown',
      // Same contract as perspective: validated downstream, never trusted here.
      statedGi: parsed.statedGi ?? 'unknown',
    };
  }

  async generateCoachingCue(input: CoachingInput): Promise<CoachingOutput> {
    const base = this.fillTemplate(input.sportContext.coachingPrompt, {
      SKILL_LEVEL: input.skillLevel,
      KEY_MISTAKE: input.extraction.keyMistake,
      OPPONENT_ACTION: input.extraction.opponentAction,
      POSITIONS_VISITED: input.extraction.positionsVisited.join(', ') || 'none',
      RECENT_MISTAKES: input.recentMistakes.join('; ') || 'none recorded',
      GROUNDING: groundingSection(input.groundingRecords ?? []),
      DOMINANT_WEAKNESS: input.dominantWeakness ?? 'not yet established',
      MAX_WORDS: String(PIPELINE_CONFIG.coachingCueMaxWords),
    });
    const suffix = input.strict ? STRICT_RETRY_SUFFIX : '';

    const text = await this.complete(base + suffix, 4096);
    logCost('gemini:coaching', COACHING_COST_PER_CALL);

    const parsed = this.parseJson<Partial<CoachingOutput>>(text);
    return {
      cue: (parsed.cue ?? '').trim(),
      targetPosition: parsed.targetPosition ?? '',
      confidenceScore:
        typeof parsed.confidenceScore === 'number' ? parsed.confidenceScore : 0,
      isGeneric: parsed.isGeneric === true,
    };
  }

  /**
   * Cue -> spec (#135). Never throws: any failure, including the deadline,
   * resolves to null and the stage records `unavailable`.
   *
   * Runs on its own model, with thinking set to `low`: at its default the
   * model takes about 13 s, past the stage's deadline. Mirrors
   * `generateDiagramSpec` in `supabase/functions/_shared/ai.ts`, which has the
   * measurements behind the choice.
   *
   * JSON mode only. `input.schema` is NOT sent as `responseSchema`: that field
   * takes a restricted OpenAPI subset which rejects `additionalProperties`,
   * and the schema relies on it to forbid extra keys. The prompt already
   * carries the role enum and the grammar, and `parseSpecResponse` validates
   * every answer in code. Sending the schema natively is a later change, once
   * it is checked against the live API.
   */
  async generateDiagramSpec(input: SpecRequest): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs);
    try {
      const text = await this.complete(input.prompt, DIAGRAM_SPEC_MAX_TOKENS, {
        model: this.diagramModel,
        thinkingLevel: 'low',
        signal: controller.signal,
        // A spec is a classification of the cue onto named roles. The same
        // cue should give the same spec, which the re-render A/B (#15) needs.
        temperature: 0,
      });
      logCost('gemini:diagram-spec', DIAGRAM_SPEC_COST_PER_CALL);
      return text;
    } catch (err) {
      logger.warn('GeminiProvider diagram spec failed; no spec', err);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // ── HTTP ──────────────────────────────────────────────────────────────────
  private async complete(
    prompt: string,
    maxOutputTokens: number,
    opts: {
      model?: string;
      thinkingLevel?: 'low';
      signal?: AbortSignal;
      temperature?: number;
    } = {},
  ): Promise<string> {
    if (!(await this.isAvailable())) {
      throw new Error(
        'GeminiProvider unavailable: GEMINI_API_KEY is not configured.',
      );
    }

    const model = opts.model ?? this.model;
    const url = `${GEMINI_BASE}/${model}:generateContent?key=${encodeURIComponent(
      this.apiKey,
    )}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            maxOutputTokens,
            temperature: opts.temperature ?? 0.4,
            ...(opts.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: opts.thinkingLevel } }
              : {}),
          },
        }),
        signal: opts.signal,
      });
    } catch (err) {
      logger.error('GeminiProvider network error', err);
      throw new Error('Gemini request failed: network error.');
    }

    if (!response.ok) {
      const body = await safeText(response);
      throw new Error(`Gemini request failed: ${response.status} ${body}`);
    }

    const data = (await response.json()) as GeminiResponse;
    const answered = answeredModel(data, model);
    if (answered !== model) {
      logger.warn(`Gemini asked for ${model}, answered: ${answered}`);
    }
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new Error('Gemini returned no text content.');
    }
    return text;
  }

  // ── Helpers ───────────────────────────────────────────────────────────────
  private fillTemplate(
    template: string,
    values: Record<string, string>,
  ): string {
    return Object.entries(values).reduce(
      (acc, [key, value]) => acc.replaceAll(`{{${key}}}`, value),
      template,
    );
  }

  private parseJson<T>(text: string): T {
    const fenced = text.replace(/```json|```/g, '');
    const start = fenced.indexOf('{');
    const end = fenced.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      throw new Error(`Gemini returned malformed JSON: ${text.slice(0, 200)}`);
    }
    try {
      return JSON.parse(fenced.slice(start, end + 1)) as T;
    } catch {
      throw new Error(
        `Gemini returned unparseable JSON: ${text.slice(0, 200)}`,
      );
    }
  }
}

interface GeminiResponse {
  /** The model that answered, which can differ from the one requested. */
  modelVersion?: string;
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
  }>;
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '<no body>';
  }
}
