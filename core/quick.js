// A new task typed in one go: the day at its end, @people, +projects, #tags and !1 to !5 (priority), as the keys d, @, +, # and
// ! would set them, and the signs of notes with their value: 📅 fri, 🛫 mon, 🔁 every week. A word that could be meant as text is only offered, or left alone.
import { addDays, dayLabel, resolveDate } from './dates.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const GERMAN_DAYS = { sonntag: 'so', montag: 'mo', dienstag: 'di', mittwoch: 'mi', donnerstag: 'do', freitag: 'fr', samstag: 'sa', sonnabend: 'sa' };
const SHORT = /^(mon|tues?|wed|thu(rs?)?|fri|sat|sun)$/;
// These belong to the day and go with it; after one of the others the day is part of the sentence.
const BEFORE = ['by', 'due', 'on', 'bis', 'am'];
const SENTENCE = new Set(('for from since of until till before after in the a an this that last to at about with and or not good black casual no '
  + 'bei an für von vom seit ab vor nach in im der die das den dem des ein eine einen dieser diesen letzten zu zum zur um über mit und oder nicht guten jeden').split(' '));
const COUNTED = new Set('version v chapter section part no nr step kapitel abschnitt punkt teil schritt ziffer paragraph §'.split(' '));
// The start of a day's word, and words that mean other things too: offered.
const START = /^(fr|tom(o(r(r(ow?)?)?)?)?|toda?|morge?)$/;
const PRIORITY = { 1: ['0', 'highest'], 2: ['1', 'high'], 3: ['2', 'medium'], 4: ['4', 'low'], 5: ['5', 'lowest'] };
const TIERS = { now: 'now', next: 'next', later: 'later', top3: 'top 3', wf: 'waiting', doing: 'working on it' };
const NAME = /^([@+])(\p{L}[\p{L}\p{N}_/-]*)([,.;:!?)]*)$/u;

// The signs a new task understands, in the order they are offered. words: what else they are found by.
export const SIGNS = [
  { sign: '📅', kind: 'due', meaning: 'due date', words: 'deadline' },
  { sign: '🛫', kind: 'start', meaning: 'start date, hidden until then', words: 'later snooze' },
  { sign: '@', kind: 'person', meaning: 'person', words: 'who' },
  { sign: '#', kind: 'tag', meaning: 'tag, area or now, next, later', words: '' },
  { sign: '+', kind: 'project', meaning: 'project', words: '' },
  { sign: '!', kind: 'priority', meaning: 'priority', words: 'important urgent' },
  { sign: '🔁', kind: 'repeat', meaning: 'repeat', words: 'every recurring' },
];
const WEEKDAY = '(?:mon|tues?|wednes|thurs|fri|satur|sun)day';
const RULE = `every (?:${WEEKDAY}|weekday|(?:\\d{1,3} )?(?:day|week|month|year)s?)\\b(?: on (?:the \\d{1,2}(?:st|nd|rd|th)|${WEEKDAY}(?:, ?${WEEKDAY})*)\\b)?(?: when done\\b)?`;
const RULE_RE = new RegExp(`^${RULE}`, 'i');
const RULES = ['every day', 'every week', 'every weekday', 'every month', 'every year', 'every 2 weeks', 'every week when done', 'every month on the 1st'];
const DATED_RE = /(^|\s)(📅|🛫|🔁)\s*/gu;

const cap = (s) => s.replace(/(^|-)\p{L}/gu, (x) => x.toUpperCase());

// The date a word at the end stands for: { date, sure }.
function dayOf(word, before, today) {
  const s = word.toLowerCase();
  const sure = !SENTENCE.has(before);
  if (DAYS.includes(s) || SHORT.test(s)) return { date: resolveDate(s.slice(0, 3), today), sure };
  if (GERMAN_DAYS[s]) return { date: resolveDate(GERMAN_DAYS[s], today), sure };
  if (/^(today|tomorrow|heute)$/.test(s)) return { date: resolveDate(s, today), sure };
  // Morgen with a capital is the morning.
  if (s === 'morgen') return { date: resolveDate(s, today), sure: sure && word === s };
  if (/^\d{1,2}[dw]$/.test(word)) return { date: resolveDate(word, today), sure };
  if (/^\d{4}-\d\d-\d\d$/.test(word)) return { date: resolveDate(word, today), sure: true };
  if (/^\d{1,2}\.\d{1,2}\.(\d{4})?$/.test(word)) return { date: resolveDate(word, today), sure: sure && !COUNTED.has(before) };
  if (/^\d{1,2}$/.test(word)) return { date: resolveDate(word, today), sure: false };
  if (START.test(word)) return { date: resolveDate(word.startsWith('tod') ? 'today' : word === 'fr' ? 'fri' : 'tomorrow', today), sure: false };
  return { date: null };
}

