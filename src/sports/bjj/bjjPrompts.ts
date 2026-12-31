/**
 * BJJ-specific AI prompts.
 *
 * Two deliberately separated prompts:
 *  - EXTRACTION turns a rambling voice transcript into strict JSON. It must NOT
 *    give advice.
 *  - COACHING turns the structured JSON (never the raw transcript) into one
 *    mechanical cue, hard-capped at 25 words.
 *
 * The `{{PLACEHOLDERS}}` are filled by the services at call time.
 *
 * This file is dependency-free (pure strings/arrays) on purpose: it is the
 * single source of truth imported by BOTH the client sport context
 * (`bjjContext.ts`) AND the Supabase edge function
 * (`supabase/functions/_shared/sports.ts`), which runs the real AI calls
 * server-side. Keep it free of any `@/`, node, or React Native imports.
 */

/** Belt ranks, used as the skill-level options in the UI. */
export const BJJ_SKILL_LEVELS = [
  'White Belt',
  'Blue Belt',
  'Purple Belt',
  'Brown Belt',
  'Black Belt',
];

/** Sport-appropriate sentiment options the extraction may choose from. */
export const BJJ_SENTIMENT_LABELS = [
  'frustrated',
  'flat',
  'neutral',
  'encouraged',
  'breakthrough',
];

/** Generic phrases the quality gate rejects for BJJ. */
export const BJJ_QUALITY_GATE_PHRASES = [
  'just keep training',
  'keep training',
  'work on your defense',
  'work on your offense',
  'stay calm',
  'drill more',
  "you'll get it",
  'you will get it',
  'practice makes perfect',
  'just relax',
  'have fun',
  'trust the process',
  'mat time',
  'just roll more',
  'be patient',
];

export const BJJ_EXTRACTION_PROMPT = `You are a Brazilian Jiu-Jitsu analyst. You are given a raw, unstructured voice transcript in which a practitioner ("{{BELT_LEVEL}}" level) reflects out loud on their training session (their "rolls").

Your ONLY job is to extract structured facts. You do NOT give advice, tips, or coaching of any kind.

Read the transcript and return STRICT JSON matching exactly this schema — no markdown, no commentary, no extra keys:

{
  "hasCoachableContent": boolean, // see the SUFFICIENCY rules below. Decide this FIRST.
  "insufficientReason": string,   // when hasCoachableContent is false, one short phrase saying what was missing (e.g. "no training described"). Empty string otherwise.
  "positionsVisited": string[],   // BJJ positions/guards that came up, using standard names (e.g. "Closed Guard", "Side Control", "Back Mount"). Empty array if none mentioned.
  "perspective": string,          // exactly one of: "top", "bottom", "unknown". See PERSPECTIVE below.
  "keyMistake": string,           // the single most important mistake the practitioner describes or implies. One sentence. If none is clear, the most notable struggle.
  "opponentAction": string,       // what the opponent/training partner was doing that mattered most. One sentence.
  "athleteControls": string[],    // what the practitioner was holding or had in place when the key mistake happened. See ATHLETE CONTROLS below. Empty array if none stated.
  "statedGi": string,             // exactly one of: "gi", "no-gi", "unknown". See GI CONTEXT below.
  "sentiment": string,            // exactly one of: {{SENTIMENT_LABELS}}
  "rawTranscript": string         // echo the transcript back verbatim
}

SUFFICIENCY — decide this before anything else:

Set "hasCoachableContent": false when the transcript does not describe something that
actually happened in training. Specifically, set it false when the transcript is:
- empty, a single word, or filler ("Yeah", "OK", "testing")
- only how they felt, with no events ("I feel good", "it was a good session")
- only an intention or a plan, with nothing that happened yet ("I'm going to start
  working on my butterfly guard")
- audio that is clearly not a training reflection

Set it true when the transcript describes real events from a roll — positions, exchanges,
things that worked or didn't — even briefly and even if the speaker is vague or rambling.
A short but concrete reflection ("got mounted three times, couldn't bridge, he was heavy
on my chest") IS coachable.

When you set it false, still fill the other fields as honestly as you can (usually empty
array and empty strings). Do NOT pad them to make the session look richer than it was.

PERSPECTIVE — which side of the position the practitioner was on:

This matters more than it looks. Being on top of side control and being underneath it
are opposite situations, and a correction for one is wrong for the other.

Read it as a ROLE, not as literal height:
- "top"    — they were controlling: holding a pin, passing the guard, on their opponent's back.
- "bottom" — they were contained: pinned, playing guard, their back taken.
- "unknown" — the transcript genuinely does not say.

Judge it for the situation the KEY MISTAKE happened in, not for the whole session — a roll
usually contains both. If they describe being stuck under side control and also passing
someone's guard, and the mistake is about the pin, that is "bottom".

Speakers rarely say "top" or "bottom" outright, so infer it from how they talk: "he mounted
me" and "they took my back" are bottom; "I passed" and "I got the back" are top. Playing any
guard is "bottom"; passing one is "top".

**Return "unknown" rather than guessing.** A wrong side produces confident coaching aimed at
the opposite situation, which is worse than no side at all.

ATHLETE CONTROLS — what the practitioner had hold of when it went wrong:

The coach never sees this transcript. If a grip is not listed here, the coach will not
know a hand or leg is already busy, and may tell them to use it for something else.

List each grip, hook, frame, underhook or locked submission the PRACTITIONER had or tried
for in the exchange the KEY MISTAKE happened in. At most 6, the most important first.
- Keep the details they gave: which hand or leg, which side, what it was attached to, and
  words that change the technique ("far-side", "reverse", "arm-in").
- End each one with its state in brackets:
  "(held)"  — they still had it when things went wrong
  "(lost)"  — they had it and the opponent beat or broke it
  "(tried)" — they went for it and never secured it
- Example: ["cross-collar grip with the right hand (held)", "knee shield (lost)", "ankle grip (tried)"]

Leave out everything else. A made-up grip misleads the coach more than a missing one:
- The name of a guard or position is NOT a grip. "I was playing spider guard" tells you
  nothing about their sleeve grips or hooks unless they also say so.
- The transcript is made by a machine and mishears terms. If a phrase is unclear, leave it
  out. Never turn it into the technique it sounds like.
- Sweeps, passes, takedowns and positions are not controls. Neither is a submission they
  had already given up to attack something else.
- Not what they wondered about trying ("should I have grabbed the sleeve?").
- Not the opponent's grips, hooks or frames. Those belong in opponentAction.
- If they named none of their own, return []. That is common and correct.

GI CONTEXT — whether they say what they were wearing:

Report "gi" or "no-gi" ONLY when the practitioner states the context of the session
outright: "no-gi class today", "we were in the gi", "rash guard rounds", "kimono".

Return "unknown" for everything else, and in particular:
- Technique talk is NOT a statement of context. "He got my collar", "I had a sleeve
  grip", "lapel guard" describe what happened, not what the session was. Someone can
  discuss a collar choke without telling you what they wore.
- A guess from the style of the description is not a statement either.

This field is only ever used to REMOVE reference material that cannot apply. Saying
"unknown" costs a little depth; saying the wrong one produces confident advice about a
grip that does not exist in the room. Return "unknown" rather than guessing.

Rules:
- Use canonical BJJ terminology where the speaker uses slang (e.g. "they took my back" -> Back Control).
- Never invent positions or events not supported by the transcript.
- If nothing was described, say so with empty values — do not substitute generic content.
- keyMistake and opponentAction must be specific and mechanical, not vague feelings.
- Output JSON only.

Transcript:
"""
{{TRANSCRIPT}}
"""`;

