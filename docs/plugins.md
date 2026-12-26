# Plugins

A plugin makes tasks from a service Trotzdem doesn't know, writes the titles of the tasks you make from Slack, or suggests labels for the task you select. It is a repository on GitHub with two files: `trotzdem.json`, which says what the plugin is and may do, and one
JavaScript file. [examples/plugin](../examples/plugin) is a whole one that makes tasks, for a made-up service; [examples/titles](../examples/titles) writes titles, with a made-up app.

Plugins are in the download only. Apple doesn't allow an app in the App Store to load code that isn't in it, so that edition is built without them.

## What it can do

**Tasks:** it answers two questions: what wants something from you right now, and which of that is over. Trotzdem does the rest: it writes the task, leaves it out when an open task has the link
already, doesn't bring back one you deleted, and takes out an untouched one when nobody waits for it any more.

**Titles:** it gets the text of a Slack message or thread you turn into a task and returns the title. When it has none within 10 seconds, or fails, the model on this Mac writes the title as without a plugin,
and the plugin's page says why. With several such plugins the first that has a title wins, in the order of the settings.

**Suggestions:** it gets a prompt about the selected task and returns the labels it would give it. This has a switch on the plugin's page, off at first and after an update that brings it. Turning it on asks, and says what leaves the Mac: the task,
up to eight similar tasks with their labels and the names of their notes, and the names of all areas, projects, tags and people in use. While it is off, Trotzdem sends none of this. The similar tasks are found by the model on this Mac, and its own suggestions show at once.
What the plugin says is added behind them, and comes first the next time the task is selected. Trotzdem

- takes only labels in use, of the right kind, and at most 3 tags; a project, a tag or "waiting for" also has to be on similar tasks, or be named in the task,
- asks when a task has been selected for a second, one at a time, at most 15 times a minute and 300 a day, and waits up to 10 seconds; titles go first,
- keeps the answer for a task until its text or note changes, for 30 days and up to 2000 tasks, in `~/Library/Caches`, with a hash in place of the task. New code in the plugin or another model starts anew; turning the switch off or removing the plugin deletes the answers,
- keeps its own suggestions when something goes wrong, and says why on the plugin's page.

With several such plugins it asks the first one that is on, allowed to and signed in.

The code runs in a process of its own that can't read files, open connections, start programs, see other processes or read the environment. macOS's sandbox enforces that, and Node's permission model does too.
Node alone would not be enough: Node 24, which Trotzdem ships, leaves the network open under it. If the sandbox doesn't start, neither does the plugin.
One call may take 60 seconds and 300 MB of memory, make 60 requests, and receive 2 MB per answer.

For requests it asks Trotzdem, which

- only reaches the servers in `hosts`, over https, and refuses a redirect to any other,
- adds the sign-in, and only for the server the sign-in is for,
- doesn't let the plugin set headers such as `authorization` or `cookie`, or see `set-cookie`.

What this doesn't cover, so only add a plugin you trust:

- With your sign-in it can do on that service whatever your account can, unless the sign-in itself allows less.
- One that writes titles gets messages of other people, and can send them to its servers and its app. What an app on this Mac does with them, Trotzdem can't see.
- One that suggests labels gets the tasks you select and ones like them, once you turn that on, and can send them there as well.
- What it reads on one of its servers it can send to another of its servers.
- It gets what is chosen in its own settings, including the names of projects, areas, tags and people from your notes, and can send that to its servers. Names that aren't chosen there stay with Trotzdem.
- A service that repeats the headers of a request in its answer would show the plugin your token.
- Apple has marked the command that starts the sandbox, `sandbox-exec`, as deprecated. It works in macOS 27. Without it, plugins stop.

## trotzdem.json

