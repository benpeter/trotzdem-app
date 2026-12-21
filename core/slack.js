// Tasks from Slack messages. The Mac app reads a message, or the thread open beside the channel,
// from Slack's accessibility labels ("Author: text 10:02. 4 reactions."), the window title or the
// list label it sits in, and the message's link; this makes them a task: a title a small model writes
// (titlePrompt, cleanTitle) or else the message's first words, where it was, and the link.
import { escapeLabel, slackLink } from './links.js';

// "Oskar Lind (direct message, away)" and "Oskar Lind (DM) - Acme - Slack" name the people,
// "new-kitchen (private channel)" and "Thread in #shop-dev (channel)" the channel; the window title
// goes on with the workspace and more. Views such as Threads or Activity are no conversation.
export function conversationName(label) {
  const s = (label ?? '').trim().replace(/^Thread (in|with) /, '');
  const [, name, kind] = s.match(/^(.+?) \(([^()]+)\)(?= - |$)/) ?? [];
  if (!name) return s.split(' - ')[0].startsWith('#') ? s.split(' - ')[0] : null;
  return /channel/i.test(kind) ? `#${name.replace(/^#/, '')}` : name;
}

// The labels without their time and counts, each cut to 500 characters; of a long thread the first
// message and as many of the newest as fit in 1500.
const LABEL_END_RE = /\s+\d{1,2}:\d{2}(?:\s?[AP]M)?\.(?:\s+\d+ [a-z]+(?:,\s*\d+ [a-z]+)*\.)?$/i;
const MESSAGE_MAX = 500;
const THREAD_MAX = 1500;

export function slackMessages(labels = []) {
  const all = (labels ?? []).map((l) => l.replace(/\s+/g, ' ').trim().replace(LABEL_END_RE, ''))
    .filter(Boolean)
    .map((m) => (m.length > MESSAGE_MAX ? `${m.slice(0, MESSAGE_MAX).trimEnd()}…` : m));
  if (!all.length) return [];
  const [first, ...rest] = all;
  const newest = [];
  let size = first.length;
  for (const m of rest.reverse()) {
    if (size + m.length > THREAD_MAX) break;
    newest.unshift(m);
    size += m.length;
  }
  return [first, ...newest];
}

// The language of the messages, from their most common words. A small model keeps to a language it
// is told, not to the one it reads.
const COMMON = {
  English: ['the', 'and', 'you', 'is', 'are', 'to', 'of', 'for', 'can', 'could', 'would', 'this', 'that', 'with', 'it', 'we', 'please', 'have', 'will', 'what'],
  German: ['und', 'ich', 'du', 'nicht', 'kannst', 'kann', 'bitte', 'schon', 'mal', 'für', 'mit', 'der', 'die', 'das', 'ist', 'wir', 'ihr', 'hast', 'auf', 'ein', 'eine', 'noch', 'auch', 'mir', 'bis', 'danke'],
  French: ['le', 'la', 'les', 'et', 'est', 'vous', 'tu', 'pour', 'avec', 'une', 'des', 'pas', 'que', 'je', 'peux', 'avant', 'merci', 'de'],
  Spanish: ['el', 'la', 'los', 'las', 'y', 'es', 'para', 'con', 'una', 'que', 'por', 'puedes', 'favor', 'gracias', 'de'],
};

export function messageLanguage(text) {
  const words = new Set(text.toLowerCase().match(/\p{L}+/gu) ?? []);
  let best = 'English';
  let most = 0;
  for (const [language, common] of Object.entries(COMMON)) {
    const hits = common.filter((w) => words.has(w)).length;
    if (hits > most) [best, most] = [language, hits];
  }
  return best;
}