// The day after 📅 or 🛫, where a word can mean nothing else: { date, src }, or null.
function signedDay(text, today) {
  const src = text.match(/^next week(?!\S)/i)?.[0] ?? text.match(/^\S+/)?.[0];
  if (!src) return null;
  const s = src.toLowerCase();
  const date = resolveDate(GERMAN_DAYS[s] ?? (DAYS.includes(s) || SHORT.test(s) ? s.slice(0, 3) : s), today);
  return date && { date, src };
}

// The text in pieces: words, and signs with what follows them.
function piecesOf(text, today, plain) {
  const words = [];
  const add = (part, more) => words.push(...part.split(/\s+/).filter(Boolean).map((src) => ({ src, ...more })));
  let from = 0;
  for (const m of text.matchAll(DATED_RE)) {
    const start = m.index + m[1].length;
    if (start < from) continue;
    const rest = text.slice(m.index + m[0].length);
    const day = m[2] === '🔁' ? null : signedDay(rest, today);
    const value = m[2] === '🔁' ? rest.match(RULE_RE)?.[0] : day?.src;
    if (!value) continue;
    add(text.slice(from, start));
    from = m.index + m[0].length + value.length;
    const src = text.slice(start, from);
    const { kind } = SIGNS.find((x) => x.sign === m[2]);
    const label = kind === 'repeat' ? `repeats ${value}` : `${kind === 'due' ? 'due' : 'hidden until'} ${dayLabel(day.date)}`;
    if (plain.includes(src)) add(src, { fixed: true });
    else {
      // A task has one of each: the last.
      const before = words.find((w) => w.found?.kind === kind);
      if (before) Object.assign(before, { found: undefined, fixed: true });
      words.push({ src, found: { kind, value: day?.date ?? value, label } });
    }
  }
  add(text.slice(from));
  // One at the end that never got its value says nothing.
  const last = words.findLast((w) => !w.found && !/^[@+#!]./.test(w.src));
  if (last && /^(📅|🛫|🔁)$/u.test(last.src) && words.some((w) => w !== last && !w.found)) last.day = true;
  return words;
}

// text: as typed. people, projects, areas: names in use; tags: with their #. plain: what stays text, taken: what was offered and
// taken, fresh: new names to make; all as typed. day: false looks for no day. Returns { text: for the task line, found: [{ kind, value, src, label, create? }] in the
// order typed, offer: a day that could be meant, unknown: a person or project nobody has yet }.
export function quick(text, { today, day: withDay = true, people = [], projects = [], tags = [], areas = [], plain = [], taken = [], fresh = [] }) {
  const words = withDay ? piecesOf(text.trim(), today, plain) : text.trim().split(/\s+/).filter(Boolean).map((src) => ({ src }));
  let unknown = null;
  let project = null;
  for (const w of words.filter((x) => !x.found && !x.fixed && !x.day)) {
    if (/^![1-5]$/.test(w.src) && !plain.includes(w.src)) w.found = { kind: 'priority', value: PRIORITY[w.src[1]][0], label: `${PRIORITY[w.src[1]][1]} priority` };
    const [, sign, typed, rest] = w.src.match(NAME) ?? [];
    if (sign) {
      const src = sign + typed;
      const person = sign === '@';
      const name = (person ? people : projects).find((x) => x.toLowerCase() === typed.toLowerCase());
      const create = !name && fresh.includes(src);
      if (plain.includes(src)) continue;
      if (!name && !create) {
        unknown ??= { kind: person ? 'person' : 'project', src, value: typed.toLowerCase() };
        continue;
      }
      const value = name ?? typed.toLowerCase();
      w.inside = (person ? cap(value) : value) + rest;
      w.found = { kind: person ? 'person' : 'project', value, src, label: `${sign}${value}${create ? ' (new)' : ''}`, ...(create && { create }) };
      // A task has one project.
      if (!person) {
        if (project) delete project.found;
        project = w;
      }
    }
    // Tags are part of the text, where they are typed.
    const tag = w.src.match(/^#([^\s!@#$%^&*(),.?":{}|<>]*\p{L}[^\s!@#$%^&*(),.?":{}|<>]*)$/u)?.[1];
    if (tag) {
      const [area, p] = [tag.match(/^a\/(.+)/)?.[1], tag.match(/^p\/(.+)/)?.[1]];
      const used = area ? areas.includes(area) : p ? projects.includes(p) : tags.includes(w.src);
      const label = TIERS[tag] ?? (area ? `${area}${used ? '' : ' (new area)'}` : `${p ? `+${p}` : tag.startsWith('agenda/') ? `@${tag.slice(7)}` : w.src}${used ? '' : ' (new)'}`);
      w.found = { kind: 'tag', value: w.src, label };
      w.stays = true;
    }
  }

  // The day: the last of the other words, or the last two.
  const others = words.filter((w) => !w.found && !w.day);
  const said = (n) => others.at(-n)?.src.toLowerCase();
  let offer = null;
  let date = null;
  let day = [];
  if (withDay && others.length > 1 && !others.at(-1).fixed && !words.some((w) => w.found?.kind === 'due')) {
    if (`${said(2)} ${said(1)}` === 'next week' && others.length > 2) {
      day = others.slice(-2);
      date = { date: resolveDate('next week', today), sure: false };
    } else {
      day = others.slice(-1);
      date = dayOf(day[0].src, said(2) === 'zum' && said(3) === 'bis' ? 'bis' : said(2), today);
    }
  }
  if (date?.date) {
    const src = day.map((w) => w.src).join(' ');
    const label = `due ${dayLabel(date.date)}`;
    const before = others.at(-day.length - 1).src.toLowerCase();
    if (plain.includes(src)) date = null;
    else if (date.sure || taken.includes(src)) {
      const lead = others.length - day.length;
      const zum = ['zum', 'am'].includes(before) && said(day.length + 2) === 'bis' ? 2 : BEFORE.includes(before) ? 1 : 0;
      if (lead - zum > 0) {
        if (zum) day = [...others.slice(-day.length - zum, -day.length), ...day];
        // Taken in the middle of a sentence ("slides for today"), the words stay.
        const kept = !zum && SENTENCE.has(before);
        for (const w of day) Object.assign(w, { day: true, stays: kept });
        day.at(-1).found = { kind: 'due', value: date.date, src, label };
      }
    } else offer = { kind: 'due', value: date.date, src, label };
  }

  if (!words.some((w) => !w.found && !w.day)) return { text: text.trim(), found: [], offer: null, unknown };
  // A name at the end goes; inside the sentence it stays as a word, and where little sense would be left without it.
  const last = words.findLastIndex((w) => !w.found && !w.day);
  const out = words.map((w, i) => {
    if (w.stays || (!w.found && !w.day)) return w.src;
    if (!w.inside) return null;
    const needed = i === last + 1 && (SENTENCE.has(words[last].src.toLowerCase()) || (last === 0 && w.found.kind === 'person'));
    return i < last || needed ? w.inside : null;
  });
  const found = words.filter((w) => w.found).map((w) => ({ kind: w.found.kind, value: w.found.value, src: w.found.src ?? w.src, label: w.found.label, ...(w.found.create && { create: true }) }));
  return { text: found.length || words.some((w) => w.day) ? out.filter((x) => x !== null).join(' ') : text.trim(), found, offer, unknown };
}

// The word the cursor is at the end of, when it starts with @, # or +: { from, to, sign, typed }.
export function tokenAt(text, at) {
  const m = text.slice(0, at).match(/(?:^|\s)([@#+])([^\s@#+]*)$/);
  if (!m || (m[1] === '+' && /^\d/.test(m[2]))) return null;
  return { from: at - m[2].length - 1, to: at, sign: m[1], typed: m[2] };
}

// The signs to offer where the cursor is: in an empty field, at the start of a word, or where a word says what one means.
// found: what the task has already; of these only tags and people can be more than one. { from, to, list }, or null.
export function signsAt(text, at, found) {
  const m = text.slice(0, at).match(/(?:^|\s)(\p{L}*)$/u);
  if (!m || m[1].length === 1 || /^\S/.test(text.slice(at))) return null;
  const typed = m[1].toLowerCase();
  const list = SIGNS.filter((x) => (['person', 'tag'].includes(x.kind) || !found.some((f) => f.kind === x.kind))
    && ` ${x.meaning} ${x.words}`.replace(/,/g, '').includes(` ${typed}`));
  return list.length ? { from: at - typed.length, to: at, list } : null;
}

// The values that fit after 📅, 🛫, 🔁 or ! at the cursor: { from, to, list: [{ name, label? }] }, or null.
export function valuesAt(text, at, today) {
  const before = text.slice(0, at);
  if (/(^|\s)!$/.test(before)) return { from: at - 1, to: at, list: Object.entries(PRIORITY).map(([n, [, label]]) => ({ name: `!${n}`, label })) };
  const m = before.match(/(?:^|\s)(📅|🛫|🔁)\s*([^📅🛫🔁]*)$/u);
  if (!m) return null;
  const typed = m[2].toLowerCase();
  const names = m[1] === '🔁' ? RULES : ['today', 'tomorrow', ...[2, 3, 4, 5, 6].map((n) => dayLabel(addDays(today, n)).slice(0, 3).toLowerCase()), 'next week'];
  const day = (name) => signedDay(name, today);
  const list = names.filter((name) => name.startsWith(typed) && name !== typed);
  if (m[1] !== '🔁' && !list.length && day(typed)?.src === typed) list.push(m[2]);
  return list.length ? { from: at - m[2].length, to: at, list: list.map((name) => (m[1] === '🔁' ? { name } : { name, label: dayLabel(day(name).date) })) } : null;
}
