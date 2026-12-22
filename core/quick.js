// A new task typed in one go: the day at its end, @people, +projects, #tags and !1 to !5 (priority), as the keys d, @, +, # and
// u would set them. A word that could be meant as text is only offered, or left alone.
import { dayLabel, resolveDate } from './dates.js';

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

// text: as typed. people, projects, areas: names in use; tags: with their #. plain: what stays text, taken: what was offered and
// taken, fresh: new names to make; all as typed. day: false looks for no day. Returns { text: for the task line, found: [{ kind, value, src, label, create? }] in the
// order typed, offer: a day that could be meant, unknown: a person or project nobody has yet }.
export function quick(text, { today, day: withDay = true, people = [], projects = [], tags = [], areas = [], plain = [], taken = [], fresh = [] }) {
  const words = text.trim().split(/\s+/).filter(Boolean).map((src) => ({ src }));
  let unknown = null;
  let project = null;
  for (const w of words) {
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
  const others = words.filter((w) => !w.found);
  const said = (n) => others.at(-n)?.src.toLowerCase();
  let offer = null;
  let date = null;
  let day = [];
  if (withDay && others.length > 1) {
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
  return { text: found.length ? out.filter((x) => x !== null).join(' ') : text.trim(), found, offer, unknown };
}

// The word the cursor is at the end of, when it starts with @, # or +: { from, to, sign, typed }.
export function tokenAt(text, at) {
  const m = text.slice(0, at).match(/(?:^|\s)([@#+])([^\s@#+]*)$/);
  if (!m || (m[1] === '+' && /^\d/.test(m[2]))) return null;
  return { from: at - m[2].length - 1, to: at, sign: m[1], typed: m[2] };
}