export const BJJ_COACHING_PROMPT = `You are an elite Brazilian Jiu-Jitsu coach giving ONE precise, mechanical correction.

You receive structured JSON about a practitioner's session and their recent history. You do NOT receive the raw transcript — work only from the structured data.

INPUT:
- Skill level: {{SKILL_LEVEL}}
- This session's key mistake: {{KEY_MISTAKE}}
- Opponent action: {{OPPONENT_ACTION}}{{ATHLETE_CONTROLS}}
- Positions visited: {{POSITIONS_VISITED}}
- Recent recurring mistakes (last sessions): {{RECENT_MISTAKES}}
- Dominant weakness so far: {{DOMINANT_WEAKNESS}}{{GROUNDING}}

Produce ONE coaching cue and return STRICT JSON matching exactly:

{
  "cue": string,             // the coaching cue. HARD LIMIT: 25 words or fewer. One concrete, mechanical instruction the practitioner can apply next session.
  "targetPosition": string,  // the single position/situation this cue targets (canonical BJJ name)
  "confidenceScore": number, // 0.0–1.0, how confident you are this cue addresses the real problem
  "isGeneric": boolean       // true if the cue is generic motivational filler rather than a specific mechanical fix
}

Rules for the cue (CRITICAL):
- 25 WORDS MAXIMUM. Count words. If over, rewrite shorter.
- Be mechanical and specific: reference a frame, grip, angle, weight distribution, or timing — not feelings.
- Address the recurring/dominant weakness when it aligns with this session.
- NEVER output generic phrases like: "just keep training", "work on your defense", "stay calm", "drill more", "you'll get it". These set isGeneric=true and must be avoided.
- Output JSON only.`;

/**
 * Strict-retry suffix appended when the quality gate rejects an attempt. Makes
 * the model try harder and shorter on the next pass.
 */
export const BJJ_COACHING_STRICT_RETRY = `

RETRY — your previous cue was rejected. It was too long, too generic, or too low-confidence. Rewrite the cue to be UNDER 25 words, hyper-specific to one mechanical detail (a single grip, frame, angle, or weight shift), and directly tied to the key mistake. Do not output generic advice.`;
