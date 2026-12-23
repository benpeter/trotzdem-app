// The links of a task in the order they are on screen, for → and ← and for drawing them (web/app.js). What looks like one
// link is one: the state of a pull request with the reference behind it.
import { slackLink } from '../core/links.js';
import { githubPage } from '../core/mentions.js';

const LENGTH = 24;
const shorten = (s, end = '') => (s.length + end.length > LENGTH ? `${s.slice(0, LENGTH - end.length - 1)}…${end}` : s + end);
const keyOf = (url) => {
  const p = githubPage(url);
  return p && `${p.owner}/${p.name}#${p.number}`.toLowerCase();
};

// gh: whether mentions of GitHub are links; slack: false in the edition that knows nothing of Slack.
// [{ key, kind: 'gh', 'web', 'mail' or 'slack', url: what opens, name: short, words: for VoiceOver, from, to: in the text,
//    ref: whose state is in front of it, icon: 'mail' or 'slack' for the one behind the text }]
export function linkStops(t, { gh = true, slack = true } = {}) {
  const icon = t.mail ? 'mail' : t.slack ? 'slack' : null;
  const isIcon = (url) => (icon === 'mail' ? url === t.mail : icon === 'slack' && slackLink(url) === t.slack);
  const pages = t.web.filter((w) => !isIcon(w.url));
  // A title that is one link and names another is in pieces there, and whole here.
  const mentions = (gh ? t.links : []).filter((l) => !pages.some((w) => w.url === l.url && w.at <= l.at && l.end <= w.end));
  const spans = [...pages, ...mentions].map((l) => ({ from: l.at, to: l.end, url: l.url }));
  const refs = [...t.refs];
  const inText = spans.map((s) => {
    const key = keyOf(s.url);
    const i = refs.findIndex((r) => r.at === s.from && r.key === key);
    const ref = i < 0 ? null : refs.splice(i, 1)[0];
    return { ...s, id: s.url, url: ref?.news?.url ?? s.url, ref };
  });
  const alone = refs.map((r) => ({ from: r.at, to: r.at, id: r.url, url: r.news?.url ?? r.url, ref: r }));
  const list = [...alone, ...inText].sort((a, b) => a.from - b.from || (a.from === a.to ? -1 : 0) - (b.from === b.to ? -1 : 0) || b.to - a.to);
  if (icon) list.push({ from: null, to: null, id: t[icon], url: t[icon], icon });

  const seen = new Map();
  return list.map(({ id, ...s }) => {
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return { ...s, ...named(s, t, slack), key: `${n} ${id}` };
  });
}

function named({ url, from, to, icon }, t, slack) {
  if (icon === 'mail' || /^message:/i.test(url)) return { kind: 'mail', name: 'mail', words: 'mail' };
  if (icon === 'slack' || slackLink(url)) return { kind: 'slack', name: slack ? 'Slack' : 'link', words: slack ? 'Slack' : '' };
  const p = githubPage(url);
  if (p) return { kind: 'gh', name: shorten(p.name, `#${p.number}`), words: `${p.owner}/${p.name}#${p.number}` };
  // The hint bar shows the name as it is, so it is never what a note says, only what an address can have.
  const host = URL.canParse(url) ? new URL(url).host.replace(/^www\./, '') : 'link';
  const text = t.text.slice(from, to);
  return { kind: 'web', name: shorten(host), words: /^https?:/i.test(text) ? host : `${text}, ${host}` };
}

// Where → (1) and ← (-1) go from one, or from the task itself (null): the key of another, or null for the task.
export function linkStep(stops, key, delta) {
  const i = stops.findIndex((s) => s.key === key);
  return stops[Math.min(i + delta, stops.length - 1)]?.key ?? null;
}

// What VoiceOver says of it.
export function linkWords(stops, key) {
  const i = stops.findIndex((s) => s.key === key);
  return i < 0 ? '' : [stops[i].words, `link ${i + 1} of ${stops.length}`].filter(Boolean).join(', ');
}