// Three worked examples in the language of the messages (English ones for the others).
const EXAMPLES = {
  English: [
    ['In #release:\nAnna Berg: @{user} can you update the changelog before the release on Monday?', 'Update the changelog before the release on Monday'],
    ['In Max Weber (DM):\nMax Weber: do you have the slides for Thursday yet? I need them for Petra\n{user}: not yet, later today', 'Send Max the slides for Thursday'],
    ['In #ops:\nLena Fox: heads up, the nightly backup failed again', 'Look into the failed nightly backup'],
  ],
  German: [
    ['In #release:\nAnna Berg: @{user} kannst du vor dem Release am Montag das Changelog aktualisieren?', 'Changelog vor dem Release am Montag aktualisieren'],
    ['In Max Weber (DM):\nMax Weber: Hast du die Folien für Donnerstag schon? Ich brauche sie für Petra\n{user}: noch nicht, mach ich heute', 'Max die Folien für Donnerstag schicken'],
    ['In #ops:\nLena Fox: Achtung, das nächtliche Backup ist wieder fehlgeschlagen', 'Fehlgeschlagenes nächtliches Backup prüfen'],
  ],
};

export function titlePrompt({ user, where, messages }) {
  const who = user || 'the user';
  const language = messageLanguage(messages.join('\n'));
  const system = `You write to-do titles for ${who} from Slack messages. Reply with only the title: what ${who} has to do, `
    + `starting with a verb, 4 to 10 words. Write the title in ${language}. Keep the names of people and things. `
    + 'No quotes, no final period, no channel name.';
  const examples = (EXAMPLES[language] ?? EXAMPLES.English).flatMap(([ask, title]) => [
    { role: 'user', content: ask.replaceAll('{user}', who) }, { role: 'assistant', content: title },
  ]);
  return [{ role: 'system', content: system }, ...examples, { role: 'user', content: `In ${where ?? 'Slack'}:\n${messages.join('\n')}` }];
}

// The reply's first line, without thinking, quotes, emphasis, a "Title:" and the final period.
const TITLE_MAX = 100;

export function cleanTitle(reply) {
  const text = (reply ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*/, '');
  let s = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  s = s.replace(/^(?:title|task|to-?do)\s*:\s*/i, '').replace(/^["'“”‘’`*_]+|["'“”‘’`*_]+$/g, '').replace(/\.$/, '').trim();
  if (!s.includes(' ')) s = s.replace(/_/g, ' ');
  if (s.length > TITLE_MAX) s = s.slice(0, s.lastIndexOf(' ', TITLE_MAX));
  return s || null;
}

// Without a model: the first message's first words, after its author and an @mention of the user.
const WORDS_MAX = 60;

export function wordsTitle(messages, user) {
  if (!messages.length) return 'Slack message';
  let s = messages[0].replace(/^[^:]{1,80}:\s*/, '');
  if (user && s.startsWith(`@${user}`)) s = s.slice(user.length + 1).trim();
  return s.length > WORDS_MAX ? `${s.slice(0, s.lastIndexOf(' ', WORDS_MAX))}…` : s;
}

// The title and where it was, linking to the message: [Review the PR (#web-dev)](https://…).
export const isSlackMessage = (url) => typeof url === 'string' && slackLink(url) === url && /\/p\d+/.test(url);

export function slackTaskText({ title, where, permalink }) {
  if (!isSlackMessage(permalink)) return null;
  return `[${escapeLabel(where ? `${title} (${where})` : title)}](${permalink})`;
}

// Slack's app opens a message only from its own links: slack://channel?team=…&id=…&message=<ts>, with
// &thread_ts=… for a reply in a thread. The team is the id of the workspace of the link's domain
// (sample-team.slack.com, acme.enterprise.slack.com); without one the link does not open in the app, since
// a link to a workspace the app has not opened leaves it where it was.
const PERMALINK_RE = /^https:\/\/([a-z0-9-]+)(?:\.[a-z0-9-]+)?\.slack\.com\/archives\/([A-Z0-9]+)(?:\/p(\d+)(\d{6})(?:\?(.*))?)?$/;

const permalink = (url) => typeof url === 'string' && slackLink(url) === url && url.match(PERMALINK_RE);

export const slackDomain = (url) => permalink(url)?.[1] ?? null;

export function slackAppLink(url, workspaces = []) {
  const [, domain, id, seconds, micros, query] = permalink(url) || [];
  const team = domain && workspaces?.find((w) => w.domain === domain);
  if (!team) return null;
  const args = new URLSearchParams({ team: team.id, id });
  if (seconds) args.set('message', `${seconds}.${micros}`);
  const thread = new URLSearchParams(query ?? '').get('thread_ts');
  if (thread) args.set('thread_ts', thread);
  return `slack://channel?${args}`;
}
