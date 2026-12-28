// The view "What did I get done?": its periods with their keys, and its list as text for ⌘C.
export const PERIOD_KEYS = { 1: 'today', 2: 'week', 3: 'lastWeek', 4: 'month' };
export const PERIOD_LABELS = { today: 'today', week: 'this week', lastWeek: 'last week', month: '30 days' };
export const nothingIn = (period) => `Nothing finished ${period === 'month' ? 'in the last 30 days' : PERIOD_LABELS[period]}.`;

// The titles of the list, and under each its tasks: plain text, without tags. A task under two people is there twice.
export const doneText = (sections) => sections.map((s) => [s.title, ...s.tasks.map((t) => `- ${t.text}`)].join('\n')).join('\n\n');

// What the keys do with a finished task: open it again, and look at it.
export const ON_DONE = ['done', 'copy', 'duplicate', 'undo', 'link', 'note', 'linkNext', 'linkBack', 'pause'];