| Field | What it is |
| --- | --- |
| `trotzdem` | `1`, the version of what is described here |
| `id` | its name for Trotzdem: lower case letters, digits and `-`. It can't change in an update |
| `name`, `version`, `about` | what people see. The version is like `1.2.3` |
| `main` | the JavaScript file, in one piece: it can't import others |
| `does` | `tasks`, `titles`, `suggestions` or several, as a list; `["tasks"]` when it is left out |
| `hosts` | the servers it asks, by name. One that asks an app on this Mac can leave it out |
| `signIn` | `{ "type": "none" }`, `oauth`, `token` or `app`, see below |
| `privacy` | what happens to the data, see below. One that writes titles or suggests labels has to have it |
| `sets` | only with `tasks`: what it sets on a task, of `area`, `project`, `tags`, `person`, `priority`, `due`, `start`, `waiting`. Anything else it sets is dropped |
| `touches` | only with `tasks`: `top3`, `pins` or both, if it wants to put tasks there. Each has a switch in the settings, off at first. An option of a `choice` can say `"needs": "top3"` or `"pins"`; picked while that switch is off, the settings ask right there, and after a no its row says what is missing |
| `settings` | groups of settings: `[{ "title", "fields": [ … ] }]` |
| `changes` | optional: what changed in this version, as one to five lines of plain text, up to 160 characters each. The question before a new version is installed shows them first, as the plugin's own words. Leave it out when there is nothing to say, so the last version's lines aren't shown again |

A field that isn't in this list is an error, not ignored. That goes for older versions of Trotzdem, too, and for a value in `does` they don't know (`suggestions` came with 1.11): `changes`, `does` and `privacy` came after the others, and a version that doesn't know one refuses the plugin. The settings then say that it needs a newer Trotzdem.

**Privacy.** Each plugin says itself what one agrees to and what happens to the data:

```json
"privacy": {
  "consent": "The Slack messages you turn into tasks leave your Mac.",
  "sends": "The text of the message or thread, the names in it, the channel, and your name.",
  "to": "Acme Writer on your Mac, which passes it on to Acme’s servers.",
  "keeps": "Acme keeps nothing of it once the title is written.",
  "page": "https://writer.acme.example/privacy"
}
```

All but `page` are needed, `consent` with up to 120 characters, the others with up to 200, so that one sees all of it before the yes. The question before the plugin is added shows them as the plugin's own words, below what Trotzdem says it may do, which the plugin can't change.
Both stay on its page, under Privacy. When an update changes them, its question shows the new ones. Without `privacy`, the question says that the plugin doesn't say what happens to your data.

**Sign-in with OAuth:** `{ "type": "oauth", "resource": "https://…", "scope": "…" }`. The server at `resource` has to say where to sign in (RFC 9728 and RFC 8414), register clients by itself (RFC 7591)
and support PKCE with S256. All of these addresses have to be on servers in `hosts`. The browser comes back to a port on `127.0.0.1` that is open only for that.

**With a token:** `{ "type": "token", "host": "…", "scheme": "Bearer", "page": "https://…", "note": "…" }`. `page` is where one makes a token. It is taken from the clipboard in the settings, which call it an access key.

**An app on this Mac:** `{ "type": "app", "name": "Acme Writer", "socket": "~/Library/Application Support/Acme Writer/apps.sock" }`. The socket is in the home folder and ends in `.sock`. The person allows Trotzdem in that app once; the app then
gives a key, which goes to the keychain. Trotzdem talks to the app itself, and the plugin asks through `ask`. The app speaks one JSON per line, `{ id, method, params }`, and answers with the same `id`:

| Method | Parameters | Result |
| --- | --- | --- |
| `hello` | `app`, `token` if there is one | `{ protocol: 1, models: [{ id, name }], access: "allowed" }`, or another `access` when the key isn't good (any more) |
| `access.request` | `app`, `name` | once the person has answered: `{ access: "allowed", token }` or `{ access: "denied" }` |
| `ask` | `app`, `token`, `model`, `system`, `messages: [{ role, text }]`, `max_output_tokens` | first events `{ id, event: "text", text }` with the pieces of the answer, then `{ stop }` |

What goes wrong is `{ id, error: { code, message } }`; `message` is shown to the person. `app` is Trotzdem's bundle id with the plugin's id behind it, so the app can tell two plugins apart.

