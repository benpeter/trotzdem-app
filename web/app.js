import { addDays, dayKeyLabels, dayLabel, dueProximity, relativeLabel, resolveDate, ymd } from '/core/dates.js';
import { hotkeyFromEvent, hotkeyLabel } from '/core/hotkeys.js';
import { foldersText, parseFolders } from '/core/rules.js';
import { BY_KEY, GROUPS, GROUP_KEYS, GROUP_LABELS, REPEAT_KEYS, REVIEW_KEYS, command, deleteQuestion, endQuestion, find, hintBar, hintOf, keyList, ofTour, ranked } from '/commands.js';
import { createCursor } from '/cursor.js';
import { createDelete } from '/delete.js';
import { ON_DONE, PERIOD_KEYS, PERIOD_LABELS, doneText, nothingIn } from '/done.js';
import { away, gitLabel, keeps, readable } from '/fit.js';
import { focusLabel } from '/focus.js';
import { createHeld, withSubtasks } from '/held.js';
import { emptyHome, homeCounts, homeLine, unreadLine } from '/home.js';
import { createIdle } from '/idle.js';
import { linkStep, linkStops, linkWords } from '/links.js';
import { moveOffers } from '/move.js';
import { browse, modelNote, questionOf, shown as shownChoice, shownModel } from '/choice.js';
import { behind, lacks, sameTask } from '/plugins.js'; // download only
import { LINKS, OPTIONS, PAGES, above, asCommands, firstOf, lacksOf, noteOf, pageName, pageRows, search as findSettings, settingRows, tabOf, delayLabel, nextDelay } from '/settings.js';
import { asking, headline, inShort, notice, withThings } from '/meetings.js';
import { obsidianUrl, parseTaskUrl, slackLink, taskUrl } from '/core/links.js';
import { quick, signsAt, tokenAt, valuesAt } from '/core/quick.js';
import { setPriority, setProject, setTag } from '/core/task.js';
import { setBody, setTitle, taskBody, taskTitle } from '/core/title.js';
import { letterKeys, movedId } from '/core/views.js';
import { statusWords } from '/core/github.js';
import { OCTICONS } from '/octicons.js';

const native = window.webkit?.messageHandlers?.tro ?? null;
const $ = (s) => document.querySelector(s);
const el = {
  date: $('.bar .date'),
  counts: $('.bar .counts'),
  prompt: $('.prompt'),
  offers: $('.offers'),
  understood: $('.understood'),
  label: $('.prompt label'),
  input: $('.prompt input'),
  list: $('.list'),
  scroll: $('.scroll'),
  hints: $('.hints'),
  floater: $('#floater'),
  toast: $('.toast'),
  said: $('.said'),
  settings: $('.settings'),
  options: $('.settings .options'),
  find: $('.settings input'),
  pages: $('.settings nav'),
  settingsKeys: $('.settings .keys-now'),
  commands: $('.commands'),
  commandTask: $('.commands .task'),
  commandInput: $('.commands input'),
  commandList: $('.commands-list'),
};

const PRIORITY_KEYS = { 1: '0', 2: '1', 3: '2', 4: '4', 5: '5', 0: '3' };
const PRIORITY_MARK = { 0: '‼', 1: '!', 2: '·', 4: '↓', 5: '⇣' };
const DATE_HINT = 'fri, 3, 2w, 24.12., 2027-01-05';
// Reopened within this time, the full view is where you left it; later, the focus list from the top.
const RETAIN_MS = 30_000;
// So long the settings wait for someone who went to the browser from them, as long as a sign-in there may take.
const BROWSER_MS = 10 * 60_000;
// An update takes this long at most until the page is there again.
const BACK_WITHIN = 5 * 60_000;
// Screens besides the focus list: the inbox and the TRO reviews.
const SCREENS = { all: 'All tasks', inbox: 'Inbox', daily: 'Daily review', weekly: 'Weekly review', monthly: 'Monthly review', done: 'Done' };
// Chords that work without a selected task.
const FREE_CHORDS = ['review', 'filter', 'filterArea', 'group'];
// The bars of the suggestions change in 5% steps.
const BAR_STEP = 0.05;
// Wait this long on a task before asking the model about it.
const SUGGEST_DELAY_MS = 350;
const SUGGEST_REST_MS = 1000; // download only
const loadPrefs = () => {
  const saved = JSON.parse(localStorage.getItem('tro.prefs') ?? '{}');
  // keysAt: where the bar with the keys stands.
  return { ...Object.fromEntries(OPTIONS.map(([key, , on]) => [key, saved[key] ?? on])), keysAt: saved.keysAt === 'bottom' ? 'bottom' : 'top' };
};

const state = {
  view: null,
  mode: new URLSearchParams(location.search).get('mode') ?? 'full',
  screen: 'focus',
  collapsedAt: 0,
  selId: null,
  selIndex: 0,
  // Several tasks selected (⇧↑ ⇧↓): their ids, and the one the range started at.
  marked: null,
  anchorId: null,
  // The link → and ← are on.
  link: null,
  picked: null,
  // The rows last shown, to follow a task whose line moved.
  shown: [],
  prompt: null,
  chord: null,
  // The command palette (⌘K): { sel, list, focus: what had the keyboard }.
  commands: null,
  hotkeys: null,
  vaultName: 'vault',
  floaterTop3: localStorage.getItem('tro.floaterTop3') !== '0',
  facets: { areas: [], projects: [], tags: [], git: [] },
  filter: null,
  // Grouping of the full view: due, area, project, tag or person (core GROUPS).
  group: null,
  query: '',
  // The day for which finished tasks show in their place too (⇧X), and the period of the view Done.
  doneToday: localStorage.getItem('tro.doneToday'),
  period: 'week',
  prefs: loadPrefs(),
  settings: null,
  // Suggestions for the selected task: { key, id, items } (items null while the model thinks).
  // Download only, from here
  // With a plugin that suggests, too: from: its name; items stay as they are while the task is selected; more: it can still be asked;
  // path, text, since: the task, and when it was selected.
  // to here.
  suggest: null,
};

if (native) document.documentElement.dataset.native = '';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

async function request(path, body) {
  const res = await fetch(path, body === undefined ? { cache: 'no-store' } : {
    method: 'POST',
    headers: { 'x-tro': '1', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? res.statusText), { status: res.status });
  return data;
}

let toastTimer;
function toast(message, ms = 2600) {
  el.toast.textContent = message;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, ms);
}

function handleError(e) {
  toast(e.message);
  if (e.status === 409) {
    state.picked = null;
    load();
  }
}

const inInbox = () => state.screen === 'inbox';
const inAll = () => state.screen === 'all';
const inReview = () => Object.values(REVIEW_KEYS).includes(state.screen);
const inDone = () => state.screen === 'done';
const onScreen = () => state.screen !== 'focus';
// Whether the Focus of the Mac leaves areas out here; a review and what got done show them all.
const inFocus = () => Boolean(state.view?.focus && !state.view.focus.lifted && ['focus', 'inbox', 'all'].includes(state.screen));
const showsDone = () => state.doneToday === ymd(new Date());

// The tasks that keep their place until the cursor leaves them (web/held.js). Each answer of the gateway comes in through show.
const held = createHeld();
const show = (v) => { state.view = held.show(listKey(), v, state.view); };
// What the change of a task does at once; after any other its row waits for the cursor to leave.
const AT_ONCE = ['done', 'cancel', 'delete', 'activate', 'pause', 'reopen', 'stay', 'pinUp', 'pinDown', 'move'];
const changing = (action, items) => (AT_ONCE.includes(action) ? held.drop() : action === 'sub' && !held.any() ? null : held.hold(listKey(), withSubtasks(items, state.view.sections)));
function letGo() {
  const at = rows()[state.selIndex];
  state.view = held.letGo();
  // The same row of a task that is listed twice.
  const i = rows().findIndex((r) => r.item.id === at?.item.id && r.section === at.section);
  if (i >= 0) state.selIndex = i;
}

// The filter, the grouping, the search words and the tasks on hold ride along on every read and write of the full
// view; the floater shows everything.
const filterParams = () => (state.mode === 'full'
  ? { ...state.filter, ...(state.group ? { group: state.group } : {}), ...(state.query.trim() ? { q: state.query.trim() } : {}),
    ...(inDone() ? { period: state.period } : showsDone() ? { done: 1 } : {}), ...(held.asks(listKey()).length ? { held: held.asks(listKey()) } : {}) } : {});

// quiet: the notes changed by themselves, so the cursor following its task is no jump.
async function load({ quiet = false } = {}) {
  try {
    const filter = filterParams();
    const name = state.mode === 'full' && onScreen() ? { view: state.screen } : {};
    show(await (filter.held ? request('/api/view', { ...name, filter }) : request(`/api/view?${new URLSearchParams({ ...name, ...filter })}`)));
    if (state.mode === 'full') loadFacets();
    if (quiet) cursor.changed();
    render();
  } catch (e) {
    toast(`Can't reach the Trotzdem gateway: ${e.message}`);
  }
}

let loadTimer;
const scheduleLoad = () => {
  clearTimeout(loadTimer);
  loadTimer = setTimeout(() => load({ quiet: true }), 40);
};

// Rows of the full view: the active task, a task picked from search, then the sections.
// The inbox and review screens list their sections only.
function rows() {
  const v = state.view;
  if (!v) return [];
  if (onScreen()) return v.sections.flatMap((s) => s.tasks.map((t) => ({ item: t, section: s.id })));
  const list = v.active ? [{ item: v.active, section: 'active' }] : [];
  // Listed already, maybe on another line by now.
  const isPicked = (t) => t && (t.id === state.picked.id || (t.path === state.picked.path && t.raw === state.picked.raw));
  if (state.picked && ![v.active, ...v.sections.flatMap((s) => s.tasks)].some(isPicked)) list.push({ item: state.picked, section: 'picked' });
  for (const s of v.sections) for (const t of s.tasks) list.push({ item: t, section: s.id });
  return list;
}

// The tasks on hold go where they belong once the cursor is on another row. While several are selected, they wait for all.
function syncSelection() {
  follow();
  if (!held.any() || (!onTop() && [state.selId, ...(state.marked ?? [])].some(held.has))) return;
  letGo();
  follow();
}
function follow() {
  const list = rows();
  const items = list.map((r) => r.item);
  const idNow = (id) => movedId(id, state.shown, items);
  const on = onTop();
  state.selId = idNow(state.selId);
  state.anchorId = idNow(state.anchorId);
  if (state.link) state.link.id = idNow(state.link.id);
  if (state.marked) state.marked = new Set([...state.marked].map(idNow));
  state.shown = items;
  if (state.selId === null) state.marked = null;
  // A task grouped under two tags is listed twice: stay on the row you are on.
  let i = list[state.selIndex]?.item.id === state.selId ? state.selIndex : list.findIndex((r) => r.item.id === state.selId);
  if (i < 0) i = clamp(state.selIndex, 0, list.length - 1);
  state.selIndex = Math.max(0, i);
  state.selId = list[state.selIndex]?.item.id ?? null;
  if (on) state.asking = { id: state.selId };
  if (state.marked) {
    const listed = new Set(list.map((r) => r.item.id));
    state.marked = new Set([...state.marked].filter((id) => listed.has(id)));
    if (state.marked.size < 2) state.marked = null;
  }
}

// The question of a meeting is selected in place of a task (state.asking: { id: the task to go back to }): then no key
// changes a task. It ends when another task is selected, and with the last question.
// Without a question, the line about a new version can be selected there in the same way.
const onTop = () => Boolean(state.asking && state.asking.id === state.selId && (asked() || updateLine()));
const onQuestion = () => Boolean(onTop() && asked());
const onUpdate = () => onTop() && !asked();
const selected = () => (onTop() ? null : rows()[state.selIndex]?.item ?? null);

// The tasks the keys change: the selected ones in list order, else the one the cursor is on.
function targets() {
  if (!state.marked) return selected() ? [selected()] : [];
  const seen = new Set();
  const list = rows().map((r) => r.item).filter((t) => state.marked.has(t.id) && !seen.has(t.id) && seen.add(t.id));
  // Finished ones among open ones stay as they are.
  return list.every((t) => t.done) ? list : list.filter((t) => !t.done);
}
const allDone = () => targets().length > 0 && targets().every((t) => t.done);
function onlyLooks(id) {
  if (!allDone() || command(id).group !== 'task' || ON_DONE.includes(id)) return false;
  toast('It is done · x opens it again');
  return true;
}

const forTasks = (label) => (state.marked ? `${label} · ${targets().length} tasks` : label);

function move(delta) {
  const list = rows();
  const on = onTop();
  // ↑ from the first task is the question over it, ↓ comes back.
  if ((asked() || updateLine()) && delta < 0 && state.selIndex === 0) {
    Object.assign(state, { asking: { id: state.selId }, marked: null, link: null });
    render();
    return;
  }
  state.asking = null;
  if (!list.length) return;
  state.marked = null;
  state.link = null;
  if (on) delta = delta === 1 ? -list.length : delta;
  if (Math.abs(delta) === 1) cursor.step();
  state.selIndex = clamp(state.selIndex + delta, 0, list.length - 1);
  state.selId = list[state.selIndex].item.id;
  render();
}

// Where the cursor was before it jumped (⌘←), for each list.
const cursor = createCursor();
const listKey = () => JSON.stringify([state.screen, state.filter, state.group, state.query.trim()]);
function back() {
  const list = rows();
  state.asking = null;
  if (!list.length) return;
  state.marked = null;
  state.link = null;
  state.selIndex = cursor.left(listKey(), state.selIndex, list.length);
  state.selId = list[state.selIndex].item.id;
  render();
}

// The links of the selected task, and the one → and ← are on: { id, key, list }. It stays through a redraw as long as the
// task still has it, and ends with the selection or the list.
const stopsOf = (t) => linkStops(t, { gh: state.prefs.ghLinks, slack: state.slack });
function linkAt() {
  const { link } = state;
  if (!link || state.marked || link.id !== state.selId || link.list !== listKey()) return null;
  return stopsOf(selected()).find((s) => s.key === link.key) ?? null;
}
function toLink(delta) {
  const item = selected();
  if (!item || state.marked) return;
  const stops = stopsOf(item);
  const key = linkStep(stops, linkAt()?.key, delta);
  state.link = key ? { id: item.id, key, list: listKey() } : null;
  el.said.textContent = linkWords(stops, key);
  render();
}
const openAt = (e) => (e.repeat ? null : openUrl(linkAt().url));

// ⇧↑ ⇧↓ (⇧K ⇧J, ⇧-click) stretch the selection from the row it started at; a plain move, a click or
// esc goes back to one task.
function extend(delta) {
  const list = rows();
  if (!list.length) return;
  let anchor = state.marked ? list.findIndex((r) => r.item.id === state.anchorId) : -1;
  if (anchor < 0) {
    anchor = state.selIndex;
    state.anchorId = state.selId;
  }
  state.selIndex = clamp(state.selIndex + delta, 0, list.length - 1);
  state.selId = list[state.selIndex].item.id;
  state.link = null;
  const ids = new Set(list.slice(Math.min(anchor, state.selIndex), Math.max(anchor, state.selIndex) + 1).map((r) => r.item.id));
  state.marked = ids.size > 1 ? ids : null;
  render();
}

function pick(t) {
  if (!t) return;
  if (!rows().some((r) => r.item.id === t.id)) state.picked = t;
  state.selId = t.id;
}

// Rendering

function dateTitle(today) {
  const [y, m, d] = today.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d));
}

// Why a task is back, one reason a line, with who and when.
const newsText = (t) => t.news.reasons.map((r) => `${r.name}: ${r.text}${r.at ? `, ${timeLabel(r.at)}` : ''}`).join('\n');

function meta(t, at, { tier = false, pin = true, wf = true } = {}) {
  const out = [];
  if (t.back) out.push(`<span class="back ${t.back.replaceAll(' ', '-')} ${t.news.kind}" title="${esc(newsText(t))}">${esc(t.back)}</span>`);
  else if (t.ask) out.push(`<span class="back" title="It waited until ${esc(relativeLabel(t.start, state.view.today))} · w waits on">ask again</span>`);
  // A source made it and nobody waits for it any more; it was changed since, so it stays.
  if (t.gone && !t.back) out.push(`<span class="back gone" title="Nobody waits for this any more. It stays because you changed it.">${esc(t.gone)}</span>`);
  const framed = (html) => (at?.icon ? `<span class="at" aria-current="true">${html}</span>` : html);
  if (t.mail) out.push(framed(`<a class="mail" href="${esc(t.mail)}" title="Open the mail (l)">${ENVELOPE}</a>`));
  else if (t.slack) out.push(framed(`<a class="slack" href="${esc(t.slack)}" title="${state.slack ? 'Open in Slack' : 'Open the link'} (l)">${BUBBLE}</a>`));
  if (t.hub && !byGithub(t)) out.push(hubLink(t, 'Open on GitHub'));
  if (pin && t.pinned) out.push('<span class="tag pin">pinned</span>');
  if (wf && t.wf) out.push('<span class="tag waiting">waiting</span>');
  for (const a of t.agenda) out.push(`<span class="tag">@${esc(a)}</span>`);
  for (const x of t.labels.filter((l) => !l.startsWith('#agenda/'))) out.push(`<span class="tag">${esc(x)}</span>`);
  if (gitLabel(t)) out.push(`<span class="tag git" title="From GitHub, not in your note">${esc(t.git)}</span>`);
  if (t.subs?.all) out.push(`<span class="tag subs" title="${t.subs.done} of ${t.subs.all} subtasks done">${t.subs.done}/${t.subs.all}</span>`);
  // Under its parent it says only what is its own.
  const own = (key) => t[key] && !(t.depth && t.inherited?.[key] === t[key]);
  if (own('project')) out.push(`<span class="tag">+${esc(t.project)}</span>`);
  if (t.recurrence) out.push(`<span title="${esc(t.recurrence)}">↻</span>`);
  if (t.age) out.push(`<span>${t.age} days old</span>`);
  if (t.done && inDone() && state.group) out.push(`<span>${esc(dayLabel(t.doneOn))}</span>`);
  if (t.deferred && !t.done) out.push(`<span>from ${esc(relativeLabel(t.start, state.view.today))}</span>`);
  if (t.dueLabel && !t.done) out.push(`<span class="when ${dueProximity(t.due, state.view.today)}">${CALENDAR}${esc(t.dueLabel)}</span>`);
  if (t.area) out.push(own('area') ? `<span>${esc(t.area)}</span>` : '');
  else if (inInbox() && !t.depth && t.areaGuess) out.push(`<span class="guess" title="from its folder, added when you process it">${esc(t.areaGuess)}</span>`);
  else if (inInbox() && !t.depth) out.push('<span class="guess">no area</span>');
  if (tier) out.push(`<span class="tier">${t.active ? 'active' : (t.tier ?? 'inbox')}</span>`);
  return out.join('');
}

// Task text, with the pull requests and issues it names as links when that setting is on, and with their states in
// front of them. The floater shows only the state itself (brief), without links. at: the link that is highlighted.
function textHtml({ text, links, refs }, { brief = false, at: on = null } = {}) {
  const plain = (from, to) => esc(text.slice(from, to));
  const shown = brief || !state.prefs.ghLinks ? [] : links;
  let html = '';
  let from = 0;
  const framed = on && !on.icon;
  for (const at of [...new Set([...refs, ...shown].map((x) => x.at).concat(framed ? [on.from, on.to] : []))].sort((a, b) => a - b)) {
    html += plain(from, at);
    if (framed && at === on.to && on.from < at) html += '</span>';
    // Its own state goes into the frame.
    const states = refs.filter((r) => r.at === at).sort((a, b) => (a.key === on?.ref?.key) - (b.key === on?.ref?.key));
    const own = framed && at === on.from ? states.filter((r) => r.key === on.ref?.key) : [];
    html += states.filter((r) => !own.includes(r)).map((r) => stateHtml(r, brief)).join('');
    if (framed && at === on.from) html += '<span class="at" aria-current="true">';
    html += own.map((r) => stateHtml(r, brief)).join('');
    if (framed && at === on.from && on.to === at) html += '</span>';
    const link = shown.find((l) => l.at === at);
    from = link?.end ?? at;
    if (link) html += `<a class="gh" href="${esc(link.url)}">${plain(at, from)}</a>`;
  }
  return html + plain(from);
}

// GitHub's icons in GitHub's meaning: [icon, colour] for the state, the checks and the review.
const STATE_ICONS = {
  pr: { open: ['git-pull-request', 'open'], draft: ['git-pull-request-draft', 'grey'], merged: ['git-merge', 'done'], closed: ['git-pull-request-closed', 'closed'] },
  issue: { open: ['issue-opened', 'open'], completed: ['issue-closed', 'done'], not_planned: ['skip', 'grey'], duplicate: ['skip', 'grey'] },
};
// Passed checks have none: a green check says approved.
const CHECK_ICONS = { failed: ['x', 'closed'], running: ['dot-fill', 'running'] };
const REVIEW_ICONS = { approved: ['check-circle-fill', 'open'], changes: ['file-diff', 'closed'] };
const CONFLICT_ICON = ['alert', 'running'];
const COMMENT_ICON = ['comment', 'news'];
const COMMIT_ICON = ['git-commit', 'news'];
const octicon = (icon, small) => (icon ? `<svg class="${icon[1]}${small ? ' small' : ''}" viewBox="0 0 16 16" aria-hidden="true"><path d="${OCTICONS[icon[0]]}"/></svg>` : '');

