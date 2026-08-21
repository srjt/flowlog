# Research: should Flowlog build an MCP server over the BJJ instructional transcripts?

*Scope: the load-bearing question is **not** "how do we build an MCP server" (well
documented, easy). It is **what MCP buys over a plain retrieval function compiled into
the edge function** — answered separately for three surfaces with completely different
economics: **(a) the production hot path, (b) dev/authoring tooling, (c) the evaluation
harness.** Corpus content, mining, and judge design are out of scope (#31, #34, #35).*

**Date:** 2026-08-21 · **Status:** research only, no build · **Context:** map [#30],
tickets [#41] (repair design — the likely consumer), [#37] (licensing boundary),
[#34] (record schema), [#31] (corpus assessment, **unstarted — see the dependency
warning below**).

> Every factual claim links to a primary source with its **publication date**. This area
> moved hard in late 2025 and mid-2026 — the MCP specification became a **stateless**
> protocol on 2026-07-28 and retired the concepts most people still describe when they
> say "MCP" — so recalled knowledge here is unreliable and I checked rather than
> remembered. My own reasoning is labelled **(judgement)**, my own arithmetic
> **(estimate)**, and anything I could not confirm from a primary source
> **(unverified)**.

> ⚠️ **Dependency warning.** [#31] (corpus assessment) is open and unstarted. Nothing
> below assumes the corpus is good. Where the answer would change if #31 comes back
> "transcripts are mangled" or "escapes coverage is thin", I say so explicitly (§2.2,
> §6). The hot-path verdict is **independent** of #31 — it turns on pipeline shape, not
> corpus quality — but the tooling verdict is **entirely** gated on it.

---

## Bottom line

**Don't build an MCP server for the hot path or for the eval harness. There is a narrow,
cheap, genuinely-good case for a local one in dev tooling, and it is blocked behind #31
and behind a much simpler thing it has to beat first (`rg` over a gitignored folder).**

Five findings drive that, in order of weight.

1. **MCP and "agentic cue generation" are orthogonal questions, and conflating them is
   the category error in the framing.** What would make cue generation agentic is *tool
   use* — the model deciding what to look up and iterating. That is available today with
   an ordinary `tools:` array whose handler reads a JSON file in the edge function
   bundle: zero network, zero protocol, zero new service. **MCP does not add
   agency. It adds runtime discovery of tools across a process boundary**, which is a
   different thing that Flowlog does not need: the tool list is known at deploy time and
   changes only when Flowlog changes it. Every argument for "the model should decide what
   to retrieve" is an argument for tool use, and survives entirely intact after you
   delete MCP from it. **(judgement)**

2. **The 2026-07-28 specification made MCP stateless, which removes most of what
   remained to buy.** The `initialize`/`initialized` handshake and the `Mcp-Session-Id`
   header are gone; the GET stream endpoint is gone; HTTP+SSE is formally deprecated with
   a twelve-month offramp
   ([MCP blog, 28 Jul 2026](https://blog.modelcontextprotocol.io/posts/2026-07-28/);
   [Streamable HTTP transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)).
   Only two transports remain: **stdio** and **Streamable HTTP**
   ([Transports overview](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)).
   And Streamable HTTP is now, normatively, this: *"Every JSON-RPC message sent from the
   client **MUST** be a new HTTP POST request to the MCP endpoint"*
   ([ibid.](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)).
   **(judgement)** A remote MCP server in 2026 is one HTTPS POST endpoint that speaks
   JSON-RPC. Against Flowlog's alternative — a function call against a JSON object in the
   same process — the protocol's residual value is a schema convention and a discovery
   step for a tool list Flowlog already knows.

3. **Wrong-evidence risk gets *worse* under agentic retrieval, not better — and this is
   the sharpest technical objection.** The corpus is **escapes only**. Most sessions will
   not be about escapes. With a static `Record<positionKey, note>` lookup, an
   out-of-corpus session produces a **clean, deterministic, inspectable miss**: the key
   is absent, no note is injected, the pipeline degrades to today's behaviour exactly as
   [#41] requires. With a free-form search tool, the model issues a query and the server
   returns its *best* match — so an out-of-corpus position becomes a **confident
   near-miss escape passage** rather than a miss. That inverts the failure mode Flowlog
   most needs to avoid: [#33] established that insufficient context drove hallucination
   from **10.2% with no context at all to 66.1% with insufficient context**, and that
   frontier models "often output incorrect answers instead of abstaining"
   ([Google Research, ICLR 2025](https://research.google/blog/deeper-insights-into-retrieval-augmented-generation-the-role-of-sufficient-context/),
   [arXiv:2411.06037](https://arxiv.org/abs/2411.06037)). [#41] already states the
   generation-side form: *"a wrong-position note is worse than no note."* Search-shaped
   retrieval does not remove the need for a sufficiency gate; it **hides the gate inside
   a tool that cannot see enough to run it**.

4. **The tool-poisoning surface is real and measured, and it is a surface Flowlog does
   not currently have.** The MCP specification itself instructs that tool descriptions
   *"should be considered untrusted, unless obtained from a trusted server"*
   ([Specification overview, 2026-07-28](https://modelcontextprotocol.io/specification/latest)).
   MCPTox tested **45 live real-world MCP servers / 353 authentic tools / 1,312 malicious
   cases across 20 LLM agents** and found attack success rates up to **72.8%** (o1-mini)
   with the *best* refusal rate under **3%** (Claude-3.7-Sonnet)
   ([arXiv:2508.14925](https://arxiv.org/abs/2508.14925), 19 Aug 2025). Flowlog would own
   both ends, so poisoning is not the live threat — but the connector requires the server
   to be **publicly reachable**: *"The server must be publicly exposed through HTTP …
   Local STDIO servers cannot be connected directly"*
   ([Anthropic MCP connector docs](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector)).
   **(judgement)** That converts a private JSON file into an internet-addressable service
   serving instructional-derived content, needing auth, rotation, and uptime — which is
   the exact act [#37] is drawing a line around (§5).

5. **A key lookup against a compiled-in JSON file wins on every axis that matters here,
   and the sizes make it embarrassing.** [#34] estimates the corpus yields "tens or
   hundreds" of records. At **60 records × ~60 words** the shipped artifact is
   **~3,600 words ≈ 5K tokens ≈ 25 KB of JSON** **(estimate)** — a rounding error in an
   edge-function bundle, retrievable in sub-millisecond time with no network hop, no
   service, no auth, no uptime, and byte-identical results on every run. That last
   property is not a nicety: [#35]'s entire job is measuring a **delta against a frozen
   baseline (#32)**, and a non-reproducible retrieval step contaminates the measurement
   the map exists to produce (§4.2).

**What would change this verdict:** a *second* consumer that cannot link the code
(Claude Code during mining; a future coach dashboard on different infrastructure) plus a
retrieval need that `rg` genuinely cannot serve. Neither is true today. Gates in §8.

---

## 1. What MCP is actually for, and whether Flowlog's pipeline is that shape

### 1.1 What the specification says it is for

MCP is *"an open protocol that enables seamless integration between LLM applications and
external data sources and tools"*, built on JSON-RPC 2.0 between **Hosts** (LLM
applications that initiate connections), **Clients** (connectors inside the host) and
**Servers** (services providing context and capabilities). It explicitly takes its design
inspiration from the Language Server Protocol: *"MCP standardizes how to integrate
additional context and tools into the ecosystem of AI applications"*
([Specification, revision 2026-07-28](https://modelcontextprotocol.io/specification/latest)).

The LSP analogy is the tell. **(judgement)** LSP exists because *N* editors must talk to
*M* language servers written by unrelated parties. Its value is combinatorial: it turns
N×M integrations into N+M. MCP's value proposition is identical and equally
combinatorial — many hosts, many servers, neither knowing about the other at build time.

Governance now reflects that ambition rather than any single vendor's: Anthropic donated
MCP to the **Agentic AI Foundation**, a directed fund under the Linux Foundation
co-founded with Block and OpenAI, alongside `goose` and `AGENTS.md`
([MCP blog, 9 Dec 2025](https://blog.modelcontextprotocol.io/posts/2025-12-09-mcp-joins-agentic-ai-foundation/);
[Linux Foundation press release](https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation)).
This is a genuine point in MCP's favour as a long-term bet — it is not going away and is
not a single vendor's roadmap. It is not, however, an argument that any *particular*
integration should use it.

**Jargon, since these terms get used loosely:**

| Term | What it means here |
|---|---|
| **MCP transport** | How JSON-RPC bytes get from client to server. Two exist in 2026-07-28: **stdio** (a subprocess the client launches, newline-delimited JSON on its standard streams) and **Streamable HTTP** (one POST per message to one URL). |
| **Hot path** | The user-facing request. In Flowlog: the ~15–60s a user stares at the progress screen after accepting a Take, from upload through cue render. |
| **Agentic retrieval** | The model decides *what* to look up, issues a query, reads the result, and decides whether to look again — as opposed to *static injection*, where code decides what to attach before the model is ever called. |
| **Tool poisoning** | An attacker-controlled MCP server puts instructions (not documentation) in a tool's `description`, which the host injects verbatim into the model's context. |

### 1.2 The shape Flowlog actually has

`supabase/functions/process-session/index.ts` (466 lines) is a **fixed prompt chain**,
not an agent. It runs: auth → validate → idempotency replay → daily cap → transcribe →
`extract()` → `loadHistory()` → `generateCoaching()` → `enforce()` (quality gate, up to
`QUALITY_GATE_RETRY_LIMIT = 2` stricter regenerations) → insert → `updateUserTrends()`.

**Nothing in it decides what to look up.** Every input to every model call is assembled by
Deno code before the call:

- the sport context comes from a static registry keyed by `sportKey`
  (`_shared/sports.ts`);
- the vocabulary is a compiled-in array (`BJJ_VOCABULARY_FLAT`);
- history is two hardcoded PostgREST queries in `loadHistory()`
  (`limit=5` on `key_mistake`, one row from `user_trends`);
- the coaching prompt receives structured JSON only, never the transcript
  (`docs/PIPELINE.md`, Stage 2b).

There is exactly one loop and it is a **retry**, not a plan: `enforce()` re-calls
`generateCoaching(strict=true)` when the gate rejects. The model never chooses an action.

**(judgement)** MCP is a protocol for a host to *discover and call tools chosen at
runtime by a model*. Flowlog's pipeline has no runtime tool choice to make. Introducing
MCP therefore does not slot into the existing architecture — it requires first
introducing the architecture MCP presupposes. That is the real cost, and it is not a
protocol cost; it is the cost of turning a deterministic chain into an agent (§3).

### 1.3 What a remote MCP server reduces to in 2026

This is the finding most likely to be stale in a reader's head, so it is worth being
concrete. Under revision **2026-07-28**:

| Concept | Status |
|---|---|
| `initialize` / `initialized` handshake | **Removed.** Protocol version, client identity, and capabilities ride in each request's `_meta` fields. |
| `Mcp-Session-Id` header | **Removed.** Servers needing state mint an explicit handle returned as an ordinary tool argument. |
| Standalone GET SSE stream | **Removed.** |
| Resumable streams (`Last-Event-ID`) | **"Resumable SSE streams via `Last-Event-ID` are not supported."** |
| HTTP+SSE transport (2024-11-05) | **Deprecated**, with a documented ≥12-month window before removal under the new feature-lifecycle policy. |
| Streamable HTTP | The HTTP binding. One POST per message; reply is a JSON object *or* a request-scoped SSE stream. |
| stdio | Unchanged: newline-delimited JSON-RPC over a client-launched subprocess's standard streams. |

Sources: [Transports overview](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports),
[Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http),
[2026-07-28 release post](https://blog.modelcontextprotocol.io/posts/2026-07-28/) (28 Jul 2026).

So the honest picture of "Flowlog builds an MCP server for the corpus" is: **an HTTPS
endpoint that accepts POSTs whose body is `{"jsonrpc":"2.0","method":"tools/call",
"params":{"name":"lookup_escape","arguments":{...}}}`, with three mandatory headers
(`MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`) that must be validated against the
body or rejected with `-32020 HeaderMismatch`.** Compared with `POST /lookup {"position":
"mount"}`, the delta is a JSON-RPC envelope, header mirroring, a `tools/list` discovery
call, and a version-negotiation fallback path. **(judgement)** That delta is not
*expensive* — but it has to buy something, and against an in-process function call it
buys nothing Flowlog can name.

**Statelessness cuts both ways, honestly.** It is genuinely good news for anyone who
*does* run an MCP server: the release post's stated goal is that servers *"can now scale
using a simple round-robin load balancer, removing the need to manage sticky sessions"*.
An MCP server in 2026 is much cheaper to operate than the 2025 mental model suggests.
That lowers the ops objection in §5.3 — it does not create a reason to have one.

---

## 2. MCP vs. simpler alternatives, per surface

Three surfaces, three economics. Answered separately because they genuinely differ.

### 2.0 The honest baseline to beat

Before comparing anything: the thing MCP must beat on the hot path is

```ts
// supabase/functions/_shared/escapeNotes.ts  (illustrative; not a build proposal)
import { BJJ_ESCAPE_NOTES } from '../../../src/sports/bjj/bjjEscapeNotes.ts';
const note = BJJ_ESCAPE_NOTES[normalizePosition(targetPosition)] ?? null;
```

This is not a strawman — it is the shape `_shared/sports.ts` **already uses** for
vocabulary, prompts, sentiment labels, and quality-gate phrases, imported from
`src/sports/bjj/` so content stays single-sourced (CLAUDE.md rule 3). A notes file would
be the fifth member of an existing pattern, not a new one. It satisfies [#41]'s
"position-keyed notes" candidate literally, and [#34]'s "where do records live" question
falls out of it.

| Property | Compiled-in key lookup | Local HTTP service | Remote MCP server |
|---|---|---|---|
| Added hot-path latency | **~0 ms** (in-process) | 1 round trip | 1 round trip + JSON-RPC framing (+ discovery, if not cached) |
| New deployable | none | one | one |
| Auth / secret rotation | none | yes | yes, plus public exposure |
| Determinism | byte-identical per deploy | depends on service version | depends on service version *and* runtime tool list |
| Miss behaviour | key absent → `null`, inspectable | whatever you build | whatever you build |
| Versioned with the pipeline | **yes — same git SHA** | no | no |
| Reachable by other clients | no | within network | yes (that is the point) |
| Fits `expo.install`/EAS-free-tier cost culture | yes | no | no |

That last row is not decorative. CLAUDE.md's build section is an extended argument about
not spending metered resources casually, and the project killed image generation on a
spike's negative result (map #10). **(judgement)** A standing always-on service is a
recurring cost with a recurring failure mode, proposed before the corpus it would serve
has been assessed.

### 2.1 Surface (a) — the production hot path: **no**

Four reasons, in order.

**Latency lands directly on perceived speed.** A session already pays transcription of
20–90s of audio plus two LLM calls, plus up to two more on gate failure, while the user
watches `STEPS`. Every added hop is visible. **(estimate)** A same-region HTTPS round trip
to a warm serverless MCP host is ~30–80 ms; a cold start on a scale-to-zero host is
plausibly 300 ms–2 s; an *agentic* loop adds one **model** round trip per iteration
(~1–3 s each for a small-JSON Claude Sonnet call), so three iterations is **+3–9 s** —
roughly the cost of a whole extra pipeline stage. Against that, the in-process lookup is
sub-millisecond and cannot fail.

**The edge function's deployment posture is actively hostile to it.** The function header
states the design constraint plainly:

> *"Deliberately uses raw `fetch` (via `_shared/supabaseRest.ts`) instead of
> `@supabase/supabase-js` so the function has ZERO remote imports and bundles with no
> network access — `supabase functions deploy` then works even behind a proxy that
> TLS-intercepts esm.sh / deno.land."*

Adding `@modelcontextprotocol/sdk` breaks that invariant, or forces a hand-rolled
JSON-RPC client (a few dozen lines — doable, but then you are hand-rolling a protocol to
talk to a service you also wrote, to fetch a file you could have imported). **(unverified)**
I did not test whether the MCP TypeScript SDK runs under Supabase's Deno runtime; I
expect it does via `npm:` specifiers, but the repo constraint makes the question moot.

**Runtime limits are *not* the blocker — worth saying, because it is the objection people
reach for first and it is wrong.** Supabase Edge Functions allow **256 MB memory**,
**150 s wall clock on Free / 400 s on paid**, and **2 s CPU time** where CPU time
*"does not include async I/O"*
([Supabase, Edge Function limits](https://supabase.com/docs/guides/functions/limits)).
A network-bound MCP client spends its time waiting, not computing, so the 2 s CPU cap is
not binding. **The edge function could be an MCP client. It shouldn't be.**

**The provider-side connector option makes the licensing picture worse, not better** —
see §5.1. Briefly: routing through Anthropic's connector means *Anthropic's* servers dial
your MCP server, which therefore must be public.

**Cost at the 1M-MAU horizon (estimate).** At 1M MAU × ~8 sessions/month ≈ **8M
sessions/month**. Retrieval-per-session is one request, so an always-on knowledge service
must serve ~8M requests/month at p99 under a budget where it is *never* the reason a cue
is slow — i.e. multi-region and warm. A compiled-in lookup serves the same 8M sessions
for **$0 marginal and 0 ms**, because it is already inside the process that needed it.
There is no volume at which the service becomes cheaper. **(judgement)**

**Verdict: no.** Not "not yet" — **no**, on the current pipeline shape, independent of
what #31 finds in the corpus.

### 2.2 Surface (b) — dev / authoring tooling: **weak maybe, gated on #31**

This is the surface where MCP's actual value proposition — *N hosts × M servers* —
partially materialises, because the host here is **Claude Code**, which Flowlog does not
own and cannot link a library into. That is a real process boundary, and it is the only
one on the map.

The work that would consume it is [#31] (assess the corpus), [#34] (mine records), and
[#37] (spot-check provenance in ~10 s per record, per map decision 9). A local **stdio**
MCP server over a gitignored `corpus/` directory would expose something like
`search_transcripts(query)` → passages with video ID + timestamp, and
`get_passage(video, t0, t1)` → verbatim text.

**What is genuinely attractive about it:**

- **stdio, not HTTP** — no hosting, no auth, no public endpoint, no uptime. The spec's own
  guidance for local servers is *"Use the `stdio` transport to limit access to just the
  MCP client"*
  ([Security best practices](https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices)).
- **It respects map decision 10 by construction.** Verbatim text never leaves the dev
  machine or enters git; only the agent's mined *derived* records do. The tool boundary
  makes that a structural property rather than a discipline.
- **None of the hot-path costs apply.** No user latency, no production nondeterminism, no
  ops.

**What it has to beat first, and probably doesn't:** Claude Code already has `Read`,
`Grep`, `Glob`, and `Bash`. A gitignored `corpus/` plus `rg` gives an agent most of this
for **zero build**. The genuine gap is **semantic** search — a practitioner's transcript
says "they flattened me out and I couldn't get my hips back" where Danaher says
"hip escape"; lexical grep misses that — and **structured provenance return**. But that
gap is closed by a ~100-line script with an embedding index, which an agent invokes via
`Bash` today. MCP's marginal add over `python3 scripts/corpus_search.py "<query>"` is a
declared schema and discovery. **(judgement)** That is a modest, real, and *cheap*
benefit; it is not a reason to build before you know what you are indexing.

**This surface is entirely gated on [#31].** If the transcripts come back mangled — the
exact failure Flowlog's own vocabulary priming exists to prevent, and the reason
`scripts/transcribe.py` exists untracked in this working tree — then a semantic index
over garbage terminology is worse than useless, and the first move is re-transcription,
not tooling. **Do not build this before #31 reports.**

### 2.3 Surface (c) — the evaluation harness: **no, and MCP is anti-correlated with what it needs**

[#35]'s judge is a **batch, offline, reproducible** process whose primary output is a
*delta against the frozen baseline* [#32]. Its stated constraints from [#33] are per-claim
entailment against a retrieved passage, plus a sufficiency gate that runs *before* the
judge.

Every property MCP is designed to provide is a liability here:

| MCP property | Effect on the judge |
|---|---|
| Runtime tool discovery (`tools/list`, `notifications/tools/list_changed`) | The judge's available evidence could differ between runs. Verdicts stop being comparable. |
| Network service with independent deploy cadence | Retrieval behaviour drifts out of band with the prompt changes the judge is measuring. |
| Model-chosen queries | Introduces a second stochastic component between the cue and the verdict, on top of the judge model. |
| Server chooses what to return | The sufficiency gate — required by #33 to run *before* judging — needs the *scores*, not just the best hit. |

What the harness wants instead is a **pinned, versioned, content-addressed retrieval
artifact**: the same 60-record file the hot path uses, checked out at a known SHA, so a
verdict is a pure function of (cue, baseline SHA, records SHA, judge model, judge prompt).
**(judgement)** That is a library, deliberately. Nothing about MCP helps and several
things hurt.

**Verdict: no.**

---

## 3. The agentic-cue-generation variant

The brief correctly identifies this as the strongest possible case, so it deserves a
straight answer rather than a dismissal.

### 3.1 The variant, stated fairly

Not "same pipeline, retrieval over MCP" — instead, replace `generateCoaching()` with a
tool-use loop: the model receives the extraction, decides what to look up (by position,
by mistake description, by opponent action), reads passages, decides whether to look
again, then writes the cue. That is genuinely different from static injection: the
retrieval key is chosen *after* the model has read the structured facts, which could
rescue the case [#41] flags where `targetPosition` is garbled but `keyMistake` is
informative.

### 3.2 What it buys

**One thing, and it is real: recovery from a bad retrieval key.** Extraction produces
free-text `targetPosition`; a static lookup joins on it and misses when extraction is
wrong. A model that can re-query on `keyMistake` instead is more robust to that specific
fault. Given [#30] decision 5's open question — *is the real fault in extraction rather
than coaching?* — this is not nothing.

**But the same benefit is available without agency.** Retrieve on *both* keys and merge;
or embed `keyMistake` and take the nearest neighbour over ~60 records. Sixty records is a
brute-force scan. **(judgement)** "Try a second key" does not require a planning loop; it
requires two lines.

### 3.3 What it costs

**The output is 25 words.** CLAUDE.md rule 6 hard-caps the cue, enforced in both
`CoachingService.ts` and the prompt. Agentic retrieval earns its keep when a large search
space must be explored to synthesize a long, multi-claim answer. Here the space is one
position out of an escapes-only corpus of tens of records, and the output is one
mechanical instruction. **(judgement)** The exploration budget has nowhere to go; you are
paying planning-loop latency and variance for a lookup whose answer set is small enough
to read in full.

**It makes the map's central instrument unusable.** [#30] decision 2 — *"Nothing on this
map gets decided by argument; it gets decided against a frozen baseline of real
sessions"* — and [#35]'s delta-against-baseline both assume a reproducible generator.
A tool-use loop makes the same input produce different query sequences on different runs.
Attributing a measured change to the repair rather than to loop variance then requires
running each session N times and comparing distributions, which multiplies the
measurement cost of every experiment the map has left. **(judgement)** This is the most
expensive hidden cost of the variant and it is not a protocol cost.

**It converts clean misses into confident near-misses** — finding 3, and the reason this
variant is not merely expensive but *directionally risky* on an escapes-only corpus.

**It makes the quality gate circular in a new way.** [#41] already warns that a cue tuned
to satisfy a checker cannot be validated by that checker. An agentic generator that
retrieves-then-writes, followed by a grounded gate that retrieves-then-checks, shares
retrieval as well as machinery — so the gate's evidence is correlated with the
generator's by construction.

### 3.4 The verdict on the variant, and where MCP sits in it

**Agentic cue generation is not obviously wrong — it is unmeasurable-before-#35 and
premature before #36.** It belongs on the map as a candidate repair *after* the manual
diagnosis says the fault is retrieval-key selection, not before.

**And critically: even if it is built, it needs tool use, not MCP.** The handler is
`(args) => BJJ_ESCAPE_NOTES[...]`, running in-process. MCP would add a network hop per
iteration to an agentic loop whose cost is already dominated by per-iteration model round
trips — strictly worse, no compensating benefit.

---

## 4. Costs and risks, priced

### 4.1 Latency (hot path)

| Path | Added hot-path latency |
|---|---|
| Compiled-in key lookup | **~0 ms** |
| One in-process tool-use round trip (static file) | +1 model call ≈ **1–3 s** |
| One remote MCP `tools/call` (warm, same region) | **+30–80 ms** |
| …with cold start on a scale-to-zero host | **+0.3–2 s** |
| …plus `tools/list` discovery if not cached | +1 more round trip |
| Agentic loop, 3 iterations, MCP-backed | **+3–9 s** (models) + 3 hops |

All **(estimate)** — no primary source measures MCP hop latency, and it is entirely a
function of hosting choices. The relative ordering is what matters and it is not close.

Note one mitigating fact if a remote server is ever built: 2026-07-28 added **cacheable
list results with TTL hints** ([release post](https://blog.modelcontextprotocol.io/posts/2026-07-28/)),
so discovery need not be paid per request.

### 4.2 Nondeterminism

Three independent sources, each of which degrades [#35]:

1. **Model-chosen queries** (agentic variant only).
2. **Server-side content drift** — the records the service returns are versioned by the
   service's deploy, not by the pipeline's git SHA. A compiled-in file is versioned by
   `pipeline_version` and the same commit that changed the prompt.
3. **Runtime tool-list changes** — the spec provides `notifications/tools/list_changed`
   delivered over a `subscriptions/listen` stream
   ([Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)).
   A conforming client's capability set can change mid-flight. That is a feature for
   general-purpose hosts and a hazard for a measured pipeline.

**(judgement)** The map's back half is a measurement programme. Its instrument's
precision is a first-class requirement, and every one of these erodes it.

### 4.3 Wrong evidence — the sharpest objection, quantified where possible

Established by [#33]: **10.2% → 66.1%** hallucination when context is insufficient rather
than absent ([Google Research, ICLR 2025](https://research.google/blog/deeper-insights-into-retrieval-augmented-generation-the-role-of-sufficient-context/)).
[#41] states the generation-side analogue independently.

What I **cannot** quantify: Flowlog's own out-of-corpus rate. It is the single most
decision-relevant unknown in this document, and it is knowable cheaply — the frozen
baseline [#32] plus a hand-classification of each session's `target_position` against the
escapes list would give it in an afternoon. **(unverified, and it should not stay that
way — see ticket recommendation 1.)**

**(judgement)** The structural point stands regardless of the number: a `Record` lookup's
miss is `undefined` — typed, testable, and trivially wired to "inject nothing." A search
tool's miss is a ranked list with a top entry, and suppressing it requires a score
threshold tuned against data nobody has yet.

### 4.4 Prompt injection / tool poisoning

Not the primary risk if Flowlog owns both ends, but worth stating precisely because the
map's corpus is third-party text:

- The spec instructs treating tool descriptions and annotations as **untrusted** absent a
  trusted server ([Specification overview](https://modelcontextprotocol.io/specification/latest)).
- MCPTox: **72.8%** peak attack success, **<3%** best refusal rate, across 45 real servers
  and 20 agents ([arXiv:2508.14925](https://arxiv.org/abs/2508.14925), 19 Aug 2025).
- The spec's security page additionally enumerates confused-deputy, token-passthrough
  (*"MCP servers **MUST NOT** accept any tokens that were not explicitly issued for the
  MCP server"*), SSRF against OAuth discovery URLs, and **state-handle hijacking** — new
  in this revision precisely *because* sessions were removed: *"MCP servers **MUST NOT**
  treat possession of a state handle as authentication"*
  ([Security best practices](https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices)).

**(judgement)** The transferable risk for Flowlog is not a malicious server; it is that
**passages of third-party instructional prose become model-visible content**. That is
already true of any grounding repair and is not MCP-specific — but a *search* tool
returning arbitrary retrieved passages widens what can reach the prompt versus a curated,
reviewed notes file where every string was human-approved at authoring time. That is an
argument for curation, which is the static option.

### 4.5 Hosting, auth, ops

An always-on service needs: a deploy target, a secret Flowlog rotates, uptime monitoring,
an on-call story for "cues are slow because the knowledge service is down," and a
public-internet posture (§5.1). Against CLAUDE.md's stated culture — *"Treat every cloud
build as costly"*, *"NEVER fire a cloud build just to 'see if it works'"* — proposing a
standing service to serve a 25 KB file is out of keeping. **(judgement)**

Fairness: statelessness makes this materially cheaper than the 2025 picture (§1.3). The
objection is that the cost is nonzero and the benefit is zero, not that the cost is large.

---

## 5. Licensing — a network service is a different act (feeds #37)

[#37] asks precisely this: *"runtime retrieval that puts instructional passages into a
production prompt (repair 5) sends third-party text to a model provider, which is a
different act from shipping a distilled file."* Three verified points sharpen it.

### 5.1 The connector requires a public endpoint, and Anthropic dials it

> *"The server must be publicly exposed through HTTP (supports both Streamable HTTP and
> SSE transports). Local STDIO servers cannot be connected directly."*
> — [Anthropic MCP connector docs](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector)

Using the connector means **Anthropic's infrastructure makes the outbound call to
Flowlog's knowledge service**, which must therefore be reachable from the public internet
behind a bearer token Flowlog manages. **(judgement)** Under map decision 8's sourcing
ladder step 1 (dev-owned instructionals), standing up an internet-addressable service
that serves Danaher-derived content is the single most exposed form the repair could take
— strictly worse than a file inside a bundle, on a dimension [#37] explicitly cares about.

If a hot-path MCP server were ever built, the *self-hosted client* variant (edge function
speaks JSON-RPC directly to a service inside Supabase's network) is meaningfully better
here than the connector, because the endpoint need not be public. **(judgement)** But that
variant discards the only thing the connector adds, leaving MCP as pure envelope.

### 5.2 The connector is not ZDR-eligible

> *"The MCP connector is not covered by ZDR arrangements. Data exchanged with MCP servers,
> including tool definitions and execution results, is retained according to Anthropic's
> standard data retention policy."* — [ibid.](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector)

Stating this precisely, because it is easy to overstate: prompt content is sent to the
provider either way, so this is **not** "MCP leaks and prompts don't." What it *is*: a
feature-level disclaimer that closes off zero-data-retention as an option for any pipeline
using the connector. That matters for the B2B coach dashboard on the "not built yet" list
and for anything enterprise-shaped later. **(judgement)** Adopting a beta feature that is
categorically ZDR-ineligible, in order to fetch a file you could compile in, is a poor
trade.

### 5.3 Tool results become durable third-party-derived content in two places

Under the connector, retrieved passages appear as `mcp_tool_result` content blocks in the
conversation and are retained per the above. A compiled-in note reaches the provider only
as the ~40 words actually injected into one prompt. **(judgement)** Both cross the same
boundary; the volumes and retention posture differ, and a *search* tool's volume is
unbounded by design where a curated note's is bounded by review.

**Net for #37:** MCP does not change what "distilled" means, but it changes **where
derived content lives** (a network service, not a file), **who can reach it** (the public
internet, under the connector), and **what retention applies**. Recommend #37 record the
three points above as constraints on repair 5.

---

## 6. Where MCP *could* genuinely win, honestly assessed

| Candidate | Assessment |
|---|---|
| **One knowledge service, several clients** | The textbook MCP case. Flowlog has **one** production consumer (the edge function, which can link the file) and possibly one dev consumer it cannot link (Claude Code). That is not N×M; it is 1 + 1. Revisit if a coach dashboard on separate infrastructure ships. |
| **Dev-time corpus tooling (stdio, local)** | The best case on this map (§2.2). Cheapest, lowest-risk, no hot-path cost, and structurally enforces map decision 10. **Still must beat `rg` + a `Bash`-invoked search script, and is gated on #31.** |
| **Claude Code during content work (#34 mining, #37 provenance)** | Same as above — this *is* the dev-tooling case, and it is the one with a named consumer. |
| **The eval harness (#35)** | Actively harmful (§2.3). |
| **A standalone BJJ-knowledge MCP as a product** | Interesting, and completely gated: serving Danaher-derived knowledge as a public service is the most exposed possible act under sourcing-ladder step 1. Only conceivable at ladder step 2 (free public material) or 3 (licensed). Out of scope for #30, which is about cue quality. |

**One thing MCP is unambiguously good for, unrelated to the corpus (judgement):** if
Flowlog ever wants agents to operate *Flowlog itself* — query sessions, inspect trends,
re-run the pipeline on a baseline — an MCP server over the Supabase data model is the
right shape, because the consumers (Claude Code, future dashboards, ops scripts) really
are many and unrelated. That is a different product surface from grounding cue text and
should not be smuggled into #30's justification.

---

## 7. Recommendation

**Verdict: don't build an MCP server for map #30.**

- **Hot path — no.** [#41] should specify **position-keyed notes as a compiled-in
  `Record<positionKey, note>`** imported from `src/sports/bjj/` into
  `supabase/functions/_shared/sports.ts`, exactly as vocabulary and prompts already are.
  A miss returns `null` and the pipeline degrades to today's behaviour, which is the
  out-of-corpus requirement [#41] states. Zero latency, zero new service, versioned with
  the pipeline, and directly usable by [#35] as a pinned artifact.
- **Agentic cue generation — not now, and not via MCP if ever.** It needs tool use, not a
  protocol; it costs the reproducibility [#35] depends on; and on an escapes-only corpus
  it converts clean misses into confident near-misses. Revisit only if [#36] finds the
  fault is retrieval-key selection.
- **Eval harness — no.** It needs a pinned library, and MCP's core features are
  anti-correlated with that.
- **Dev tooling — hold, then a cheap bake-off.** After [#31] reports, and only if the
  transcripts are usable, compare `rg` vs. a `Bash`-invoked semantic-search script vs. a
  local **stdio** MCP server on one concrete task: mining 10 records with provenance.
  Timebox it. If `rg` mines 10 good records, stop.
- **Feed [#37] the three licensing constraints in §5** — public endpoint, ZDR
  ineligibility, retained tool results — as bounds on repair 5.

**What this research does not claim.** It does not claim MCP is a bad protocol; the
stateless 2026-07-28 revision and Linux Foundation governance make it a reasonable
long-term bet for anyone whose integration is genuinely N×M. It claims Flowlog's is not,
on any of the three surfaces examined, today. **This is a hammer looking for a nail: a key
lookup against a JSON file does the same job with no network hop.**

---

## 8. Decision gates

| # | Gate | If it opens |
|---|---|---|
| 1 | **[#31] reports the corpus is usable** (not mangled, escapes coverage real) | Dev-tooling bake-off (gate 2) becomes worth running. If it reports mangled → re-transcribe first; everything here waits. |
| 2 | **`rg` + a `Bash` search script demonstrably fails the mining task** in a timeboxed 10-record trial | Build a **local stdio** MCP server for corpus search. Never remote, never in production. |
| 3 | **[#36] finds the fault is retrieval-key selection** (not extraction, not prompt depth) | Reconsider agentic cue generation — as *in-process tool use over the compiled-in records*, with an explicit variance budget for [#35]. Still not MCP. |
| 4 | **A second production consumer appears on separate infrastructure** (coach dashboard, third-party integration) | Re-open the "one knowledge service" question. This is the only condition that makes remote MCP the right shape for the corpus. |
| 5 | **Sourcing reaches ladder step 2 or 3** (free public material, or licensed) | The standalone knowledge-service product question becomes askable. Out of scope for #30. |
| 6 | **Measured out-of-corpus rate exceeds ~50%** of baseline sessions | Strengthens the case for static-with-clean-miss over any search-shaped retrieval, and makes the sufficiency gate the priority over the retrieval mechanism. |

---

## 9. Recommended tickets for map #30

Recommendations only — **no issues were created or modified.**

1. **Measure the out-of-corpus rate on the frozen baseline.** *(task; blocked by [#32],
   [#31]; ~an afternoon)* Hand-classify each baseline session's `target_position` /
   `positions_visited` against the escapes list from #31. This is the single most
   decision-relevant unknown left by this research (§4.3): it sizes the wrong-evidence
   risk, sizes the sufficiency gate's workload for [#35], and tells [#41] how often the
   grounding repair does anything at all. Cheap, and it unblocks judgement calls in three
   other tickets.

2. **Corpus query tooling for mining: `rg` vs. script vs. local stdio MCP.** *(task;
   blocked by [#31]; timeboxed)* The gate-2 bake-off. Mine 10 records with provenance
   three ways, compare records-per-hour and provenance quality. Expected outcome: `rg`
   plus a small semantic-search script wins and no MCP server is built — but the semantic
   gap (practitioner slang vs. Danaher's terminology) is real enough to be worth ten
   minutes of measurement rather than an assumption.

3. **Determinism contract for the frozen baseline.** *(grilling; relates to [#32], [#35])*
   Name exactly what must be pinned for a [#35] verdict to be attributable to the repair:
   model ID (`claude-sonnet-4-6` today, and it will move), prompt hash, records-artifact
   hash, `pipeline_version`, retry-count. §4.2 shows three ways retrieval can silently
   break this. Worth deciding before, not after, the first delta is measured.

**Two additions to existing tickets** (recommended, not applied):

- **[#37]** — record §5's three constraints on repair 5: the connector requires a
  **publicly exposed** endpoint dialled by Anthropic; the connector is **not ZDR-eligible**
  and retains tool definitions and results under standard retention; and a *search*-shaped
  retrieval puts an unbounded volume of third-party-derived passages into prompts where a
  curated note puts a reviewed ~40 words.
- **[#41]** — record as an explicit constraint that **retrieval is a compiled-in function,
  not a service**, and that the miss path is a typed `null` from a key lookup rather than
  a suppressed top-ranked search hit (§2.0, §4.3).

---

## Sources

| Source | Date | Used for |
|---|---|---|
| [MCP Specification, revision 2026-07-28](https://modelcontextprotocol.io/specification/latest) | 28 Jul 2026 | What MCP is for; hosts/clients/servers; untrusted tool descriptions |
| [MCP Transports overview](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) | 28 Jul 2026 | Only two transports: stdio, Streamable HTTP |
| [MCP Streamable HTTP transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) | 28 Jul 2026 | One POST per message; removed sessions/GET stream; header mirroring; HTTP+SSE deprecation |
| [MCP Security best practices](https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices) | 28 Jul 2026 | Confused deputy, token passthrough, SSRF, state-handle hijacking, stdio guidance |
| [The 2026-07-28 Specification (blog)](https://blog.modelcontextprotocol.io/posts/2026-07-28/) | 28 Jul 2026 | Stateless core; session removal; SSE 12-month offramp; cacheable list results |
| [MCP joins the Agentic AI Foundation](https://blog.modelcontextprotocol.io/posts/2025-12-09-mcp-joins-agentic-ai-foundation/) · [LF press release](https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation) | 9 Dec 2025 | Governance |
| [Anthropic MCP connector docs](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector) | current at 2026-08-21 | Beta status; `mcp-client-2025-11-20`; tools-only; public HTTPS required; no stdio; not ZDR-eligible; platform availability |
| [Anthropic — Code execution with MCP](https://www.anthropic.com/engineering/code-execution-with-mcp) | 4 Nov 2025 | Tool-definition token cost at scale (150,000 → 2,000 tokens, 98.7%) |
| [Anthropic — Advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) | 24 Nov 2025 | Tool search: 85% token reduction; less beneficial under 10 tools |
| [MCPTox, arXiv:2508.14925](https://arxiv.org/abs/2508.14925) | 19 Aug 2025 | 45 servers / 353 tools / 20 agents; 72.8% peak ASR; <3% best refusal rate |
| [Google Research — Sufficient Context](https://research.google/blog/deeper-insights-into-retrieval-augmented-generation-the-role-of-sufficient-context/) · [arXiv:2411.06037](https://arxiv.org/abs/2411.06037) | ICLR 2025 | 10.2% → 66.1% hallucination on insufficient context (via [#33]) |
| [Supabase — Edge Function limits](https://supabase.com/docs/guides/functions/limits) | current at 2026-08-21 | 256 MB; 150 s free / 400 s paid wall clock; 2 s CPU excluding async I/O |
| [Gemini API — function calling / Interactions API](https://ai.google.dev/gemini-api/docs/function-calling) | current at 2026-08-21 | Gemini remote-MCP support is on the **Interactions API**, Streamable HTTP only, no SSE — a different endpoint from the `generateContent` call `_shared/ai.ts` uses |

**Explicitly unverified:**

- Whether the Anthropic MCP connector speaks the **2026-07-28** stateless revision. Its
  docs still reference `.../sse` example URLs and the 2025-11-25 authorization spec, and
  say it *"supports both Streamable HTTP and SSE transports"* — i.e. it appears to target
  an earlier revision. Check before relying on it against a 2026-07-28-only server.
- Whether `@modelcontextprotocol/sdk` runs under Supabase's Deno runtime. Untested; moot
  given the edge function's zero-remote-imports constraint.
- Real-world MCP hop latency. No primary measurement found; all latency figures in §4.1
  are my estimates and depend entirely on hosting.
- Flowlog's own out-of-corpus session rate (§4.3) — the most decision-relevant unknown,
  and the subject of recommended ticket 1.
- Whether Gemini's `generateContent` (the endpoint `_shared/ai.ts` actually calls) accepts
  MCP server declarations at all, or whether MCP is Interactions-API-only. Only the
  Interactions API path was confirmed.
