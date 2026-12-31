/**
 * Which Gemini model answers (2026-12-30).
 *
 * Google retired `gemini-2.5-flash` and kept answering its requests with a
 * different model, so the name we ask for no longer proves who replied. The
 * edge function is Deno and cannot load under Jest, so its half is a source
 * scan, as in `sessionPromptsLogging.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  answeredModel,
  DEFAULT_GEMINI_FALLBACK_MODEL,
  DEFAULT_GEMINI_MODEL,
} from '@/config/geminiModels';
import { GeminiProvider } from '@/providers/ai/GeminiProvider';
import { logger } from '@/utils/logger';

const read = (rel: string) =>
  readFileSync(join(__dirname, '..', '..', rel), 'utf8');
const AI = read('supabase/functions/_shared/ai.ts');

describe('answeredModel', () => {
  it('reports the model in the response, not the one requested', () => {
    expect(
      answeredModel(
        { modelVersion: 'gemini-3.5-flash-lite' },
        'gemini-2.5-flash',
      ),
    ).toBe('gemini-3.5-flash-lite');
  });

  it.each([[{}], [{ modelVersion: ' ' }], [{ modelVersion: 3 }], [null]])(
    'falls back to the requested name when the response says %j',
    (response) => {
      expect(answeredModel(response, 'asked')).toBe('asked');
    },
  );
});

describe('the defaults', () => {
  it('differ, so an outage of the default still has somewhere to go', () => {
    expect(DEFAULT_GEMINI_FALLBACK_MODEL).not.toBe(DEFAULT_GEMINI_MODEL);
  });

  it.each([
    'supabase/functions/_shared/ai.ts',
    'src/config/env.ts',
    'scripts/diagnose-gemini.ts',
    'scripts/replay/replay.ts',
  ])('are the only source of a default model name in %s', (file) => {
    expect(read(file)).not.toMatch(/(['"])gemini-[\d.]+[a-z-]*\1/);
  });
});

describe('the edge function', () => {
  it('limits thinking on the fallback call only', () => {
    // The primary call keeps the coaching model's own thinking default.
    expect(AI).toContain('await call(model, baseConfig)');
    expect(AI.split('thinkingConfig:').length - 1).toBe(1);
    expect(AI).toMatch(
      /await call\(model, \{\s*\.\.\.baseConfig,\s*thinkingConfig: \{ thinkingLevel: GEMINI_FALLBACK_THINKING_LEVEL \},/,
    );
  });
});

describe('GeminiProvider', () => {
  const respond = (modelVersion?: string) => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        modelVersion,
        candidates: [{ content: { parts: [{ text: '{}' }] } }],
      }),
    }) as unknown as typeof fetch;
  };
  const request = { prompt: 'p', schema: {}, timeoutMs: 1000 };

  it('warns when another model answered, and only then', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const provider = new GeminiProvider('key', 'main', 'asked');

    respond('asked');
    await provider.generateDiagramSpec(request);
    expect(warn).not.toHaveBeenCalled();

    respond('other');
    await provider.generateDiagramSpec(request);
    expect(warn).toHaveBeenCalledWith(
      'Gemini asked for asked, answered: other',
    );
    warn.mockRestore();
  });
});