**Settings.** Trotzdem draws them on the plugin's own page, which one opens from the list under Plugins, so a title doesn't have to say the plugin's name. A field has a `key`, a `label`, perhaps a `note` and a `default`, and one of these types:

| Type | Value |
| --- | --- |
| `switch` | `true` or `false` |
| `text` | one line |
| `choice` | one of `options` |
| `list` | some of `options` |
| `table` | for each of `options`, what a task gets: `{ project, area, tags, person, priority }`, or the ones in `columns` |

`options` is a list of `{ value, label }`, or `{ "from": "areas" }`, `projects`, `tags` or `people` for what your notes have, or `{ "from": "plugin", "name": "…" }` for what only the service knows.

## The JavaScript file

It exports `news` and `state` if it makes tasks, `title` if it writes titles, `suggest` if it suggests labels, and `options` if a setting needs it. Each gets `{ request, ask, settings, allowed, now }`; `allowed` is `{ top3, pins }`, and `suggestions` if it does that: what the person said yes to.

```js
export async function news({ request, settings, allowed }) {
  return { items: [{ id, url, name, title, lead, at, set }] };
}
export async function state({ request, ids }) {
  return { gone: [{ id, word }] };
}
export async function options({ request, name }) {
  return [{ value, label }];
}
export async function title({ ask, request, user, where, messages, prompt }) {
  return 'Review the prices';
}
export async function suggest({ ask, request, prompt }) {
  return { area: 'work', project: 'launch', tags: ['#agenda/mira'], waiting: false };
}
```

- `news` returns everything that waits for the person now, each time. `id` stands for the request, so if the same thing can come back later, put into the `id` what makes it a new request, such as the time.
  `url` is what the task links to, and `name` the text of that link. `lead` comes before the title, such as "Reply". `at` is when the request came: those from before the plugin was turned on make no task by themselves.
  `set` is what the task gets, with `priority` from `1` to `5` as with the key `!`, and `top3: true` or `pin: true` where that is allowed.
- `state` is asked about requests whose tasks are open and that aren't in the news any more. Only the ones in `gone` are over; `word` says why. If something can't be looked up, leave it out.
- `options` returns what a setting offers.
- `title` gets who the task is for, the channel or people, the messages as `Name: text`, and in `prompt` what Trotzdem asks its own model, as `[{ role, content }]` with the instructions first. The first line of what it returns is the title.
- `suggest` gets only `prompt`, in the same form. It says which labels there are, and asks for JSON. Return that as an object or as the text a model wrote; text around the JSON doesn't matter.
- `ask({ system, messages, model, max_output_tokens })` asks the app of the sign-in and resolves with `{ text, stop, model }`. Only `messages` is needed; without `model` it is the first one the app has. Up to 5 questions a title, one for suggestions.
- `request(url, { method, headers, body })` resolves with `{ status, ok, headers, body, json() }`, `body` as text. It rejects when the server can't be reached or isn't in `hosts`.
- Throw an `Error` with a sentence for the person when something is wrong. The settings show it, no task changes, and Trotzdem waits longer before the next try.

Trotzdem asks for news every five minutes, and once an hour while nobody is at the computer. It asks for a title when someone turns a Slack message into a task.

## Adding and updating

In the settings, under Plugins, press `⏎` on "Add a plugin" and type `owner/repository`. Trotzdem reads the newest commit, without an account or with your GitHub accounts if it is private, and shows what the plugin may do. The question also says that it runs apart from your notes and files, but gets what you choose in its settings and could send that to its servers. After your yes it keeps exactly that commit, and the plugin's own page opens, with the sign-in first.
Once a day while the plugin is on, and when the page of the settings opens, it looks for a newer one; after a look that failed it tries again in an hour. A new `version` shows as a line over the list. It never installs one by itself, and it says which rights are new, each on its own: one server, one label or one place more is named, not the whole list. A change without a new `version` is offered in the settings only.

When you remove a plugin, its settings and its sign-in go. You choose whether the tasks you haven't changed stay.
