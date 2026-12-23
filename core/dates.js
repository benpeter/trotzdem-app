// Calendar dates as local YYYY-MM-DD strings.

const pad = (n) => String(n).padStart(2, '0');
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const GERMAN_WEEKDAYS = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const toDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};

export const addDays = (s, n) => {
  const d = toDate(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};

export const dayDiff = (a, b) => Math.round((toDate(a) - toDate(b)) / 864e5);

// The Monday of its week.
export const weekStart = (s) => addDays(s, -((toDate(s).getDay() + 6) % 7));

// How close a due date is, for shading it: overdue, today, soon (1-2 days), week (3-7), later.
export function dueProximity(due, today) {
  if (!due) return null;
  const days = dayDiff(due, today);
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= 2) return 'soon';
  return days <= 7 ? 'week' : 'later';
}

const isValid = (y, m, d) => {
  const date = new Date(y, m - 1, d, 12);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
};

const nextWeekday = (today, day) => addDays(today, ((day - toDate(today).getDay() + 7) % 7) || 7);

export function resolveDate(input, today) {
  const s = input.trim().toLowerCase();
  if (['t', 'tod', 'today', 'heute'].includes(s)) return today;
  if (['m', 'tom', 'tomorrow', 'morgen'].includes(s)) return addDays(today, 1);
  if (['w', 'next week'].includes(s)) return nextWeekday(today, 1);
  let m = s.match(/^\+?(\d+)\s*(d|w)?$/);
  if (m) return addDays(today, Number(m[1]) * (m[2] === 'w' ? 7 : 1));
  if (s.length >= 2) {
    const en = WEEKDAYS.findIndex((w) => w.toLowerCase().startsWith(s));
    if (en >= 0) return nextWeekday(today, en);
    const de = GERMAN_WEEKDAYS.indexOf(s);
    if (de >= 0) return nextWeekday(today, de);
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return isValid(+m[1], +m[2], +m[3]) ? s : null;
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})?$/);
  if (m) {
    const [d, mo] = [+m[1], +m[2]];
    let y = m[3] ? +m[3] : +today.slice(0, 4);
    if (!m[3] && `${y}-${pad(mo)}-${pad(d)}` < today) y += 1;
    return isValid(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  return null;
}

// What the date keys 1-4 mean, for the hints: tomorrow, then the weekdays after it.
export const dayKeyLabels = (today) => [1, 2, 3, 4]
  .map((n) => (n === 1 ? 'tmrw' : WEEKDAYS[toDate(addDays(today, n)).getDay()].toLowerCase()));

// Fri 18 Dec
export const dayLabel = (date) => {
  const d = toDate(date);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

export function relativeLabel(date, today) {
  const n = dayDiff(date, today);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  if (n < 0) return `${-n}d late`;
  const d = toDate(date);
  if (n < 7) return WEEKDAYS[d.getDay()];
  const label = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return n > 300 ? `${label} ${d.getFullYear()}` : label;
}
