// Who is who: one note says which tag (#agenda/…, written @tobi) a person or a meeting is, one line per tag:
//   - @tobi: Tobias Example, tobias@example.com
//   - @team: meeting "Team weekly"
//   - nobody: Nick Example, nick@example.org
// It is written by hand or by an answer in the app; lines it does not understand stay as they are.

export const PEOPLE_HEADER = [
  '# Who is who',
  '',
  'Trotzdem reads here who your tags are, for the tasks it shows when a meeting starts. Editing it by hand is fine:',
  'names and mail addresses after the tag, or meeting "…" with the title of a meeting. "nobody" is for people without a tag.',
  '',
];

const LINE_RE = /^\s*[-*+]\s+(@[^\s:,]+|nobody)\s*:\s*(\S.*?)\s*$/i;
// The parts between commas; "…" keeps a comma, also after a word.
const PART_RE = /(?:"[^"]*"|[^,"])+/g;

export function parsePeople(text) {
  const out = [];
  text.split('\n').forEach((l, line) => {
    const m = l.replace(/\r$/, '').match(LINE_RE);
    if (!m) return;
    const p = { tag: m[1].startsWith('@') ? m[1].slice(1).toLowerCase() : null, line, names: [], addresses: [], slack: [], meetings: [] };
    for (const part of (m[2].match(PART_RE) ?? []).map((x) => x.trim()).filter(Boolean)) {
      const plain = part.replaceAll('"', '').trim();
      const meeting = part.match(/^meeting\s+"([^"]*)"$/i);
      const slack = part.match(/^slack\s+([UW][A-Z0-9]+)$/);
      if (meeting) p.meetings.push(meeting[1].trim());
      else if (slack) p.slack.push(slack[1]);
      else if (/^\S+@\S+$/.test(plain)) p.addresses.push(plain.toLowerCase());
      else p.names.push(plain);
    }
    out.push(p);
  });
  return out;
}

// What an answer changes: { line, before, after } for a tag that has a line, else { append: lines }. tag null: nobody, a line
// for each.
export function addToPeople(text, tag, { name, address, also = [], slack, meeting }) {
  const quoted = (s) => (/,/.test(s) ? `"${s}"` : s);
  const clean = (s) => s.replaceAll('"', "'").replace(/\s+/g, ' ').trim();
  const has = tag ? parsePeople(text).find((p) => p.tag === tag.toLowerCase()) : null;
  const parts = [
    name && !has?.names.includes(clean(name)) && quoted(clean(name)),
    ...[address, ...also].filter((x) => x && !has?.addresses.includes(x)),
    slack && !has?.slack.includes(slack) && `slack ${slack}`, meeting && `meeting "${clean(meeting)}"`,
  ].filter(Boolean).join(', ');
  if (has) {
    const raw = text.split('\n')[has.line].replace(/\r$/, '');
    return { line: has.line, before: [raw], after: [parts ? `${raw.trimEnd()}, ${parts}` : raw] };
  }
  return { append: [...(text.trim() ? [] : PEOPLE_HEADER), `- ${tag ? `@${tag}` : 'nobody'}: ${parts}`] };
}

const words = (s) => s.trim().split(/\s+/).filter(Boolean);
const upper = (s) => s.replace(/(^|[\s-])\p{Ll}/gu, (x) => x.toUpperCase());

// "Example, Tobias (Extern)" -> "Tobias Example"; an address in place of the name gives what is before its @, if that is two words.
export function personName(name, address = '') {
  let s = (name ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^\S+@\S+$/.test(s) || !s) {
    const parts = (s || address || '').split('@')[0].split(/[._]/).filter((x) => /^\p{L}+$/u.test(x));
    return parts.length === 2 && s ? upper(parts.join(' ')) : '';
  }
  const flipped = s.match(/^([^,]+), ([^,]+)$/);
  if (flipped) s = `${flipped[2]} ${flipped[1]}`;
  return s;
}

export const tagName = (tag) => upper(tag.split('-').join(' '));

const NICKNAMES = {
  bill: 'william', will: 'william', bob: 'robert', rob: 'robert', dick: 'richard', rick: 'richard', jim: 'james', jack: 'john', ted: 'edward', ed: 'edward',
  tony: 'anthony', liz: 'elizabeth', beth: 'elizabeth', kate: 'katherine', katie: 'katherine', peggy: 'margaret', meg: 'margaret', mike: 'michael', micha: 'michael',
  nick: 'nikolaus nicholas nicolas nikolas', klaus: 'nikolaus', hans: 'johannes', sepp: 'josef', joe: 'joseph', basti: 'sebastian', steffi: 'stefanie stephanie',
  andi: 'andreas andrea', andy: 'andreas andrew', uli: 'ulrich ulrike', fritz: 'friedrich', heinz: 'heinrich', gabi: 'gabriele', susi: 'susanne', moni: 'monika',
};
// As people write it without the keyboard for it: jörg is joerg or jorg.
const folds = (s) => {
  const low = s.toLowerCase();
  const strip = (x) => x.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss');
  return [...new Set([strip(low), strip(low.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue'))])];
};

// How well a name fits a tag, 0 for not at all. It only decides what to ask; an address or an answer decides who it is.
export function fits(name, tag) {
  const t = folds(tag)[0];
  return Math.max(0, ...folds(name).map((n) => {
    const [first, ...rest] = words(n);
    if (!first) return 0;
    const last = rest.at(-1) ?? '';
    if (last && (t === `${first}-${last}` || t === `${first}${last}`)) return 5;
    if (last && t === `${first}-${last[0]}`) return 4;
    if (t === first || t === first.split('-')[0]) return 3;
    if (NICKNAMES[t]?.split(' ').includes(first)) return 2;
    return !t.includes('-') && Math.min(t.length, first.length) >= 3 && (first.startsWith(t) || t.startsWith(first)) ? 1 : 0;
  }));
}