// A link that was never read: no state, only why.
const UNREAD_ICON = ['eye-closed', 'grey'];
function unreadHtml(r) {
  const repo = r.name.slice(0, r.name.indexOf('#'));
  const words = r.missed === 'absent' ? `${r.name} isn’t there.` : `No account can read ${repo}. Create an access key for it under GitHub in the settings.`;
  return `<a class="gh state unread" href="${esc(r.url)}" title="${esc(words)}" aria-label="${esc(words)}">${octicon(UNREAD_ICON)}</a>`;
}

function stateHtml(r, brief) {
  if (!r.state) return brief ? '' : unreadHtml(r);
  const { comments, url, commits } = r.news ?? {};
  const words = [`${r.name}: ${statusWords(r)}`, comments && `${comments} new ${comments === '1' ? 'comment' : 'comments'}`, commits && 'new commits'].filter(Boolean).join(', ');
  const since = r.missed && `. Last read ${timeLabel(r.read)}; ${r.missed === 'unreadable' ? 'no account can read it now' : r.missed === 'absent' ? 'it isn’t there now' : 'it can’t be read right now'}`;
  const icons = octicon(STATE_ICONS[r.type][r.state]) + (brief ? '' : octicon(CHECK_ICONS[r.checks], true) + octicon(REVIEW_ICONS[r.review], true)
    + octicon(r.conflicts && CONFLICT_ICON, true) + octicon(commits && COMMIT_ICON, true) + (comments ? `${octicon(COMMENT_ICON, true)}<span class="n">${comments}</span>` : ''));
  const attrs = `title="${esc(words + (since || ''))}" aria-label="${esc(words + (since || ''))}"`;
  return brief ? `<span class="state" role="img" ${attrs}>${icons}</span>` : `<a class="gh state" href="${esc(url ?? r.url)}" ${attrs}>${icons}</a>`;
}

// 14:05 today, else with its day.
function timeLabel(iso) {
  const at = new Date(iso);
  const day = at.toDateString() === new Date().toDateString() ? {} : { day: 'numeric', month: 'short' };
  return new Intl.DateTimeFormat('en-GB', { ...day, hour: '2-digit', minute: '2-digit' }).format(at);
}

// A small calendar in front of a due date; it takes the date's colour.
const CALENDAR = '<svg class="cal" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.75" y="1.75" width="8.5" height="7.5" rx="1.5"/>'
  + '<path d="M0.75 4.25h8.5M3 0.75v2M7 0.75v2"/></svg>';

// An envelope that opens the mail a task links to (a Mail message: link).
const ENVELOPE = '<svg viewBox="0 0 12 9" aria-hidden="true"><rect x="0.6" y="0.6" width="10.8" height="7.8" rx="1.2"/>'
  + '<path d="M0.9 1.2 6 5.1l5.1-3.9"/></svg>';

// A speech bubble that opens the Slack message or conversation a task links to.
const BUBBLE = '<svg viewBox="0 0 12 10" aria-hidden="true"><path d="M2 0.6h8a1.4 1.4 0 0 1 1.4 1.4v4.2a1.4 1.4 0 0 1-1.4 1.4H5.4L2.8 9.4V7.6H2'
  + 'A1.4 1.4 0 0 1 0.6 6.2V2A1.4 1.4 0 0 1 2 0.6z"/></svg>';

// GitHub's logo, a link to its page. In front of the text of a task that is here because of GitHub: it made it, or brought it back.
const byGithub = (t) => Boolean(t.hub && (t.made === 'github' || t.news));
const hubLink = (t, words) => `<a class="hub" href="${esc(t.hub)}" title="${words}" aria-label="${words}">${octicon(['mark-github', ''])}</a>`;
const hubFirst = (t) => (byGithub(t) ? hubLink(t, t.news ? 'Back because of GitHub. Opens it there' : 'From GitHub; goes by itself once nobody waits for it. Opens it there') : '');

// A task of today's top 3 wears a podium, in front of its text, and keeps it once finished.
const PODIUM = '<span class="podium" role="img" aria-label="Top 3" title="Top 3"><svg viewBox="0 0 14 12" aria-hidden="true"><path d="M5 1h4v11H5zM.5 5h4v7h-4zM9.5 7h4v5h-4z"/></svg></span>';
const podium = (t) => (t.top3 ? PODIUM : '');

// What l opens: the task's mail, Slack or web link, else its first GitHub reference when those are links.
// A task that is back opens where its news is.
const linkOf = (t) => (t?.news && t.news.kind !== 'done' ? t.news.url : t?.link) ?? (state.prefs.ghLinks ? t?.links[0]?.url : null) ?? null;

// The question before a delete, in the place of the suggestions.
const deleting = createDelete();
// What it asks about: delete, or done and cancel of a task with open subtasks.
let asksTo = 'delete';
const deleteKey = () => targets().map((t) => `${t.id}\n${t.raw}`).join('\n') || null;
const question = () => (asksTo === 'delete' ? deleteQuestion(targets()) : endQuestion(asksTo, targets()) ?? '');
const deleteStrip = (sel) => (sel && deleting.asked() ? `<div class="suggest ask" role="alert"><span><b>${command(asksTo).key} again</b>${esc(question())}</span></div>` : '');
// All open subtasks go along; one that is selected itself counts once.
const withSubs = (items) => (items.some((t) => t.subs?.open) ? { subs: true } : {});

function deleteTasks({ key, repeat = false }) {
  const items = targets();
  if (!items.length) return null;
  if (asksTo !== 'delete') deleting.cancel();
  asksTo = 'delete';
  // From the command palette (⌘K) it always asks.
  if (key !== 'Backspace') deleting.ask(deleteKey());
  else if (deleting.press(deleteKey(), repeat) === 'delete') return actOn(items, 'delete', undefined, withSubs(items));
  render();
  return null;
}

// x and -: a task with open subtasks asks first, and the same key again takes them along.
function endTasks(action, items, more = {}, { repeat = false } = {}) {
  if (endQuestion(action, items) && !(asksTo === action && deleting.asked(deleteKey()))) {
    if (repeat) return null;
    asksTo = action;
    deleting.ask(deleteKey());
    render();
    return null;
  }
  if (repeat && deleting.asked()) return null;
  deleting.cancel();
  return actOn(items, action, undefined, { ...withSubs(items), ...more });
}

// The suggestions there are for a task now.
function suggestedFor(t) {
  const s = state.suggest;
  if (!t || s?.id !== t.id) return [];
  if (s.from) return (s.items ?? []).filter((x) => lacks(t, x)); // download only
  return s.items ?? [];
}

// The suggestions for a task, under it: placed over the next row, so nothing moves when they come.
function suggestStrip(t, sel) {
  const s = state.suggest;
  if (deleting.asked()) return deleteStrip(sel);
  if (!sel || state.marked || state.prompt || state.chord || s?.id !== t.id || t.done) return '';
  const items = suggestedFor(t);
  if (!items.length) {
    return s.source === 'off' && s.reason ? `<div class="suggest wait"><span class="lead">suggest</span><span>${esc(s.reason)}</span></div>` : '';
  }
  let from = s.source === 'model' ? 'from the chat model' : 'from similar tasks';
  if (s.source === 'plugin') from = `from ${esc(s.from)}`; // download only
  return `<div class="suggest${s.grown ? ' grown' : ''}" title="${from}">`
    + `<span class="lead">suggest</span>${items.map((x) => `<span data-key="${x.key}"${x.from ? ` title="from ${esc(x.from)}"` : ''}><b>${x.key}</b>${esc(x.label)}</span>`).join('')}</div>`;
}

// Its parent, where a subtask stands by itself.
const parentName = (name) => (name ? ` <span class="of" title="Subtask of ${esc(name)}">${esc(name)}</span>` : '');
const marked = (t) => (state.marked?.has(t.id) ? ' marked' : '');
const row = (t, i, sel, opts) => `<div class="row${sel ? ' sel' : ''}${marked(t)}${t.wf ? ' wf' : ''}${t.done && !inDone() ? ' done' : ''}" data-i="${i}"${t.depth ? ` style="--depth: ${t.depth}"` : ''}>`
  + `<span class="prio">${PRIORITY_MARK[t.priority] ?? ''}</span>`
  + `<span class="text">${podium(t)}${hubFirst(t)}${t.done && !inDone() ? `<s>${textHtml(t, { at: sel && linkAt() })}</s>` : textHtml(t, { at: sel && linkAt() })}${t.step && !t.done ? `<span class="step" title="The first small step">${esc(whereText(t))}</span>` : ''}${parentName(t.of)}</span>`
  + `<span class="meta">${meta(t, sel && linkAt(), opts)}</span>${suggestStrip(t, sel)}</div>`;

// Where you stopped, or the first small step.
const whereText = (t) => (t.step ? `First: ${t.where}` : t.where);
const activeCard = (t, sel) => `<div class="active-card${sel ? ' sel' : ''}${marked(t)}" data-i="0">`
  + '<div class="eyebrow">Working on</div>'
  + `<div class="title">${podium(t)}${hubFirst(t)}${textHtml(t, { at: sel && linkAt() })}${parentName(t.parent?.text)}</div>`
  + (t.where ? `<div class="where" title="${esc(t.where)}">${esc(whereText(t))}</div>` : '')
  + `<div class="meta">${meta(t, sel && linkAt())}</div>${suggestStrip(t, sel)}</div>`;

function sectionTitle(id) {
  if (id === 'picked') return 'Picked';
  return state.view.sections.find((s) => s.id === id)?.title ?? id;
}

// The meetings the home view shows: those with tasks here, and those that ask who someone is.
const meetingsHere = () => (onScreen() || state.group ? [] : (state.view?.meetings ?? []).filter((m) => m.questions.length || state.view.sections.some((s) => s.meeting === m.id)));
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const headlineOf = (m) => headline(m, { now: Date.now(), running: state.view.meetings.some((x) => x.phase === 'now' && x !== m), time: clock });
// One of them stays in view while the list scrolls (top): the one that asks, else the first.
function meetingHead(m, top) {
  const [q] = m.questions;
  const answers = [['yes', 'y', 'yes'], ['other', '⇧Y', 'another tag'], ['none', '⇧N', q?.meeting ? 'no' : 'nobody']];
  return `<div class="${['met', top && 'top', q && q === asked() && onQuestion() && 'on'].filter(Boolean).join(' ')}"><h2 class="meet" data-meeting="${esc(m.id)}">${esc(headlineOf(m))}</h2>${q ? `<p class="who">Is ${q.meeting ? `“${esc(q.meeting)}” about` : esc(q.name)} <b>@${esc(q.tag)}</b>? ${q === asked() ? answers.map(([a, key, label]) => `<button data-who="${a}"><b>${key}</b> ${label}</button>`).join('') : ''}</p>` : ''}</div>`;
}
// The minutes until it starts go on while nothing else changes.
setInterval(() => {
  for (const h of el.list.querySelectorAll('.meet')) {
    const m = state.view.meetings.find((x) => x.id === h.dataset.meeting);
    if (m) h.textContent = headlineOf(m);
  }
}, 10_000);
// Who someone is, one question at a time.
const asked = () => meetingsHere().find((m) => m.questions.length)?.questions[0] ?? null;
const meetingOf = (item) => meetingsHere().find((m) => state.view.sections.some((s) => s.meeting === m.id && s.tasks.some((t) => t.id === item?.id)));
async function meeting(body, message) {
  try {
    show(await request('/api/meetings', { ...body, view: state.screen, filter: filterParams() }));
    render();
    if (message) toast(message);
  } catch (e) {
    handleError(e);
  }
}
async function answerWho(tag) {
  const question = asked();
  const on = onQuestion();
  const m = meetingsHere().find((x) => x.questions.includes(question));
  if (!m) return null;
  await meeting({ step: 'answer', id: m.id, question, tag }, `Noted: ${question.name ?? `“${question.meeting}”`} ${tag ? `is @${tag}` : 'has no tag'} · ⌘Z undoes`);
  // After the last question, the tasks it was about.
  if (on && !asked()) toMeeting();
  return null;
}
const putAway = (m) => meeting({ step: 'away', id: m.id }, 'Put away for this meeting · ⌘Z brings it back');
// The Mac app shows the notification; the gateway hears that it did.
const told = new Set();
let huddlesTold = false;
// A task a source took out, because nobody waits for it any more: said once, in the full view.
let lastWent;
function tellWent() {
  const { went } = state.view;
  if (went && lastWent !== undefined && went.id !== lastWent && state.mode === 'full') toast(`${went.text}: ${went.word}, so it’s gone${went.undo ? ' · ⌘Z brings it back' : ''}`, 6000);
  lastWent = went?.id ?? null;
}
let presenceTold = null;
function tellMeetings() {
  if (native && state.view.presence !== presenceTold) {
    presenceTold = state.view.presence;
    native.postMessage({ type: 'presence', on: presenceTold });
  }
  if (native && state.view.huddles !== huddlesTold) {
    huddlesTold = state.view.huddles;
    native.postMessage({ type: 'huddles', on: huddlesTold });
  }
  for (const m of native ? state.view.meetings ?? [] : []) {
    if (!m.notify || told.has(m.id)) continue;
    told.add(m.id);
    native.postMessage({ type: 'meeting', ...notice(m, Date.now()) });
    request('/api/meetings', { step: 'notified', id: m.id }).catch(() => {});
  }
}
// From the notification, the small window and the menu bar: the first task of the meeting.
async function showMeeting() {
  if (state.settings) stopRecording();
  state.settings = null;
  if (state.commands) closeCommands();
  if (state.prompt?.kind === 'find') closePrompt();
  Object.assign(state, { screen: 'focus', filter: null, group: null, query: '', picked: null, marked: null, link: null, asking: null });
  await load();
  state.reveal = 'top';
  // What it asks comes first where there is nothing else yet.
  if (asked() && !withThings(state.view.meetings)) {
    Object.assign(state, { selIndex: 0, selId: rows()[0]?.item.id ?? null });
    state.asking = { id: state.selId };
    render();
    return;
  }
  toMeeting();
}
function toMeeting() {
  const first = state.view.sections.find((s) => s.meeting)?.tasks[0];
  if (first) {
    state.selId = first.id;
    state.selIndex = rows().findIndex((r) => r.item.id === first.id);
    render();
  }
}

// A new version, or the question whether to look for one (server/update.js): one quiet line over the list.
const updateLine = () => (onScreen() || state.group || offered() ? null : state.view?.update ?? null);
const updateBusy = (u) => ['getting', 'checking', 'ready', 'installing'].includes(u.state);
function updateHtml() {
  const u = updateLine();
  if (!u) return '';
  if (u.state === 'key') return showLine(u.source === 'cli' ? `GitHub CLI’s sign-in for ${u.login} no longer works` : `The GitHub key for ${u.login} no longer works`);
  if (u.state === 'plugin') return showLine(`${u.name} ${u.next} is out`); // download only
  const on = onUpdate();
  const button = (does, key, text) => `<button data-update="${does}">${key ? `<b>${key}</b> ` : ''}${text}</button>`;
  const yes = on ? '⏎' : '↑ ⏎';
  const no = on ? 'esc' : '↑ esc';
  const words = u.ask ? 'Check GitHub for new versions once a day?'
    : u.state === 'getting' ? `Downloading ${u.version}: ${u.progress}%` : u.state === 'checking' ? `Checking ${u.version}…` : updateBusy(u) ? `${u.version} is ready. Restarting…`
      : `Trotzdem ${u.version} is out${u.error ? `. ${u.error}` : ''}`;
  const buttons = u.ask ? button('yes', yes, 'yes') + button('no', no, 'no')
    : updateBusy(u) ? '' : button('yes', yes, u.state === 'link' ? 'opens page' : u.error ? 'tries again' : 'installs it') + button('news', on ? 'l' : '↑ l', 'what’s new') + button('no', no, 'not now');
  return `<p class="update${on ? ' sel' : ''}"><span>${esc(words)}</span>${buttons}</p>`;
}
// Something else in the same place, which leads to where it is dealt with in the settings.
function showLine(words) {
  const on = onUpdate();
  return `<p class="update${on ? ' sel' : ''}"><span>${esc(words)}</span><button data-update="yes"><b>${on ? '⏎' : '↑ ⏎'}</b> shows it</button><button data-update="no">${on ? '<b>esc</b> ' : ''}not now</button></p>`;
}
// A key for GitHub that no longer works (server/github.js): its account, with what is wrong and the rows for a new key below.
const keyNews = ({ id }) => openSettings('github', `github:account:${id}`);
const keyLater = ({ id }) => request('/api/github/later', { id }).then(() => load(), handleError);
// Download only, from here
// A new version of a plugin (server/plugins/): it leads to the question on its page.
const pluginNews = ({ id }) => openSettings(`plugins:${id}`, `plugin:update:${id}`, true);
const pluginLater = ({ id, commit }) => request('/api/plugins', { step: 'later', id, commit }).then(() => load(), handleError);
// to here.
async function update(body) {
  try {
    const g = await request('/api/update', body);
    showSettings(g);
    await load();
    return g.updates;
  } catch (e) {
    handleError(e);
    return null;
  }
}
function updateYes() {
  const u = updateLine() ?? state.view?.update;
  if (!u || updateBusy(u)) return null;
  if (u.state === 'key') return keyNews(u);
  if (u.state === 'plugin') return pluginNews(u); // download only
  if (u.ask) return update({ step: 'answer', yes: true });
  return u.state === 'link' ? openUrl(u.url) : update({ step: 'get' });
}
function updateNo() {
  const u = updateLine();
  if (u.state === 'key') return keyLater(u);
  if (u.state === 'plugin') return pluginLater(u); // download only
  return u.ask ? update({ step: 'answer', yes: false }) : updateBusy(u) ? null : update({ step: 'hide' });
}
const openNews = () => openUrl(LINKS.changelog[1]);
// The new version is there and checked: the app quits, and the new one opens where this one was. Not while something is typed.
let restarting = false;
async function restart() {
  if (!native || restarting || state.view.update?.state !== 'ready' || state.prompt || state.commands) return;
  restarting = true;
  const { screen, filter, group, query, selId, selIndex, shown } = state;
  localStorage.setItem('tro.place', JSON.stringify({ at: Date.now(), screen, filter, group, query, selId, selIndex, shown: shown.filter((t) => t.id === selId).map(({ id, raw, path }) => ({ id, raw, path })) }));
  try {
    await request('/api/update', { step: 'install' });
    native.postMessage({ type: 'restart' });
  } catch (e) {
    restarting = false;
    localStorage.removeItem('tro.place');
    handleError(e);
  }
}
// Back in the list where it was before an update.
function comeBack() {
  const place = JSON.parse(localStorage.getItem('tro.place') ?? 'null');
  localStorage.removeItem('tro.place');
  if (!place || Date.now() - place.at > BACK_WITHIN) return;
  const { at, ...was } = place;
  Object.assign(state, was, { collapsedAt: Date.now() });
}

function renderList() {
  if (rows().length) cursor.settle(listKey(), state.selIndex);
  if (!linkAt()) state.link = null;
  if (!state.link && !onTop()) el.said.textContent = '';
  if (deleting.asked() && !deleting.asked(deleteKey())) deleting.cancel();
  const v = state.view;
  const list = rows();
  let html = '';
  if (v.review?.notes.length) html += `<div class="notes">${v.review.notes.map(esc).join('<br>')}</div>`;
  if (!onScreen()) {
    html = v.active ? activeCard(v.active, state.selIndex === 0 && !onTop())
      : `<div class="active-card empty"><div class="eyebrow">Working on</div><div class="title">${v.sections.length ? 'Nothing yet. Pick a task and press ⏎' : 'Nothing yet'}</div></div>`;
  }
  if (offered()) html = FIRST;
  if (v.unread) html = `<div class="notes">${esc(unreadLine(v.unread))}</div>${html}`;
  html = updateHtml() + html;
  let section = null;
  const heads = meetingsHere();
  const top = heads.find((m) => m.questions.includes(asked())) ?? heads[0];
  // The meetings up to this one; without one, all that are left: some only ask something.
  const headsTo = (id = null) => {
    while (heads.length) {
      const m = heads.shift();
      html += meetingHead(m, m === top);
      if (m.id === id) break;
    }
  };
  for (let i = list[0]?.section === 'active' ? 1 : 0; i < list.length; i += 1) {
    const r = list[i];
    if (r.section !== section) {
      section = r.section;
      const { meeting } = v.sections.find((s) => s.id === section) ?? {};
      if (heads.length && section !== 'picked' && !(meeting && !heads.some((m) => m.id === meeting))) headsTo(meeting);
      if (!meeting || state.group || v.meetings.find((m) => m.id === meeting)?.names.length > 1) html += `<div class="label">${esc(sectionTitle(section))}</div>`;
    }
    html += row(r.item, i, i === state.selIndex && !onTop(), {
      tier: section === 'picked' || (r.item.depth ? r.item.tier !== (r.item.inherited?.tier ?? null) : section === 'copy' || (held.has(r.item.id) && r.item.copied !== r.item.tier)), pin: section !== 'pinned', wf: section !== 'waiting',
    });
  }
  headsTo();
  if (inAll() && !list.length) html += '<div class="empty-list">Nothing matches. <b>/</b> then <b>⌘⏎</b> adds it as a task.</div>';
  else if (state.query.trim() && !list.some((r) => r.section !== 'active')) html += '<div class="empty-list">Nothing here matches. <b>⌘/</b> looks in all tasks.</div>';
  else if (inInbox() && !list.length) html += '<div class="empty-list">Inbox zero. <b>esc</b> goes back.</div>';
  else if (inDone() && !list.length) html += `<div class="empty-list">${nothingIn(state.period)}</div>`;
  else if (inReview() && !list.length) html += '<div class="empty-list">Nothing to review. <b>⌘⏎</b> marks it done.</div>';
  else if (!onScreen() && list.length === (v.active ? 1 : 0) && !v.unread) html += offered() ? '' : `<div class="empty-list">${emptyHome(v.counts, homeCounts(list, v))}</div>`;
  if (!onScreen() && v.tour?.left?.length) html += '<div class="empty-list">These first tasks show the keys. <button data-tour="end">Remove them all</button></div>';
  el.list.innerHTML = html;
  fitRows();
  if (onUpdate()) {
    const says = el.list.querySelector('.update').textContent.replace(/\s+/g, ' ').trim();
    if (el.said.textContent !== says) el.said.textContent = says;
  }
  if (onQuestion()) {
    const says = `${el.list.querySelector('.met.on .meet').textContent}. ${el.list.querySelector('.met.on .who').firstChild.textContent}${asked().tag}? y yes, Shift Y another tag, Shift N ${asked().meeting ? 'no' : 'nobody'}.`;
    if (el.said.textContent !== says) el.said.textContent = says;
  }
}

