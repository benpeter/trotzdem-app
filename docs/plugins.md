# Plugins

A plugin makes tasks from a service Trotzdem doesn't know. It is a repository on GitHub with two files: `trotzdem.json`, which says what the plugin is and may do, and one
JavaScript file. [examples/plugin](../examples/plugin) is a whole one for a made-up service.

Plugins are in the download only. Apple doesn't allow an app in the App Store to load code that isn't in it, so that edition is built without them.

## What it can do

It answers two questions: what wants something from you right now, and which of that is over. Trotzdem does the rest: it writes the task, leaves it out when an open task has the link
already, doesn't bring back one you deleted, and takes out an untouched one when nobody waits for it any more.

The code runs in a process of its own that can't read files, open connections, start programs, see other processes or read the environment. macOS's sandbox enforces that, and Node's permission model does too.
Node alone would not be enough: Node 24, which Trotzdem ships, leaves the network open under it. If the sandbox doesn't start, neither does the plugin.
One call may take 60 seconds and 300 MB of memory, make 60 requests, and receive 2 MB per answer.

For requests it asks Trotzdem, which

- only reaches the servers in `hosts`, over https, and refuses a redirect to any other,
- adds the sign-in, and only for the server the sign-in is for,
- doesn't let the plugin set headers such as `authorization` or `cookie`, or see `set-cookie`.

What this doesn't cover, so only add a plugin you trust:

- With your sign-in it can do on that service whatever your account can, unless the sign-in itself allows less.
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
| `hosts` | the servers it asks, by name |
| `signIn` | `{ "type": "none" }`, `oauth` or `token`, see below |
| `sets` | what it sets on a task, of `area`, `project`, `tags`, `person`, `priority`, `due`, `start`, `waiting`. Anything else it sets is dropped |
| `touches` | `top3`, `pins` or both, if it wants to put tasks there. Each has a switch in the settings, off at first. An option of a `choice` can say `"needs": "top3"` or `"pins"`; picked while that switch is off, the settings ask right there, and after a no its row says what is missing |
| `settings` | groups of settings: `[{ "title", "fields": [ … ] }]` |
| `changes` | optional: what changed in this version, as one to five lines of plain text, up to 160 characters each. The question before a new version is installed shows them first, as the plugin's own words. Leave it out when there is nothing to say, so the last version's lines aren't shown again |

A field that isn't in this list is an error, not ignored. That goes for older versions of Trotzdem, too: `changes` came after the others, and a version that doesn't know it refuses the plugin. The settings then say that it needs a newer Trotzdem.

**Sign-in with OAuth:** `{ "type": "oauth", "resource": "https://…", "scope": "…" }`. The server at `resource` has to say where to sign in (RFC 9728 and RFC 8414), register clients by itself (RFC 7591)
and support PKCE with S256. All of these addresses have to be on servers in `hosts`. The browser comes back to a port on `127.0.0.1` that is open only for that.

**With a token:** `{ "type": "token", "host": "…", "scheme": "Bearer", "page": "https://…", "note": "…" }`. `page` is where one makes a token. It is taken from the clipboard in the settings, which call it an access key.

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

It exports up to three functions. Each gets `{ request, settings, allowed, now }`; `allowed` is `{ top3, pins }`, what the person said yes to.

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
```

- `news` returns everything that waits for the person now, each time. `id` stands for the request, so if the same thing can come back later, put into the `id` what makes it a new request, such as the time.
  `url` is what the task links to, and `name` the text of that link. `lead` comes before the title, such as "Reply". `at` is when the request came: those from before the plugin was turned on make no task by themselves.
  `set` is what the task gets, with `priority` from `1` to `5` as with the key `!`, and `top3: true` or `pin: true` where that is allowed.
- `state` is asked about requests whose tasks are open and that aren't in the news any more. Only the ones in `gone` are over; `word` says why. If something can't be looked up, leave it out.
- `options` returns what a setting offers.
- `request(url, { method, headers, body })` resolves with `{ status, ok, headers, body, json() }`, `body` as text. It rejects when the server can't be reached or isn't in `hosts`.
- Throw an `Error` with a sentence for the person when something is wrong. The settings show it, no task changes, and Trotzdem waits longer before the next try.

Trotzdem asks every five minutes, and once an hour while nobody is at the computer.

## Adding and updating

In the settings, under Plugins, press `⏎` on "Add a plugin" and type `owner/repository`. Trotzdem reads the newest commit, without an account or with your GitHub accounts if it is private, and shows what the plugin may do. The question also says that it runs apart from your notes and files, but gets what you choose in its settings and could send that to its servers. After your yes it keeps exactly that commit, and the plugin's own page opens, with the sign-in first.
Once a day while the plugin is on, and when the page of the settings opens, it looks for a newer one; after a look that failed it tries again in an hour. A new `version` shows as a line over the list. It never installs one by itself, and it says which rights are new, each on its own: one server, one label or one place more is named, not the whole list. A change without a new `version` is offered in the settings only.

When you remove a plugin, its settings and its sign-in go. You choose whether the tasks you haven't changed stay.
