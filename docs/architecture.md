# Architecture

## The vault is the only store

TRO lives in markdown files in the Obsidian vault on the Mac, and that stays the source of truth.
No surface reads or writes files itself. One process, the gateway, owns the vault, and every surface
talks to the gateway's API.

```
 macOS app ─┐
 browser ───┼── HTTP on 127.0.0.1 ──┐
            │                       ├── API (server/api.js) ── vault index (server/vault.js) ── ~/vault
 Slack, iOS ── Cloudflare relay ────┘          │
            (later, see below)           core/ (parse, filter, views, edits)
```

## Pieces

`core/` has no I/O. `task.js` parses a task line the way obsidian-tasks 8.4 does and edits it in
place. `file.js` finds the tasks in a file with what the filter needs (line, heading,
`doNotTrackTasks`). `rules.js` is the TRO base filter. `pins.js` reads the pins note
(`_org/tro-pins.md`, block links in pin order). `views.js` builds the views (focus, all tasks,
inbox, reviews), regroups any of them (due date, area, project, tag, person) and lists the facets. `mentions.js` finds
the pull requests and issues a task names, in full or in short, and where the shown text links to them; it takes the
owner of a repository from the full names in all notes (`Vault.repos()`). `title.js` gives a
task's title (its text as the list shows it) and puts an edited one back word by word, so tags stay
in place and links keep their target. `recurrence.js`
writes the next occurrence of a repeating task as the Tasks plugin does, with the same rrule
library, so completing one needs no Obsidian. `suggest.js`
turns similar tasks into label suggestions: examples, nearest neighbours, votes, and the prompt and
schema for an optional chat model. The same modules
run in Node, in the browser (the web UI imports `dates.js`, `hotkeys.js`, `links.js`, `title.js` and `views.js`) and in a
Worker.

`server/vault.js` keeps an index of every markdown file, refreshed by a recursive file watcher and
an mtime rescan every minute (FSEvents can drop events). A note that is suddenly shorter, has fewer tasks, or is empty or gone may be one another app
is just saving or a sync is moving: that counts only once it stays so for 0.3 s, or 2 s when empty or gone. What Trotzdem
writes itself counts at once. Writes go through a queue and wait for such a note too: read the file,
check the lines still match what the caller saw, replace them, write. Each write returns a patch that
undo applies in reverse, all of them or none; a step that can't be undone stays, and the next undo skips it if its note was changed since. A pin changes two files (a block id on the task line, a link in the pins
note), so it is two patches that undo together.

`server/api.js` is the API as a plain function, `handle({ method, path, query, body })` returning
`{ status, body }`. It knows nothing about HTTP, so a socket from a relay can call it the same way.

