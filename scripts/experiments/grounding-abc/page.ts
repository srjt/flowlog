/**
 * The blind judging page: one self-contained HTML file, opened from disk.
 * It holds transcripts and unlabelled cues only. The key is never in it, so
 * viewing the source gives nothing away.
 */

export interface PageItem {
  id: string;
  transcript: string;
  /** Letter to cue, in the order shown. */
  cues: Record<string, string>;
}

/** JSON that can't close the script tag it sits in. */
const embed = (value: unknown): string =>
  JSON.stringify(value).replace(/</g, '\\u003c');

export function renderPage(runId: string, items: PageItem[]): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blind cue test</title>
<style>
  :root { color-scheme: light dark; --line: #8886; --on: #1c6e5a; }
  body { font: 17px/1.5 system-ui, sans-serif; max-width: 46rem; margin: 0 auto; padding: 1rem 1rem 6rem; }
  header { position: sticky; top: 0; background: Canvas; padding: .75rem 0; border-bottom: 1px solid var(--line); display: flex; gap: .75rem; align-items: center; flex-wrap: wrap; }
  header strong { flex: 1; }
  blockquote { margin: 1rem 0; padding: .75rem 1rem; border-left: 3px solid var(--line); white-space: pre-wrap; }
  fieldset { border: 1px solid var(--line); border-radius: 8px; margin: 1rem 0; padding: .75rem 1rem 1rem; }
  legend { font-weight: 600; padding: 0 .4rem; }
  .cue { font-size: 1.15rem; margin: .25rem 0 .75rem; }
  .row { display: flex; gap: .5rem; flex-wrap: wrap; }
  button { font: inherit; min-height: 44px; padding: .4rem .9rem; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
  button[aria-pressed=true] { background: var(--on); border-color: var(--on); color: #fff; }
  button:focus-visible { outline: 3px solid #4a90d9; outline-offset: 2px; }
</style>
</head>
<body>
<header>
  <strong id="progress" aria-live="polite"></strong>
  <button id="prev">Back</button><button id="next">Next</button><button id="save">Save answers</button>
</header>
<main id="main"></main>
<script>
const RUN = ${embed(runId)};
const ITEMS = ${embed(items)};
const VERDICTS = [['sound','Sound'],['shallow','Right but shallow'],['wrong','Wrong'],['cant_tell',"Can't tell"]];
const STORE = 'flowlog-abc-' + RUN;
let answers = {};
try { answers = JSON.parse(localStorage.getItem(STORE)) || {}; } catch {}
const LETTERS = Object.keys(ITEMS[0].cues);
const done = (id) => { const a = answers[id]; return !!(a && a.best && LETTERS.every((l) => a.verdicts[l])); };
let at = Math.max(0, ITEMS.findIndex((i) => !done(i.id)));
const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
function choice(label, on, pick) {
  const b = el('button', { textContent: label, onclick: () => { pick(); keep(); draw(); } });
  b.setAttribute('aria-pressed', String(on));
  return b;
}
function keep() { try { localStorage.setItem(STORE, JSON.stringify(answers)); } catch {} }
function draw() {
  const item = ITEMS[at];
  const a = (answers[item.id] ??= { verdicts: {} });
  const cues = LETTERS.map((l) => el('fieldset', {},
    el('legend', { textContent: 'Cue ' + l }),
    el('p', { className: 'cue', textContent: item.cues[l] }),
    el('div', { className: 'row' }, ...VERDICTS.map(([v, label]) =>
      choice(label, a.verdicts[l] === v, () => { a.verdicts[l] = v; })))));
  document.getElementById('main').replaceChildren(
    el('h1', { textContent: 'Session ' + (at + 1) }),
    el('p', { textContent: 'What you said:' }),
    el('blockquote', { textContent: item.transcript }),
    ...cues,
    el('fieldset', {}, el('legend', { textContent: 'Which would you want to be told?' }),
      el('div', { className: 'row' }, ...[...LETTERS, 'none'].map((l) =>
        choice(l === 'none' ? 'No clear best' : 'Cue ' + l, a.best === l, () => { a.best = l; })))));
  const n = ITEMS.filter((i) => done(i.id)).length;
  document.getElementById('progress').textContent = 'Session ' + (at + 1) + ' of ' + ITEMS.length + ' · ' + n + ' judged';
  document.getElementById('prev').disabled = at === 0;
  document.getElementById('next').disabled = at === ITEMS.length - 1;
}
const go = (d) => { at = Math.min(ITEMS.length - 1, Math.max(0, at + d)); draw(); scrollTo(0, 0); };
document.getElementById('prev').onclick = () => go(-1);
document.getElementById('next').onclick = () => go(1);
document.getElementById('save').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ runId: RUN, answers }, null, 2)], { type: 'application/json' }));
  el('a', { href: url, download: 'flowlog-verdicts-' + RUN + '.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
draw();
</script>
</body>
</html>
`;
}