// Read all widths first and change the rows then, so the page is laid out once.
function fitRows() {
  const rowsHere = [...el.list.querySelectorAll('.row')];
  for (const x of el.list.querySelectorAll('.tight, .away')) x.classList.remove('tight', 'away');
  el.list.classList.add('measuring');
  const found = rowsHere.map((r) => {
    const [text, meta] = [r.querySelector('.text'), r.querySelector('.meta')];
    const room = r.clientWidth - text.offsetLeft - 10;
    const title = text.scrollWidth;
    // Of the few that don't fit only.
    if (!meta.children.length || text.clientWidth >= readable(title, room)) return null;
    const shown = [...meta.children].filter((x) => x.offsetWidth || x.getClientRects().length);
    const labels = shown.map((x) => ({ width: x.getBoundingClientRect().width, keep: keeps(x.className, x.textContent) }));
    return { r, least: readable(title, room), gone: away({ room, title, labels }).map((i) => shown[i]) };
  });
  el.list.classList.remove('measuring');
  for (const { r, least, gone } of found.filter(Boolean)) {
    r.classList.add('tight');
    r.style.setProperty('--title', `${least}px`);
    for (const x of gone) x.classList.add('away');
  }
}

const k = (key, label) => `<b>${key}</b> ${label}`;
const lead = (label) => `<span class="lead">${label}</span>`;
// One line of one height: as many keys as fit, in their order (web/app.css); beside them the way back and the command palette,
// which always show.
const hintLine = (...parts) => {
  const back = (x) => x.startsWith('<b>esc</b>');
  const line = (list) => list.map((x) => `<span class="h">${x}</span>`).join('');
  return `<div class="keys">${line(parts.filter((x) => !back(x)))}</div><div class="ways">${line(parts.filter(back))}`
    + `<button type="button" class="menu" tabindex="-1">${k(command('commands').key, hintOf('commands'))}</button></div>`;
};

function hints() {
  const c = state.chord;
  if (c === 'due' || c === 'start') {
    return hintLine(lead(forTasks(c === 'due' ? 'Due' : 'Snooze until')), k('t', 'today'), ...dayKeyLabels(state.view.today).map((label, i) => k(i + 1, label)), k('w', 'next week'), k('m', 'in 4 weeks'), k('e', 'type it'), k('⌫', 'clear'), k('5–9', 'in days'), k('esc', 'back'));
  }
  if (c === 'until') {
    const n = state.until.items.length;
    return hintLine(lead(n > 1 ? `${n} tasks wait until` : 'Waiting until'), ...dayKeyLabels(state.view.today).map((label, i) => k(i + 1, label)), k('m', 'in 4 weeks'), k('e', 'type it'), k('5–9', 'in days'), k('esc', 'no day'));
  }
  if (c === 'priority') return hintLine(lead(forTasks('Priority')), k('1', 'highest'), k('2', 'high'), k('3', 'medium'), k('4', 'low'), k('5', 'lowest'), k('0 ⌫', 'none'), k('esc', 'back'));
  if (c === 'review') return hintLine(lead('Review'), k('d', 'daily'), k('w', 'weekly'), k('m', 'monthly'), k('x', 'what did I get done'), k('esc', 'back'));
  if (c === 'area' || c === 'filterArea') {
    return hintLine(
      lead(c === 'area' ? forTasks('Area') : 'Filter by area'), ...areaKeys().map(([key, a]) => k(key, a)),
      ...(c === 'area' ? [k('⌘N', 'new area'), k('⌫', 'none')] : []), k('esc', 'back'),
    );
  }
  if (c === 'repeat') return hintLine(lead(forTasks('Repeat')), ...Object.entries(REPEAT_KEYS).map(([key, r]) => k(key, r)), k('e', 'type it'), k('⌫', 'no repeat'), k('esc', 'back'));
  if (c === 'filter') return hintLine(lead('Filter'), k('a', 'area'), k('+', 'project'), k('#', 'tag'), k('@', 'person'), k('esc', state.filter ? 'clear the filter' : 'back'));
  if (c === 'group') {
    return hintLine(lead('Group by'), ...Object.entries(GROUP_KEYS).map(([key, by]) => k(key, inDone() && by === 'due' ? 'day' : GROUP_LABELS[by])), k('esc', state.group ? 'ungroup' : 'back'));
  }
  const p = state.prompt;
  if (p?.kind === 'find') {
    return hintLine(k('↓ ⏎', 'to the list'), ...(inAll() ? [] : [k('⌘/', 'all tasks')]), k('⌘⏎', 'new task from what you typed'), k('esc', 'close'));
  }
  if (p?.kind === 'where') return hintLine(k('⏎', 'save'), k('esc', 'skip'), ...(el.input.value.trim() ? [] : [k('↓', 'skip, next task')]));
  if (p?.kind === 'step') {
    if (p.giveUp) return hintLine(k('-', 'again cancels the task'), k('esc', 'keep it'));
    return hintLine(k('⏎', 'save'), ...(el.input.value.trim() ? [] : [k('-', 'give the task up')]), k('esc', 'skip'));
  }
  if (p?.kind === 'sub') return hintLine(...(el.offers.hidden ? [] : [k('tab', 'takes it'), k('↑ ↓', 'choose')]), k('⏎', !el.input.value.trim() ? 'done' : !el.offers.hidden && p.pick >= 0 ? 'takes it' : 'add, then the next'), k('esc', el.offers.hidden ? 'done' : 'no list'));
  if (p?.kind === 'area') return hintLine(k('⏎', 'create'), k('esc', 'cancel'));
  const open = !el.offers.hidden;
  const choose = open ? [k('tab', 'takes it'), k('↑ ↓', 'choose')] : [];
  if (p?.kind === 'capture') return hintLine(...choose, k('⏎', open && p.pick >= 0 ? 'takes it' : 'add to inbox'), k('⌘⏎', 'add and work on it'), k('esc', open ? 'no list' : 'cancel'));
  if (p?.kind === 'title' || p?.kind === 'line') return hintLine(...choose, k('⏎', open && p.pick >= 0 ? 'takes it' : 'save'), ...(open ? [] : [k('tab', p.kind === 'title' ? 'whole line' : 'title only')]), k('esc', open ? 'no list' : 'cancel'));
  if (COMPLETING.includes(p?.kind)) {
    return hintLine(...choose, k('⏎', open && p.pick >= 0 ? 'takes it' : PROMPT_ENTER[p.kind] ?? 'save'), ...(NEW_KEY[p.kind] ? [k('⌘N', NEW_KEY[p.kind])] : []), k('esc', 'cancel'));
  }
  if (p) return hintLine(...choose, k('⏎', 'save'), k('esc', 'cancel'));
  if (deleting.asked()) {
    const verb = { delete: 'delete', done: 'finish all', cancel: 'cancel all' }[asksTo];
    return hintLine(k(command(asksTo).key, asksTo === 'delete' && targets().length > 1 ? `delete ${targets().length} tasks` : verb), k('esc', 'keep'));
  }
  const where = state.marked ? [lead(`${targets().length} tasks`)] : [];
  return hintLine(...where, ...hintBar(commandContext()).slice(0, -1).map(({ key, label }) => k(key, label)));
}

// Under the title line, or at the bottom of the window.
function placeKeys() {
  const at = state.prefs.keysAt;
  if (el.hints.dataset.at === at) return;
  el.hints.dataset.at = at;
  if (at === 'top') $('#full .bar').after(el.hints);
  else $('#full').append(el.hints);
}

// Scrolls to what is selected, when that changed or a key was pressed; what comes in meanwhile leaves the list where the
// reader has it. With the first row, and when the window opens, everything over it shows too.
let revealed = null;
function reveal() {
  // The meeting that stays on top covers the rows under it.
  el.scroll.style.scrollPaddingTop = `${el.list.querySelector('.met.top')?.offsetHeight ?? 0}px`;
  const at = JSON.stringify([listKey(), state.selId, linkAt()?.key ?? null, onTop(), deleting.asked()]);
  const how = state.reveal ?? (at !== revealed && 'near');
  Object.assign(state, { reveal: null });
  revealed = at;
  if (!how) return;
  if (how === 'top' || state.selIndex === 0) el.scroll.scrollTop = 0;
  if (onTop()) el.scroll.scrollTop = 0;
  for (const x of ['.sel', '.ask', '.at']) el.list.querySelector(x)?.scrollIntoView({ block: 'nearest' });
}

function renderFull() {
  syncSelection();
  const v = state.view;
  const c = v.counts;
  const q = state.prompt?.kind !== 'find' ? state.query.trim() : '';
  el.date.innerHTML = `<span class="day">${esc(onScreen() ? SCREENS[state.screen] : dateTitle(v.today))}</span>`
    + (inDone() ? ` <span class="filter">${PERIOD_LABELS[state.period]}</span>` : '')
    + (state.filter ? ` <span class="filter">${esc(filterLabel(state.filter))}</span>` : '')
    + (inFocus() ? ` <span class="filter">${esc(focusLabel(state.view.focus))}</span>` : '')
    + (state.group ? ` <span class="filter">by ${esc(GROUP_LABELS[state.group])}</span>` : '')
    + (q ? ` <span class="filter">“${esc(q)}”</span>` : '');
  if (inAll()) {
    const n = new Set(v.sections.flatMap((s) => s.tasks.map((t) => t.id))).size;
    el.counts.textContent = `${n} ${n === 1 ? 'task' : 'tasks'}`;
  } else if (inDone()) el.counts.textContent = `${v.done?.count ?? 0} done`;
  else if (inInbox()) el.counts.textContent = [c.inbox ? `${c.inbox} to process` : 'all processed', c.snoozed && `${c.snoozed} snoozed`].filter(Boolean).join(' · ');
  else if (inReview()) {
    const n = new Set(v.sections.flatMap((s) => s.tasks.map((t) => t.id))).size;
    // More than three is possible.
    const top3 = state.screen === 'daily' ? [`top 3: ${c.top3 > 3 ? `${c.top3} tasks` : `${c.top3} of 3`}`] : [];
    el.counts.textContent = [`${n} to review`, ...top3, `last ${v.review.last ? dateTitle(v.review.last) : 'never'}`].join(' · ');
  } else {
    const due = v.reviewsDue?.length ? [`<span class="due">${esc(v.reviewsDue.join(', '))} review due</span>`] : [];
    if (v.noAccount) due.push('<span class="due">GitHub needs an account: ⌘,</span>');
    el.counts.innerHTML = homeLine(homeCounts(rows(), v), c.inbox).concat(due).join(' · ');
  }
  renderList();
  reveal();
  renderPrompt();
  placeKeys();
  el.hints.innerHTML = hints();
  // The choices of a menu are all there: what doesn't fit the line hangs over the list, so nothing below moves.
  el.hints.classList.toggle('menu-open', Boolean(state.chord));
  const [keys, ways] = el.hints.children;
  const over = Boolean(state.chord) && keys.offsetHeight > 30;
  el.hints.classList.toggle('over', over);
  // Its other lines run under the way back too.
  if (over) keys.prepend(ways);
  renderSettings();
  if (state.commands) renderCommands();
}

function renderFloater() {
  const v = state.view;
  const a = v.active;
  const list = state.floaterTop3 ? v.sections.filter((s) => s.id === 'pinned' || s.id === 'top3').flatMap((s) => s.tasks.filter((t) => !t.depth)) : [];
  const met = inShort(v.meetings ?? []);
  const cls = (t) => [t.pinned && 'pin', t.overdue && 'late'].filter(Boolean).join(' ');
  el.floater.innerHTML = `<div class="f-inner${list.length ? ' with-list' : ''}${a?.where && !met ? ' with-where' : ''}" style="--n: ${list.length}">`
    + `<div class="f-active${met ? ' meeting' : a ? '' : ' empty'}"><span class="dot"></span><span class="txt">${met ? esc(met) : a ? textHtml(a, { brief: true }) : 'Nothing in progress'}</span></div>`
    + (a?.where && !met ? `<div class="f-where">${esc(whereText(a))}</div>` : '')
    + (list.length ? `<ol class="f-list">${list.map((t) => `<li class="${cls(t)}">${podium(t)}${textHtml(t, { brief: true })}</li>`).join('')}</ol>` : '')
    + '</div>';
}

// The window's size for the floater's text. CSS has units for it, but WebKit gets them wrong when the page is
// zoomed (⌘+ in the Mac app).
function measure() {
  for (const [name, px] of [['--w', window.innerWidth], ['--h', window.innerHeight]]) document.documentElement.style.setProperty(name, `${px}px`);
}
window.addEventListener('resize', measure);
window.addEventListener('resize', () => state.mode === 'full' && fitRows());
measure();

