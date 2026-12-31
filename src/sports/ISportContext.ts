import type { PositionNormalizer, SportPosition } from '@/sports/positionTypes';
import type { SportKey } from '@/types/sport';
import type { DiagramLibrary } from '@/visualization/diagramStage';

/**
 * The contract every sport implements. The pipeline is sport-agnostic: it
 * receives a `sportKey`, fetches the matching context from the registry, and
 * threads it through every stage. No pipeline, service, or provider code ever
 * contains sport-specific branching.
 *
 * Adding a sport = implementing this interface + registering it. Nothing else.
 */
export interface ISportContext {
  /** Stable identifier, e.g. 'bjj' | 'golf' | 'tennis' | 'climbing' | 'chess'. */
  sportKey: SportKey;

  /** Human-readable name, e.g. 'Brazilian Jiu-Jitsu'. */
  displayName: string;

  /** Domain terms used to prime the transcription provider (Whisper). */
  vocabulary: string[];

  /** What one unit of practice is called: 'roll' | 'round' | 'session' | 'game'. */
  sessionUnit: string;

  /** Stage 1 prompt — structured extraction. Must NOT generate coaching. */
  extractionPrompt: string;

  /** Stage 2 prompt — coaching cue generation. Caps response at 25 words. */
  coachingPrompt: string;

  /** Sport-appropriate sentiment labels the extraction may choose from. */
  sentimentLabels: string[];

  /** Skill-level options for this sport (belts for BJJ, tiers for golf, …). */
  skillLevels: string[];

  /** Generic phrases the quality gate rejects for this sport. */
  qualityGatePhrases: string[];
  /**
   * The sport's canonical position vocabulary. Perspective is part of a
   * position's identity where the sport has sides — being on top of a pin and
   * being under it are different situations with opposite advice.
   */
  positions: SportPosition[];
  /**
   * Maps free text (the extractor's `targetPosition`, a transcript phrase) onto
   * `positions`. Returns a null id rather than a nearest match when the
   * position or the side is unclear — callers abstain instead of guessing.
   */
  normalizePosition: PositionNormalizer;

  /**
   * The sport's force-diagram base library (#135): certified two-person bases
   * keyed by canonical sided position id, its version, and the spec model's
   * persona. Optional: a sport without one records `no_base` on every Session
   * and the spec stage makes no model call.
   */
  diagram?: DiagramLibrary;

  /**
   * Words that claim a specific grip, hook or frame. Extraction may only report
   * one the athlete actually said. Optional: without it nothing is dropped.
   */
  controlTerms?: string[];

  /** Recording bounds for this sport (seconds). */
  minRecordingSeconds: number;
  maxRecordingSeconds: number;
}