| Route | Does |
| --- | --- |
| `GET /api/view?view=&area=&project=&tag=&q=&group=&done=&period=` | a view (`focus`, `all`, `inbox`, `daily`, `weekly`, `monthly`, `done`): active task, sections (pinned first), counts (of all its tasks, shown or not), and for `focus` the ids `home.waiting` and `home.snoozed` for the counters; narrowed by the filter and the search words `q` if given; `group` (`due`, `area`, `project`, `tag`, `person`) puts its tasks in groups instead of its sections |
| `POST /api/view` | the same with `{ view, filter }`. The filter there, as in every action, can have `held`: `[{ id, raw }]` of tasks the page keeps in their place; the answer's `held` has `{ was, now }` for each: the id asked for, and the task as it is now, or `null` when it is done or gone |
| `GET /api/inbox` | the inbox view: unprocessed tasks, one section per file |
| `GET /api/facets` | the areas, projects and free tags of open tasks, with counts, most used first; `git`: the labels their pull requests give them, to filter by and not to give |
| `GET /api/suggest?id=&raw=` | labels suggested for a task from similar tasks (or a chat model), keyed `4` to `0`, and where they came from (`neighbours`, `model`, `off`; `plugin`: what a plugin said about this task before). With a plugin that may suggest, `from` is its name, and `more` says it can be asked |
| `POST /api/suggest` | `{ id, raw }`, only in the download: asks the plugin that may suggest labels, and answers with its suggestions, or none |
| `GET /api/settings` | this Mac's settings (the suggestion model, the bar per kind of label, the Reminders harvest), the models on offer, and Reminders: whether the helper is there, its lists once the harvest is on, or why not, and `top3`: the title of the top 3's list, whether it is in iCloud, or what is in the way |
| `POST /api/settings` | `{ suggest: { model, bars: { area, project, tag, wf } }, reminders: { enabled, after, top3: { enabled } } }`, any part of it; loads a new model in the background, and puts the top 3 in Reminders or takes them out |
| `GET /api/reminders/list?id=` | what a Reminders list would give, without taking it: `{ id, title, open, repeating }` |
| `POST /api/reminders/confirm` | `{ list, after, open }`: the list to harvest from now on, and `complete` or `delete`; `open` is the number the question said, with more by now it fails with 409. Harvests at once; answers like `GET /api/settings`, with `harvested` |
| `POST /api/reminders/harvest` | moves the open reminders of the confirmed list to the inbox now, and syncs the top 3; `{ added, skipped, error? }` |
| `POST /api/github/check` | asks GitHub now; with `{ opened }` at most once a minute. Answers like `GET /api/settings`, whose `github` has the accounts and their states |
| `POST /api/presence` | `{ away }` from the Mac app: whether someone is at the computer, for how often GitHub and plugins are asked |
| `GET /api/focus` | what the Focus of the Mac shows, and the areas to choose from |
| `POST /api/focus` | `{ areas, except }` from the Mac app, no areas for no Focus; `{ lift }` shows all areas until it changes, or its own again. Kept in memory only |
| `POST /api/capture/text` | `{ text, title, url }`: a task from text selected in another app (`selectionTaskText` in `core/links.js`) |
| `POST /api/github/accounts` | `{ token }`: adds the account it belongs to, in the place of tokens of the same login that read nothing more; the token goes to the keychain, and `github.added` of the settings says what it reads of the links |
| `POST /api/github/remove` | `{ id }`: removes an account and its token |
| `POST /api/github/later` | `{ id }`: no more line (`update` of the view, `{ state: 'key', id, login, source }`) about the key of this account until it has worked again |
| `POST /api/act` | `{ id, raw, action, value, view, filter }`, or `items: [{ id, raw, value? }]` instead of `id` and `raw` for one action on several tasks: one undo, and a task that fails puts the ones before it back; with `subs: true` all their open subtasks too, and the reply's `count` says how many (`view` and `filter` pick the view the reply carries; also on capture, review and undo); actions: `activate`, `pause`, `done`, `cancel`, `delete` (takes the line out, with where you stopped; other lines under it move one level up), `sub` (`value` is the text of a new subtask, with `set` as in capture), `move` (`value` is the `{ id, raw }` of the task it goes under, or null for the top level), `duplicate` (a copy right below with all under it, `core/copy.js`; the reply's `copies` is `[{ of, id }]`, the ids of the originals and of the copies), `top3`, `tier`, `due`, `start`, `scheduled`, `priority`, `wf`, `area`, `project`, `tags`, `repeat`, `title` (the text without tags, dates and link targets), `line` (all after the checkbox), `pin`, `pinUp`, `pinDown`, `link` (gives the task a block id if it has none), `where` (where you stopped on it, one line under the task). After `activate`, `pause` and a capture with `activate` the reply's `left` is the task that stopped being the active one, or null. An area, project or tag no open task has yet needs `create: true` |
| `GET /api/task?block=&file=` | the task a link points at (`core/links.js`: `tro://task/<block id>?file=<path>`): the item, whether it is open, and its status |
| `GET /api/tasks` | the open tasks another one can go under: `{ id, raw, text, note, of, parents }` |
| `POST /api/capture` | `{ text, activate }`: a new task in the inbox; several lines become one |
| `POST /api/done` | finishes the active task, as `done` in `/api/act` does: `{ done }`, its text, or null when there is none |
| `POST /api/capture/mail` | `{ subject, messageId }` from Mail: an inbox task, the subject linking to the message |
| `POST /api/review` | `{ kind, step }`: `start` runs the ceremony's first step, `done` stamps `tro-last-<kind>` |
| `POST /api/tour` | `{ step, view, filter }`, the first tasks of a new folder (`core/tour.js`): `start` writes them, `skip` declines, `inbox` says the inbox was opened, `end` takes them out. The view says `tour`: `'offer'`, `{ left, lines }` or null; replies to it, to act and to capture name in `ticked` the steps just done |
| `POST /api/meetings` | `{ step, id, view, filter }` for a meeting of the view's `meetings`: `notified` (its notification was shown), `away` (put it away for this time), `answer` with `question` (one of its `questions`) and `tag`, null for nobody, which goes into `_org/tro-people.md` |
| `POST /api/meetings/huddle` | `{ people: [{ name, slack }] }` from the Mac app every 5 seconds during a Slack huddle, `people: null` once it is over |
| `POST /api/update` | `{ step }`, only in the download: `answer` with `yes` (look once a day or not), `check`, `get` (fetch and check the version on offer), `install` (hand over to `swap.js`; the app then quits) or `hide` (put this version away). Answers like `GET /api/settings`; the view's `update` is the line over the list |
| `POST /api/plugins` | `{ step, … }`, only in the download: `look` (`repo`), `install` (`commit`), `no` or `opened` (the page is there: looks for new versions), then with `id` `set` (`enabled`, `allowed`, `settings`, `row`), `check`, `all`, `signIn` (the answer's `open` is for the browser), `token`, `signOut`, `lookForUpdate`, `later` (`commit`: no line over the list for that version), `update` (`commit`) and `remove` (`tasks`: `keep` or `take`). Answers like `GET /api/settings`, whose `plugins` has them all |
| `POST /api/undo` | revert the last change; 409 with the note when that was changed since: the step stays, and the next undo tries it once more, then skips it for the one before |
| `GET /api/health` | vault name, task count, today |

`id` is `path:line` and `raw` the line as the caller saw it. A line that changed in between makes
the request fail with 409 instead of overwriting someone else's edit.

`server/http.js` serves the API, server-sent events (`change` after any vault change) and the web
UI, on loopback only. It refuses other `Host` headers (DNS rebinding) and requires an `x-tro`
header on writes, which a web page can't send to it. The app starts it with a secret of its own
(`TRO_SECRET`), which every request then has to bring as the `tro` cookie, so other programs and other
users of the Mac don't get at the vault through the port.

`server/suggest.js` finds similar tasks with an embedding model: by default multilingual-e5-small
in the gateway itself (`server/local-model.js`, transformers.js, weights from the app bundle, or from Hugging
Face on first use without the app), or EmbeddingGemma, or one in Ollama. The settings (`server/settings.js`, kept per Mac in
`~/Library/Application Support/TRO/settings.json`) pick the model and the bar each kind of label has
to clear. Vectors are kept per model in `~/Library/Caches/TRO/`; the nearest neighbours vote on the
labels, and only if `TRO_CHAT_MODEL` names one, a chat model in Ollama picks them, held to a JSON
schema of the labels in use. While a model downloads, a question gets no suggestions and a reason
that says how far it is. It takes one question at a time and remembers answers per task line and
settings. Being behind the API, suggestions reach every surface, a relayed one too, while the
models stay on the Mac.

In the download a plugin can suggest labels as well, if its switch is on; `suggests` and `suggest` in `server/plugins/index.js` check that for each question. `textPrompt` in `core/suggest.js` is what it is asked, `picksOf` keeps only labels in use, and
`server/plugins/answers.js` keeps the picks per plugin, under a hash of the task's text and note. They go through `suggestions` each time they are shown, so what the task has by now is left out. The page asks
with a second request and adds the answer with `behind` in `web/plugins.js`; while the task stays selected, no key changes its meaning.

`web/links.js` puts the links of a task in the order they are on screen (`links`, `refs` and `web` of a task from the gateway,
and the mail or Slack icon), for `→` `←` and for the frame `web/app.js` draws. A state icon and the reference behind it are one.

`web/held.js` keeps a changed task in its place until the cursor leaves it. The gateway doesn't know of this: its view has the task where it
belongs, or not at all, and the page puts the row back below the one that was above it. `load`, `act` and `undo` all go through `show`, so
a refresh does it again; `syncSelection` lets go as soon as another row is selected. What acts at once is `AT_ONCE` in `web/app.js`.
The copies of `⌘D` are held in the same way, below their originals (`place`).

A copy has the same text in the same note, and on the day a task was made the same line. Where that would mix them up, for a task a source made (`copied` in `server/sources.js`) or one that
is remembered (`apart` in `server/memory.js`), the copy gets a block id.

`web/home.js` counts the rows of the main view for the counters top right, as the page may keep or pick rows the gateway doesn't know of.

`web/fit.js` says which labels of a row give way when the title has too little room; `fitRows` in `web/app.js` measures the rows after each
drawing and when the window's size changes.

The page can't be selected outside its fields. WebKit knows `user-select` only as `-webkit-user-select`, so both are needed. When text in a web view
is selected, macOS puts its Writing Tools button beside it, half outside the window where the selection starts at the edge.
`writingToolsBehavior = .none` doesn't take that button away.

A subtask is a task line nested under another one. `parseFile` gives each task `parents` (ids, nearest first), `inherited` (the tier, area and
project it takes from them) and `subs` (how many are done and open). `nest` in `core/views.js` puts subtasks below their parents in each section, as items with a `depth`, and
decides where one has a place of its own, there with `of`, the parent's name. A move into another note writes there first and takes the lines out after;
if that fails, the first write is undone.

`web/commands.js` has every command of the full window once: its key, its name, when it makes sense, other words for it
and what the key list says. The key handler, the hint bar, the key list (`?`) and the command palette (`⌘K`) read it; the last two are one card in the page; `RUN` in `web/app.js` does
the work, and `Controller.command` in `mac/main.swift` what only the app can. A test fails when a key has no entry.

`core/quick.js` reads a new task typed in one go: what is sure, what is only offered, and what stays text. It also has the signs the
field offers (`SIGNS`) and the values after each, so nothing is offered that isn't understood. The page shows it
and sends the text and the rest apart (`set`), so the gateway writes the line with the same functions the keys use.

`server/memory.js` keeps what isn't in the notes in `memory.json` next to the settings: how often a task was snoozed, that it was asked for its first small step, when an old
one was kept, and which old ones the weekly review asks about. A task is known there by its block id, if it has one, and by its note and title; changing the title
in Trotzdem takes the entry along. `note` in `server/api.js` updates it after each action, as part of the same undo step.

Finished tasks come into a view as if they were open (`finished` in `core/views.js`), so they land where they were; `done=1` asks for today's. The view `done`
lists those of a `period` (`today`, `week`, `lastWeek`, `month`).

`server/github.js` asks GitHub about the references in open tasks (`core/mentions.js` finds them; a short mention of one the task names in full is only a link), once the settings
turn it on: one GraphQL query per account and round. Which account read a repository is remembered; the others are
asked when it can't any more. A round GitHub gives up on is asked in halves. `core/news.js` compares each answer with
what was known, notes when something was found, and says in words why a task is back. Comments are asked for since the
last answer, by GitHub's clock. The last states, those accounts and since when each kind of news counts for a waiting
task are in `github.json` next to the settings file. A task is back by its line without the block id, so any change to
it ends that, and undo brings it back; so does something new. `keep` (`w`) moves the time from which news counts to
what the user saw. `asleep` in that file says since when a waiting task has a start date to come: until then only what
happened later, by GitHub's times, brings it back. `hushed` has those snoozed with `s` (the action `start`; `w` and a day is `until`): nothing brings them back before that date. It goes by the line and the
date, and `changed` takes it along when the task is changed in the app; a line changed elsewhere listens again. Conflicts have no time there; those found at the first look are old.
Without an account GitHub CLI is asked for the names of its accounts, to offer them, never for a token. Whether a pull request is approved is worked out in `core/github.js`
from GitHub's decision, the number of approvals the branch asks for (its protection and rulesets) and the current
reviews of people who can write; never from what the user may do. The label a task gets from its pull requests (`#git/…`, `gitTag` there) needs GitHub's `mergeStateStatus`
for ready to merge, and those approvals too, as GitHub calls a pull request clean for someone who may merge without them, and for someone who may not merge at all. So it also takes
the right to merge: `permissions` in `server/github.js` asks the other accounts, once an hour, where the one that read a repository only may read it. Where the branch asks for no
approval, a review that was asked for, or one that did not approve, stands in the way until there is an approval. It is computed for each view and filter, and is in no note. An error keeps the last state and makes only that account
wait. Finished pull requests are asked for once an hour. The rounds go by the clock, so sleep adds none.

`server/sources.js` makes tasks of what a source says is new. A source answers two questions: what is new for me (`items`, each with
an id, the key of what it is about and a title), and which of those are over (`gone`, with a word why). It never sees the notes: `sources.js` writes the line, leaves
it out where an open task has the key already, and takes an untouched line out again when its request is over, with undo, or when the person wrote a task about the same key. A snooze from the app keeps it untouched (`snoozed` there keeps the new line); a snoozed one goes without a word, and `forgetSteps` in `server/api.js` takes it out of the steps of undo.
Which ids were offered and which lines were made is in `sources.json` next to the settings file, so a deleted task doesn't return.
GitHub is the first source (`server/github-requests.js`): one search per kind that is on and account, with the requests' own times,
of which only those after the switch was turned on count. Failed checks and ready to merge have no time: what was so at an account's first look was before. A request that a search no longer finds isn't over for that; it is looked up, and only its state ends it.

`server/plugins/`, in the download only, lets repositories on GitHub be sources ([plugins.md](plugins.md)). `manifest.js` checks what a plugin says of itself and puts its rights into words, `run.js` runs one call
in a sandboxed process (`host.mjs` is what runs in there), `broker.js` makes its requests, `app.js` talks to an app on this Mac that answers prompts, `signin.js` does OAuth, tokens and the yes in such an app, and `index.js` installs, updates and removes, and hands what a plugin says is new to `server/sources.js`.
A plugin's file, its commit and its settings are in `plugins/` next to the settings file; the file only runs while its SHA-256 is the one that was installed. The page's side is `web/plugins.js`: rows that bring what they show and do, in a list and a page for each plugin (`plugins:<id>`).
`mac/build.sh` leaves these files out of the App Store edition, and every line that ends in `// download only` or stands between `// Download only, from here` and `// to here.` A test looks for what is left.

`server/update.js`, in the download only, asks GitHub for the latest release, without an account and only after a yes. Each one has a `Trotzdem.json` with
its version and the size and SHA-256 of `Trotzdem.zip`, written by `scripts/release/publish.js`. A release without it is looked up in GitHub's API, which
answers only 60 times an hour for everyone behind one address. Without a usable answer it looks again after an hour. A higher version is offered. What was fetched has to have that
size and sum, the bundle id of the running app, the version on offer, a valid signature of the same Developer ID team, and Apple's notarisation;
anything else is deleted, and the log says what was wrong. `server/swap.js` is then started on its own: it waits for the app to quit, puts the new one in its
place and opens it. The old one is kept until the new one's page has loaded, and is put back if that doesn't happen. A copy without a Developer ID
signature offers nothing. `mac/build.sh` leaves both files out of the App Store edition.

`github.away` is the interval while nobody is at the computer, never shorter than `github.every`. Who knows that is the Mac
app: `mac/presence.swift` asks macOS for the seconds since the last input (`CGEventSource.secondsSinceLastEventType`, no
permission, also in the sandbox) when five minutes without input could be over, and every 3 seconds only while the Mac is
idle with its screen on. Locked, dark, asleep or with another user in front it waits for macOS to say that this ended. It
posts each change to `/api/presence`, one at a time and until it is heard, again to a new gateway, and only while GitHub or a
plugin is on (`presence` of the view). Without a word from it, as in a gateway of its own, someone is there. A return checks at once when a
round is due; when GitHub could not be reached, as right after waking up, it is tried once more after a minute. An account
that has to wait still does. Nothing of this is stored or logged.

Pasted tokens are in the keychain, through `tro-keychain` (`mac/keychain.swift`): the page asks the app
(`githubToken`), the app posts what is on the clipboard to the gateway, and the gateway hands it to the helper on
its input. `server/gh.js` reads GitHub CLI's tokens each time they are needed; the App Store edition leaves it out.
`TRO_GITHUB_API` names a stand-in for GitHub on this Mac, for tests.

`mac/build.sh` makes the app in two editions from the same sources; `STORE` (Swift) and `--store` (gateway)
leave out what the App Store edition doesn't have. Both carry Node, the gateway, the packages it loads
and the embedding model. transformers.js imports sharp for images; `mac/sharp` stands in for it, so its
libraries don't ship.

The App Store edition is sandboxed. The vault is kept as a security-scoped bookmark (`VaultFolder`). The
gateway and the helpers inherit the app's sandbox, and with it the vault, but only if the app
started access before it started them; that is why a new vault restarts the gateway. Mail, Safari and
Chrome are named in a temporary exception for Apple events (`mac/entitlements/store.plist`), and
`com.apple.remindd` in one for Mach lookups: EventKit reads Reminders through it, and the calendars
entitlement opens only `com.apple.CalendarAgent`.

`mac/main.swift` has one window, a panel with a web view, in two roles (`mac/window.swift`). The floater is on the floating
level, in all Spaces and over full-screen apps, and a click on it takes no focus from the app you are in. The full view is
an ordinary window: on the normal level, in the Space it was opened in, and Trotzdem is the active app while it has the
keyboard. macOS fixes whether a click on a window activates its app when the window is made, so this one is non-activating
and the full view activates Trotzdem itself (`bringForward`); where macOS refuses that,
as after a global shortcut, it opens its own bundle, which activates it like a click in the Dock. The app that was active before is remembered: it gets the
keyboard back when the full view shrinks, and `⌥⌘]` reads it when the full view is in front.

The full view shrinks a while after another app came to the front (`collapseDelay` in its defaults, 30 s, -1 for never; the
page reads it with `collapseDelay` and sets it with `setCollapseDelay`); coming back in time keeps it open. Covered by other
windows, it gets small first and floats after that. `mac/test/window.test.js` checks all this on the screen of the CI
machine.

With the floater the menu bar is the other app's and menu key equivalents never fire. `Panel.performKeyEquivalent` sends the app's own keys itself: `⌘Q` `⌘R`, the Edit keys,
the View menu's `⌘+` `⌘−` `⌘0`, and the Window menu's `⌘M` `⌘W` `⌘H` and `⌃🌐` keys (the floater is Trotzdem's minimized window). The Window menu is Trotzdem's own rather than
`NSApp.windowsMenu`, whose items AppKit fills in, because the full view opens beside the floater
(`fullFrame`). Fill, Center, a half or a quarter is kept as `fullPlaced` in the defaults, and the
full view opens there instead while the floater is on that screen; moving or resizing it by hand
keeps the new place. Return to Previous Size goes back one place, or clears it.

The text size (`mac/text-size.swift`, `textSize` in the defaults) is the web view's page zoom. The smallest
window sizes and the strip that drags the full view grow with it, and so does the floater's window, whose
size at normal text is kept as `floaterSize`. The floater's text goes by its window, which the page measures
itself: WebKit takes `vh` and `cqh` for zoomed pixels.

Shortcuts and Spotlight get their three actions from `mac/intents.swift` (App Intents). macOS runs them
in the app, which it starts in the background if need be; they ask the gateway like the page does, and wait
up to 20 s for it to start. What macOS lists comes from `Metadata.appintents` in the bundle, not from the
code: `mac/build.sh` makes it with the tools Xcode uses. The German texts and phrases are in
`mac/strings/de.lproj`.

The Focus filter is `mac/focus.swift`, a `SetFocusFilterIntent`. macOS runs it in the app when a Focus with it begins, and with
nothing set when it ends; as it starts, the app asks for the one that is on. The app tells the gateway (`POST /api/focus`), again to
a new one, and the same words twice leave a lifted filter lifted. The gateway narrows the views `focus`, `inbox` and `all`
(`inFocus` in `core/views.js`).

The app's shortcuts are Carbon hot keys, kept in its defaults and changed from the settings: the
page asks for them (`hotkeys`), and while it records one the app lets go of all of them
(`recordHotkey`), so the keys reach the page; `setHotkey` saves and registers again. `⌥⌘]` reads the
message selected in Mail with ScriptingBridge and hands it to `POST /api/capture/mail`. In Slack it reads
the message or thread from Slack's accessibility tree (`mac/slack.swift`) and hands its labels, its
link and the label of its list to `POST /api/capture/slack`. The gateway names the conversation and
has a chat model write the title (`core/slack.js`, `server/title.js`), so a Slack surface can send
the same request. In Chrome or Safari it reads the front tab's address and title the same way
and hands them to `POST /api/capture/page`. In any other app `mac/selection.swift` reads the selected text from the
accessibility tree, and the address of the web page or the document of the window, and hands them to `POST /api/capture/text`. It
looks first whether the focus is in a password field, and then reads nothing. Where the focus is on something else, as in Outlook, it goes through the
front window for a web page or a PDF with a selection, up to 8,000 elements or 1.5 seconds. Apps made of web pages build that tree only when asked: Electron's with
`AXManualAccessibility`, Teams' with `AXEnhancedUserInterface`, which is set back afterwards. The App Store edition leaves that file out.
"Add to Trotzdem" in the Services menu (`NSServices` in `mac/Info.plist`, `addToTrotzdem`) sends its text to the same route. Its empty
`NSRequiredContext` is what makes macOS show it without anyone turning it on. macOS keeps the old entry when a new version takes the place of the app, so the
first start of a version calls `NSUpdateDynamicServices`.

The page hands links to the app (`open`), which opens them with `NSWorkspace`. Slack's app ignores
`https://` links, so for a Slack link the page first asks `GET /api/slack/app-link`. The gateway
answers with the `slack://channel?team=…&id=…&message=…` link (`core/slack.js`) when it knows the id
of the workspace of the link's domain, else with the same link, which then opens in the browser.
The ids by domain are kept in the settings (`slack.workspaces`), learned by the app from the address
of Slack's web view (`app.slack.com/client/<id>/…`, `SlackReader.shown`) and sent with
`POST /api/slack/workspace`: a capture in Slack sends the id it was captured in, and after a Slack
link opens in the browser the app watches Slack for up to 5 minutes and sends the id once Slack
shows the link's conversation. Slack's own state (`server/slack.js`) adds its ids where macOS lets
the gateway read it.

`mac/reminders.swift` is `tro-reminders`, a helper in the app bundle that reads and changes
Reminders through EventKit and prints JSON (`lists`, `items <list>`, `complete <ids>`, `delete <ids>`).
The app passes its path to the gateway (`--reminders`), and `server/reminders.js` runs it: every
minute and when the full view opens it turns the open reminders of the confirmed list into inbox lines
(`core/reminders.js`), appends them, then completes or deletes them. It writes first, so a failure
in between can leave a reminder in both places but never loses one; ones already written are not
added again. The app starts the gateway, so macOS asks Trotzdem for the permission.

Which list that is, and that its reminders are deleted, is only ever set by `POST /api/reminders/confirm`, with the number of
reminders the question named; `POST /api/settings` refuses both, and no setting starts a harvest. The page looks through
the lists on its own (`web/choice.js`). Turning the harvest on forgets the list. Undoing a confirmation
sets the list back first, reopens the reminders (`reopen <ids>`, all or none), and only then takes the lines out of the inbox. Every harvest that took something is
logged with its number and what started it, never with titles.

`server/top3.js` keeps today's top 3 in a list of their own, with five more commands of the helper
(`create-list`, `delete-list`, `all`, `add`, `rename`). `mac/places.swift` chooses the account of the
new list: with access to the calendar too, macOS offers iCloud twice, and only one of the two takes
reminders. The sync runs in the same round, when the full view
opens, and 300 ms after the top 3 or their titles change. The settings file remembers the list's id
and, for each reminder Trotzdem made, the link to its task (`tro://task/<block id>?file=…`, also in the
reminder's URL field, so one that was added right before a crash is recognised). Trotzdem only ever removes
its reminders and never completes one, so a completed reminder is always a tick that still has to
reach the notes. The task is written first; until the reminder is out of the list its id is
remembered, so a tick is never taken twice. A block id the sync adds joins the last undo step, whose lines
read without it.

## Slack and iOS through Cloudflare

The Mac holds the vault and may be asleep, so other surfaces need something always up between them
and the gateway. The plan:

1. A Worker with one Durable Object, the relay. The gateway opens an outbound WebSocket to it with a
   shared secret, so the Mac needs no open port. The relay forwards `{ method, path, query, body }`
   to the gateway, which answers with `api.handle`, the same function the local HTTP server calls.
   The client for that goes into a new `server/relay.js`.
2. The relay keeps the last focus view in Durable Object storage. While the Mac is offline, surfaces
   still show the active task and the top 3, read-only, with the time of that view.
3. Slack: a Slack app whose endpoints are routes of the same Worker. `/tro` answers with the active
   task and top 3, with buttons to start or complete tasks; the app's Home tab shows the same. The
   Worker checks Slack's request signature and calls the relay.
4. iOS: the web UI already works in a browser. Served by the Worker behind Cloudflare Access and
   added to the home screen, it is the first iOS surface. A widget or Live Activity for the active
   task can follow and use the same API.

Writes from any surface go through the gateway, so they get the same stale-line check, undo and
recurrence handling as the Mac app.

`server/write.js` writes a note over the old one, in one go, and never empties it first: killed at any moment, or with a full disk, the old
text or the new one is there. Until a shorter text is cut, empty lines follow it. A rename over the note would be as safe, but makes
another file of it: a new creation date, without its tags and other names.

A note or a folder that can't be read (`unread` of the vault) keeps nothing else from working: its tasks stay as they were known,
changes to them are refused, and each rescan tries again. While tasks are not known at all, or the whole folder is away, GitHub, plugins and the top 3 in
Reminders wait (`complete`), as those tasks would look deleted.
A folder counts as known, and is announced, only once every note in it was read or is itself one that can't be (`through` of the vault).

When the gateway is told to end (SIGTERM, SIGINT, or stdin that closes), `server/finish.js` lets what has begun to change something
finish as a whole: a request that changes something with its answer, tasks that a source makes, a round with Reminders, and the files with settings
and state. What comes later gets a 503. After 0.4 s nothing waits for a note that can't be read any more, and what was done before
goes back; after 5 s the gateway ends whatever is left. The app waits for it when it quits.

## Meetings

A meeting is the same whatever says it: `{ source, id, title, start, end, size, people: [{ name, address?, slack? }] }`
(`core/meetings.js`), `end` null when it is not known. The calendar is one source: `server/calendar.js` runs the Mac app's
`tro-calendar` (`mac/calendar.swift`), which reads events and says when the calendar changed. `server/meetings.js` decides
which are on now, keeps what was put away and notified in memory, and emits a change when one starts to show, starts or
ends. It sets a timer for the next such moment and looks at least every 30 seconds, so a Mac that slept is right again
soon. The calendar is asked every 5 minutes, after a sleep and on a change.

Who is who is in one note (`core/people.js`): an address, a Slack id or a meeting's title decides. How well a name fits a
tag only decides what is asked. Of the people in a meeting, those with the most open tasks are asked about first: the calendar gives
them in no fixed order. Two addresses with the same full name are one question (`also`).

`ask` in the view says that a meeting only has questions and is to say so outside the window: before it starts, or while it runs where
there is no time before (a huddle, or "at the start").

The view has the meetings of the moment (`meetings`) and, on the home view, their tasks as sections with `meeting` set. The
page hands the notification to the Mac app with two texts; in privacy mode it takes the one without names (`mac/notice.swift`). Nothing of a meeting is logged.

The other source is a huddle in Slack (`mac/huddle.swift`, not in the App Store edition). CoreAudio's list of programs says
when Slack uses the microphone; then the Accessibility tree of the huddle's window has who is in it, by member id. The list
came with one of the first updates of macOS 14; without it, the setting isn't offered. A huddle of the people the calendar
has a meeting with at that time is shown as that meeting.

## Settings

`web/settings.js` has the list of settings: the page of each, what is said about it, and the search over them, which matches
as the command palette does. It gets what the Mac app and the gateway said so far, so an edition that lacks something has no
row for it. What waits for a switch is found with `needs`, what to turn on first. `web/app.js` draws the rows and changes the
values.