const filterLabel = (f) => (f.area ? `area ${f.area}` : f.project ? `+${f.project}` : f.tag.replace(/^#agenda\//, '@'));

// The native shell shows the active task in the menu bar, or whom you are meeting.
let lastStatus = null;
function postStatus() {
  const text = inShort(state.view?.meetings ?? []) ?? state.view?.active?.text ?? '';
  if (!native || text === lastStatus) return;
  lastStatus = text;
  native.postMessage({ type: 'status', text });
}

// Only the visible surface is drawn, so the full view keeps its place while the floater shows.
function render() {
  document.documentElement.dataset.mode = state.mode;
  if (!state.view) return;
  if (state.mode === 'full') renderFull();
  else renderFloater();
  postStatus();
  tellMeetings();
  tellWent();
  restart();
  scheduleSuggest();
}

// Asks the gateway for suggestions once the selection rests on a task; a new line asks again.
let suggestTimer;
function scheduleSuggest() {
  const at = state.mode === 'full' && state.prefs.suggest && !state.marked ? selected() : null;
  // The first tasks need no labels, and the strip would lie over the next one.
  const item = at?.done || (at && ofTour(at)) ? null : at;
  const key = item ? `${item.id}\n${item.raw}` : null;
  if (state.suggest?.key === key) return;
  // Download only, from here
  // The same task with other labels or dates: what is offered stays, and so do its keys.
  if (state.suggest?.from && sameTask(state.suggest, item)) {
    Object.assign(state.suggest, { key, id: item.id });
    return;
  }
  // to here.
  clearTimeout(suggestTimer);
  state.suggest = key ? { key, id: item.id, items: null } : null;
  if (!key) return;
  suggestTimer = setTimeout(() => fetchSuggest(item, key), SUGGEST_DELAY_MS);
}

async function fetchSuggest(item, key) {
  const since = Date.now() - SUGGEST_DELAY_MS; // download only
  try {
    const r = await request(`/api/suggest?${new URLSearchParams({ id: item.id, raw: item.raw })}`);
    if (state.suggest?.key !== key) return;
    state.suggest = { ...state.suggest, items: r.suggestions, source: r.source, reason: r.reason };
    // Download only, from here
    if (r.from) Object.assign(state.suggest, { from: r.from, more: r.more, path: item.path, text: item.text, since });
    if (r.more) askLater();
    // to here.
    render();
    // While the model loads, ask again: the strip shows how far it got, then the suggestions.
    if (r.source === 'off' && /^loading/.test(r.reason ?? '')) suggestTimer = setTimeout(() => fetchSuggest(item, key), 2000);
  } catch {
    // a stale line or no gateway: no suggestions
  }
}

// Download only, from here
// A plugin that suggests is asked once the task has been selected for a second, one task at a time. What it says comes behind the
// suggestions that are there; the next time the task is selected, it comes first (GET /api/suggest).
let askingMore = false;
function askLater() {
  clearTimeout(suggestTimer);
  suggestTimer = setTimeout(askMore, Math.max(0, state.suggest.since + SUGGEST_REST_MS - Date.now()));
}
async function askMore() {
  const s = state.suggest;
  const item = selected();
  if (askingMore || !s?.more || item?.id !== s.id || state.mode !== 'full') return;
  s.more = false;
  askingMore = true;
  try {
    const r = await request('/api/suggest', { id: item.id, raw: item.raw });
    if (state.suggest === s && r.suggestions.length) {
      Object.assign(s, { items: behind(s.items, r.suggestions, r.from), grown: s.items.length > 0 });
      render();
    }
  } catch {
    // a stale line or no gateway: what there is stays
  } finally {
    askingMore = false;
    if (state.suggest?.more) askLater();
  }
}
// to here.

// 4 to 0 take the suggestion with that key; the others keep theirs.
async function takeSuggestion(key) {
  const item = selected();
  const s = state.suggest;
  const x = suggestedFor(item).find((y) => y.key === key);
  if (!x) return;
  const change = { area: ['area', x.value], project: ['project', x.value], tag: ['tags', [...item.labels, x.value]], wf: ['wf'] }[x.kind];
  const before = state.suggest;
  const v = await act(item, ...change);
  if (!v) return;
  if (v.touched && before.id === v.touched.id && !before.from) {
    clearTimeout(suggestTimer);
    state.suggest = { ...before, key: `${v.touched.id}\n${v.touched.raw}`, items: before.items.filter((y) => y !== x) };
    render();
  }
  toast(`Added ${x.label}`);
}

// Actions

const DONE_TOAST = { done: 'Done', cancel: 'Cancelled', delete: 'Deleted', keep: 'Waiting on', stay: 'Kept', reopen: 'Open again' };

// Puts the cursor on a row, whichever task is there now, within the section if that still has one.
function stayAt({ index, section, next }) {
  const list = rows();
  if (next) {
    const i = list.findIndex((r) => r.item.path === next.path && r.item.raw === next.raw);
    if (i >= 0) Object.assign(state, { selIndex: i, selId: list[i].item.id, marked: null });
    return;
  }
  state.selIndex = list[index]?.section !== section && list[index - 1]?.section === section ? index - 1 : index;
  state.selId = null;
  state.marked = null;
}

async function act(item, action, value, { stay = null, ...extra } = {}) {
  if (!item) return null;
  changing(action, [item]);
  try {
    const v = await request('/api/act', { id: item.id, raw: item.raw, action, value, ...extra, ...(action === 'start' && state.prefs.steps ? { steps: true } : {}), view: state.screen, filter: filterParams() });
    if (state.picked?.id === item.id) state.picked = v.touched;
    show(v);
    if (stay !== null) stayAt(stay);
    render();
    if (DONE_TOAST[action]) toast(`${DONE_TOAST[action]} · ⌘Z undoes`);
    if (action === 'pin') toast(v.touched?.pinned ? 'Pinned · ⇧O ⇧P move it' : 'Unpinned');
    ticked(v);
    askWhere(v.left);
    if (v.step) askStep(v.step);
    return v;
  } catch (e) {
    handleError(e);
    return null;
  }
}

// An action on the tasks the keys change, one or several: one request either way, so one ⌘Z.
// valueFor gives each task a value of its own (the tags of several).
async function actOn(items, action, value, { valueFor, stay = null, ...extra } = {}) {
  if (items.length < 2 && !extra.subs) return act(items[0], action, valueFor && items[0] ? valueFor(items[0]) : value, { stay, ...extra });
  changing(action, items);
  try {
    const list = items.map((t) => ({ id: t.id, raw: t.raw, ...(valueFor ? { value: valueFor(t) } : {}) }));
    const v = await request('/api/act', { items: list, action, value, ...extra, view: state.screen, filter: filterParams() });
    const picked = v.touched.find((t) => t.id === state.picked?.id);
    if (picked) state.picked = picked;
    else if (action === 'delete' && items.some((t) => t.id === state.picked?.id)) state.picked = null;
    show(v);
    if (stay !== null) stayAt(stay);
    render();
    if (DONE_TOAST[action]) toast(`${DONE_TOAST[action]}: ${v.count ?? items.length} tasks · ⌘Z undoes`);
    if (action === 'pin') toast(`${v.touched[0]?.pinned ? 'Pinned' : 'Unpinned'} ${items.length} tasks`);
    ticked(v);
    return v;
  } catch (e) {
    handleError(e);
    return null;
  }
}

// Where the cursor stays when a task leaves the old ones of the weekly review.
const inOld = () => rows()[state.selIndex]?.section === 'letgo' && !onQuestion();
const stayHere = () => ({ stay: inOld() ? { index: rows().findIndex((r) => r.item.id === targets()[0].id), section: 'letgo' } : null });
const toTier = (tier) => actOn(targets(), 'tier', tier);
const keepOld = () => actOn(targets(), 'stay', undefined, stayHere());

// x: done, or open again. A finished task that still shows would keep the cursor, so that goes on to the next open one.
function doneOrOpen(e) {
  const items = targets();
  if (allDone()) return actOn(items, 'reopen');
  const list = rows();
  const last = list.findLastIndex((r) => items.some((t) => t.id === r.item.id));
  const open = (r) => !r.item.done && !items.some((t) => t.id === r.item.id || r.item.parents?.includes(t.id));
  const next = showsDone() ? (list.slice(last + 1).find(open) ?? list.slice(0, Math.max(last, 0)).findLast(open))?.item : null;
  return endTasks('done', items, next ? { stay: { next } } : {}, e);
}

function toggleDone() {
  state.doneToday = showsDone() ? null : ymd(new Date());
  if (state.doneToday) localStorage.setItem('tro.doneToday', state.doneToday);
  else localStorage.removeItem('tro.doneToday');
  toast(state.doneToday ? 'Shows what you finished today · ⇧X hides it' : 'Only open tasks');
  return load();
}
async function openDone(period = state.period) {
  state.period = period;
  if (state.group === 'due') state.group = null;
  if (!inDone()) {
    await setScreen('done');
    return;
  }
  state.selId = null;
  state.selIndex = 0;
  await load();
}

// w, t and p: on for all the tasks unless all have it already, then off for all.
function toggleAll(action, has) {
  const items = targets();
  const on = !items.every(has);
  return actOn(items.filter((t) => has(t) !== on), action);
}

// w: waiting for on or off; tasks that are back from waiting wait on, and others selected with them stay as they are.
// Then the bar asks until when; any other key goes on without a day.
async function waitOn() {
  const items = targets();
  const back = items.filter((t) => t.news || t.ask);
  const on = back.length || !items.every((t) => t.wf);
  const v = back.length ? await actOn(back, 'keep', undefined, { valueFor: (t) => t.news?.at }) : await toggleAll('wf', (t) => t.wf);
  if (!v || !on) return;
  state.until = { items: [v.touched].flat().filter(Boolean) };
  if (state.until.items.length) state.chord = 'until';
  render();
}

const hasRefs = (t) => t.refs.length > 0;
// The day after w: the start date, in the same step, so one ⌘Z takes back both.
async function waitUntil(date, { items }) {
  const v = await actOn(items, 'until', date, { join: true });
  if (v) toast(`Waiting until ${relativeLabel(date, v.today)}${items.some(hasRefs) ? ' or until something happens on GitHub' : ''} · ⌘Z undoes`);
}

function movePin(item, action) {
  if (!item) return null;
  if (!item.pinned) {
    toast('Pin it first: p');
    return null;
  }
  return act(item, action);
}

// Resolves with whether something was undone. When it is held down it stops at what can't be, so that is read before the next ⌘Z skips it.
let undoing = false;
async function undo(e) {
  if (e?.repeat && undoing) return;
  undoing = true;
  try {
    show(await request('/api/undo', { view: state.screen, filter: filterParams() }));
    const back = state.view.back.filter((id) => rows().some((r) => r.item.id === id));
    if (back.length) {
      // These ids are of the new view: nothing to follow from the last one.
      state.shown = rows().map((r) => r.item);
      state.selId = back[0];
      state.anchorId = back[0];
      state.marked = back.length > 1 ? new Set(back) : null;
    }
    render();
    toast('Undone');
    undoing = false;
    return true;
  } catch (x) {
    handleError(x);
    toast(x.message, 6000);
    return false;
  }
}

// Through the Mac app links open in Mail, Slack or Obsidian too. Slack's app opens a message only from
// its own slack:// link, which the gateway works out; without one the link opens in the browser.
async function openUrl(url) {
  if (!native) return void window.open(url, '_blank', 'noopener');
  const app = slackLink(url) === url ? await request(`/api/slack/app-link?${new URLSearchParams({ url })}`).catch(() => null) : null;
  native.postMessage({ type: 'open', url: app?.url ?? url });
}

// The clipboard: through the Mac app when there is one, else the browser's.
function copy(text, message) {
  if (native) native.postMessage({ type: 'copy', text });
  else navigator.clipboard?.writeText(text);
  toast(message);
}

// ⌘C in the Mac app (its Edit menu has the key): the selected task's text, unless a field or the
// settings have the keyboard. True when it copied.
function copyText() {
  if (state.mode !== 'full' || state.prompt || state.settings || state.commands || !selected()) return false;
  if (inDone() && !state.marked) {
    copy(doneText(state.view.sections), 'Copied the list');
    return true;
  }
  const items = targets();
  copy(items.map((t) => t.text).join('\n'), items.length > 1 ? `Copied ${items.length} texts` : 'Copied the text');
  return true;
}

// ⌘D: a copy of each task below it, where it stays until the cursor leaves it. Held down it makes one.
let duplicating = false;
async function duplicate(e) {
  const items = targets().filter((t) => !ofTour(t));
  if (e?.repeat || duplicating || !items.length) return;
  duplicating = true;
  state.chord = null;
  const at = rows()[state.selIndex]?.section;
  try {
    const v = await request('/api/act', { items: items.map(({ id, raw }) => ({ id, raw })), action: 'duplicate', view: state.screen, filter: filterParams() });
    const copies = v.copies.map((c) => ({ of: c.of, item: v.touched.find((t) => t.id === c.id) })).filter((c) => c.item);
    show(v);
    // Where the tasks went is known before their copies stand among them.
    syncSelection();
    state.view = held.place(listKey(), state.view, copies, at);
    const ids = copies.map((c) => c.item.id);
    state.shown = rows().map((r) => r.item);
    const i = rows().findIndex((r) => r.item.id === ids[0]);
    if (i >= 0) Object.assign(state, { selIndex: i, selId: ids[0], anchorId: ids[0], marked: ids.length > 1 ? new Set(ids) : null, link: null });
    render();
    toast(`Duplicated${items.length > 1 ? ` ${v.count} tasks` : ''} · ⌘Z undoes`);
  } catch (err) {
    handleError(err);
  } finally {
    duplicating = false;
  }
}

// ⇧⌘C: a link to the task; the first time, the task gets a block id (^tro-…) to link to.
async function copyLink(items) {
  const v = await actOn(items, 'link');
  const urls = [v?.touched].flat().filter(Boolean).map(taskUrl).filter(Boolean);
  if (urls.length) copy(urls.join('\n'), urls.length > 1 ? `Copied ${urls.length} links` : 'Copied the link');
}

// tro://task/… (the Mac app hands it over): the task selected where it is listed, else picked on
// the home list.
async function openLink(text) {
  const link = parseTaskUrl(text);
  if (!link) return toast(`Not a Trotzdem link: ${text}`);
  try {
    const { item, open, status } = await request(`/api/task?${new URLSearchParams({ block: link.blockId, file: link.path ?? '' })}`);
    if (!open) return toast(status === 'x' ? 'That task is done' : status === '-' ? 'That task is cancelled' : 'That task is not in Trotzdem');
    await load();
    if (!rows().some((r) => r.item.id === item.id)) {
      if (onScreen()) await setScreen('focus');
      pick(item);
    }
    state.selId = item.id;
    render();
  } catch (e) {
    handleError(e);
  }
  return null;
}

// In Obsidian where the folder is a vault of it, else in the Mac's app for Markdown files.
function openNote(t) {
  const url = obsidianUrl(state.obsidian, { vault: state.vaultName, path: t.path, line: t.line });
  if (native) native.postMessage({ type: 'openNote', path: t.path, url });
  else if (url) openUrl(url);
  else toast(`The task is in ${t.path}`);
}

function collapse() {
  native?.postMessage({ type: 'collapse' });
}

// Prompt line: find, new task, edit text, exact dates

// The signs come when typing pauses for this long (ms), so a list doesn't flash up at each space.
const SIGNS_AFTER = 400;

function openPrompt(kind, { label, value = '', placeholder = '', item = null, items = item ? [item] : [] }) {
  state.prompt = { kind, item, items, tasks: [], given: value.trim(), pick: -1, closed: false, plain: [], taken: [], fresh: [] };
  if (NAMING.includes(kind)) loadFacets();
  state.chord = null;
  el.label.textContent = label;
  el.input.value = value;
  el.input.placeholder = placeholder;
  el.prompt.hidden = false;
  el.input.focus();
  el.input.setSelectionRange(value.length, value.length);
  render();
}

function closePrompt() {
  whereClock.stop();
  state.prompt = null;
  deleting.closed();
  el.prompt.hidden = true;
  el.input.blur();
  render();
}

// After a pause or a switch: where you stopped on the task you left. The switch has happened; esc,
// an empty line, or nothing typed for a while leaves it at that.
const asksOne = () => ['where', 'step'].includes(state.prompt?.kind);
const whereClock = createIdle({ after: 15_000, done: () => { if (asksOne()) closePrompt(); } });
function askWhere(left) {
  if (!left || !state.prefs.where || state.mode !== 'full') return;
  openPrompt('where', { label: `Where was I · ${left.text}`, value: left.where ?? '', placeholder: 'where you stopped, in one line', item: left });
  el.input.select();
  whereClock.start(el.input.value);
}

// Put off for the third time: what is the first small step? It closes by itself too. asked: it was, not opened with its command.
function askStep(item, { asked: by = true } = {}) {
  const value = item.step ? item.where : '';
  openPrompt('step', { label: `First small step · ${item.text}`, value, placeholder: value ? 'nothing here: the step is done' : 'what would take you two minutes?', item });
  if (by) whereClock.start(value);
}
// - in the empty field offers to give the task up, - again does it.
function giveUp(p) {
  if (p.giveUp) {
    closePrompt();
    return actOn([p.item], 'cancel', undefined, withSubs([p.item]));
  }
  p.giveUp = true;
  el.label.textContent = `${p.item.subs?.open ? 'Give it up, with its subtasks?' : 'Give it up?'} · ${p.item.text}`;
  whereClock.typed('');
  render();
  return null;
}
function keepGoing(p) {
  p.giveUp = false;
  el.label.textContent = `First small step · ${p.item.text}`;
}

// The areas, projects and tags the open tasks use: the only ones the pickers offer.
async function loadFacets() {
  try {
    state.facets = await request('/api/facets');
  } catch {
    // keep the last ones
  }
  if (state.prompt || state.chord || state.settings) render();
}

const areaKeys = () => letterKeys(state.facets.areas.map(([a]) => a));
const names = (list) => list.map(([x]) => x);
// The tags to filter by: also the ones GitHub's states give, which no task can be given.
const filterTags = () => [...new Set([...names(state.facets.tags), ...names(state.facets.git ?? [])])];
const projectOf = (v) => v.trim().replace(/^#?(p\/)?/, '').replace(/\s+/g, '-');
const tagOf = (v) => v.trim().replace(/^#?/, '#');
const personOf = (v) => v.trim().replace(/^@|^#?agenda\//, '');
// People are the #agenda/<name> tags in use.
const people = () => names(state.facets.tags).filter((x) => x.startsWith('#agenda/')).map((x) => x.slice(8));

// Prompts that complete with tab, what ⏎ says, and what ⌘N makes in them.
const COMPLETING = ['move', 'tags', 'project', 'repeat', 'filterProject', 'filterTag', 'filterPerson', 'whoIs'];
const PROMPT_ENTER = { move: 'move', project: 'set', filterProject: 'pick', filterTag: 'pick', filterPerson: 'pick', whoIs: 'that is it' };
const NEW_KEY = { project: 'new project', tags: 'save with new tags' };

// Fields that understand @person, +project and #tag in the text, and in a new task the day at its end (core/quick.js).
const QUICK = ['capture', 'sub', 'title'];
// A new task, or a new subtask (b).
const isNew = (p) => ['capture', 'sub'].includes(p?.kind);
// These offer them too.
const NAMING = [...QUICK, 'line'];

// What the field offers now, and which part of its text that replaces: { from, to, list: [{ name, at, label? }] }.
function offers(p) {
  const { value } = el.input;
  const { projects, areas, tags } = state.facets;
  const whole = (list, typed) => ({ from: 0, to: value.length, list: ranked(list, typed) });
  const some = () => {
    if (p.kind === 'repeat') return whole([...Object.values(REPEAT_KEYS), 'every 2 weeks', 'every week when done', 'every month on the 1st'], value.trim().toLowerCase());
    if (p.kind === 'move') return { from: 0, to: value.length, list: moveOffers(value, p.items, p.tasks) };
    if (p.kind === 'project' || p.kind === 'filterProject') return whole(names(projects), projectOf(value));
    if (p.kind === 'filterTag') return whole(filterTags(), tagOf(value));
    if (p.kind === 'filterPerson' || p.kind === 'whoIs') return whole(people(), personOf(value));
    if (p.kind === 'tags') {
      const words = value.split(/\s+/);
      const typed = words.at(-1);
      const have = new Set(words.slice(0, -1).map(tagOf));
      return { from: value.length - typed.length, to: value.length, list: typed ? ranked(names(tags).filter((x) => !have.has(x)), tagOf(typed)) : [] };
    }
    if (!NAMING.includes(p.kind)) return { list: [] };
    const token = tokenAt(value, el.input.selectionStart);
    if (token && (token.sign === '#' || p.kind !== 'line')) {
      const list = { '@': () => people().map((x) => `@${x}`), '+': () => names(projects).map((x) => `+${x}`), '#': () => ['#now', '#next', '#later', ...names(areas).map((x) => `#a/${x}`), ...names(tags)] }[token.sign]();
      return { ...token, list: ranked(list, token.typed).filter((x) => x.name !== token.sign + token.typed) };
    }
    if (!isNew(p)) return { list: [] };
    const cursor = el.input.selectionStart;
    const values = valuesAt(value, cursor, state.view.today);
    if (values) return { ...values, list: values.list.map((x) => ({ ...x, at: [] })) };
    const { offer, found } = understood(p);
    const day = offer ? [{ name: offer.src, at: [], label: offer.label, day: true }] : [];
    // The signs, unless esc sent them away for this task; while words are typed they wait for a pause.
    const signs = p.noSigns || p.typing || (p.kind === 'sub' && !value.trim()) ? null : signsAt(value, cursor, found);
    return { ...signs, signs: Boolean(signs), list: [...day, ...(signs?.list ?? []).map((x) => ({ name: x.sign, at: [], label: x.meaning, sign: true }))] };
  };
  const o = some();
  return { ...o, list: p.closed ? [] : o.list.slice(0, isNew(p) || p.kind === 'move' ? 8 : 6) };
}

// What the text says, for a new task or a title. What was there before the person typed stays text.
function understood(p) {
  const known = { today: state.view.today, day: isNew(p), people: people(), projects: names(state.facets.projects), areas: names(state.facets.areas), tags: names(state.facets.tags) };
  const value = el.input.value;
  let { plain } = p;
  if (p.given && value.includes(p.given)) {
    const before = quick(p.given, known);
    plain = [...plain, ...before.found.map((f) => f.src), ...[before.offer, before.unknown].filter(Boolean).map((x) => x.src)];
  }
  return quick(value, { ...known, plain, taken: p.taken, fresh: p.fresh });
}
const given = (q) => q.found.filter((f) => f.kind !== 'tag');

// What ⏎ picks in a picker: the name typed if it is known, else the first that matches.
function pickOne(list, typed) {
  if (list.includes(typed)) return typed;
  return ranked(list, typed)[0]?.name ?? null;
}

// Takes an offer into the text; in a field for one name that is the answer.
async function take(p, o, x) {
  if (p.kind === 'move') {
    await moveTo(p.items, x);
    return;
  }
  // A sign is the start of something: its values come next.
  if (x.sign) {
    const { value } = el.input;
    const head = value.slice(0, o.from) + x.name + (/[@#+!]/.test(x.name) ? '' : ' ');
    const tail = value.slice(o.to).trimStart();
    el.input.value = tail ? `${head} ${tail}` : head;
    el.input.setSelectionRange(head.length, head.length);
    p.pick = -1;
    render();
    return;
  }
  if (x.day) p.taken.push(x.name);
  const text = x.day ? el.input.value.trimEnd() : el.input.value.slice(0, o.from) + x.name;
  const rest = x.day ? '' : el.input.value.slice(o.to).trimStart();
  const one = !NAMING.includes(p.kind) && p.kind !== 'tags';
  el.input.value = one ? x.name : `${text} ${rest}`;
  if (!one) el.input.setSelectionRange(text.length + 1, text.length + 1);
  p.pick = -1;
  if (one && p.kind !== 'repeat') await submitPrompt(p, x.name, false);
  else render();
}

function renderPrompt() {
  const p = state.prompt;
  const o = p ? offers(p) : { list: [] };
  if (p) p.pick = Math.min(p.pick, o.list.length - 1);
  el.offers.hidden = !o.list.length;
  el.offers.innerHTML = o.list.map((x, i) => `<div role="option" id="offer-${i}" data-n="${i}" aria-selected="${i === p.pick}"${x.sign ? ` aria-label="${esc(`${x.label}, ${x.name}`)}"` : ''}${i === p.pick || x.sign ? ` class="${[i === p.pick && 'sel', x.sign && 'sign'].filter(Boolean).join(' ')}"` : ''}><span class="name">${lit(x.name, x.at)}</span>${x.label ? `<span class="is">${esc(x.label)}</span>` : ''}${i === Math.max(p.pick, 0) ? '<kbd>tab</kbd>' : ''}</div>`).join('');
  el.offers.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  el.input.setAttribute('aria-expanded', o.list.length > 0);
  if (p?.pick >= 0) el.input.setAttribute('aria-activedescendant', `offer-${p.pick}`);
  else el.input.removeAttribute('aria-activedescendant');
  const q = QUICK.includes(p?.kind) ? understood(p) : null;
  el.understood.hidden = !q;
  el.understood.innerHTML = !q ? '' : [
    ...q.found.map((f) => `<span class="is">${esc(f.label)}</span>`),
    ...(given(q).length ? [`<span>${k('⇧tab', 'last one as text')}</span>`] : []),
    ...(q.unknown && !o.list.length ? [`<span>${esc(q.unknown.src)} is new: ${k('⌘N', 'adds it')}</span>`] : []),
  ].join('');
  // The list stands under what was understood, so both can be read.
  el.offers.style.top = q && el.understood.innerHTML ? `${el.understood.getBoundingClientRect().bottom - el.prompt.getBoundingClientRect().top + 4}px` : '';
  // A list nobody chose from yet is silent: VoiceOver hears once, in the empty field, that there is one.
  if (o.signs && o.list.length && p.pick < 0 && !el.input.value) el.said.textContent = `You can add: ${o.list.map((x) => x.label.split(',')[0]).join(', ')}. Down arrow to choose, or just type.`;
}

function openProjectPrompt(items) {
  const [item] = items;
  if (!item) return;
  loadFacets();
  const value = items.every((t) => t.project === item.project) ? item.project ?? '' : '';
  openPrompt('project', { label: forTasks('Project'), value, placeholder: 'a project in use; tab completes, ⌘N makes a new one', item, items });
}

// person: @ opens the tags with #agenda/ typed, so the names in use complete. Several tasks start from
// the tags they share; what is added to those or taken out changes on each, their other tags stay.
function openTagsPrompt(items, { person = false } = {}) {
  const [item] = items;
  if (!item) return;
  loadFacets();
  const shared = item.labels.filter((x) => items.every((t) => t.labels.includes(x)));
  const value = `${shared.length ? `${shared.join(' ')} ` : ''}${person ? '#agenda/' : ''}`;
  openPrompt('tags', { label: forTasks(person ? 'Person' : 'Tags'), value, placeholder: 'tags in use; tab completes, ⌘N saves new ones too', item, items });
  state.prompt.shared = shared;
}

// / searches the view you are in: the words narrow its list as they are typed.
function openFind() {
  const placeholder = inAll() ? 'Words from any open task; ⌘⏎ adds them as a task'
    : 'Words from the tasks here; ⌘/ looks in all tasks, ⌘⏎ adds them as a task';
  openPrompt('find', { label: 'Find', value: state.query, placeholder });
  el.input.select();
}

// ⌘/: All tasks with the search field, taking along the words already typed.
async function openAll() {
  if (!inAll()) await setScreen('all', { keepQuery: true });
  openFind();
}

function newArea(items) {
  if (!items.length) return;
  openPrompt('area', { label: forTasks('New area'), placeholder: 'one word, e.g. garden', item: items[0], items });
}

// A new inbox task from the prompt text; it ends up selected, so ⏎ starts it.
async function capture(text, start, set = []) {
  if (!text.trim()) {
    closePrompt();
    return;
  }
  try {
    const v = await request('/api/capture', { text, activate: start, set, view: state.screen, filter: filterParams() });
    show(v);
    closePrompt();
    pick(v.touched);
    render();
    toast(start ? 'Added. Working on it' : 'Added to the inbox');
    ticked(v);
    askWhere(v.left);
  } catch (e) {
    handleError(e);
  }
}

// withMeta: ⌘⏎. withNew: ⌘N, which lets a new area, project or tag in.
async function submitPrompt(p, value, withMeta, withNew = false) {
  if (p.kind === 'find') {
    if (withMeta) await capture(value, false);
    else toList();
    return;
  }
  if (p.kind === 'capture') {
    const q = understood(p);
    await capture(q.text, withMeta, given(q).map(({ kind, value: x, create }) => ({ kind, value: x, create })));
    return;
  }
  // Each ⏎ writes one and is ready for the next; an empty one ends it.
  if (p.kind === 'sub') {
    if (!value.trim()) {
      closePrompt();
      return;
    }
    const q = understood(p);
    const v = await act(p.item, 'sub', q.text, { set: given(q).map(({ kind, value: x, create }) => ({ kind, value: x, create })) });
    if (v?.touched) breakDown(v.touched);
    return;
  }
  if (p.kind === 'move') {
    const [first] = moveOffers(value, p.items, p.tasks);
    if (!first) toast('No open task has these words');
    // Without a word only the top level is meant.
    else if (!value.trim() && first.to) toast('Type a word of the task it goes under, or press ↓');
    else await moveTo(p.items, first);
    return;
  }
  // The line stays in the field until it is written.
  if (p.kind === 'where' || p.kind === 'step') {
    // A step that was there and is no more: it is done.
    const over = !value.trim() && p.item.step && p.given;
    if ((!value.trim() && !over) || await act(p.item, over ? 'step' : p.kind, value)) closePrompt();
    if (over) toast('The step is done · ⌘Z undoes');
    return;
  }
  if (p.kind === 'area') {
    const area = value.trim().toLowerCase().replace(/^#?(a\/)?/, '').replace(/\s+/g, '-');
    closePrompt();
    if (area) await actOn(p.items, 'area', area, { create: true });
    return;
  }
  if (p.kind === 'whoIs') {
    const name = pickOne(people(), personOf(value));
    if (!name) {
      toast(`No open task has @${personOf(value)}`);
      return;
    }
    closePrompt();
    await answerWho(name);
    return;
  }
  if (p.kind === 'filterPerson') {
    const name = pickOne(people(), personOf(value));
    if (!name) {
      toast(`No open task has @${personOf(value)}`);
      return;
    }
    closePrompt();
    await setFilter({ tag: `#agenda/${name}` });
    return;
  }
  if (p.kind === 'filterProject' || p.kind === 'filterTag') {
    const project = p.kind === 'filterProject';
    const typed = project ? projectOf(value) : tagOf(value);
    const name = pickOne(project ? names(state.facets.projects) : filterTags(), typed);
    if (!name) {
      toast(`No open task has ${project ? '+' : ''}${typed}`);
      return;
    }
    closePrompt();
    await setFilter(project ? { project: name } : { tag: name });
    return;
  }
  if (p.kind === 'repeat') {
    const rule = value.trim().replace(/^(every\s+)?/i, 'every ');
    closePrompt();
    if (value.trim()) await repeat(p.items, rule);
    return;
  }
  if (p.kind === 'tags') {
    const tags = value.split(/\s+/).filter(Boolean).map(tagOf);
    const fresh = tags.filter((x) => !p.items.some((t) => t.labels.includes(x)) && !names(state.facets.tags).includes(x));
    if (fresh.length && !withNew) {
      toast(`${fresh.join(' ')} ${fresh.length > 1 ? 'are' : 'is'} new · ⌘N adds ${fresh.length > 1 ? 'them' : 'it'}`);
      return;
    }
    closePrompt();
    const added = tags.filter((x) => !p.shared.includes(x));
    const removed = p.shared.filter((x) => !tags.includes(x));
    const valueFor = (t) => [...t.labels.filter((x) => !removed.includes(x)), ...added.filter((x) => !t.labels.includes(x))];
    await actOn(p.items, 'tags', null, { create: withNew, valueFor });
    return;
  }
  if (p.kind === 'project') {
    const typed = projectOf(value);
    if (!typed) {
      closePrompt();
      await actOn(p.items, 'project', null);
      return;
    }
    const name = withNew ? typed : pickOne(names(state.facets.projects), typed);
    if (!name) {
      toast(`No project ${typed} yet · ⌘N makes it`);
      return;
    }
    closePrompt();
    await actOn(p.items, 'project', name, { create: withNew });
    return;
  }
  if (p.kind === 'title' || p.kind === 'line') {
    const q = p.kind === 'title' ? understood(p) : { text: value, found: [] };
    const more = given(q);
    closePrompt();
    if (!value.trim()) return;
    let line = p.kind === 'title' ? setTitle(p.line, q.text) : setBody(p.line, value);
    for (const f of more) line = f.kind === 'person' ? setTag(line, `#agenda/${f.value}`, true) : f.kind === 'project' ? setProject(line, f.value) : setPriority(line, f.value);
    if (line === p.item.raw) return;
    if (p.kind === 'title' && p.line === p.item.raw && !more.length) await act(p.item, 'title', value.trim());
    else await act(p.item, 'line', taskBody(line));
    return;
  }
  const date = resolveDate(value, state.view.today);
  if (!date) {
    toast(`Try ${DATE_HINT}`);
    return;
  }
  closePrompt();
  if (p.kind === 'until') await waitUntil(date, p.until);
  else await dateAct(p.items, p.kind, date);
}

// e edits the title: the text without tags, dates and link targets. Tab switches to everything after
// the checkbox and back; the line keeps what was changed in either.
function editTask(item) {
  openPrompt('title', { label: 'Edit', value: taskTitle(item.raw), item });
  state.prompt.line = item.raw;
}

// b: one subtask after the other, below those it has.
function breakDown(item) {
  openPrompt('sub', { label: `Subtask of · ${item.text}`, placeholder: 'the next thing to do for it', item });
}

// m: the tasks another one can go under, in all notes.
async function openMove(items) {
  if (!items.length) return;
  try {
    const { tasks } = await request('/api/tasks');
    openPrompt('move', { label: forTasks('Move under'), placeholder: 'words of an open task', item: items[0], items });
    state.prompt.tasks = tasks;
    render();
  } catch (e) {
    handleError(e);
  }
}
async function moveTo(items, { name, to }) {
  closePrompt();
  const v = await actOn(items, 'move', to);
  if (!v) return;
  // The cursor goes along where the list still has it.
  const at = rows().findIndex((r) => r.item.id === [v.touched].flat()[0]?.id);
  if (at >= 0) Object.assign(state, { selIndex: at, selId: rows()[at].item.id, marked: null });
  state.shown = rows().map((r) => r.item);
  render();
  toast(`${to ? `Moved under ${name}` : 'Moved to the top level'} · ⌘Z undoes`);
}

function switchEdit(p, value) {
  const toLine = p.kind === 'title';
  if (value.trim()) p.line = toLine ? setTitle(p.line, value) : setBody(p.line, value);
  const { line } = p;
  openPrompt(toLine ? 'line' : 'title', { label: toLine ? 'Edit line' : 'Edit', value: toLine ? taskBody(line) : taskTitle(line), item: p.item });
  state.prompt.line = line;
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);

function openCompleting(kind, label, placeholder, item = null, value = '', items = item ? [item] : []) {
  loadFacets();
  openPrompt(kind, { label, placeholder, item, value, items });
}

// A repeat needs a date to come back on time; Tasks repeats a dateless task right away.
async function repeat(items, rule) {
  const v = await actOn(items, 'repeat', rule);
  if (!v || !rule) return;
  const dateless = [v.touched].flat().some((t) => t && !t.due && !t.start && !t.scheduled);
  toast(dateless ? `${cap(rule)}. Give it a date (d) so it comes back on time` : cap(rule));
}

async function setFilter(filter) {
  state.filter = filter;
  state.selId = null;
  state.selIndex = 0;
  await load();
  if (filter) toast(`Showing ${filterLabel(filter)} · ⌘F esc clears`);
}

// lift: all areas until the Focus of the Mac changes, or only its own again.
async function liftFocus(lift) {
  try {
    await request('/api/focus', { lift });
    await load();
    if (lift) toast('All areas until the Focus changes');
  } catch (e) {
    handleError(e);
  }
}

// The selected task stays selected in its new place.
async function setGroup(group) {
  state.group = group;
  await load();
  if (group) toast(`Grouped by ${GROUP_LABELS[group]} · g esc ungroups`);
}

async function dateAct(items, field, date) {
  const v = await actOn(items, field, date);
  if (v && date) toast(field === 'due' ? `Due ${relativeLabel(date, v.today)}` : `Snoozed until ${relativeLabel(date, v.today)}${items.some((t) => hasRefs(t) && (t.wf || t.made)) ? ', whatever happens on GitHub' : ''}`);
}

el.prompt.addEventListener('submit', (e) => e.preventDefault());
el.input.addEventListener('compositionstart', () => asksOne() && whereClock.composing(true, el.input.value));
el.input.addEventListener('compositionend', () => asksOne() && whereClock.composing(false, el.input.value));
document.addEventListener('visibilitychange', () => whereClock.look());
el.input.addEventListener('input', () => {
  if (asksOne()) whereClock.typed(el.input.value);
  if (state.prompt?.giveUp) keepGoing(state.prompt);
  if (state.prompt?.kind === 'find') {
    state.query = el.input.value;
    scheduleLoad();
  } else if (state.prompt) {
    const p = state.prompt;
    Object.assign(p, { pick: -1, closed: false, typing: isNew(p) && el.input.value !== '' });
    clearTimeout(p.pause);
    if (p.typing) {
      p.pause = setTimeout(() => {
        p.typing = false;
        if (state.prompt === p) render();
      }, SIGNS_AFTER);
    }
    render();
  }
});
// The cursor may have come to another word.
el.input.addEventListener('click', () => state.prompt && render());
el.input.addEventListener('keyup', (e) => isNew(state.prompt) && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && render());
el.offers.addEventListener('mousedown', (e) => e.preventDefault());
el.offers.addEventListener('click', async (e) => {
  const option = e.target.closest('[data-n]');
  if (!option) return;
  const o = offers(state.prompt);
  await take(state.prompt, o, o.list[Number(option.dataset.n)]);
});

// From the search field to the list, which the words keep narrowed.
function toList() {
  closePrompt();
  state.selIndex = 0;
  state.selId = null;
  render();
}
el.input.addEventListener('keydown', async (e) => {
  const p = state.prompt;
  if (!p) return;
  if (e.isComposing) return;
  const o = offers(p);
  const free = NAMING.includes(p.kind);
  if (p.kind === 'step' && e.key === '-' && !el.input.value && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    if (!e.repeat) await giveUp(p);
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    // In running text it closes only the list.
    if (free && o.list.length) {
      p.closed = true;
      if (o.signs) p.noSigns = true;
      render();
    } else closePrompt();
    return;
  }
  if (o.list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    p.pick = e.key === 'ArrowDown' ? (p.pick + 1) % o.list.length : (Math.max(p.pick, 0) + o.list.length - 1) % o.list.length;
    render();
    return;
  }
  if (QUICK.includes(p.kind) && e.key === 'Tab' && e.shiftKey) {
    e.preventDefault();
    const last = given(understood(p)).at(-1);
    if (last) {
      for (const key of ['taken', 'fresh']) p[key] = p[key].filter((x) => x !== last.src);
      if (!last.create) p.plain.push(last.src);
    }
    render();
    return;
  }
  if (o.list.length && ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && p.pick >= 0 && !e.metaKey && !e.ctrlKey))) {
    e.preventDefault();
    await take(p, o, o.list[Math.max(p.pick, 0)]);
    return;
  }
  if (e.key === 'Tab' && (isNew(p) || COMPLETING.includes(p.kind))) {
    e.preventDefault();
    return;
  }
  if (QUICK.includes(p.kind) && e.metaKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    const { unknown } = understood(p);
    if (unknown) p.fresh.push(unknown.src);
    render();
    return;
  }
  if ((p.kind === 'title' || p.kind === 'line') && e.key === 'Tab') {
    e.preventDefault();
    switchEdit(p, el.input.value);
    return;
  }
  if (p.kind === 'find' && e.metaKey && e.key === '/') {
    e.preventDefault();
    await openAll();
    return;
  }
  // Nothing to say about it: on to the next task. A line that is there stays.
  if (asksOne() && e.key === 'ArrowDown' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    if (el.input.value.trim()) return;
    closePrompt();
    move(1);
    return;
  }
  if (p.kind === 'find' && e.key === 'ArrowDown') {
    e.preventDefault();
    toList();
    return;
  }
  if (e.metaKey && e.key.toLowerCase() === 'n' && NEW_KEY[p.kind]) {
    e.preventDefault();
    await submitPrompt(p, el.input.value, false, true);
    return;
  }
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  await submitPrompt(p, el.input.value, e.metaKey || e.ctrlKey);
});

// Chords: d, s, !, a and r take one more key

const dayOf = (key) => (key === 'm' ? addDays(state.view.today, 28) : /^[1-9tw]$/.test(key) ? resolveDate(key, state.view.today) : null);
// What the bar offers after w. The other keys do what they always do, w too: w w w goes through tasks that are back.
const UNTIL_RE = /^([1-9me]|Enter|Escape)$/;

async function resolveChord(key) {
  const kind = state.chord;
  state.chord = null;
  deleting.closed();
  if (kind === 'until' || kind === 'wait') {
    if (kind === 'wait') await waitOn();
    const { until } = state;
    state.chord = null;
    if (key === 'e') {
      openPrompt('until', { label: until.items.length > 1 ? `${until.items.length} tasks wait until` : 'Waiting until', placeholder: DATE_HINT });
      state.prompt.until = until;
    } else if (/^[1-9m]$/.test(key)) await waitUntil(dayOf(key), until);
    else render();
    return;
  }
  if (kind === 'review') {
    if (REVIEW_KEYS[key]) await openReview(REVIEW_KEYS[key]);
    else if (key === 'x') await openDone();
    else render();
    return;
  }
  if (kind === 'filter') {
    if (key === 'a') chord('filterArea');
    else if (key === '+') openCompleting('filterProject', 'Filter by project', 'tab completes');
    else if (key === '#') openCompleting('filterTag', 'Filter by tag', '#agenda/mira, #ctx/call; tab completes');
    else if (key === '@') openCompleting('filterPerson', 'Filter by person', 'mira, priya (#agenda/…); tab completes');
    else if (key === 'Escape') await setFilter(null);
    else render();
    return;
  }
  if (kind === 'group') {
    const by = GROUP_KEYS[key];
    if ((key === 'Escape' && state.group) || (inDone() && by === 'due')) await setGroup(null);
    else if (by) await setGroup(by === state.group ? null : by);
    else render();
    return;
  }
  if (kind === 'filterArea') {
    const area = areaKeys().find(([k2]) => k2 === key)?.[1];
    if (area) await setFilter({ area });
    else render();
    return;
  }
  const items = targets();
  const [item] = items;
  if (!item || key === 'Escape') {
    render();
    return;
  }
  if (kind === 'due' || kind === 'start') {
    if (key === 'e') {
      openPrompt(kind, { label: forTasks(kind === 'due' ? 'Due' : 'Snooze until'), placeholder: DATE_HINT, item, items });
      return;
    }
    if (key === 'Backspace') {
      await actOn(items, kind, null);
      return;
    }
    const date = dayOf(key);
    if (date) await dateAct(items, kind, date);
    else render();
    return;
  }
  if (kind === 'priority' && (PRIORITY_KEYS[key] || key === 'Backspace')) {
    await actOn(items, 'priority', PRIORITY_KEYS[key] ?? '3');
    return;
  }
  if (kind === 'repeat' && key === 'e') {
    const rule = items.every((t) => t.recurrence === item.recurrence) ? item.recurrence ?? '' : '';
    openCompleting('repeat', forTasks('Repeat'), 'every 2 weeks, every month on the 1st, every week when done', item, rule, items);
    return;
  }
  if (kind === 'repeat' && (REPEAT_KEYS[key] || key === 'Backspace')) {
    await repeat(items, REPEAT_KEYS[key] ?? null);
    return;
  }
  if (kind === 'area') {
    const area = areaKeys().find(([k2]) => k2 === key)?.[1];
    if (area || key === 'Backspace') {
      await actOn(items, 'area', area ?? null);
      return;
    }
  }
  render();
}

function chord(kind) {
  if (!FREE_CHORDS.includes(kind) && !selected()) return;
  state.chord = kind;
  render();
}

// Opening a review runs the ceremony's first step (the daily one clears yesterday's top 3).
async function openReview(kind) {
  state.screen = kind;
  state.query = '';
  state.picked = null;
  state.selId = null;
  state.selIndex = 0;
  try {
    const v = await request('/api/review', { kind, step: 'start', view: kind, filter: filterParams() });
    show(v);
    render();
    if (v.changed) toast(`Cleared yesterday's top 3 (${v.changed}) · ⌘Z undoes`);
  } catch (e) {
    handleError(e);
  }
}

async function finishReview() {
  const kind = state.screen;
  state.query = '';
  try {
    const v = await request('/api/review', { kind, step: 'done', view: 'focus', filter: filterParams() });
    state.screen = 'focus';
    state.selId = null;
    state.selIndex = 0;
    show(v);
    render();
    toast(`${SCREENS[kind]} done`);
  } catch (e) {
    handleError(e);
  }
}

// The search words belong to the view they were typed in; ⌘/ alone takes them along.
async function setScreen(screen, { keepQuery = false } = {}) {
  state.screen = screen;
  if (!keepQuery) state.query = '';
  state.picked = null;
  state.selId = null;
  state.selIndex = 0;
  await load();
  if (screen === 'inbox' && state.view.tour?.left?.includes('inbox')) await tour('inbox');
}

// The first tasks of a new folder (core/tour.js): what one taught, once it is ticked off.
const TAUGHT = {
  work: 'the task you work on stays at the top and in the small window',
  top3: 't puts a task in today’s top 3',
  due: 'd sets the day a task is due',
  new: 'n adds a task to the inbox',
  inbox: 'in the inbox 1, 2 and 3 sort a task into now, next and later',
};
function ticked(v) {
  if (!v.ticked?.length) return;
  // After what the action itself says.
  setTimeout(() => toast(`✓ ${v.ticked.map((step) => TAUGHT[step]).join(', ')}${v.tour?.left?.length ? '' : '. That was the last one: ? has all keys'}`, 5000));
}
const offered = () => !onScreen() && state.view?.tour === 'offer';
async function tour(step) {
  try {
    show(await request('/api/tour', { step, view: state.screen, filter: filterParams() }));
    render();
    ticked(state.view);
    if (step === 'end') toast('Removed · ⌘Z undoes');
  } catch (e) {
    handleError(e);
  }
}
const FIRST = '<div class="first"><h1>No tasks here yet</h1><p>Five small tasks can show you how Trotzdem works, and you can remove them all at once. Press ⌘K anytime: the command palette finds any command or setting.</p>'
  + '<button data-tour="start">Show me how it works <b>⏎</b></button><button data-tour="skip">Start empty <b>esc</b></button></div>';
// Settings (settings.js): ⌘, opens them on the last page, or the one that is asked for. The field on top finds one; from it
// ↑ ↓ go to the rows, where space or ⏎ switches and ← → change a value. ⌘1 to ⌘6 and tab change the page, esc closes. on:
// the id of the row one is on, null in the field; sel: where that row is.
let lastPage = PAGES[0].id;
// on: the row to be on; asks: with its question open.
function openSettings(page = state.view?.noAccount ? 'github' : lastPage, on = null, asks = false) {
  lastPage = page;
  el.find.value = '';
  state.settings = { page, on: null, sel: -1, gateway: null, hotkeys: null, huddles: null, recording: null, collapseDelay: null, vault: null };
  state.chord = null;
  native?.postMessage({ type: 'hotkeys' });
  native?.postMessage({ type: 'collapseDelay' });
  native?.postMessage({ type: 'huddles' });
  native?.postMessage({ type: 'vault' });
  render();
  loadSettings().then(() => {
    if (on && state.settings) Object.assign(state.settings, { on, sel: 0, ask: asks ? on : null });
    render();
    if (tabOf(page) === 'plugins') pluginsShown(); // download only
  });
}

// The rows that show: those of the page, or what was found.
const said = () => ({ ...state.settings, facets: { ...state.facets, people: people() }, slack: state.slack, native: Boolean(native), suggest: state.prefs.suggest });
const shownSettings = () => (el.find.value.trim() ? findSettings(el.find.value, said()) : pageRows(said(), state.settings.page));
// A row can be gone, or have moved, since one was on it.
function currentSetting() {
  const s = state.settings;
  const list = shownSettings();
  if (s.on !== null) {
    const i = list.findIndex((r) => r.id === s.on);
    s.sel = i < 0 ? Math.min(s.sel, list.length - 1) : i;
    s.on = list[s.sel]?.id ?? null;
  }
  return s.on === null ? null : list[s.sel];
}
// i: the row to be on, -1 for the field.
function toSetting(i) {
  const s = state.settings;
  const was = s.on;
  s.sel = Math.min(i, shownSettings().length - 1);
  s.on = s.sel < 0 ? null : shownSettings()[s.sel].id;
  if (s.on !== was) Object.assign(s, { choice: null, ask: null });
}
function settingsPage(page, on = null) {
  const s = state.settings;
  Object.assign(s, { removing: null, choice: null, ask: null });
  stopRecording();
  lastPage = page;
  s.page = page;
  const stay = s.on !== null;
  el.find.value = '';
  el.options.scrollTop = 0;
  if (on) Object.assign(s, { on, sel: 0 });
  else toSetting(stay ? firstOf(shownSettings()) : -1);
  if (tabOf(page) === 'plugins') pluginsShown(); // download only
}
// From a page inside another back to that one.
function settingsUp() {
  const { page, on } = above(state.settings.page, said());
  settingsPage(page, on);
}
// To a setting that was found, on its page; one that waits for a switch leads to that switch.
const showSetting = (row) => settingsPage(row.page, row.first ?? row.id);

function loadSettings() {
  return request('/api/settings').then(showSettings, () => {});
}
function showSettings(g) {
  if (!state.settings) return;
  state.settings.gateway = g;
  // What the page was about is gone.
  if (above(state.settings.page, said()) && !pageRows(said(), state.settings.page).length) settingsUp();
  render();
}

// How often GitHub is asked, in minutes; 0 is only when Trotzdem opens (server/settings.js).
const GITHUB_EVERY = [1, 5, 15, 60, 0];
// The same while nobody is at the computer.
const GITHUB_AWAY = ['same', 30, 60, 120, 240, 0];
const AWAY_LABELS = { same: 'just as often', 30: 'every 30 minutes', 60: 'every hour', 120: 'every 2 hours', 240: 'every 4 hours', 0: 'not at all' };
const EVERY_LABELS = { 1: 'every minute', 60: 'every hour', 0: 'only when Trotzdem opens' };
// GitHub's pages for a new token, filled in with the least that works.
const readOnlyToken = (owner) => 'https://github.com/settings/personal-access-tokens/new?name=Trotzdem&description=Reads+the+state+of+pull+requests+and+issues'
  + `&expires_in=365&pull_requests=read&issues=read&statuses=read${owner ? `&target_name=${encodeURIComponent(owner)}` : ''}`;
const CLASSIC_TOKEN = 'https://github.com/settings/tokens/new?description=Trotzdem&scopes=repo';
// The owner the last token page was opened for: the window may close meanwhile.
let madeFor = null;
const inWords = (list) => new Intl.ListFormat('en-GB').format(list);
const few = (list) => (list.length > 5 ? inWords([...list.slice(0, 4), `${list.length - 4} more`]) : inWords(list));

// Recording a shortcut: the next key with ⌘, ⌥ or ⌃ is it; ⌫ goes back to the default, esc keeps the old one.
// The app lets go of its shortcuts meanwhile, so pressing one of them reaches the page.
function recordHotkey(e) {
  const s = state.settings;
  const name = s.recording;
  if (['Shift', 'Meta', 'Alt', 'Control', 'CapsLock'].includes(e.key)) return;
  if (e.key === 'Escape' || e.key === 'Backspace') {
    s.recording = null;
    if (e.key === 'Backspace') native.postMessage({ type: 'setHotkey', name, spec: null });
    else native.postMessage({ type: 'recordHotkey', on: false });
    render();
    return;
  }
  const spec = hotkeyFromEvent(e);
  if (!spec) {
    toast('Hold ⌘, ⌥ or ⌃ and press a letter, digit or sign');
    return;
  }
  s.recording = null;
  native.postMessage({ type: 'setHotkey', name, spec });
  render();
}

function stopRecording() {
  if (!state.settings?.recording) return;
  state.settings.recording = null;
  native?.postMessage({ type: 'recordHotkey', on: false });
}

// A row that brings what it does itself (settings.js) gets this to do it with.
const hasQuestion = (row) => Boolean(row.question) && (row.asking || state.settings.ask === row.id);
const settingsUi = {
  // Download only, from here
  // Who may suggest labels can be another now.
  step: (body) => request('/api/plugins', body).then((g) => { if (['set', 'update', 'remove'].includes(body.step)) state.suggest = null; showSettings(g); if (g.open) settingsUi.open(g.open); }),
  plugin: (id) => state.settings?.gateway?.plugins.list.find((p) => p.id === id),
  token: (id) => native.postMessage({ type: 'pluginToken', id }),
  // to here.
  // To the browser, to come back from (setMode).
  open(url) {
    if (state.settings) state.settings.left = Date.now();
    openUrl(url);
  },
  ask(id) { state.settings.ask = id; },
  go(page, on) { if (state.settings) settingsPage(page, on); },
  // A line to type, right under the row one is on: what it is called, what it starts with, and done(value), which may throw what is
  // wrong with it. offers(value, cursor): what it can complete. waits: what it says while done is on its way.
  type(line) {
    state.settings.typing = { value: '', placeholder: '', offers: () => ({ list: [] }), ...line, on: state.settings.on, pick: -1, closed: false, busy: false, error: null };
  },
};
// What it does shows in its row, and so does what went wrong, until something else is done.
const does = (fn, step = 1) => {
  const s = state.settings;
  const { on } = s;
  Object.assign(s, { busy: on, failed: null });
  return Promise.resolve().then(() => fn(settingsUi, step)).catch((e) => {
    if (state.settings === s) s.failed = { on, text: e.message };
    else handleError(e);
  }).then(() => {
    if (s.busy === on) s.busy = null;
    render();
  });
};

// The line that is typed in the settings. It is one element that stays while everything around it is drawn once, so nothing takes
// the cursor away from it.
const line = document.createElement('div');
line.className = 'line';
line.innerHTML = '<input type="text" role="combobox" aria-autocomplete="list" aria-controls="line-offers" autocomplete="off" spellcheck="false"><p class="note" role="status"></p><div class="line-offers" id="line-offers" role="listbox" aria-label="Suggestions"></div>';
const [lineInput, lineSays, lineOffers] = line.children;
const lineOffer = (t) => (t.closed || t.busy ? { list: [] } : t.offers(lineInput.value, lineInput.selectionStart));
function drawLine() {
  const t = state.settings.typing;
  if (!t.drawn) {
    Object.assign(lineInput, { value: t.value, placeholder: t.placeholder });
    lineInput.setAttribute('aria-label', t.label);
  }
  const { list } = lineOffer(t);
  t.pick = Math.min(t.pick, list.length - 1);
  lineInput.readOnly = t.busy;
  lineInput.setAttribute('aria-expanded', list.length > 0);
  lineInput.setAttribute('aria-invalid', Boolean(t.error));
  if (t.pick >= 0) lineInput.setAttribute('aria-activedescendant', `line-offer-${t.pick}`);
  else lineInput.removeAttribute('aria-activedescendant');
  lineSays.hidden = !t.error && !(t.busy && t.waits);
  lineSays.classList.toggle('warn', Boolean(t.error));
  lineSays.textContent = t.error ?? (t.busy ? t.waits ?? '' : '');
  lineOffers.hidden = !list.length;
  lineOffers.innerHTML = list.map((x, i) => `<div role="option" id="line-offer-${i}" data-n="${i}" aria-selected="${i === t.pick}"${i === t.pick ? ' class="sel"' : ''}><span class="name">${lit(x.name, x.at)}</span>${x.label ? `<span class="is">${esc(x.label)}</span>` : ''}${i === Math.max(t.pick, 0) ? '<kbd>tab</kbd>' : ''}</div>`).join('');
  el.settingsKeys.innerHTML = [k('⏎', 'done'), ...(list.length ? [k('tab', 'use first suggestion')] : []), k('esc', list.length ? 'close suggestions' : 'cancel')].map((x) => `<span>${x}</span>`).join('');
  if (!state.commands && document.activeElement !== lineInput) lineInput.focus({ preventScroll: true });
  if (!t.drawn) {
    lineInput.setSelectionRange(t.value.length, t.value.length);
    t.drawn = true;
  }
  line.scrollIntoView({ block: 'nearest' });
}
function takeOffer(x) {
  const { from, to } = lineOffer(state.settings.typing);
  const head = `${lineInput.value.slice(0, from)}${x.name} `;
  lineInput.value = head + lineInput.value.slice(to).trimStart();
  lineInput.setSelectionRange(head.length, head.length);
  state.settings.typing.pick = -1;
  drawLine();
}
async function lineDone() {
  const s = state.settings;
  const t = s.typing;
  if (t.busy) return;
  Object.assign(t, { busy: true, error: null });
  drawLine();
  try {
    await t.done(lineInput.value);
    if (s.typing === t) s.typing = null;
  } catch (e) {
    // The line stays, to be put right.
    Object.assign(t, { busy: false, error: e.message });
  }
  render();
}
function onLineKey(e) {
  const s = state.settings;
  const t = s.typing;
  if (e.isComposing || (e.key === 'z' && (e.metaKey || e.ctrlKey))) return;
  const { list } = lineOffer(t);
  const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const does = {
    Escape() {
      if (list.length) t.closed = true;
      else s.typing = null;
      render();
    },
    Tab() { if (list.length && !e.shiftKey) takeOffer(list[Math.max(t.pick, 0)]); },
    Enter() {
      if (e.repeat) return;
      if (t.pick >= 0) takeOffer(list[t.pick]);
      else lineDone();
    },
    ...(move && { [e.key]() {
      if (list.length) t.pick = move > 0 ? (t.pick + 1) % list.length : (Math.max(t.pick, 0) + list.length - 1) % list.length;
      drawLine();
    } }),
  }[e.key];
  if (!does) return;
  e.preventDefault();
  does();
}
lineInput.addEventListener('input', () => {
  Object.assign(state.settings.typing, { pick: -1, closed: false, error: null });
  drawLine();
});
for (const type of ['click', 'keyup']) lineInput.addEventListener(type, (e) => (type === 'click' || ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) && state.settings?.typing && drawLine());
lineOffers.addEventListener('mousedown', (e) => e.preventDefault());
lineOffers.addEventListener('click', (e) => {
  const option = e.target.closest('[data-n]');
  if (option) takeOffer(lineOffer(state.settings.typing).list[Number(option.dataset.n)]);
});

// ↓ and ↑ read a question that is longer than the page before they leave its row.
function readsOn(key) {
  const by = { ArrowDown: 1, ArrowUp: -1 }[key];
  if (!by || !el.options.querySelector('.ask .answers')) return false;
  const from = el.options.scrollTop;
  el.options.scrollTop += by * 90;
  return el.options.scrollTop !== from;
}

function settingsKey(key) {
  const s = state.settings;
  const row = currentSetting();
  if (row && hasQuestion(row) && readsOn(key)) return;
  if (key !== 'Backspace') s.removing = null;
  const answer = row && hasQuestion(row) ? row.question[key] : null;
  if (answer) {
    s.ask = null;
    if (answer[1]) does(answer[1]);
  } else if (s.choice && key === 'Escape') s.choice = null;
  else if (key === 'Enter' && isChoice(row)) {
    if (s.choice) confirmChoice();
    return;
  } else if (key === 'Escape') {
    if (el.find.value) {
      el.find.value = '';
      toSetting(-1);
    } else if (above(s.page, said())) settingsUp();
    else state.settings = null;
    deleting.closed();
  } else if (key === 'ArrowDown' || (row && key === 'j')) toSetting(row || el.find.value.trim() ? s.sel + 1 : firstOf(shownSettings()));
  // From the first row up into the field.
  else if (key === 'ArrowUp' || (row && key === 'k')) toSetting(Math.max(s.sel - 1, -1));
  else if (key === '/') toSetting(-1);
  else if (!row) {
    const [first] = shownSettings();
    if (key === 'Enter' && el.find.value.trim() && first) showSetting(first);
  } else if (row.needs) {
    if (key === ' ' || key === 'Enter') showSetting(row);
  } else if (row.account?.source === 'token' && key === 'Backspace') removeAccount(row.account);
  else if (row.kind === 'hotkey' && (key === ' ' || key === 'Enter')) {
    s.recording = row.key;
    native.postMessage({ type: 'recordHotkey', on: true });
  } else if (row.kind === 'hotkey' && key === 'Backspace') native.postMessage({ type: 'setHotkey', name: row.key, spec: null });
  else if (key === ' ' || key === 'Enter') changeSetting(row, 1);
  // Arrows change a value; what a row does or opens takes ⏎.
  else if (row.act) return;
  else if (key === 'l' || key === 'ArrowRight') changeSetting(row, 1);
  else if (key === 'h' || key === 'ArrowLeft') changeSetting(row, -1);
  render();
}
// While the settings are open every key is theirs. In the field they type, but for those that lead out of it.
function onSettingsKey(e) {
  if (state.settings.typing) {
    onLineKey(e);
    return;
  }
  const inField = e.target === el.find;
  const page = e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey ? PAGES[e.key - 1] && e.key : null;
  if (page || e.key === 'Tab') {
    const at = PAGES.findIndex((p) => p.id === tabOf(state.settings.page));
    e.preventDefault();
    settingsPage(PAGES[page ? page - 1 : (at + (e.shiftKey ? PAGES.length - 1 : 1)) % PAGES.length].id);
    render();
    return;
  }
  // The list confirmed just now; anything before that is undone from the list of tasks.
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === 'z' && state.settings.confirmed && !(inField && el.find.value)) {
    e.preventDefault();
    if (e.repeat) return;
    state.settings.confirmed = false;
    undo().then((done) => {
      if (state.settings) state.settings.confirmed = !done;
      return request('/api/settings');
    }).then(showSettings, handleError);
    return;
  }
  if (e.metaKey || e.key === 'Shift' || e.isComposing) return;
  if (inField && !['Escape', 'ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
    // Space on its own finds nothing.
    if (e.key === ' ' && !el.find.value) e.preventDefault();
    return;
  }
  e.preventDefault();
  // Held down, ⌫ does not answer its own question.
  if (e.key === 'Backspace' && e.repeat) return;
  // Nor ⏎ the one about a list.
  if (e.key === 'Enter' && e.repeat && isChoice(currentSetting())) return;
  settingsKey(e.key);
}

// A Reminders list, and what becomes of its reminders: ← → look, ⏎ asks and ⏎ again confirms (choice.js).
// And the suggestion model: ⏎ takes it.
const isChoice = (row) => Boolean(row) && !row.needs && (row.kind === 'model' || (row.kind === 'reminders' && ['list', 'after'].includes(row.key)));
async function confirmChoice() {
  const s = state.settings;
  const c = s.choice;
  if (c.busy) return;
  const yes = Boolean(c.asked);
  // While it is on its way another key may have ended it.
  const here = () => state.settings === s && s.choice === c;
  c.busy = true;
  try {
    // Nothing is taken without a list, so then there is nothing to ask; nor about a model.
    if (!c.list) {
      await saveSettings(c.key === 'model' ? { suggest: { model: c.model } } : { reminders: { after: c.after } });
      if (here()) s.choice = null;
    } else if (yes) {
      const g = await request('/api/reminders/confirm', { list: c.list, after: c.after, open: c.asked.open });
      const { added, error } = g.harvested;
      toast(error ?? (added ? `${added} ${added === 1 ? 'reminder' : 'reminders'} moved to the inbox${g.undo ? '. ⌘Z takes them back' : ''}` : 'Confirmed. The list has nothing to move now'));
      if (here()) s.choice = null;
      s.confirmed = g.undo;
      showSettings(g);
      load();
      return;
    } else c.asked = await request(`/api/reminders/list?id=${encodeURIComponent(c.list)}`);
  } catch (e) {
    handleError(e);
    // There are others by now: ask about those.
    if (yes && here()) c.asked = null;
  } finally {
    c.busy = false;
  }
  if (!here() && s.choice) return;
  render();
  if (here() && c.asked) el.said.textContent = questionOf({ ...c.asked, after: c.after });
}

function changeSetting(row, step) {
  if (row.does) {
    does(row.does, step);
    return;
  }
  if (row.kind === 'hotkey') return;
  if (row.kind === 'link') {
    if (row.key === 'licences') RUN.licences();
    else openUrl(LINKS[row.key][1]);
    return;
  }
  if (row.kind === 'vault') {
    native.postMessage({ type: 'chooseVault' });
    return;
  }
  if (row.kind === 'areas') {
    settingsUi.type({
      label: row.label, value: foldersText(state.settings.gateway.settings.areas), placeholder: 'Areas/Home = home, Areas/Work = work',
      done: async (value) => {
        const areas = parseFolders(value);
        if (!areas) throw new Error('Write it as folder = area, with a comma between two');
        showSettings(await request('/api/settings', { areas }));
        load();
      },
    });
    return;
  }
  if (row.kind === 'toggle') {
    state.prefs[row.key] = !state.prefs[row.key];
    localStorage.setItem('tro.prefs', JSON.stringify(state.prefs));
    return;
  }
  if (row.kind === 'keysAt') {
    state.prefs.keysAt = state.prefs.keysAt === 'top' ? 'bottom' : 'top';
    localStorage.setItem('tro.prefs', JSON.stringify(state.prefs));
    return;
  }
  if (row.kind === 'delay') {
    native.postMessage({ type: 'setCollapseDelay', seconds: nextDelay(state.settings.collapseDelay, step) });
    return;
  }
  if (row.kind === 'update') {
    const g = state.settings.gateway;
    if (row.key === 'look') update({ step: 'answer', yes: !g.settings.updates.check });
    else if (row.key === 'install') {
      state.settings = null;
      if (state.view.update?.version) updateYes();
      else update({ step: 'get' });
    } else if (row.key === 'now') update({ step: 'check' });
    return;
  }
  if (row.kind === 'github') {
    changeGithub(row, step);
    return;
  }
  if (row.kind === 'meetings') {
    changeMeetings(row, step);
    return;
  }
  const { settings } = state.settings.gateway;
  if (row.kind === 'reminders') {
    const r = settings.reminders;
    if (row.key === 'top3') {
      if (!r.top3.enabled) toast('macOS may ask whether Trotzdem may use Reminders');
      saveSettings({ reminders: { top3: { enabled: !r.top3.enabled } } });
    } else if (row.key === 'enabled') {
      if (!r.enabled) toast('macOS may ask whether Trotzdem may use Reminders');
      saveSettings({ reminders: { enabled: !r.enabled } });
    // Completing instead of deleting takes nothing more, and neither does anything without a list.
    } else if (row.key === 'after' && (r.after === 'delete' || !r.list)) saveSettings({ reminders: { after: r.after === 'delete' ? 'complete' : 'delete' } });
    else state.settings.choice = browse(state.settings.choice, row.key, state.settings.gateway, step);
    return;
  }
  if (row.kind === 'model') {
    state.settings.choice = browse(state.settings.choice, 'model', state.settings.gateway, step);
  } else {
    const bar = clamp(Math.round((settings.suggest.bars[row.key] + step * BAR_STEP) * 100) / 100, 0, 1);
    saveSettings({ suggest: { bars: { [row.key]: bar } } });
  }
}

// Minutes the tasks for a meeting show before it starts (server/settings.js).
const BEFORE_MEETING = [0, 2, 5, 10, 15, 30];
function changeMeetings({ key, of: calendar }, step) {
  const g = state.settings.gateway;
  const { enabled, before, notify, skip } = g.settings.meetings;
  if (key === 'meetings') {
    if (!enabled) toast('macOS may ask whether Trotzdem may read the calendar');
    saveSettings({ meetings: { enabled: !enabled } });
  } else if (key === 'before') {
    const i = clamp(BEFORE_MEETING.indexOf(before) + step, 0, BEFORE_MEETING.length - 1);
    if (BEFORE_MEETING[i] !== before) saveSettings({ meetings: { before: BEFORE_MEETING[i] } });
  } else if (key === 'huddles') {
    // The Mac app asks for the permission, if it has none, only now.
    if (!g.settings.meetings.slack) native.postMessage({ type: 'huddles', ask: true });
    saveSettings({ meetings: { slack: !g.settings.meetings.slack } });
  } else if (key === 'meetingNotice') saveSettings({ meetings: { notify: !notify } });
  else if (key === 'calendar') saveSettings({ meetings: { skip: skip.includes(calendar) ? skip.filter((x) => x !== calendar) : [...skip, calendar] } });
  else openNote({ path: g.meetings.people, line: 0 });
}

function changeGithub({ key, account, news, owner }, step) {
  const { github } = state.settings.gateway.settings;
  if (key === 'github') saveSettings({ github: { enabled: !github.enabled } });
  else if (key === 'back') saveSettings({ github: { back: { [news]: !github.back[news] } } });
  else if (key === 'make') saveSettings({ github: { make: { [news]: !github.make[news] } } });
  else if (key === 'cli') saveSettings({ github: { cli: !github.cli } });
  else if (key === 'every') {
    const i = clamp(GITHUB_EVERY.indexOf(github.every) + step, 0, GITHUB_EVERY.length - 1);
    if (GITHUB_EVERY[i] !== github.every) saveSettings({ github: { every: GITHUB_EVERY[i] } });
  } else if (key === 'away') {
    const i = clamp(GITHUB_AWAY.indexOf(github.away) + step, 0, GITHUB_AWAY.length - 1);
    if (GITHUB_AWAY[i] !== github.away) saveSettings({ github: { away: GITHUB_AWAY[i] } });
  } else if (key === 'check') {
    state.settings.gateway.github.running = true;
    request('/api/github/check', {}).then(showSettings, handleError);
  } else if (key === 'add') {
    // The Mac app takes the token from the clipboard to the gateway; it never comes here.
    state.settings.adding = 'asking GitHub…';
    state.settings.added = false;
    native.postMessage({ type: 'githubToken' });
  } else if (account) {
    // Where a token is renewed or approved for an organisation; GitHub CLI's needs a sign-in with that organisation.
    openUrl(account.source === 'cli' && account.sso.length ? `https://github.com/orgs/${account.sso[0]}/sso`
      : `https://github.com/settings/${account.kind === 'fine-grained' ? 'personal-access-tokens' : 'tokens'}`);
  } else if (key === 'readOnly') {
    madeFor = owner ?? null;
    openUrl(readOnlyToken(owner));
  } else if (key === 'classic') {
    madeFor = null;
    openUrl(CLASSIC_TOKEN);
  }
}

// The Mac app is back with the login of the account it added, or with what is wrong.
function githubAdded(text, ok) {
  if (ok) toast(`Added ${text}`);
  if (!state.settings) return;
  state.settings.adding = null;
  state.settings.addError = ok ? null : text;
  state.settings.added = ok;
  loadSettings();
  render();
}

// Download only, from here
// Their page is there: time to look for new versions (server/plugins/).
const pluginsShown = () => request('/api/plugins', { step: 'opened' }).then(showSettings, () => {});
// The Mac app is back with the token for a plugin, or with what is wrong.
function pluginToken(text, ok) {
  if (ok || !state.settings) toast(ok ? 'Your access key is saved in this Mac’s keychain.' : text);
  else state.settings.failed = { on: state.settings.on, text };
  if (state.settings) loadSettings();
}
// to here.

// What the token just added can see, right under "Add an account".
function addedHtml({ added }) {
  if (!added) return '';
  const { login, replaced, links, read, unreadable } = added;
  const start = replaced ? `It replaces the earlier key of ${esc(login)}.` : '';
  if (!links) return start ? `<p class="note">${start}</p>` : '';
  if (read === null) return `<p class="note">${start} What it can read shows after the next check.</p>`;
  const theirs = madeFor && unreadable.filter((repo) => repo.toLowerCase().startsWith(`${madeFor.toLowerCase()}/`));
  if (theirs?.length) {
    return `<p class="note warn">${start} This key can’t read ${esc(few(theirs))} yet. Either ${esc(madeFor)} still has to approve it, or the repositories aren’t picked under “Repository access” on GitHub.</p>`;
  }
  const all = `${start} It reads ${read} of your ${links} ${links === 1 ? 'link' : 'links'}`;
  return unreadable.length ? `<p class="note">${all}. For ${esc(few(unreadable))}, create another key above.</p>` : `<p class="note">${all}.</p>`;
}

// ⌫ twice, because the token is gone with it.
function removeAccount({ id }) {
  const s = state.settings;
  if (s.removing !== id) {
    s.removing = id;
    return;
  }
  s.removing = null;
  request('/api/github/remove', { id }).then((g) => {
    showSettings(g);
    toast('The account and its access key are removed');
  }, handleError);
}

const ACCOUNT_STATES = {
  refused: 'GitHub no longer accepts its key, create a new one', limited: 'GitHub asks to wait', unreachable: 'GitHub can’t be reached', locked: 'the keychain is locked',
};
function accountHtml(a) {
  if (state.settings.removing === a.id) return '<span class="warn">⌫ again removes it and its access key</span>';
  const warn = (text) => `<span class="warn">${esc(text)}</span>`;
  const parts = [
    a.state === 'works' ? (a.owners.length ? esc(`works, reads ${a.owners.join(', ')}`) : state.settings.gateway.github.links ? warn('works, but can’t read any of your links') : 'works') : ACCOUNT_STATES[a.state] ? warn(a.state === 'refused' && a.source === 'cli' ? 'GitHub no longer accepts it, sign in again in GitHub CLI' : ACCOUNT_STATES[a.state]) : 'not needed so far',
    a.sso.length && warn(`approve it for ${a.sso.join(', ')}: ⏎ opens GitHub`), a.refusedBy.length && warn(`${a.refusedBy.join(', ')} doesn’t allow it`),
  ].filter(Boolean).join(', ');
  const more = [a.source === 'cli' && 'from GitHub CLI', a.expires && `until ${dateTitle(a.expires).replace(/^\w+,? /, '')} ${a.expires.slice(0, 4)}`].filter(Boolean).join(', ');
  return `${parts}${more ? ` <span class="size">${esc(more)}</span>` : ''}`;
}

// Without an account nothing can be asked, so the first switch says what to do next.
function noAccountHtml({ offer, cli, tokens, running }, useCli) {
  if (running && !offer.length) return '<p class="note">Looking for accounts…</p>';
  const add = tokens && native ? 'create an access key below and add it' : 'add one in the Mac app';
  const next = offer.length ? `GitHub CLI on this Mac has ${esc(inWords(offer))}: turn on “Use the accounts from GitHub CLI” below. Or ${add}.`
    : cli && useCli ? `GitHub CLI isn’t signed in. Run <b>gh auth login</b> in Terminal, or ${add}.` : `Next, ${add}.`;
  return `<p class="note warn">Trotzdem needs an account to read GitHub. ${next}</p>`;
}

async function saveSettings(patch) {
  try {
    const g = await request('/api/settings', patch);
    if (state.settings) state.settings.gateway = g;
    // Ask again with the new settings.
    state.suggest = null;
    render();
    if (patch.github || patch.meetings) load();
  } catch (e) {
    handleError(e);
  }
}

const TICK = '<svg viewBox="0 0 12 12"><path d="M2.5 6.3 5 8.8 9.6 3.6"/></svg>';

// What a row asks before it does it: { title, lines, <key>: [label, what then] }.
const KEY_LABEL = { Enter: '⏎', Escape: 'esc' };
function questionHtml({ title, lines, ...keys }) {
  return `<div class="note ask"><p><b>${esc(title)}</b></p>${lines.map((x) => `<p>${esc(x)}</p>`).join('')}<div class="answers">${Object.entries(keys).filter(([, x]) => x).map(([key, [label]]) => `<button type="button" data-choice="${key}"><kbd>${KEY_LABEL[key] ?? key}</kbd> ${esc(label)}</button>`).join('')}</div></div>`;
}

// Under the row: what is still to be confirmed, or the question.
function choiceHtml({ key, list, after, asked, model }, g) {
  const button = (does, text) => `<button type="button" data-choice="${does}">${text}</button>`;
  if (key === 'model') {
    const name = (x) => `“${esc(g.models.find((m) => m.key === x)?.label ?? '')}”`;
    return `<div class="note ask"><p>${esc(modelNote(model, g))}</p>${button('Enter', `<kbd>⏎</kbd> Use ${name(model)}`)}${button('Escape', `<kbd>esc</kbd> Keep ${name(g.settings.suggest.model)}`)}</div>`;
  }
  const title = (id) => esc(g.reminders.lists.find((l) => l.id === id)?.title ?? '');
  const has = g.settings.reminders.list;
  const keep = button('Escape', `<kbd>esc</kbd> ${key === 'after' ? 'Keep completing them' : has ? `Keep “${title(has)}”` : 'Take none'}`);
  if (asked) return `<div class="note ask"><p>${esc(questionOf({ ...asked, after }))}</p>${button('Enter', `<kbd>⏎</kbd> ${after === 'delete' ? 'Move and delete' : 'Move'}`)}${keep}</div>`;
  const until = key === 'after' ? 'Until you confirm it, they are completed.' : has ? `Until you confirm another, “${title(has)}” stays the list.` : 'Nothing moves until you confirm a list.';
  return `<div class="note ask"><p>${until}</p>${button('Enter', `<kbd>⏎</kbd> ${key === 'after' ? 'Delete them' : `Choose “${title(list)}”`}`)}${keep}</div>`;
}

function renderSettings() {
  el.settings.hidden = !state.settings;
  if (!state.settings) return;
  // While a line is typed the rest stays as it is.
  if (state.settings.typing?.drawn) {
    drawLine();
    return;
  }
  const g = state.settings.gateway;
  const typed = el.find.value.trim();
  const value = (row) => {
    if (row.needs) return `<span class="size">${esc(row.needs)}</span>`;
    if (row.busy && state.settings.busy === row.id) return esc(row.busy);
    if (row.alert) return `<span class="warn">${esc(row.shows)}</span>`;
    if (row.shows) return esc(row.shows.time ? [row.shows.first, `last checked ${timeLabel(row.shows.time)}`].filter(Boolean).join(', ') : row.shows);
    if (row.kind === 'link') return row.key === 'licences' && native ? 'opens the list' : 'opens the browser';
    if (row.kind === 'hotkey') {
      const h = state.settings.hotkeys[row.key];
      if (state.settings.recording === row.key) return '<span class="recording">press a shortcut</span>';
      return `${esc(hotkeyLabel(h.spec))}${h.taken ? ' <span class="warn">taken by another app</span>' : ''}`;
    }
    if (row.kind === 'vault') return esc(state.settings.vault);
    if (row.kind === 'update') return row.key === 'version' ? esc(g.updates.version ?? '') : row.key === 'install' ? esc(state.view.update?.state === 'link' ? 'opens its page' : 'restarts Trotzdem') : g.updates.trouble ? `<span class="warn">${esc(g.updates.trouble)}</span>` : g.updates.checked ? `last checked ${timeLabel(g.updates.checked)}` : 'not checked yet';
    if (row.kind === 'areas') return esc(foldersText(g.settings.areas)) || 'none';
    if (row.kind === 'keysAt') return `‹ ${state.prefs.keysAt} ›`;
    if (row.kind === 'delay') return `‹ ${delayLabel(state.settings.collapseDelay)} ›`;
    if (row.kind === 'model') {
      const m = g.models.find((x) => x.key === shownModel(state.settings.choice, g));
      return `‹ ${esc(m.label)} › <span class="size">${esc(m.size)}</span>`;
    }
    if (row.kind === 'github') {
      const { every } = g.settings.github;
      const { checked: at, links, read, running } = g.github;
      if (row.key === 'every') return `‹ ${EVERY_LABELS[every] ?? `every ${every} minutes`} ›`;
      if (row.key === 'away') return `‹ ${AWAY_LABELS[g.settings.github.away]} ›`;
      if (row.key === 'check') return running ? 'checking…' : at ? `last checked ${timeLabel(at)} <span class="size">${read} of ${links} links read</span>` : 'not checked yet';
      if (row.key === 'account') return accountHtml(row.account);
      return row.key === 'add' ? esc(state.settings.adding ?? 'from the clipboard') : 'opens GitHub';
    }
    if (row.key === 'before') return `‹ ${g.settings.meetings.before ? `${g.settings.meetings.before} minutes` : 'at the start'} ›`;
    if (row.key === 'who') return 'opens the note';
    if (row.key === 'list') {
      const list = g.reminders.lists.find((l) => l.id === shownChoice(state.settings.choice, g).list);
      return `‹ ${list ? esc(list.title) : 'pick one'} ›`;
    }
    if (row.key === 'after') return `‹ ${shownChoice(state.settings.choice, g).after === 'delete' ? 'delete them' : 'complete them'} ›`;
    return `‹ ${Math.round(g.settings.suggest.bars[row.key] * 100)}% ›`;
  };
  const { reminders, github, meetings } = g?.settings ?? {};
  const switches = ['look', 'enabled', 'top3', 'github', 'cli', 'back', 'make', 'meetings', 'meetingNotice', 'huddles', 'calendar'];
  const checked = (row) => (row.check !== undefined ? row.check : row.kind === 'toggle' ? state.prefs[row.key] : row.key === 'look' ? Boolean(g.settings.updates.check) : row.key === 'meetings' ? meetings.enabled : row.key === 'meetingNotice' ? meetings.notify : row.key === 'huddles' ? meetings.slack : row.key === 'calendar' ? !meetings.skip.includes(row.of) : row.key === 'github' ? github.enabled : row.key === 'cli' ? github.cli : row.key === 'back' ? github.back[row.news] : row.key === 'make' ? github.make[row.news] : row.key === 'top3' ? reminders.top3.enabled : reminders.enabled);
  const isSwitch = (row) => (row.does ? row.check !== undefined : row.kind === 'toggle' || switches.includes(row.key));
  const plain = (text) => `<p class="note">${esc(text)}</p>`;
  const warn = (text) => `<p class="note warn">${esc(text)}</p>`;
  // What there is to say after a row: what is wrong, else what it is about (settings.js), once for rows that share it.
  const about = (row, next) => {
    if (hasQuestion(row)) return questionHtml(row.question);
    if (state.settings.failed?.on === row.id) return warn(state.settings.failed.text);
    if (row.warn) return warn(row.warn);
    // What the others say goes by their keys, which are not this one's.
    if (row.does) return row.says ? plain(row.says) : '';
    if (state.settings.choice?.key === row.key && isChoice(row)) return choiceHtml(state.settings.choice, g);
    if (row.kind === 'hotkey' && state.settings.recording) return next?.kind === 'hotkey' ? '' : plain('esc cancels, ⌫ resets.');
    if (row.key === 'meetings' && g.meetings.error) return warn(g.meetings.error);
    if (row.key === 'huddles' && meetings.slack && !state.settings.huddles.allowed) return warn('Allow Accessibility in System Settings › Privacy & Security to read huddle names.');
    if (row.key === 'top3') {
      const { title, icloud, error } = g.reminders.top3;
      if (error) return warn(error);
      if (title && !icloud) return warn(`“${title}” is on this Mac only. Turn on Reminders in iCloud settings, then turn this off and on.`);
      if (title) return plain(noteOf(row, said()).replace('In a list of its own', `In the list “${title}”`));
    }
    if (row.key === 'github' && github.enabled && !g.github.accounts.length) return noAccountHtml(g.github, github.cli);
    if (row.key === 'cli' && g.github.cliError) return warn(g.github.cliError);
    if (row.key === 'add' && state.settings.addError) return warn(state.settings.addError);
    if (row.key === 'add' && state.settings.added) return addedHtml(g.github);
    // Where a key can be created, else where GitHub is asked.
    const unread = g?.github?.accounts.length && g.github.unreadable.length ? warn(`No account can read ${few(g.github.unreadable)} yet.`) : '';
    if (row.key === 'check') return (g.github.tokens && native ? '' : unread) + (g.github.absent.length ? warn(`GitHub couldn’t find ${few(g.github.absent)}. Check the link in your task.`) : '');
    if (row.key === 'readOnly' && next?.key !== 'readOnly' && unread) return unread + plain(noteOf(row, said()));
    const lacks = row.key === 'make' ? lacksOf(row.news, g.github.accounts).map(warn).join('') : '';
    if (row.note && row.note === next?.note) return lacks;
    if (row.note === 'harvest' && g.reminders.error) return warn(g.reminders.error);
    const note = noteOf(row, said());
    return lacks + (note ? plain(note) : '');
  };
  // Of what was found, the page it is on, and what is said about it where that is what fits.
  const draw = (row, i, list) => {
    const head = !typed && row.section && row.section !== list[i - 1]?.section ? `<h3>${esc(row.section)}</h3>${row.lead ? `<p class="note lead">${esc(row.lead)}</p>` : ''}` : '';
    const label = typed ? lit(row.label, row.at) : esc(row.label);
    const tick = isSwitch(row) && !row.needs;
    return `${head}<div class="option${i === at ? ' sel' : ''}" data-row="${i}" tabindex="-1" ${tick ? `role="checkbox" aria-checked="${checked(row)}"` : 'role="button"'}>`
      + (tick ? `<span class="box" aria-hidden="true">${TICK}</span><span class="is">${label}</span>` : `<span class="name${typed || row.does || ['hotkey', 'delay', 'keysAt', 'github', 'meetings', 'link'].includes(row.kind) ? ' wide' : ''}">${label}</span><span class="value">${value(row)}</span>`)
      + (typed ? `<span class="on-page">${esc(row.place ?? pageName(row.page))}</span>` : '') + '</div>'
      + (typed ? (hasQuestion(row) || state.settings.failed?.on === row.id || (row.does && row.warn && i === at) ? about(row) : state.settings.choice?.key === row.key && isChoice(row) ? about(row) : row.by === 'note' && noteOf(row, said()) !== noteOf(list[i + 1] ?? {}, said()) ? plain(noteOf(row, said())) : '') : about(row, list[i + 1]));
  };
  const selected = currentSetting();
  const at = selected ? state.settings.sel : -1;
  if (state.settings.typing?.on !== selected?.id) state.settings.typing = null;
  const all = shownSettings();
  el.pages.innerHTML = PAGES.map((p, i) => `<div role="tab" aria-selected="${!typed && p.id === tabOf(state.settings.page)}" aria-controls="setting-rows" aria-keyshortcuts="Meta+${i + 1}" data-page="${p.id}" tabindex="-1">${p.name}<kbd aria-hidden="true">⌘${i + 1}</kbd></div>`).join('');
  const { page } = state.settings;
  const up = !typed && tabOf(page) !== page ? pageName(page) : null;
  const title = up ? all[0]?.place ?? '' : pageName(page);
  el.options.setAttribute('aria-label', typed ? 'Found' : title);
  el.options.innerHTML = (typed ? '' : up ? `<div class="inside"><button type="button" data-up tabindex="-1" aria-label="Back to ${up}">‹ ${up}</button><h2>${esc(title)}</h2></div>` : `<h2>${title}</h2>`) + all.map(draw).join('')
    + (all.length ? '' : `<p class="note">${typed ? 'No matching settings' : 'Available in the Mac app only'}</p>`);
  el.settingsKeys.innerHTML = [
    ...(selected?.needs ? [k('⏎', 'shows requirement')] : selected ? [hasQuestion(selected) ? k('⏎', 'confirm') : isSwitch(selected) ? k('space', 'switch') : selected.account ? k('⏎', 'open on GitHub') : selected.opens ? k('⏎', 'open') : selected.act || selected.kind === 'vault' || selected.kind === 'areas' ? k('⏎', 'run') : selected.kind === 'hotkey' ? k('⏎', 'record') : k('← →', isChoice(selected) ? 'browse' : 'change'),
      ...(isChoice(selected) && state.settings.choice ? [k('⏎', state.settings.choice.asked ? 'yes' : 'chooses')] : []),
      ...(selected.account?.source === 'token' ? [k('⌫ ⌫', 'removes')] : [])] : typed && all.length ? [k('⏎', 'shows the first')] : []),
    k('↑ ↓', 'move'), k('tab', 'next page'), k('esc', selected && hasQuestion(selected) ? 'cancel' : state.settings.choice ? 'keeps the old one' : typed ? 'clears' : up ? `back to ${up}` : 'closes'),
  ].map((x) => `<span>${x}</span>`).join('');
  // The row one is on has the focus, so VoiceOver reads it and its state; else the field has it.
  const sel = el.options.querySelector('.sel');
  if (state.settings.typing) {
    sel.after(line);
    drawLine();
    return;
  }
  if (!state.commands && !state.prompt) {
    if (sel) sel.focus({ preventScroll: true });
    else if (document.activeElement !== el.find) el.find.focus({ preventScroll: true });
  }
  for (const x of [sel?.nextElementSibling, sel]) if (x?.matches('.note, .sel')) x.scrollIntoView({ block: 'nearest' });
  if (at === 0) el.options.scrollTop = 0;
}

function toggleFloaterTop3() {
  state.floaterTop3 = !state.floaterTop3;
  localStorage.setItem('tro.floaterTop3', state.floaterTop3 ? '1' : '0');
  toast(state.floaterTop3 ? 'The floater shows pins and the top 3' : 'The floater shows the active task only');
  render();
}

// What each command does (web/commands.js has their keys and names), with the key that was pressed.
const RUN = {
  // An old task that was changed just now has its answer.
  down: (e) => (e.key === 'j' && inOld() && !held.has(state.selId) ? !e.repeat && keepOld() : e.shiftKey || e.key === 'J' ? extend(1) : move(1)),
  up: (e) => ((e.shiftKey && e.key !== 'Tab') || e.key === 'K' ? extend(-1) : move(-1)),
  first: (e) => (e.shiftKey ? extend(-Infinity) : move(-Infinity)),
  last: (e) => (e.shiftKey ? extend(Infinity) : move(Infinity)),
  linkNext: () => toLink(1),
  linkBack: () => toLink(-1),
  before: (e) => (e.repeat ? null : back()),
  // On the active task ⏎ is the pause. Held down, it doesn't start a task and pause it again.
  activate: (e) => {
    if (e.repeat) return null;
    if (offered()) return tour('start');
    if (onUpdate()) return updateYes();
    if (e.key === 'Enter' && linkAt()) return openAt(e);
    return selected()?.active ? RUN.pause() : act(selected(), 'activate');
  },
  pause: () => act(state.view.active, 'pause'),
  pin: () => toggleAll('pin', (t) => t.pinned),
  pinUp: () => movePin(selected(), 'pinUp'),
  pinDown: () => movePin(selected(), 'pinDown'),
  done: doneOrOpen,
  cancel: (e) => endTasks('cancel', targets(), {}, e),
  delete: deleteTasks,
  top3: () => toggleAll('top3', (t) => t.top3),
  now: () => toTier('now'),
  next: () => toTier('next'),
  later: () => toTier('later'),
  stay: keepOld,
  firstStep: () => selected() && askStep(selected(), { asked: false }),
  showDone: toggleDone,
  // All tasks, as one for later or in the inbox can be ready too.
  readyToMerge: async () => {
    state.filter = { tag: '#git/ready-to-merge' };
    await setScreen('all');
    toast('PRs ready to merge · ⌘F esc clears');
  },
  gotDone: () => openDone(),
  suggestion: (e) => takeSuggestion(e.key),
  due: () => chord('due'),
  start: () => chord('start'),
  priority: () => chord('priority'),
  repeat: () => chord('repeat'),
  review: () => chord('review'),
  group: () => chord('group'),
  area: () => chord('area'),
  filter: () => chord('filter'),
  project: () => openProjectPrompt(targets()),
  tags: () => openTagsPrompt(targets()),
  person: () => openTagsPrompt(targets(), { person: true }),
  wait: waitOn,
  edit: () => selected() && editTask(selected()),
  breakDown: () => selected() && breakDown(selected()),
  move: () => openMove(targets()),
  new: () => openPrompt('capture', { label: 'New', placeholder: 'Buy bread fri @mira +kitchen #a/home' }),
  find: openFind,
  note: (e) => (linkAt() ? openAt(e) : selected() && openNote(selected())),
  link: () => (onUpdate() ? openNews() : linkOf(selected()) ? openUrl(linkOf(selected())) : toast('No link in this task')),
  copy: copyText,
  copyLink: () => copyLink(targets()),
  duplicate,
  undo,
  personYes: () => asked() && answerWho(asked().tag),
  personOther: () => {
    if (!asked()) return;
    loadFacets();
    openPrompt('whoIs', { label: asked().name ?? asked().meeting, placeholder: 'the tag for this person; tab completes' });
  },
  personNone: () => asked() && answerWho(null),
  meetingAway: () => (meetingOf(selected()) ?? meetingsHere()[0]) && putAway(meetingOf(selected()) ?? meetingsHere()[0]),
  update: updateYes,
  updateCheck: () => update({ step: 'check' }).then((u) => { if (u?.trouble) toast(u.trouble); else if (u && !state.view.update?.version) toast('No newer version is out'); }),
  tour: () => tour('start'),
  tourEnd: () => tour('end'),
  home: () => setScreen('focus'),
  all: openAll,
  finish: finishReview,
  floaterTop3: toggleFloaterTop3,
  macFocus: () => liftFocus(!state.view.focus.lifted),
  inbox: () => setScreen(inInbox() ? 'focus' : 'inbox'),
  settings: () => openSettings(),
  settingsGeneral: () => openSettings('general'),
  settingsTasks: () => openSettings('tasks'),
  settingsMeetings: () => openSettings('meetings'),
  settingsReminders: () => openSettings('reminders'),
  settingsGitHub: () => openSettings('github'),
  settingsPlugins: () => openSettings('plugins'), // download only
  settingsShortcuts: () => openSettings('shortcuts'),
  github: () => request('/api/github/check', {}).then(() => toast('Checked GitHub'), handleError),
  commands: toggleCommands,
  changelog: openNews,
  policy: () => openUrl(LINKS.privacy[1]),
  licences: () => (native ? native.postMessage({ type: 'licences' }) : openUrl('https://github.com/benpeter/trotzdem-app#licence')),
  keys: () => openCommands({ keys: true }),
  back: () => {
    if (linkAt()) {
      state.link = null;
      render();
    } else if (onUpdate()) {
      updateNo();
    } else if (onQuestion()) {
      putAway(meetingsHere().find((m) => m.questions.includes(asked())));
    } else if (state.marked) {
      state.marked = null;
      render();
    } else if (state.query.trim()) {
      state.query = '';
      load();
    } else if (state.filter) {
      setFilter(null);
    } else if (state.group) {
      setGroup(null);
    } else if (onScreen()) {
      setScreen('focus');
    } else if (state.picked) {
      state.picked = null;
      render();
    } else if (meetingOf(selected())) {
      putAway(meetingOf(selected()));
    } else if (offered()) {
      tour('skip');
    } else if (inFocus()) {
      liftFocus(true);
    } else {
      collapse();
    }
  },
};

// The command of a key, with ⌘ (⌃ for undo as well) in front; ⇧ counts there only for letters that have both.
function commandOf(e) {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.metaKey) {
    const id = (e.shiftKey ? BY_KEY.get(`⇧⌘${key}`) : null) ?? BY_KEY.get(`⌘${key}`);
    // Outside a review ⌘⏎ is o.
    if (id === 'finish' && !inReview()) return 'note';
    return id;
  }
  if (e.ctrlKey) return key === 'z' ? 'undo' : null;
  if (key === 'Tab' && e.shiftKey && !e.altKey) return 'up';
  return e.altKey ? null : BY_KEY.get(e.key);
}

document.addEventListener('keydown', async (e) => {
  if (!state.view) return;
  const id = commandOf(e);
  cursor.key(id ?? e.key);
  // Any other key ends the question before a delete, and does its own job; esc does only that.
  if (deleting.asked() && id !== asksTo) {
    deleting.cancel();
    render();
    if (e.key === 'Escape') {
      e.preventDefault();
      return;
    }
  }
  if (id === 'commands' && !state.settings?.recording) {
    e.preventDefault();
    toggleCommands();
    return;
  }
  if (state.mode !== 'full' || e.target === el.input || state.commands) return;
  if (id === 'settings') {
    e.preventDefault();
    openSettings();
    return;
  }
  if (state.settings?.recording) {
    e.preventDefault();
    recordHotkey(e);
    return;
  }
  if (state.settings) {
    onSettingsKey(e);
    return;
  }
  // Any other key goes on without a day, and does what it always does.
  if (state.chord === 'until' && e.key !== 'Shift' && (e.metaKey || e.ctrlKey || e.altKey || !UNTIL_RE.test(e.key))) state.chord = null;
  if (e.metaKey && e.key.toLowerCase() === 'n' && state.chord === 'area') {
    e.preventDefault();
    state.chord = null;
    newArea(targets());
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) {
    if (!id || (['copy', 'copyLink'].includes(id) && !selected())) return;
    e.preventDefault();
    if (onlyLooks(id)) return;
    if (id === 'note' && state.marked) toast('That is for one task · esc selects just one');
    else await RUN[id](e);
    return;
  }
  // Shift on its own is the way to + # ⇧R, not a key: it must not end a chord.
  if (e.key === 'Shift' || e.key === 'CapsLock') return;
  if (state.chord) {
    e.preventDefault();
    // ! held down is no 1. With Shift still down the digits come as ! @ # …, so they count by their key.
    if (state.chord === 'priority' && e.repeat) return;
    const digit = state.chord === 'priority' && /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
    await resolveChord(digit || e.key);
    return;
  }
  if (inDone() && PERIOD_KEYS[e.key]) {
    e.preventDefault();
    await openDone(PERIOD_KEYS[e.key]);
    return;
  }
  if (!id) return;
  e.preventDefault();
  if (onlyLooks(id)) return;
  state.reveal = 'near';
  // Keys for one task say so while several are selected.
  if (command(id).one && state.marked) toast('That is for one task · esc selects just one');
  else await RUN[id](e);
});

// The command palette (⌘K), and with { keys: true } the list of all keys (?): one card, one way to type and choose.
// It lies over the window and changes nothing under it until one runs.
const RECENT = 5;
const recentCommands = () => JSON.parse(localStorage.getItem('tro.recent') ?? '[]');

function commandContext() {
  const items = targets();
  const suggested = suggestedFor(selected());
  return {
    items, item: selected(), marked: Boolean(state.marked), screen: state.screen, query: state.query.trim(), filter: state.filter, group: state.group, active: state.view.active,
    link: linkOf(selected()), links: selected() ? stopsOf(selected()).length : 0, at: linkAt(), undo: state.view.undo, github: state.view.github, slack: state.slack, obsidian: state.obsidian, native: Boolean(native),
    floaterTop3: state.floaterTop3, today: state.view.today, areas: areaKeys(), suggestions: state.marked ? [] : suggested, hotkeys: state.hotkeys, reviewsDue: state.view.reviewsDue ?? [], tour: state.view.tour,
    update: state.view.update, updates: state.view.updates, onUpdate: onUpdate(), updateBusy: onUpdate() && updateBusy(updateLine()),
    back: linkAt() ? 'back to the task' : onUpdate() ? updateBusy(updateLine()) ? null : updateLine().ask ? 'no' : 'not now' : onQuestion() ? 'put away' : state.query.trim() ? 'clear search' : state.filter ? 'clear filter' : state.group ? 'ungroup' : onScreen() ? 'home' : !state.picked && meetingOf(selected()) ? 'put away' : inFocus() && !offered() ? 'all areas' : null, focus: state.view.focus,
    old: inOld(), doneToday: showsDone(), meeting: (meetingOf(selected()) ?? meetingsHere()[0])?.id ?? null, question: asked(),
  };
}

function toggleCommands() {
  if (state.commands) {
    const { keys } = state.commands;
    closeCommands();
    if (!keys) return;
  }
  // In the floater the app makes room first, then opens it (tro.commands).
  if (state.mode !== 'full') {
    if (native) {
      native.postMessage({ type: 'command', name: 'commands' });
      return;
    }
    setMode('full');
  }
  if (state.view && !state.settings?.recording) openCommands();
}

function openCommands({ keys = false } = {}) {
  if (state.chord === 'until') state.chord = null;
  state.commands = { keys, sel: -1, list: [], focus: document.activeElement };
  native?.postMessage({ type: 'hotkeys' });
  loadFacets();
  // The settings it finds.
  if (!keys) {
    const menu = state.commands;
    request('/api/settings').then((g) => {
      menu.gateway = g;
      if (state.commands === menu && el.commandInput.value.trim()) renderCommands();
    }, () => {});
  }
  el.commandInput.value = '';
  el.commandInput.placeholder = keys ? 'Find a key' : 'Type what you want to do';
  for (const x of [el.commands, el.commandList]) x.setAttribute('aria-label', keys ? 'All keys' : 'Command palette');
  el.commands.classList.toggle('keys', keys);
  el.commands.hidden = false;
  renderCommands();
  el.commandInput.focus();
}

function closeCommands() {
  const { focus } = state.commands;
  state.commands = null;
  deleting.closed();
  el.commands.hidden = true;
  el.commandInput.blur();
  if (focus === el.input && state.prompt) focus.focus();
}

const lit = (name, at) => [...name].map((ch, i) => (at.includes(i) ? `<b>${esc(ch)}</b>` : esc(ch))).join('').replaceAll('</b><b>', '');

// Rows without an id only explain: they are read, not chosen.
const nextCommand = (from, step) => {
  const { list } = state.commands;
  for (let n = 1; n <= list.length; n += 1) {
    const i = (from + step * n + list.length * 2) % list.length;
    if (list[i].id) return i;
  }
  return -1;
};

function renderCommands() {
  const c = commandContext();
  const m = state.commands;
  const typed = el.commandInput.value;
  const before = m.list[m.sel]?.id;
  m.list = m.keys ? keyList(typed, c) : [...find(typed, c, recentCommands()), ...(m.gateway ? asCommands(typed, { gateway: m.gateway, hotkeys: state.hotkeys ?? null, collapseDelay: native ? 0 : null, vault: native ? '' : null, huddles: null, slack: state.slack, native: Boolean(native) }) : [])];
  // The first match is chosen; in the key list only once something is typed, as it is there to be read.
  m.sel = before ? m.list.findIndex((r) => r.id === before) : -1;
  if (m.sel < 0 && (typed.trim() || !m.keys)) m.sel = nextCommand(-1, 1);
  const task = c.items.length > 1 ? `${c.items.length} tasks` : c.item?.text ?? 'No task selected';
  el.commandTask.textContent = m.keys ? `All keys · ${task}` : task;
  let group = null;
  let html = '';
  const grouped = !typed.trim();
  m.list.forEach((r, i) => {
    if (grouped && r.group !== group) {
      html += `${group ? '</div>' : ''}<div role="group" aria-label="${GROUPS[r.group]}"><div class="label" aria-hidden="true">${GROUPS[r.group]}</div>`;
      group = r.group;
    }
    const key = r.key ? `<kbd>${esc(r.key)}</kbd>` : '';
    const name = `<span class="name">${lit(m.keys ? r.text : r.name, r.at)}</span>`;
    html += `<div role="option" id="command-${i}" data-n="${i}" aria-selected="false"${r.id ? '' : ' aria-disabled="true"'}>${m.keys ? key + name : name + key}</div>`;
  });
  if (m.keys && grouped) html = `<p class="intro">No need to learn these. The command palette (<b>⌘K</b>) finds commands and settings by name.</p>${html}`;
  el.commandList.innerHTML = html ? html + (group ? '</div>' : '') : `<div class="none">${m.keys ? 'No key' : 'No command'} matches</div>`;
  showCommand();
}

function showCommand() {
  const { sel, list } = state.commands;
  for (const x of el.commandList.querySelectorAll('[role=option]')) {
    const on = Number(x.dataset.n) === sel;
    x.classList.toggle('sel', on);
    x.setAttribute('aria-selected', on);
    if (on) x.scrollIntoView({ block: 'nearest' });
  }
  if (sel >= 0 && !list.slice(0, sel).some((r) => r.id)) el.commandList.scrollTop = 0;
  if (sel >= 0) el.commandInput.setAttribute('aria-activedescendant', `command-${sel}`);
  else el.commandInput.removeAttribute('aria-activedescendant');
}

async function runCommand(r) {
  if (!r?.id) return;
  closeCommands();
  if (!r.page) localStorage.setItem('tro.recent', JSON.stringify([r.id, ...recentCommands().filter((id) => id !== r.id)].slice(0, RECENT)));
  // What it lay over ends, as with esc.
  if (state.settings) stopRecording();
  state.settings = null;
  state.chord = null;
  if (state.prompt) closePrompt();
  else render();
  if (r.page) openSettings(r.page, r.on);
  else if (r.of === 'suggestion') await takeSuggestion(r.press);
  else if (r.of) {
    state.chord = r.of;
    await resolveChord(r.press);
  } else if (command(r.id).native) native.postMessage({ type: 'command', name: r.id });
  else await RUN[r.id]({ key: '' });
}

function filterCommands() {
  state.commands.list = [];
  el.commandList.scrollTop = 0;
  renderCommands();
}

el.commandInput.addEventListener('input', filterCommands);
el.commandInput.addEventListener('keydown', async (e) => {
  const m = state.commands;
  if (!m || e.isComposing) return;
  // Nothing typed here reaches the list; ⌘K itself goes on to the page's own handler, which closes the palette.
  if (commandOf(e) !== 'commands') e.stopPropagation();
  const empty = !el.commandInput.value;
  if (e.key === 'Escape' && m.keys && !empty) {
    e.preventDefault();
    el.commandInput.value = '';
    filterCommands();
  } else if (e.key === 'Escape' || (e.key === '?' && m.keys && empty)) {
    e.preventDefault();
    closeCommands();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    m.sel = e.key === 'ArrowDown' ? nextCommand(m.sel, 1) : nextCommand(Math.max(m.sel, 0), -1);
    showCommand();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    await runCommand(m.list[m.sel]);
  } else if (e.key === 'Tab') e.preventDefault();
});
// The field keeps the keyboard; a click beside the card closes it.
el.commands.addEventListener('mousedown', (e) => {
  if (e.target !== el.commandInput) e.preventDefault();
});
el.commands.addEventListener('click', async (e) => {
  const option = e.target.closest('[data-n]');
  if (option) await runCommand(state.commands.list[Number(option.dataset.n)]);
  else if (e.target === el.commands) closeCommands();
});

// Mouse: click selects, double-click works on it

document.addEventListener('mousedown', (e) => {
  cursor.key('click');
  // The click still finds what it began on.
  if (state.link && !e.target.closest?.('.at')) {
    state.link = null;
    el.said.textContent = '';
    for (const x of el.list.querySelectorAll('.at')) x.classList.remove('at');
    el.hints.innerHTML = hints();
  }
  if (!deleting.asked()) return;
  deleting.cancel();
  // The click still finds the row it began on.
  el.list.querySelector('.suggest.ask')?.remove();
  el.hints.innerHTML = hints();
}, true);

el.hints.addEventListener('mousedown', (e) => e.preventDefault());
el.hints.addEventListener('click', (e) => e.target.closest('.menu') && toggleCommands());

el.list.addEventListener('click', (e) => {
  const who = e.target.closest('[data-who]')?.dataset.who;
  if (who) {
    RUN[{ yes: 'personYes', other: 'personOther', none: 'personNone' }[who]]();
    return;
  }
  const does = e.target.closest('[data-update]')?.dataset.update;
  if (does) {
    if (does === 'news') openNews();
    else if (does === 'yes') updateYes();
    else updateNo();
    return;
  }
  const step = e.target.closest('[data-tour]')?.dataset.tour;
  if (step) {
    tour(step);
    return;
  }
  const take = e.target.closest('.suggest [data-key]');
  if (take) {
    takeSuggestion(take.dataset.key);
    return;
  }
  const r = e.target.closest('[data-i]');
  // The second click of a double click is for the same task, though the rows may have moved after the first.
  if (!r || e.detail > 1) return;
  if (e.shiftKey) {
    extend(Number(r.dataset.i) - state.selIndex);
    return;
  }
  state.marked = null;
  state.link = null;
  state.asking = null;
  if (state.chord === 'until') state.chord = null;
  state.selIndex = Number(r.dataset.i);
  state.selId = rows()[state.selIndex]?.item.id ?? null;
  render();
});

el.list.addEventListener('dblclick', async (e) => {
  const r = e.target.closest('[data-i]');
  if (!r || e.target.closest('a.gh, a.hub, a.mail, a.slack')) return;
  const item = selected();
  if (item && !item.active && !item.done) await act(item, 'activate');
});

el.counts.addEventListener('click', () => setScreen(inInbox() ? 'focus' : 'inbox'));

// GitHub, mail and Slack links open in the browser, Mail or Slack; a click on one does not select its row.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a.gh, a.hub, a.mail, a.slack');
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  openUrl(a.href);
}, true);

// Text selected in the line with the mouse may end beside it.
let fromLine = false;
el.settings.addEventListener('mousedown', (e) => { fromLine = line.contains(e.target); });
el.settings.addEventListener('click', (e) => {
  if (fromLine || line.contains(e.target)) return undefined;
  // A click beside the line leaves it as esc does.
  state.settings.typing = null;
  const option = e.target.closest('[data-row]');
  const choice = e.target.closest('[data-choice]');
  if (choice) return settingsKey(choice.dataset.choice);
  if (option) {
    toSetting(Number(option.dataset.row));
    const row = currentSetting();
    if (row?.needs) showSetting(row);
    else if (row) changeSetting(row, 1);
  } else if (e.target.closest('[data-up]')) settingsUp();
  else if (e.target.closest('[data-page]')) settingsPage(e.target.closest('[data-page]').dataset.page);
  else if (e.target === el.find) toSetting(-1);
  else if (!e.target.closest('.help-card')) state.settings = null;
  render();
});
el.find.addEventListener('input', () => {
  toSetting(-1);
  el.options.scrollTop = 0;
  render();
});

el.floater.addEventListener('click', () => {
  if (!native) setMode('full');
});

// Surface API for the native shell

function setMode(mode) {
  if (mode !== 'full' && mode !== 'floater') return;
  held.drop();
  deleting.cancel();
  state.link = null;
  if (mode === 'floater') {
    state.chord = null;
    stopRecording();
    if (state.settings) {
      const { left, page, on } = state.settings;
      state.leftFor = left ? { at: left, page, on } : null;
    }
    state.settings = null;
    el.settings.hidden = true;
    if (state.commands) closeCommands();
    if (state.prompt) closePrompt();
    if (state.mode === 'full') state.collapsedAt = Date.now();
  } else if (state.mode === 'floater' && (Date.now() - state.collapsedAt > RETAIN_MS || (inShort(state.view?.meetings ?? []) && asking(state.view.meetings)))) {
    if (inShort(state.view?.meetings ?? [])) setTimeout(showMeeting);
    state.screen = 'focus';
    state.filter = null;
    state.group = null;
    state.query = '';
    state.picked = null;
    state.selId = null;
    state.selIndex = 0;
  }
  if (mode === 'full' && state.mode !== 'full') state.reveal = 'top';
  // Opening the full view brings in what was added to Reminders since the last harvest, and what GitHub says now.
  if (mode === 'full' && state.mode !== 'full') {
    request('/api/reminders/harvest', {}).catch(() => {});
    request('/api/github/check', { opened: true }).catch(() => {});
  }
  state.mode = mode;
  document.documentElement.dataset.mode = mode;
  load();
  // Back from the browser, the settings are where they were.
  if (mode === 'full' && state.leftFor) {
    const { at, page, on } = state.leftFor;
    state.leftFor = null;
    if (Date.now() - at < BROWSER_MS) openSettings(page, on);
  }
}

// The native shell's new-task hotkey: the capture prompt, filled with the clipboard text, selected.
function captureFrom(text) {
  if (state.prompt) closePrompt();
  state.chord = null;
  openPrompt('capture', { label: 'New', value: text, placeholder: 'Buy bread fri @mira +kitchen #a/home' });
  el.input.select();
}

// The Mac app's shortcuts, sent when the settings open and after a change: { name: { spec, default, taken } }.
function showHotkeys(hotkeys) {
  state.hotkeys = hotkeys;
  if (state.settings) state.settings.hotkeys = hotkeys;
  render();
}

// { allowed }: whether macOS lets the Mac app read the huddle's window. An edition or macOS that can't has no answer.
function showHuddles(huddles) {
  if (!state.settings) return;
  state.settings.huddles = huddles;
  render();
}

function showCollapseDelay(seconds) {
  if (!state.settings) return;
  state.settings.collapseDelay = seconds;
  render();
}

function showVault(name) {
  if (!state.settings) return;
  state.settings.vault = name;
  render();
}

// The Mac app changed the text size (⌘+ ⌘− ⌘0) and zoomed the page.
const showTextSize = (percent) => toast(`Text ${percent}%`);

window.tro = {
  voiceOver: (on) => whereClock.hold(on),
  setMode, capture: captureFrom, settings: () => openSettings(), open: openLink, copy: copyText, hotkeys: showHotkeys,
  collapseDelay: showCollapseDelay, vault: showVault, textSize: showTextSize, githubAdded, commands: toggleCommands, meeting: showMeeting, huddles: showHuddles,
  pluginToken, // download only
};

const events = new EventSource('/api/events');
events.addEventListener('change', () => {
  scheduleLoad();
  if (state.settings) loadSettings();
});
events.addEventListener('hello', scheduleLoad);
setInterval(() => load({ quiet: true }), 5 * 60_000);
request('/api/health').then((h) => {
  state.vaultName = h.vaultName;
  state.slack = h.slack;
  state.obsidian = h.obsidian;
  render();
}, () => {});
comeBack();
render();
native?.postMessage({ type: 'ready' });
