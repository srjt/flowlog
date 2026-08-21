# Research: retrieval at cue time, or static injection?

*Scope: not "RAG vs. long context" in general — that essay has been written and most of
it does not apply here. The question is **which mechanism is right for THIS corpus (an
escapes-only instructional, tens to hundreds of records), at THIS size (~5K tokens), with
THIS query shape (no query at all — structured labels)**, and **what would flip the
answer.** Stage selection is [#36]'s job, not this document's; corpus content is [#31]
and [#34]'s.*

**Date:** 2026-08-21 · **Status:** research only, no build · **Context:** map [#30],
ticket [#41] (repair design — the direct consumer), [#36] (diagnosis, selects the stage),
[#35] (judge/measurement), [#34] (record schema), [#31] (corpus assessment, **unstarted**),
[#37] (licensing boundary). Sibling: `docs/research/2026-08-21-instructional-mcp.md`
(branch `research/instructional-mcp`) — read that first; this document deliberately does
not repeat it.

> Every factual claim links to a primary source with its **publication date**. The
> RAG-vs-long-context literature moved hard in 2024–2026 and several 2023-era rules of
> thumb no longer say what people quote them as saying — I checked rather than
> remembered, and I say so where the received wisdom is now wrong (§2.3). My own
> reasoning is labelled **(judgement)**, my own arithmetic **(estimate)**, and anything I
> could not confirm from a primary source **(unverified)**.

> ⚠️ **Dependency warning.** [#31] (corpus assessment) is open and unstarted, and [#34]
> has not fixed the record count. Every number below is parameterised on corpus size for
> that reason — the tripwire in §7 is expressed as *"at N records"* precisely so it
> survives whatever #31 reports. Where the verdict would change, I say so.

> ⚠️ **Scope warning.** [#36] has not run. This document answers **how knowledge reaches
> the model**, not **which stage receives it**. If #36 comes back "the fault is
> extraction", §6.4 says what changes — and the short version is that the retrieval
> question largely evaporates.

---

## Jargon, defined once

| Term | Plain meaning |
|---|---|
| **RAG / retrieval at cue time** | At the moment a cue is generated, turn something about the session into a search query, search an index of instructional records, and paste the top few hits into the prompt. |
| **Static injection** | Decide *before* the model is called — either paste a fixed set of records into every prompt (worked examples), or look one up by key (position-keyed notes). No search. |
| **Embedding** | A list of numbers representing a piece of text's meaning. Two texts with similar meaning have numerically close embeddings, so "search" becomes "find the closest numbers". |
| **BM25** | The classic keyword-scoring algorithm behind most search engines. Scores a document by how many of the query's *rare* words it contains. No neural network. |
| **Top-k** | "Return the k best-scoring hits." k is usually 3–10. |
| **Prompt caching** | The API stores the processed form of a prompt's unchanging *front portion*, so repeat requests that begin with the same bytes skip re-processing it and are billed at a fraction of the normal rate. |
| **Hard negative** | A retrieved passage that scores high but is wrong. The failure mode retrieval creates and key lookup does not. |
| **Distractor** | Irrelevant content sitting in the context window that pulls the model's answer off course. |

---

## Bottom line

**Static injection. Not "static for now" — static, on the current corpus, for reasons that
are structural rather than provisional. And specifically: a cacheable static block of
worked examples, with position-keyed notes as the same artifact read a second way.
Retrieval at cue time is dominated on every axis the ticket names, including — surprisingly
— cost.**

Five findings drive that, in order of weight.

1. **Prompt caching does not merely neutralise [#41]'s objection to worked examples — it
   inverts it, and today's prompt is too small to cache at all.** #41's stated objection
   is that worked examples "spend context on every call." Cache reads are billed at
   **0.1× base input**, and 5-minute cache writes at 1.25×
   ([Anthropic, prompt caching docs, current at 2026-08-21](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)).
   But there is a floor: the minimum cacheable prefix on `claude-sonnet-4-6` — the model
   `_shared/ai.ts` actually calls — is **1,024 tokens**, and *"Shorter prompts cannot be
   cached, even if marked with `cache_control`… no error is returned."* `BJJ_COACHING_PROMPT`
   is **1,544 characters ≈ 430 tokens** (measured). **So Flowlog pays full price for every
   token of every coaching call today, and cannot stop.** A ~60-record block (~4,800
   tokens) is what makes the prompt cacheable in the first place. At 8M sessions/month
   that block costs **+$2.6K/month cached** versus **+$132K/month uncached**
   **(estimate, §5.3)**. And the consequence that decides the ticket: **stuffing the
   entire corpus into a cached prefix is cheaper at 1M MAU than retrieving three records
   from it**, because retrieved content is volatile and therefore always billed at 1×.
   The break-even is derived in §5.3: **N\* ≈ 78 records.**

2. **There is no query, so there is no retrieval — there is a join, and #41 already named
   it correctly.** Classic RAG assumes a natural-language question to embed. Flowlog's
   coaching stage receives `positionsVisited: string[]`, `keyMistake`, `opponentAction`,
   `sentiment` and emits `targetPosition: string` (`_shared/types.ts`); the coaching prompt
   *never sees the transcript* by design (`docs/PIPELINE.md`, stage 2b). Any RAG design must
   **synthesise** a query out of labels — and once the synthesised query is a position drawn
   from five families, embedding search over five keys is a dictionary lookup with a
   similarity score bolted on. Anthropic's own guidance for search-over-an-item-set says the
   same thing from the other direction: the Tool Search Tool is *"Less beneficial when: Small
   tool library (<10 tools), All tools used frequently in every session, Tool definitions are
   compact"* and worth it when *"Tool definitions consum[e] >10K tokens"*
   ([Anthropic engineering, 24 Nov 2025](https://www.anthropic.com/engineering/advanced-tool-use)).
   Flowlog: **5 families, ~5K tokens.** Under both thresholds by roughly an order of magnitude.

3. **The real matching problem is practitioner slang → the instructor's named mistake — and
   dense embedding search is the *weakest* of the three candidates at exactly that, while
   the pipeline already assigns the job to a model that is better at it.** BM25 is *"a robust
   baseline"* that dense models fail to beat zero-shot without domain adaptation
   ([BEIR, NeurIPS 2021](https://arxiv.org/abs/2104.08663)); dense retrievers *"drastically
   underperform sparse methods"* on entity-rich questions and *"can only generalize to common
   entities"* ([EntityQuestions, EMNLP 2021](https://arxiv.org/abs/2109.08535)); and
   single-vector embedding models are bounded by embedding dimension in a way BM25 is not —
   **8–19% recall vs. BM25's 85–94%** on a deliberately simple task
   ([DeepMind, LIMIT, arXiv:2508.21038, 28 Aug 2025](https://arxiv.org/abs/2508.21038)).
   Meanwhile `BJJ_EXTRACTION_PROMPT` **already** instructs: *"Use canonical BJJ terminology
   where the speaker uses slang."* Slang→jargon normalisation is stage 2a's existing job,
   done by an LLM reading the transcript. **A retrieval layer would be re-solving, worse and
   later, a problem the pipeline already assigns to the one stage that has the raw language
   in front of it. (judgement)**

4. **The miss path decides it, and the deciding evidence is already on this map.** A key
   lookup misses as `undefined` — typed, testable, wired to "inject nothing", exactly what
   [#41] asks for. A vector search always returns a top hit; suppressing it needs a
   calibrated similarity threshold. Google's sufficient-context work — the same paper [#33]
   used — says relevance scores are the wrong instrument for this: *"most prior work only
   considers how relevant the context is to the user query. But we believe that the context's
   relevance alone is the wrong thing to measure"*, and the thing that *does* work is a
   **prompted LLM classifier at ≥93% accuracy**
   ([Google Research, 14 May 2025](https://research.google/blog/deeper-insights-into-retrieval-augmented-generation-the-role-of-sufficient-context/);
   [arXiv:2411.06037](https://arxiv.org/abs/2411.06037)). **(judgement)** So a retrieval
   design needs an LLM gate on top of the retrieval. Over five keys, the gate can simply *be*
   the selection — which is the third option in §4, and it comes with a typed "none of these"
   for free.

5. **Determinism is settled in static's favour by documentation, not by argument.**
   [#35]'s entire job is a delta against a frozen baseline ([#32]). Anthropic's docs state
   flatly: *"Prompt caching has no effect on output token generation. The response you
   receive is identical to what you would get if prompt caching were not used."* So option
   (a) costs the measurement programme **nothing**. In fairness to retrieval: at 60 records
   an exact scan (no approximate index) with a pinned embedding-model version *is*
   reproducible — that is a real point in its favour and I will not overstate the case
   against it (§6.2). What it cannot get back is being versioned by the same git SHA as the
   prompt.

**What would change this verdict:** corpus growth past the thresholds in §7 — the sharpest
being **~500 records / ~40K tokens**, where cached stuffing's monthly bill at 8M sessions
crosses ~$100K and retrieval's token savings become the dominant term. Gates in §8.

**What this does not claim:** that retrieval is the wrong tool for the corpus *at build
time*. §6.3 tests that claim rather than assuming it, and finds it holds — with one
correction: the dev-time tool should be **hybrid (BM25 + dense), not pure dense**.

---

## 1. What the two options actually are, concretely

Abstractions have caused enough trouble on this question. Here is each option as it would
exist in `supabase/functions/`.

### 1.1 The pipeline as it stands

`process-session/index.ts` (466 lines) runs a fixed chain: auth → validate → idempotency →
daily cap → `transcribe()` → `extract()` → `loadHistory()` → `generateCoaching()` →
`enforce()` (gate, `QUALITY_GATE_RETRY_LIMIT = 2`) → insert → `updateUserTrends()`.

`generateCoaching()` in `_shared/ai.ts` builds **one string** by substituting `{{...}}`
placeholders into `BJJ_COACHING_PROMPT`, then sends it as a single user message:

```ts
body: JSON.stringify({
  model: CLAUDE_MODEL,               // 'claude-sonnet-4-6'
  max_tokens: maxTokens,             // 512 for coaching
  messages: [{ role: 'user', content: prompt }],
})
```

No `system` block. No `cache_control`. No `temperature`. The template's shape matters
enormously for §5, so note it precisely — **static header → volatile INPUT fields →
static schema and rules → optional strict-retry suffix.** The volatile content is in the
*middle*.

### 1.2 Option A — worked examples (static block, cacheable)

`src/sports/bjj/bjjEscapeRecords.ts` exports ~40–60 distilled records
(*position → the mistake Danaher names → the correction → the mechanical detail*, no
verbatim quote — [#37]'s boundary). `_shared/sports.ts` imports it as the fifth member of
a pattern it already runs for vocabulary, prompts, sentiment labels and gate phrases.
`generateCoaching()` is refactored to put **all** of it, plus the role/schema/rules, in a
`system` array with a `cache_control` breakpoint, and the filled INPUT fields in the user
message. Every coaching call sees every record.

### 1.3 Option B — position-keyed notes (static lookup)

Same artifact, read differently: `Record<positionKey, note>`, one ~60-word note per
position family, selected by `normalizePosition(targetPosition)`. Miss → `undefined` →
inject nothing. This is the shape the sibling MCP research recommended, and the shape
map [#10] landed on for images ("curate a few, serve forever").

**A and B are not rivals.** They are two reads of one mined artifact, and they can ship
together: the cacheable block carries the *style and depth* signal (all records, always,
at 0.1× price), and the keyed note carries the *this-session claim* (one record, only on a
confident key match). §6.1 explains why that split matters for the miss path.

### 1.4 Option C — retrieval at cue time

Records get an embedding column in Postgres (pgvector — Supabase ships it on all plans and
enables HNSW by default on new projects, [Supabase docs, current at 2026-08-21](https://supabase.com/docs/guides/ai/vector-indexes/hnsw-indexes)).
Per session the edge function must:

1. **Synthesise a query string** from `targetPosition` + `keyMistake` + `opponentAction`
   (there is no user question to embed — this is the crux, §2.1);
2. **call a hosted embedding API** to vectorise it (one extra HTTPS round trip in the hot
   path — the edge function cannot embed locally without breaking its zero-remote-imports
   constraint, documented at the top of `index.ts`);
3. **query pgvector** over PostgREST for top-k;
4. **apply a similarity threshold** to decide whether the hits are good enough to use;
5. paste survivors into the prompt as volatile content.

Five steps, two network hops, one calibration problem, and one artifact (the index) that
is not versioned by the pipeline's git SHA.

### 1.5 Option D — structured selection (the third thing, and it is not in #41's list)

Not retrieval, not injection: **enumerate.** Put the list of *named mistakes for the
positions this session visited* into the prompt as a closed set with an explicit
`"none_of_these"` member, and require the model to return which one it is picking as a
typed field. The knowledge then arrives by key lookup on the model's own choice.

This is worth naming because it dissolves the matching problem (§4) rather than solving
it, it produces a **typed abstention instead of a tuned threshold** (§6.1), and it is
already how the pipeline handles the only other closed-set field it has: `sentiment` is
constrained to `sport.sentimentLabels` in the prompt *and* re-validated in code
(`extract()` in `_shared/ai.ts`). **(judgement)** The precedent exists; it is one line of
validation.

---

## 2. The evidence: does retrieval beat static at this corpus size?

### 2.1 The finding that reframes everything: Flowlog has labels, not queries

Every RAG result in the literature is measured on a setup where a **natural-language
question** is embedded and matched against passages. That is the input the whole field
assumes. Flowlog's coaching stage does not have one — `_shared/types.ts`:

```ts
export interface ExtractionOutput {
  positionsVisited: string[];
  keyMistake: string;
  opponentAction: string;
  sentiment: string;
  rawTranscript: string;
}
export interface CoachingOutput {
  cue: string;
  targetPosition: string;   // ← the join key any keyed repair uses
  confidenceScore: number;
  isGeneric: boolean;
}
```

**(judgement)** Three consequences, and they are not small:

1. **The query must be synthesised, which means somebody writes a template.** Whatever
   that template is (`"${targetPosition}: ${keyMistake}"`, say) becomes a fixed, hand-tuned
   transformation — i.e. an un-versioned prompt in disguise, with none of the review the
   real prompts get.
2. **The retrieval quality is therefore bounded by extraction quality, not by the
   retriever.** If `targetPosition` is garbled, the embedding is garbled and the nearest
   neighbour is confidently wrong. The retriever cannot rescue what extraction lost —
   which is precisely map decision 5's open question ("is the fault in extraction?").
3. **Most of the published benefit of retrieval does not transfer**, because that benefit
   is measured on the *hard* part of RAG — finding the right passage among millions from a
   free-text question. Flowlog's key space is five.

This is the single most important structural fact in the comparison and I did not find it
addressed anywhere in the literature, because the literature has no reason to consider a
pipeline whose retrieval key is already a categorical label. **(judgement)**

### 2.2 What the 2024–2026 literature actually says about small corpora

The honest summary is that **the literature does not directly answer "60 records"** — the
benchmarks start at tens of thousands of tokens. What it does establish, and what
transfers:

| Finding | Source | Date | Transfers to Flowlog? |
|---|---|---|---|
| Output quality *"initially improves… but then subsequently declines as the number of retrieved passages increases"*, driven by **hard negatives** — high-ranked but irrelevant passages | [Long-Context LLMs Meet RAG, arXiv:2410.05983](https://arxiv.org/abs/2410.05983) | Oct 2024 | **Yes, and it argues against retrieval**: a hard negative is a failure mode retrieval creates. Key lookup cannot produce one. |
| Long-context stuffing is *"token-inefficient"*, *"exacerbates the 'lost in the middle' phenomenon"* and *"amplifies distraction"* | [LDAR, arXiv:2509.21865](https://arxiv.org/abs/2509.21865), **ICLR 2026** (v1 Sep 2025, rev. Feb 2026) | 2026 | **Partly.** The claim is about "large and potentially redundant contexts" at 128K+. Nothing in it measures a 5K block in a 1M window. |
| Every one of 18 frontier models degrades as input length grows, *"often in surprising and non-uniform ways"*; degradation appears *well before* context overflow | [Chroma, Context Rot](https://www.trychroma.com/research/context-rot) | 14 Jul 2025 | **Directionally yes** — this is the strongest counter-evidence to stuffing. But its measured regime is tens of thousands of tokens upward. |
| **Distractors hurt at all input lengths, not only extreme ones**, and non-uniformly — one distractor measurably hurts, four compound | [Chroma, Context Rot](https://www.trychroma.com/research/context-rot) | 14 Jul 2025 | **Yes — this is the real risk to Option A**, and it is length-independent. See §2.4. |
| Going from few-shot to many-shot ICL produces *"significant performance gains across a wide variety of generative and discriminative tasks"* | [Many-Shot ICL, arXiv:2404.11018](https://arxiv.org/abs/2404.11018), NeurIPS 2024 | 2024 | **Yes, and it argues for Option A** — worked examples are literally many-shot ICL. |
| Performance improves sharply with a small number of demonstrations then **saturates** | [ICL demonstration-selection survey, arXiv:2401.11624](https://arxiv.org/html/2401.11624v1) | Jan 2024 | **Yes** — sets an expectation that 40 examples is already past the knee, so 400 would buy little. Relevant to §7. |

### 2.3 What the received wisdom now gets wrong

Three 2023-era rules of thumb are routinely quoted at this decision and each is now
misapplied:

- **"Lost in the middle means you can't stuff context."** The original result
  ([Liu et al., TACL, arXiv:2307.03172](https://arxiv.org/abs/2307.03172), Jul 2023) is a
  *long*-context phenomenon: performance is highest when relevant information is at the
  start or end and degrades in the middle **of long contexts**, measured over multi-document
  QA with tens of documents. 2026 work confirms position bias persists but characterises it
  as **model-family-specific in direction and magnitude**, not a universal U. **(judgement)**
  Nothing supports transferring it to a 5K-token block that occupies 0.5% of a 1M window and
  sits at the *front* of the prompt — which is also the position caching forces it into.
- **"Retrieval is 1,250× cheaper per query."** This is true when the alternative is
  re-sending a 100K-token document uncached on every request. With prompt caching it is
  **false at Flowlog's size, and the sign flips** — see §5.3. The comparisons that produce
  those ratios predate or ignore caching.
- **"Naive RAG is dead, sophisticated RAG is thriving."** The 2026 consensus is a *hybrid*
  — retrieve to narrow, then reason over a long window. That consensus is about corpora
  where narrowing is necessary. **(judgement)** It is not an argument for narrowing a corpus
  that already fits.

### 2.4 The one genuine risk to Option A, stated fairly

It is not cost and it is not "lost in the middle". It is **distraction**: 59 records about
positions this session was not in, sitting in context while the model writes about the one
it was. Chroma's distractor result is length-independent and non-uniform — some distractors
hurt much more than others.

**(judgement)** Two things bound that risk, and one does not:

- It is bounded by *what the records are for*. Worked examples supply **form** — the depth
  and register of a good mechanical cue — not claims about this session. That is a
  different injection than a position-keyed note, which does assert something about *this*
  position. This is exactly why §1.3 splits them.
- It is bounded by the escapes-only scope: all 60 records are the same *kind* of thing, so
  they read as a style corpus rather than as competing answers.
- It is **not** bounded by anything I can cite. No published work measures distraction at
  40–60 short exemplars, and none judges output as short as 25 words (a gap [#33] already
  flagged for the judge and which reappears here for generation). **This is the thing [#35]
  must measure, and the ablation is cheap: same 20 baseline sessions, records block on vs.
  off.**

**Verdict on angle 1:** at ~5K tokens the whole corpus fits comfortably, the "stuffing
degrades attention" evidence is measured an order of magnitude further out, the many-shot
ICL evidence points the other way, and the residual distraction risk is real but unmeasured
and cheaply measurable. **Retrieval does not beat static injection at this corpus size on
any evidence I could find.**

---

## 3. Which stage should receive the knowledge — and the honest caveat

[#36] has not run, and [#41] is explicit that #36 selects the repair. **This research
informs *mechanism*, not *stage selection*.** Stated plainly so it is not later cited as
having pre-empted #36.

| Stage | What knowledge would look like there | Does the mechanism question even arise? |
|---|---|---|
| **2a Extraction** | A canonical position taxonomy + the list of named mistakes, so `positionsVisited` / `keyMistake` normalise onto record keys | **No.** Extraction's input is the raw transcript — the only natural-language input in the pipeline. Its job is *already* classification against a closed vocabulary. The right artifact is an enumerated list in the prompt (Option D), and there is nothing to retrieve. |
| **2b Coaching** | Worked examples and/or the position note | **Yes** — this is where #41 frames the question, and where §§4–6 apply. |
| **Quality gate** | The gate's brain becomes "does this contradict the instructional?" | **Yes, but differently**: the gate already knows `targetPosition` from the model's own output, so its lookup key is *better* than coaching's (it is post-hoc, not predictive). Note #41's circularity warning and #35's inherited constraint. |

**If #36 finds the fault is extraction, most of this document becomes moot** and the work
is a taxonomy in `src/sports/bjj/`, not an injection mechanism. §6.4 expands. **(judgement)**
That outcome would also be the cheapest on the map, which is why #36 puts it first.

---

## 4. The matching problem: slang → the instructor's named mistake

This is the part of the design that actually has to work. The user says *"he flattened me
out and I couldn't get my elbow back in"*; Danaher says *"the elbow escape fails when the
bottom player's hips are square"*. Something must bridge those.

Three candidates.

### 4.1 Dense embedding search

**The case for:** it is the only one of the three that natively handles paraphrase, which
is exactly the slang→jargon gap.

**The case against is stronger than its reputation suggests, and it is specific to domain
jargon:**

- **Zero-shot on a new domain, dense retrieval frequently loses to keyword scoring.** BEIR
  concluded BM25 is *"a robust baseline"* and that dense models *"often underperform other
  approaches"* out of domain
  ([Thakur et al., NeurIPS 2021](https://arxiv.org/abs/2104.08663)). BJJ instructional prose
  is about as out-of-domain as text gets for a general embedding model. **(judgement)**
- **Rare, specific entities are dense retrieval's documented weak spot.** *"Dense retrievers
  drastically underperform sparse methods… dense retrievers can only generalize to common
  entities unless the question pattern is explicitly observed during training"*
  ([EntityQuestions, EMNLP 2021](https://arxiv.org/abs/2109.08535)). "Knee-on-belly",
  "north-south", "kimura grip" are rare entities.
- **There is a dimension-bounded ceiling, and it is not a tuning problem.** DeepMind showed
  the number of top-k document subsets a single-vector model can return is capped by
  embedding dimension, and built LIMIT — *linguistically simple, geometrically impossible* —
  where 4096-dimension models reach **8–19% recall** while **BM25 reaches 85–94%**
  ([arXiv:2508.21038, 28 Aug 2025](https://arxiv.org/abs/2508.21038)). **(judgement)** At 60
  records this ceiling is not binding — but it destroys the intuition that "embeddings are
  simply better search", which is the intuition this option rests on.
- **Reasoning-intensive retrieval collapses.** The best MTEB model scores **59.0 nDCG@10** on
  standard benchmarks and **18.3** on BRIGHT
  ([arXiv:2407.12883](https://arxiv.org/abs/2407.12883), Jul 2024, rev. Mar 2025).
  "Which named mistake is this rambling description an instance of?" is a reasoning task,
  not a surface-similarity task. **(judgement)**

### 4.2 BM25 / exact match on a normalised key

**The case for:** rare technical terms are precisely where inverted-index scoring is
strongest — a term appearing in 5 documents is scored as precisely as one appearing in 5
million, whereas in a dense vector a rare term's signal is averaged in with the common
words around it. It is deterministic, inspectable, free, and runs in-process over 60 records
with no index and no service.

**The case against:** it cannot bridge *"flattened me out"* → *"hips square"*. There is no
lexical overlap. Normalisation (a synonym table from `bjjVocabulary.ts` positions to record
keys) covers position names, which is most of the join — but not mistake descriptions.

### 4.3 Structured selection — hand the model the list and let it pick

**The case for, and it is the strongest of the three at this size:**

- **It is a classification task over ~5–20 options, not a search task over 60.** The evidence
  that a prompted LLM does this well is already on this map: Google's sufficiency autorater
  classifies *"with very high accuracy (at least 93% of the time)"* using a **prompted model,
  no fine-tuning**
  ([Google Research, 14 May 2025](https://research.google/blog/deeper-insights-into-retrieval-augmented-generation-the-role-of-sufficient-context/)).
- **It bridges slang natively**, because the bridging is done by the same kind of model that
  already does it in `BJJ_EXTRACTION_PROMPT`.
- **It produces a typed abstention for free.** Add `"none_of_these"` to the enum. Compare
  §6.1, where every other option has to *tune* its way to a miss.
- **Anthropic's own item-set-search guidance points here** for a corpus this small: search is
  *"less beneficial"* under 10 items and with compact definitions
  ([24 Nov 2025](https://www.anthropic.com/engineering/advanced-tool-use)).

**The case against:** it puts one more thing in a prompt whose output is already
over-constrained (25 words, JSON, four fields, 15 banned phrases), and the model *can* pick
wrong — but so can a retriever, with the difference that the model's pick is logged as a
typed field and can be audited by [#35] session-by-session. **(judgement)**

### 4.4 Verdict on the matching problem

| | Bridges slang | Deterministic | Miss behaviour | Cost | Needs a new service |
|---|---|---|---|---|---|
| Dense retrieval | **Yes** | Pinnable, not free | Top-k always returns; needs a threshold | 2 hops | Embedding API + pgvector |
| BM25 / normalised key | No (position names only) | **Yes, byte-exact** | **`undefined`** | ~0 ms | No |
| **Structured selection** | **Yes** | Model call (loggable, auditable) | **Typed `none_of_these`** | 0 extra calls | No |

**Recommendation: normalised key lookup as the primary join, structured selection as the
fallback when the key misses.** That covers the position-name case deterministically and
the slang case with the one component that is actually good at slang — and neither needs an
index, an embedding call, or a threshold. **(judgement)**

---

## 5. Cost, latency, and the caching finding

### 5.1 The blocker nobody has noticed: the current prompt is uncacheable

Minimum cacheable prefix, from the [prompt caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
(current at 2026-08-21) — *"Shorter prompts cannot be cached, even if marked with
`cache_control`. Any requests to cache fewer than this number of tokens will be processed
without caching, and no error is returned."*

| Model | Minimum cacheable prefix |
|---|---|
| **Claude Sonnet 4.6** (what `_shared/ai.ts` calls today), Sonnet 5, Opus 4.8 | **1,024 tokens** |
| Claude Opus 5 / Fable 5 | 512 tokens |
| Claude Opus 4.6 / Haiku 4.5 | 4,096 tokens |

Measured sizes in `src/sports/bjj/bjjPrompts.ts` **(estimate — chars ÷ 3.6; no API key was
available in this environment to run `count_tokens`)**:

| Block | Characters | ≈ tokens |
|---|---|---|
| `BJJ_COACHING_PROMPT` | 1,544 | **~430** |
| `BJJ_EXTRACTION_PROMPT` | 1,353 | ~376 |
| `BJJ_COACHING_STRICT_RETRY` | 288 | ~80 |

**Both prompts sit below every model's floor.** The Gemini path is the same story: implicit
caching requires a **2,048-token** minimum on Gemini 2.5 Flash/Pro
([Gemini API caching docs](https://ai.google.dev/gemini-api/docs/caching), current at
2026-08-21), and cached input is $0.03 vs. $0.30 per 1M — the same 0.1× ratio
([Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing)).

**(judgement)** This is a genuine finding for [#41] independent of which repair wins: *the
records block is what makes caching possible.* It is the rare case where adding content to a
prompt reduces the marginal cost of the content already in it.

### 5.2 The ordering constraint, and whether Flowlog's assembly allows it

The docs are explicit: cache prefixes are built in the order **`tools` → `system` →
`messages`**, and *"For a prompt with a varying suffix (timestamps, per-request context, the
incoming message), place the breakpoint at the end of the static prefix, not on the varying
block."*

**Flowlog's current assembly does not allow it.** `BJJ_COACHING_PROMPT` interleaves:

```
[static header]  →  INPUT: {{SKILL_LEVEL}} {{KEY_MISTAKE}} {{OPPONENT_ACTION}}
                            {{POSITIONS_VISITED}} {{RECENT_MISTAKES}}
                            {{DOMINANT_WEAKNESS}}   ← volatile, in the MIDDLE
                 →  [static schema + rules]  →  [optional strict-retry suffix]
```

A records block appended after the rules would sit *behind* volatile content and never
cache. A records block at the top would cache only if a breakpoint is placed before the
INPUT section — which means splitting the single user message into a `system` array
(static: role + records + schema + rules + the constant `MAX_WORDS`) and a user message
(volatile: the filled INPUT). **That is a contained refactor of `generateCoaching()` plus a
re-templating of `BJJ_COACHING_PROMPT`, and it is a prerequisite for any caching claim.**

Two happy consequences of that ordering **(judgement)**:

- `STRICT_RETRY_SUFFIX` is appended at the very end today, so under the new layout it lands
  in the volatile user message — **quality-gate retries reuse the same cache entry.** With
  `QUALITY_GATE_RETRY_LIMIT = 2` that matters.
- `sportKey` selects the whole static block, so BJJ and Golf get separate cache entries
  naturally. No cross-sport contamination, no extra logic.

One caveat: *"a cache entry only becomes available after the first response begins"*. At
1M-MAU volumes there is always a warm entry; on a cold deploy the first seconds of traffic
each pay a 1.25× write. Negligible **(estimate)**.

### 5.3 Cost at the 1M-MAU horizon

**Assumptions (estimate).** 1M MAU × 8 sessions/month = **8M sessions/month** ≈ 3.05
sessions/sec sustained (the same figure the sibling MCP research used — kept identical on
purpose). Model `claude-sonnet-4-6` at **$3.00 / $15.00 per MTok**, 5-min cache write
**$3.75/MTok**, cache read **$0.30/MTok**
([Anthropic pricing via caching docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)).
Coaching stage only (extraction and transcription are unchanged by every option). Base
prompt P = 430 tokens; volatile fields V = 150 tokens; one record r = 80 tokens; corpus
N = 60 records = 4,800 tokens; retrieved slice k = 3. Gate retries → **1.15 coaching calls
per session**. Output tokens identical across options, so excluded.

| Option | Per coaching call, input | Per session (×1.15) | **Per month @ 8M sessions** |
|---|---|---|---|
| **Today** (no grounding, uncacheable) | 580 tok @ $3 = $0.001740 | $0.002001 | **$16,008** |
| **(a) Full static stuffing, cached** | (430+4,800)=5,230 @ $0.30 = $0.001569 **+** 150 @ $3 = $0.000450 | $0.002322 | **$18,575** |
| (a′) Same, **uncached** (for contrast) | 5,380 @ $3 = $0.016140 | $0.018561 | **$148,488** |
| **(b) Key-lookup note** (~80 tok, 30% hit rate) | 604 @ $3 = $0.001812 | $0.002084 | **$16,671** |
| **(c) pgvector retrieval, top-3** | (430+150+240)=820 @ $3 = $0.002460 | $0.002829 | **$22,632** |
| **(d) Hosted embedding call** (adds to c) | 50 tok query | — | **$8** (`text-embedding-3-small` @ $0.02/MTok) or **$60** (`gemini-embedding-001` @ $0.15/MTok) |

Sources for (d): [OpenAI pricing](https://developers.openai.com/api/docs/pricing) and
[Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing), both current at 2026-08-21.

**Read the table twice.** The headline is not that everything is cheap (it is — all options
land within $7K/month of each other at a scale where transcription alone dwarfs them). The
headline is the **ordering**:

> **(a) full static stuffing of all 60 records, cached — $18.6K/month — is CHEAPER than
> (c) retrieving three of them — $22.6K/month.**

The mechanism is simple once stated: **cache reads cost 0.1× base input, and retrieved
content is volatile, so it can never be cached.** One retrieved record costs the same as ten
statically cached records. And because the base prompt only *becomes* cacheable once the
records block pushes it over 1,024 tokens, retrieval also forfeits the discount on the base
prompt itself. **(estimate)**

**The break-even, derived.** Cached stuffing costs `0.1·(P + N·r) + V` tokens-equivalent;
retrieval costs `P + V + k·r`. Setting them equal:

```
N* = 9P/r + 10k
```

- With Flowlog's actual numbers (P=430, r=80, k=3): **N\* ≈ 78 records**.
- Ignoring the base-prompt discount (i.e. if P were already cacheable): **N\* = 10k = 30
  records**.

[#34] estimates the corpus yields "tens or hundreds". **At the low end of that range static
wins on cost; at the high end retrieval starts to.** Scaling option (a) at 8M
sessions/month **(estimate)**: **N=60 → $18.6K**, **N=200 → $49.5K**, **N=500 → $115.7K**,
**N=600 → $137.8K** — against (c)'s flat **$22.6K**, which does not grow with corpus size.
§7 turns this into the tripwire.

### 5.4 Latency

| Path | Added hot-path latency |
|---|---|
| (a) cached static block | **~0 ms**, and cache reads are *faster* than reprocessing the same tokens — the block is free in wall-clock terms once warm |
| (b) key lookup | **~0 ms** (in-process object access) |
| (d) hosted embedding call | **+40–150 ms** warm, more on a cold path **(estimate, unverified — no primary measurement found)** |
| (c) pgvector query over PostgREST from the edge function | **+5–25 ms** same-project **(estimate)**; Supabase documents no latency figures for HNSW, and at 60 rows an exact scan is sub-millisecond so the index is irrelevant — the cost is the HTTP hop |
| (c)+(d) total | **+45–175 ms**, plus two new failure modes in a chain that already has none |

**(judgement)** 45–175 ms against a 15–60 s pipeline is not the objection. The objection is
that it is 45–175 ms of *added failure surface* — an external embedding API in the hot path
of a function whose top-of-file comment is an argument for having **zero** remote
dependencies — bought for a lookup over five keys.

---

## 6. Determinism, the miss path, and the build/serve split

### 6.1 The miss path, per option

[#41]: *"a wrong-position note is worse than no note."* [#33]: **10.2% → 66.1%** hallucination
when context is insufficient rather than absent
([Google Research, 14 May 2025](https://research.google/blog/deeper-insights-into-retrieval-augmented-generation-the-role-of-sufficient-context/)).
This is the axis with the largest spread between options.

| Option | On an out-of-corpus session | Reliability of that behaviour |
|---|---|---|
| **(b) key lookup** | `BJJ_ESCAPE_NOTES[key]` → `undefined` → inject nothing. Pipeline degrades to today's behaviour byte-for-byte. | **Total.** Testable with a unit test. |
| **(d) structured selection** | Model returns `"none_of_these"`; code validates against the enum (same pattern as `sentiment` today) and injects nothing. | **High**, and *auditable* — the choice is a logged field. |
| **(a) worked examples** | No miss concept — the block is always present. Risk is **distraction**, not wrong evidence: the records make no claim about *this* session. | **N/A**, but the residual risk of §2.4 is unmeasured. |
| **(c) retrieval** | Top-k always returns something. Suppression requires a similarity threshold. | **Weak, and the literature says so.** |

On (c), the deciding evidence: Google's sufficient-context work exists *because* relevance
scores do not measure sufficiency — *"the context's relevance alone is the wrong thing to
measure"* — and the reliable detector they found is a **prompted LLM classifier at ≥93%**,
not a score cutoff. Independent work on adaptive retrieval reports the same brittleness:
threshold-based methods *"require threshold tuning to find the best trade-off"* and swing
between always-retrieving and never-retrieving
([RetrievalQA, arXiv:2402.16457](https://arxiv.org/pdf/2402.16457), Feb 2024).

**(judgement)** So a retrieval design at Flowlog's size ends up as: synthesise a query →
embed it → search 5 keys → then run an LLM classifier to decide whether to trust the result.
That is more machinery than option (d), which is that classifier, doing the selection
directly, over an enumerated set, with the abstention built into the schema. **This is the
argument I found most decisive after the caching one.**

Note the escapes-only scope makes this the *common* path, not the tail: [#30] decision 7
and [#41] both say most sessions will be out-of-corpus. The out-of-corpus rate remains
**unmeasured (unverified)** — the sibling research recommended a ticket for it and I second
that recommendation (§9.1).

### 6.2 Determinism, ranked for [#35]

[#35] measures a delta against a frozen baseline ([#32]). Its instrument's precision is a
first-class requirement.

| Rank | Option | Reproducibility | Pinned by |
|---|---|---|---|
| 1 | **(b) key lookup** | Byte-identical per deploy | Git SHA of the records file |
| 1= | **(a) cached static block** | Byte-identical per deploy. Settled by documentation: *"Prompt caching has no effect on output token generation. The response you receive is identical to what you would get if prompt caching were not used."* | Git SHA |
| 3 | **(d) structured selection** | Model choice ⇒ run-to-run variance, but from a **closed, enumerable set** and **logged as a typed field**, so variance is measurable rather than hidden | Model ID + prompt hash + enum |
| 4 | **(c) retrieval** | *Pinnable at this size*, honestly — 60 rows means an exact scan (no approximate HNSW ordering), a pinned embedding-model version, and deterministic top-k tie-breaking on record id. But the index is an artifact deployed on its own cadence, **not versioned by the pipeline's git SHA** | Index snapshot hash + embedding model version + tie-break rule + model ID + prompt hash |

**(judgement)** Retrieval's determinism problem at this scale is not ANN nondeterminism —
that is avoidable. It is **out-of-band versioning**: three of the five things #35 must pin
would live outside the commit that changed the prompt. That is a measurement-hygiene cost,
and it is the same objection the sibling research raised against a knowledge *service*.

### 6.3 Build-time vs. serve-time — tested, not assumed

The claim to test: *semantic search is right for mining the corpus (dev-time) and wrong for
serving at cue time.*

**It holds, and the two halves fail each other's tests for different reasons.**

| | Mining (dev-time) | Serving (cue-time) |
|---|---|---|
| Query | Genuine open-ended NL, written by a human or agent exploring | A label from a 5-member closed set, synthesised by a template |
| Corpus | Hours of unstructured transcript, unindexed, unknown structure ([#31] hasn't run) | 40–60 curated records with a known key |
| Latency budget | Hours | Inside a user-facing progress screen |
| Cost of a wrong hit | A human notices in ~10 s (map decision 9's provenance check) | A wrong cue reaches a user |
| Determinism required | None | [#35] depends on it |
| Verdict | **Search earns its keep** | **A join is what's needed** |

**One correction to the claim, and it matters for the sibling research's gate 2.** The
dev-time tool should be **hybrid, not pure dense.** The slang↔jargon gap argues for dense;
BEIR, EntityQuestions and LIMIT all argue that on rare technical terms BM25 is the stronger
half, and named-technique lookups ("kimura", "north-south") are exactly rare technical
terms. A ~100-line script that runs both and merges is barely more work than either alone.
**(judgement)** That refines, rather than contradicts, the MCP research's recommendation to
bake off `rg` vs. a search script vs. a local stdio MCP server.

**(judgement)** The deeper reason the two halves differ: at mining time you are searching
*for* the records; at serve time the records already exist and carry the key. Retrieval's
job is to *discover* structure. Once mining has imposed structure, retrieval is being asked
to re-derive what is already written down.

### 6.4 What changes if #36 says the fault is extraction

**Most of this document.** The knowledge would go into `BJJ_EXTRACTION_PROMPT`, whose input
*is* natural language and whose job *is* already normalisation. The artifact becomes a
canonical position taxonomy plus the named-mistake list — enumerated, not retrieved —
and it would run **before** `targetPosition` exists, so there is no key to retrieve on. The
matching problem (§4) would be solved at source, and options (b), (c) and the whole
threshold question would evaporate. **(judgement)** Two consequences worth recording now:

- The taxonomy [#34] must define is load-bearing under *every* outcome of #36 — it is either
  the record key (coaching repair) or the extraction target (extraction repair). It is the
  one artifact that is not contingent.
- The caching finding (§5.1) survives regardless: `BJJ_EXTRACTION_PROMPT` is ~376 tokens and
  equally uncacheable, and a taxonomy block would make *it* cacheable too.

---

## 7. The tripwire — what flips the answer

The most valuable output of this research. Static injection is not right forever; it is
right at this size. Here is where it stops being right, in numbers, with the confidence each
number deserves.

| # | Tripwire | Threshold | Confidence | Why that number |
|---|---|---|---|---|
| **T1** | **Cost break-even: retrieval starts saving input tokens** | **N ≈ 78 records** (~6,200 tokens) at k=3, or **N ≈ 30** if the base prompt is independently cacheable | **High** — closed-form from published prices | `N* = 9P/r + 10k`, from the 0.1× cache-read multiplier (§5.3) |
| **T2** | **Cost becomes material: cached stuffing passes ~$100K/month at 8M sessions** | **N ≈ 500 records** (~40K tokens) | **High** (arithmetic) / **Medium** (traffic assumption) | At N=500, (a) ≈ **$115.7K/mo** vs (c) ≈ **$22.6K/mo** — a ~$93K/mo gap **(estimate)** |
| **T3** | **Vendor's own "search over an item set starts paying" line** | **>10 items**, or **item definitions >10K tokens** | **Medium-high** — Anthropic's stated guidance, transferred by analogy | [Advanced tool use, 24 Nov 2025](https://www.anthropic.com/engineering/advanced-tool-use): search *"less beneficial when: Small tool library (<10 tools)… definitions are compact"* |
| **T4** | **The key space stops being enumerable** — the join key becomes free text rather than a closed set, or families exceed what a prompt can list | **>~20–30 position families**, or **>~150 named mistakes (~12K tokens)** | **Low-medium — my estimate**, calibrated to T3 and to the ICL saturation result | Beyond this, structured selection's enum stops fitting and key lookup misses on synonyms faster than a taxonomy absorbs them |
| **T5** | **Distraction becomes measurable** — the records block makes cues *worse* | Unknown; must be measured, not predicted | **Unverified.** No published work measures distraction at 40–60 short exemplars or judges 25-word output | Chroma's distractor result is length-independent; ICL saturation suggests ~40 exemplars is already past the knee |
| **T6** | **Sessions become out-of-corpus more often than in** | **>~50% out-of-corpus** on the frozen baseline | **Medium** | Strengthens static-with-clean-miss further; makes the *abstention* decision, not the *retrieval* decision, the priority |

**How to read this together. (judgement)** T1 fires early and means almost nothing — a few
thousand dollars a month at a scale where transcription costs vastly more. **T2 is the real
cost tripwire and it is far away**: the corpus would have to grow roughly 8× past [#34]'s
low estimate, which realistically means sourcing-ladder step 2 or 3 (multiple instructionals,
multiple position families beyond escapes) — a different project. **T5 is the tripwire most
likely to fire first and the only one nobody can predict**, which is an argument for the
grounded/ungrounded ablation [#35] already owes the map, run with the records block as the
variable.

**And one anti-tripwire, worth stating because it is counter-intuitive.** Making the corpus
*smaller* does not favour retrieval — it favours static harder, and below the minimum
cacheable prefix the whole caching argument switches off. **There is a floor as well as a
ceiling.** With P=430 and r=80, the static block reaches Claude Sonnet 4.6's **1,024-token**
floor at **~8 records** and Gemini 2.5 Flash's **2,048-token** implicit-caching floor at
**~21 records** **(estimate)**. If [#31]/[#34] come back with "we could only mine 10 good
records", option (a) keeps its discount on Claude but loses it on the Gemini path — though
at 10 records the block costs almost nothing to include either way, so the practical answer
is unchanged.

---

## 8. Recommendation

**Verdict: static injection, in two layers, sharing one mined artifact. No retrieval at cue
time, and not because it is premature — because at five position families and ~5K tokens
there is no query to embed, no corpus to narrow, no cost to save, and a worse miss path.**

Concretely, for [#41] (**scoped to whatever [#36] selects — do not build all of this**):

1. **Refactor `generateCoaching()` for caching first, before any content work.** Split the
   single user message into `system` (role + schema + rules + `MAX_WORDS`) and `messages`
   (the filled INPUT fields), with `cache_control: {type: 'ephemeral'}` on the last system
   block. This is a prerequisite for every claim in §5 and is worth doing on its own merits —
   it costs nothing and is currently impossible to benefit from only because of block order.
   Verify with `usage.cache_read_input_tokens`; if it is zero across repeat requests, the
   ordering is still wrong.
2. **Layer 1 — worked examples in the cached system block.** All ~40–60 distilled records.
   Cost at 8M sessions/month: **+$2.6K/month over today's ungrounded baseline (estimate)**;
   latency: **0 ms**; determinism: unchanged by documentation. #41's objection that this
   "spends context on every call" is answered — it spends it at one tenth price, and it is
   what makes the *rest* of the prompt cheap.
3. **Layer 2 — position-keyed note by key lookup**, `Record<positionKey, note>` from the same
   artifact, joined on `normalizePosition(targetPosition)`. Miss → `undefined` → inject
   nothing. This is the layer that asserts something about *this* session, so it is the layer
   that must miss cleanly.
4. **Matching: normalised key first, structured selection as the fallback.** Build the
   normaliser from `bjjVocabulary.ts` positions (`Mount`, `Side Control`, `Back Mount`,
   `North South`, `Knee on Belly` are all already in there) plus a synonym table. When the
   key misses, give the model the enumerated named-mistake list for the visited positions
   with an explicit `"none_of_these"`, validated in code against the enum exactly as
   `sentiment` already is. **No similarity threshold anywhere in the design.**
5. **Do not build pgvector, an embedding call, or an index.** Revisit only at the §7 gates.
6. **State the interim "not worse" check** as [#41] requires: hand-read the same 20 baseline
   sessions with the records block on and off, plus the first 20 users' 👍/👎 + reason +
   note. Say plainly that it is provisional and that [#35] is what makes it real.

**What this research does not claim.** It does not claim retrieval is a bad architecture, or
that RAG is dead — the 2026 literature is clear that hybrid retrieve-then-reason is the right
default *for corpora that need narrowing*. It claims Flowlog's does not need narrowing, has
no query to narrow with, and would pay for the privilege in latency, failure surface, and
measurement hygiene. **This is a search engine looking for a search problem.**

---

## 9. Decision gates

| # | Gate | If it opens |
|---|---|---|
| 1 | **[#36] finds the fault is in extraction** | Most of §§4–6 is moot. Build a canonical position taxonomy in `src/sports/bjj/` and inject it into `BJJ_EXTRACTION_PROMPT` (which is also uncacheable today — same fix). Re-run this comparison only if a coaching-side repair follows. |
| 2 | **The cache-hit refactor lands and `cache_read_input_tokens` is still 0** | The ordering assumption in §5.2 is wrong. Re-price every option in §5.3 *without* the 0.1× discount — at which case (c) becomes the cheapest and this verdict is genuinely in play. **This is the single check that could overturn the recommendation, and it is a one-hour test.** |
| 3 | **Corpus exceeds ~500 records / ~40K tokens** (T2) — realistically, sourcing-ladder step 2/3 | Re-open retrieval. Design it then as an in-process hybrid (BM25 + normalised key) over a compiled-in artifact before reaching for embeddings and pgvector. |
| 4 | **[#35]'s ablation shows the records block makes cues worse** (T5) | Drop layer 1, keep layer 2. Distraction beat many-shot ICL at this size — a genuinely new finding worth writing up, since nothing published measures it. |
| 5 | **Measured out-of-corpus rate exceeds ~50%** (T6) | Priority shifts from the injection mechanism to the abstention rule. Consider making [#33]'s sufficiency gate double as the production in-corpus detector — the open question already logged on [#30]. |
| 6 | **Position families grow past ~20–30, or the join key becomes free text** (T4) | Structured selection's enum stops fitting; revisit. Most likely trigger: expanding beyond escapes, or adding a second sport with a large taxonomy. |

---

## 10. Recommended tickets for map [#30]

Recommendations only — **no issues were created or modified.**

1. **Make the coaching and extraction prompts cacheable.** *(task; not blocked by anything;
   ~a day)* Split `generateCoaching()` and `extract()` into `system` (stable) + `messages`
   (volatile) and add a `cache_control` breakpoint. Verify with
   `usage.cache_read_input_tokens`. **This is worth doing whether or not any grounding repair
   ships** — it is a prerequisite for §5's economics, it is cheap, and it is currently
   blocked only by block ordering. It also makes the Gemini path's implicit caching reachable
   (2,048-token floor). This is gate 2 and the only thing that could overturn §8.

2. **Measure the out-of-corpus rate on the frozen baseline.** *(task; blocked by [#32],
   [#31]; ~an afternoon)* Seconding the sibling research's recommendation, for an additional
   reason: T6 in §7 and gate 5 both turn on it, and it decides whether the abstention rule or
   the injection mechanism is the higher-value work. Unchanged in scope from the MCP
   research's ticket 1 — **do not duplicate it, just note the second consumer.**

3. **Ablate the records block for distraction.** *(experiment; blocked by [#34], [#41],
   [#35])* T5 is the only tripwire nobody can predict from the literature, and it is cheap to
   measure: the same 20 baseline sessions, records block on vs. off, same everything else.
   Nothing published measures distraction at 40–60 short exemplars or judges 25-word output —
   this is a gap [#33] already flagged for judging and it reappears here for generation. Fold
   into [#35]'s grounded/ungrounded ablation rather than standing it up separately.

**Three additions to existing tickets** (recommended, not applied):

- **[#41]** — record §5.1 as a binding constraint: `BJJ_COACHING_PROMPT` is ~430 tokens and
  **below every current model's minimum cacheable prefix**, so the "worked examples spend
  context on every call" objection is answered by caching *and* the records block is what
  makes caching possible at all. Record §6.1's conclusion that the design should contain
  **no similarity threshold anywhere** — the miss path is a typed `undefined` or a typed
  `"none_of_these"`, never a tuned score cutoff.
- **[#34]** — record that the position taxonomy is load-bearing under **every** outcome of
  [#36] (record key if the repair is in coaching, extraction target if it is in extraction),
  making it the one artifact on the map that is not contingent. Record the caching **floor**
  on record volume: ~8 records to clear Claude Sonnet 4.6's 1,024-token minimum, ~21 to
  clear Gemini 2.5 Flash's 2,048-token minimum, on top of the 430-token base prompt.
- **[#31]** — record the §6.3 refinement for the corpus-search tooling: **hybrid BM25 +
  dense**, not pure dense. The slang↔jargon gap argues for dense, but named-technique lookups
  are rare technical terms where BM25 measurably wins (BEIR, EntityQuestions, LIMIT). This
  refines the sibling research's gate-2 bake-off.

---

## Sources

| Source | Date | Used for |
|---|---|---|
| [Anthropic — Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) | current at 2026-08-21 | Minimum cacheable prefix per model (1,024 for Sonnet 4.6); 0.1× cache read, 1.25× 5-min write, 2× 1-hour write; `tools`→`system`→`messages` ordering; 4 breakpoints; 20-block lookback; workspace isolation; concurrency caveat; **"Prompt caching has no effect on output token generation"** |
| [Anthropic — Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) | 24 Nov 2025 | Tool Search "less beneficial when: Small tool library (<10 tools)… definitions are compact"; worth it above ~10K tokens of definitions — the vendor's own item-set-search threshold (T3) |
| [Google Research — Sufficient Context](https://research.google/blog/deeper-insights-into-retrieval-augmented-generation-the-role-of-sufficient-context/) · [arXiv:2411.06037](https://arxiv.org/abs/2411.06037) | 14 May 2025 (blog); Nov 2024, rev. Apr 2025 (paper) | 10.2% → 66.1% hallucination on insufficient context; "relevance alone is the wrong thing to measure"; prompted-LLM sufficiency classifier ≥93%; models answer instead of abstaining |
| [Chroma — Context Rot](https://www.trychroma.com/research/context-rot) | 14 Jul 2025 | 18 frontier models all degrade with input length; degradation before overflow; **distractors hurt at all input lengths, non-uniformly**; needle-question similarity effect |
| [LDAR — Beyond RAG vs. Long-Context, arXiv:2509.21865](https://arxiv.org/abs/2509.21865) | Sep 2025, rev. Feb 2026; **ICLR 2026** | Long-context stuffing is token-inefficient, exacerbates lost-in-the-middle, amplifies distraction — the strongest current statement of the case against stuffing |
| [Long-Context LLMs Meet RAG, arXiv:2410.05983](https://arxiv.org/abs/2410.05983) | Oct 2024 | Quality improves then declines as retrieved passages increase; **hard negatives** as the mechanism |
| [Lost in the Middle, arXiv:2307.03172](https://arxiv.org/abs/2307.03172) (TACL) | Jul 2023, rev. Nov 2023 | The original position-bias result — and its measured regime, which is why §2.3 says it is misapplied here |
| [Many-Shot In-Context Learning, arXiv:2404.11018](https://arxiv.org/abs/2404.11018) (NeurIPS 2024) | Apr 2024 | Significant gains going from few-shot to many-shot — the evidence *for* worked examples |
| [ICL with Retrieved Demonstrations: a survey, arXiv:2401.11624](https://arxiv.org/html/2401.11624v1) | Jan 2024 | Demonstration-count saturation; retrieved vs. fixed demonstration sets |
| [BEIR, arXiv:2104.08663](https://arxiv.org/abs/2104.08663) (NeurIPS 2021 D&B) | Apr 2021, rev. Oct 2021 | "BM25 is a robust baseline"; dense models often underperform zero-shot out of domain |
| [Simple Entity-Centric Questions Challenge Dense Retrievers, arXiv:2109.08535](https://arxiv.org/abs/2109.08535) (EMNLP 2021) | Sep 2021, rev. Feb 2022 | Dense retrievers "drastically underperform sparse methods" on rare entities; generalise only to common entities |
| [On the Theoretical Limitations of Embedding-Based Retrieval, arXiv:2508.21038](https://arxiv.org/abs/2508.21038) (DeepMind) | 28 Aug 2025 | Dimension-bounded ceiling on single-vector retrieval; LIMIT: 8–19% recall for dense vs. 85–94% for BM25 |
| [BRIGHT, arXiv:2407.12883](https://arxiv.org/abs/2407.12883) | Jul 2024, rev. Mar 2025 | Reasoning-intensive retrieval collapse: 59.0 → 18.3 nDCG@10 for the leading MTEB model |
| [RetrievalQA, arXiv:2402.16457](https://arxiv.org/pdf/2402.16457) | Feb 2024 | Threshold-based adaptive retrieval is brittle and needs per-setting tuning |
| [Supabase — HNSW indexes](https://supabase.com/docs/guides/ai/vector-indexes/hnsw-indexes) | current at 2026-08-21 | pgvector/HNSW availability, operators, iterative scan; **no latency figures published** |
| [Gemini API — caching](https://ai.google.dev/gemini-api/docs/caching) · [pricing](https://ai.google.dev/gemini-api/docs/pricing) | current at 2026-08-21 | Implicit caching on by default, 2,048-token minimum; $0.03 vs $0.30 per MTok cached input (0.1×); embedding model prices |
| [OpenAI — pricing](https://developers.openai.com/api/docs/pricing) | current at 2026-08-21 | `text-embedding-3-small` $0.02/MTok; `text-embedding-3-large` $0.13/MTok |
| `docs/research/2026-08-21-instructional-mcp.md` (branch `research/instructional-mcp`) | 21 Aug 2026 | The baseline-to-beat framing, the 8M-sessions/month traffic assumption, and the clean-miss argument this document extends |

**Explicitly unverified:**

- **Token counts are character-based estimates** (chars ÷ 3.6). No `ANTHROPIC_API_KEY` and no
  `ant` profile were available in this environment, so `messages.count_tokens` could not be
  run. The conclusion in §5.1 has ~2.4× of headroom (430 vs. the 1,024 floor), so it is
  robust to the estimate being wrong — but **run `count_tokens` before quoting §5.3's
  figures anywhere binding.**
- **Embedding-API latency (§5.4).** No primary measurement found for `text-embedding-3-small`
  or `gemini-embedding-001` p50/p99 from a Supabase edge function. The 40–150 ms figure is my
  estimate.
- **Supabase pgvector query latency from an edge function.** Supabase publishes no latency
  numbers on the HNSW page; third-party blog figures were not treated as primary and are not
  cited.
- **Whether distraction from ~40–60 short exemplars degrades a 25-word output.** Nothing
  published measures this (T5). It is the largest open risk to the recommendation.
- **Flowlog's out-of-corpus session rate.** Still unmeasured; shared with the sibling
  research.
- **The 8M-sessions/month traffic model.** 1M MAU × 8 sessions/month is an assumption
  inherited for consistency, not a measurement. All monthly figures scale linearly with it.
- **Whether `expo`/Deno bundling tolerates a large compiled-in records file.** Not tested; at
  ~25 KB of JSON it is almost certainly a non-issue, and `_shared/sports.ts` already imports
  a 235-line vocabulary file the same way.
