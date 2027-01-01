# Trotzdem

Trotzdem is a free, open-source (GPL-3.0), keyboard-first Mac app for people who keep their tasks as Markdown lines in a folder on their Mac. It keeps the task you're working on in a small see-through window above everything else, with the full list one shortcut away.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot.png" alt="The Trotzdem floater showing the current task on top of other windows, beside the full task list.">
</picture>

- Keep the one task you're working on above every window and in the menu bar (`esc` shrinks to it).
- Edit your tasks without reaching for the mouse, leaving the rest of each Markdown file untouched (`⌥⌘T` opens the list).
- Leave yourself a short note when you're pulled away; it waits under the task's title when you return.
- Turn a Slack message, mail or web page into an inbox task with a link back to the original (`⌥⌘]`).
- Get suggestions for areas and people from tasks you've already labelled, worked out on your Mac.

## Install

Download [Trotzdem.zip](https://github.com/benpeter/trotzdem-app/releases/latest/download/Trotzdem.zip), unzip it and move `Trotzdem.app` to Applications. Needs a Mac with Apple silicon and macOS 14 or later, with no account. A Mac App Store version is coming, without the Slack parts. More about it: [trotzdem.dev](https://trotzdem.dev).

Below is the full guide to every shortcut, how the files work and how to build Trotzdem from source.

## How it works

A keyboard-first window for working through TRO tasks day to day. The tasks stay where they are:
lines in a folder of Markdown notes. The app reads and edits those lines and keeps nothing outside the
folder. It works with Obsidian but doesn't need it: an Obsidian vault is such a folder, and the tasks are
written the way its Tasks plugin does (obsidian-tasks). Below, the vault is that folder, whichever app you
use for it.

TRO is the method (tiers, top 3, reviews) and keeps its name, as do the `tro://` links, the bundle id
`com.benpeter.tro` and the `TRO` folders in `~/Library`, from when the app was called TRO too.

On macOS it is a small translucent floater that shows the task you're working on, and optionally
your pinned tasks and today's top 3. The menu bar shows the task you're working on too. Click
either, press `⌃⌥T` or `⌥⌘T`, or `⌘-Tab` to Trotzdem, and it expands to the full view. `esc` or the
shortcut shrinks it back at once (and the app you came from gets the keyboard again). The floater stays on top of
everything; the full view is a window like any other, which other windows can cover. While it is covered, the shortcut
brings it back to the front. Go to another app and it shrinks 30 seconds later, unless you come back first (`⌘,` changes
the wait, from right away to never). Back within 30 seconds of it shrinking, the full view is where you left it (the inbox,
say); after that it opens on the focus list. The floater can be moved and resized; it remembers its size, position and screen, and
the full view remembers its size, or the place the Window menu gave it (below).

## The two editions

There are two editions, both free. They need macOS 14 on Apple silicon and nothing else: Node, the
suggestion model and the server are in the app.

| | Download | Mac App Store |
| --- | --- | --- |
| `⌥⌘]` (below) | Mail, Safari, Chrome and Slack, and selected text in every other app | Mail, Safari and Chrome |
| Services › Add to Trotzdem | selected text in every app | the same |
| Models for suggestions | multilingual-e5-small, EmbeddingGemma, Ollama | multilingual-e5-small |
| New versions | Trotzdem installs them, if you want | the App Store does |
| Runs | with your rights | in the macOS sandbox, with access to the folder you choose |

On first start, choose the folder with your notes, or a new, empty one. Settings (`⌘,`) › General changes it
later, as does dropping a folder on the app. If tasks belong to an area by the folder they are in, say so
under Areas by folder, like `Areas/Home = home, Areas/Work = work`.

The app starts its gateway, restarts it if it exits, and stops it on quit. The gateway listens on
127.0.0.1, on a free port if its own is taken, and answers only the app that started it: each start makes a new secret. The
log is `~/Library/Logs/TRO/gateway.log`, in the App Store edition
`~/Library/Containers/com.benpeter.trotzdem/Data/Library/Logs/Trotzdem/gateway.log`.

### New versions

The download asks once, in a line over the list, whether it may look for a new version once a day. `↑` `⏎` says yes, or
switch on "Look for a new version of Trotzdem once a day" in the settings later. It then asks GitHub for the latest release, without an account.
"Look for a new version of Trotzdem now" asks at once, and says so when GitHub can't answer.

When there is one, the line says "Trotzdem 1.4.1 is out · `⏎` installs it · `l` what's new"; with a task selected `↑` goes there first, and `esc` puts the line away
until the next version. Trotzdem gets the new version, checks it, restarts and is back where you were in the list. While you type
something it waits with the restart. It installs only an app with a higher version that is signed by the same developer and checked
by Apple; anything else is refused, and the log says why. The old version stays until the new one runs, and comes back if that doesn't start.
Where Trotzdem can't replace itself, in a folder you may not write to, the line opens the page of the release instead. A copy you built
yourself never updates itself.

The settings also change
the shortcuts that work from any app: select one, `⏎`, press the new one; `⌫` puts the default back.
Each needs `⌘`, `⌥` or `⌃` with a letter, digit or sign. A shortcut another app already has is
marked taken.

`⌥⌘[` adds a task from anywhere: the full view opens with the new-task prompt, filled with the
text on the clipboard (its lines joined into one) and selected, so typing replaces it and `⏎` keeps
it.

`⌥⌘]` in Mail makes an inbox task of the selected message: its subject, linking to it, and a
notification says so. The first time, macOS asks whether Trotzdem may control Mail. In Slack (not in the
App Store edition) it does the same for the message you point at or the thread you have open, with a title a small model writes
(below); the first time, macOS asks to allow Trotzdem under Accessibility. In Chrome or Safari it takes
the page in the front tab: its title, linking to it. A pull request, an issue or a discussion on GitHub becomes its
title and the reference as the link: "Faster product images acme/web-shop#12". The first time, macOS asks whether Trotzdem may
control the browser.

In every other app `⌥⌘]` takes the text you have selected, on one line, and links to the web page or the document it is in when
the app says which (not in the App Store edition). This needs the Accessibility permission, like Slack. Trotzdem never reads a
password field, and says so when nothing is selected. `l` on such a task opens the document; a file that could run is only shown
in Finder.

Both editions also have "Add to Trotzdem" in the Services menu, in the menu of the app you are in and with a right click on
selected text. It needs no permission, but macOS hands over the text only, without a link. You can give it a shortcut in System
Settings › Keyboard › Keyboard Shortcuts › Services.

The Window menu has what other Mac apps have there. `⌘M` (or `⌘W`) minimizes the full view to the
floater, and `⌘H` hides Trotzdem; the hotkeys, `⌘-Tab`, the Dock and the menu bar bring it back. Zoom
fills the screen and goes back. Fill (`⌃🌐F`), Center (`⌃🌐C`) and Move & Resize (`⌃🌐←` `→` `↑` `↓`
for the halves, the quarters in the menu) place the full view, and it opens there again; the
floater stays where it is. Return to Previous Size (`⌃🌐R`) undoes a place, and with
none to undo puts the full view back beside the floater. With more than one display, Move to …
takes the floater and the full view to another one. The keys work while the full view is open; the
menu is there after `⌘-Tab` to Trotzdem.

`⌘+` and `⌘−` make the text of the whole app larger and smaller, from 80% to 200%, and `⌘0` goes back to
normal; the View menu has them too. The floater grows and shrinks with its text, from the edges of the
screen it is nearest to. The size stays after a restart.

`⌥⌘P` is privacy: the floater goes away and the menu bar says only "Trotzdem". The hotkeys, `⌘-Tab`
and a click on "Trotzdem" still open the full view; it hides again when it closes. `⌥⌘P` again brings
the floater back.

How much the floater's background covers what is behind it is `--floater-tint` in `web/app.css`
(55%; 0% is fully see-through). A reload (`⌘R` in the full view) applies a change.

## The first minute

In a folder that has no task at all, Trotzdem offers five small tasks that each teach a key. `⏎` ("Show me how it works")
writes them into the inbox note, `esc` ("Start empty") leaves the folder as it is; it asks once per folder. Doing what one
says ticks it off, on that task or on another one. "Remove them all" under the list, or "Remove the first tasks" in the command palette (`⌘K`),
takes them out of the note again, the done ones too. `⌘Z` brings them back.

## The list

The full view shows, from the top: the task you're working on, then your pinned tasks, Top 3,
Overdue, Today, the rest of `#now`, and what you're waiting for (`#wf`). Tasks that start later (`🛫`) stay hidden unless they are
pinned. `/` searches the list, `⌘/` opens All tasks (below).

Within a section, Top 3 and Overdue go by due date, then priority; Today by priority; the rest of
`#now` and Waiting for by priority, then due date.

Waiting-for tasks stay in the section they belong to (top 3, overdue, today, a review's groups) and
go to its bottom, in the order of the section; the ones that belong nowhere else are listed under
Waiting for. A pin keeps its place. Their text is a shade fainter. A due date has a small calendar
in front and a colour for how close it is: red when overdue, green today, a paler green in the next
two days, a hint of it within the week, grey after that.

The counters top right say what the list shows: `6 now · 2 waiting · 16 snoozed · 3 inbox`.

- **now**: the open tasks in it, whatever their tier, the one you work on included. A subtask listed under its parent counts with it.
- **waiting**: those under Waiting for. A waiting task that stands higher up, because it is due or in the top 3 for example, is in "now" instead.
- **snoozed**: `#now` tasks that aren't in the list because they start later, also those that wait for someone. The daily review has them too.
- **inbox**: what is left to [process](#the-inbox).

They follow a filter and the macOS Focus like the list does, and only "now" shows when it is 0. They also say in red which reviews are due (daily if not done today, weekly after 7
days, monthly after 30), once there is something to review: a review you never did waits until a task in it is as old as
that.

The hint bar, under the title line, shows what you mostly do on this screen, the most used key first and as many as fit in one
line: `1` `2` `3` and `a` in the inbox, `j`, `t`, `s` and `d` in the daily review, `w` on a task that is back, `l` on one with a link. A
wider window shows more. `esc` stands at the right where there is a way back, and the last key is always
`⌘K`, the command palette, which finds every command and setting; a click on it works too.
`?` lists every key (below). After a key that asks for a second one, it shows those; in a narrow window they hang over the list, so nothing below moves. `⌘,` › General › "Bar with the keys" puts it
at the bottom of the window.

A task you change keeps its place in the list, so you can change it again: snooze it, give it a day, a tier or an area, put it in the
top 3 or let it wait. Its row shows the new values, and once you go to another row it goes where it belongs now, or out of the
list. `↓` then goes to the task that was below it, `↑` to the one above. Only `x`, `-`, `⌫`, `⏎` and the order of pins act at
once. If the note changes meanwhile, the row shows what it says now.

A task of today's top 3 has a small podium in front of its text, in every list, on the card of the active task and in the floater.
It keeps it once it's done.

| Key | Does |
| --- | --- |
| `↑` `↓` or `j` `k` | move; `tab` and `⇧tab` do the same |
| `→` `←` | the links of the selected task: `→` highlights the first, then the next, `←` goes back, from the first to the task ([below](#links-by-keyboard)) |
| `⌘←` | back to the row you were on before the cursor jumped (it followed a task, or after a new task, a click, a search, `⌘→`): the place in the list, not the task. Again: the first row |
| `⌘→` | the last row |
| `⇧↑` `⇧↓` or `⇧J` `⇧K` | select several tasks (`⇧`-click too); the keys below then change all of them in one step, one `⌘Z` undoes it, `esc` goes back to one. `w`, `t` and `p` turn on for all unless all have it, then off; `#` and `@` start from the tags they share and add or take out only those. `⏎`, `e`, `o`, `l` and the suggestions are for one task |
| `⏎` | work on the selected task; leaving another one asks where you stopped on it (below). On the active task: pause, like `.`. On a highlighted link: open it |
| `.` | pause, so nothing is active; asks where you stopped |
| `p` | pin on or off; pinned tasks sit above the top 3 |
| `⇧O` `⇧P` | move a pinned task up or down |
| `x` / `-` | done / cancel: the line stays in the note, ticked or marked as cancelled (`⌘Z` undoes). With open [subtasks](#subtasks) it asks first, and the same key again takes them along |
| `⌫` | delete: the line goes from the note, with where you stopped. It asks first, and `⌫` again does it; any other key keeps the task. Its open subtasks go too; other lines under it stay, one level up; a repeating task goes without a next one (`⌘Z` brings it all back) |
| `t` | top 3 on or off |
| `1` `2` `3` | tier `#now`, `#next`, `#later` |
| `d` then `t` `1`–`9` `w` `m` `e` `⌫` | due today, in n days (`1` is tomorrow; the hints name the days for `1`–`4`), next Monday, in 4 weeks, type a date, clear |
| `s` then the same keys | snooze: set or clear the start date (`🛫`); the task stays out of the list until then, out of the inbox too, which says how many are snoozed; [all tasks](#all-tasks) (`⌘/`) shows them |
| `⇧R` then `d` `b` `w` `m` `y` `e` `⌫` | repeat every day, weekday, week, month, year, type a rule (`every 2 weeks`, `every month when done`), none |
| `!` then `1`–`5`, `0` or `⌫` | priority, highest to lowest, or none |
| `a` then a letter | area: each area in use has a letter (its first free one, the hints show them); `⌘N` a new one, `⌫` none |
| `+` | project (`#p/…`): one in use, `tab` completes and `⏎` takes the first match; `⌘N` makes what you typed a new one |
| `#` | the other tags (`#agenda/…`, `#ctx/…`): ones in use, `tab` completes; `⌘N` saves new ones too |
| `@` | a person: the tags with `#agenda/` typed, so the names in use complete |
| `w` then `1`–`9` `m` `e`, or any other key | waiting for on or off, then [until when](#waiting-for), if you like; on a task that is back from waiting: keep waiting |
| `e` | edit the title: the text without tags, dates and link targets. `tab` switches to the whole line and back; links keep their target, tags stay where they are |
| `b` | break the task down: a [subtask](#subtasks), and after `⏎` the next one; `esc` or an empty line ends it |
| `m` | move the task under another one, in any note, or a subtask to the top level ([below](#subtasks)) |
| `n` | new task in the inbox, [typed in one go](#a-task-in-one-go) if you like: `Buy bread fri @mira +kitchen`; `⌘⏎` adds it and starts it |
| `o` `⌘⏎` | open the highlighted link; without one the note the task is in: in Obsidian if the folder is a vault of it (at the task's line with its Advanced URI plugin), else in the app your Mac opens Markdown files with. In a review `⌘⏎` finishes it |
| `/` | search the list you see (below) |
| `⌘/` | All tasks, with the search field (below) |
| `⌘F` then `a` `+` `#` `@` | filter the view to an area, project, tag or person (below); `⌘F` `esc` clears it |
| `g` then `d` `a` `+` `#` `@` | group the view by due date, area, project, tag or person (below); the same key again or `g` `esc` ungroups it |
| `⇧F` | show pinned tasks and the top 3 in the floater or not |
| `i` | the inbox screen (below) |
| `r` then `d` `w` `m` | the daily, weekly or monthly review (below) |
| `esc` | one step back: clear the search, then the filter, then the grouping, then home, then the floater |
| `⌘C` | copy the task's text |
| `⇧⌘C` | copy a link to the task (below) |
| `⌘D` | duplicate the task with its subtasks, right below it ([below](#a-copy-of-a-task)) |
| `⌘Z` | undo |
| `⌘K` | the command palette (below) |
| `⌘,` | settings: type to find one; `⌘1`, `⌘2` … and `tab` change the page |
| `⌘+` `⌘−` `⌘0` | larger text, smaller, back to normal (below) |
| `⌘M` `⌘W` | minimize to the floater |
| `⌘H` | hide Trotzdem |
| `⌃🌐F` `⌃🌐C` | fill the screen, center the full view |
| `⌃🌐←` `→` `↑` `↓` | the left, right, top or bottom half of the screen; `⌃🌐R` goes back (see above) |
| `⌥⌘[` | new task from anywhere, filled with the clipboard (see above) |
| `⌥⌘]` | in Mail, Slack, Chrome or Safari: a task from the selected mail, the Slack message or thread, or the page, linking to it; elsewhere from the selected text (see above) |
| `l` | open the task's link: its mail, Slack message or first web link (below) |
| `⌥⌘P` | privacy, from anywhere (see above) |
| `?` | all keys, with a field to find one (below) |

Exact dates take `fri`, `3`, `2w`, `24.12.` or `2027-01-05`.

The keys mean the same everywhere: the home list, All tasks, the inbox and the reviews share one
keymap. Inside `d`, `s` and `⇧R` the letters `d` `w` `m` `y` are day, week, month and year and `e`
types a value; in `d`, `s`, `⇧R`, `!` and `a`, `⌫` clears and `esc` goes back.

Areas, projects and tags come from the open tasks: the pickers offer only the ones some task has,
and the gateway refuses others. `⌘N` is the way to a new one wherever one is set (`a`, `+`, `#`, `@`).
What you type in a picker matches anywhere in a name: `mira` finds `#agenda/mira`, `json` finds
`pantry-json`; names that start with it come first.

A repeat (`🔁`) is the Tasks plugin's rule, and done on a repeating task writes the next one the way
the plugin would, whether Obsidian runs or not. Give the task a due or start date too: the next date
counts from it, and a task without one comes back the day it is done.

### Links by keyboard

`→` puts a frame around the first link of the selected task, and each further `→` around the next, in the
order you see them: pull requests and issues (short mentions too), web addresses, then the mail or Slack
icon. `o`, `⌘⏎` or `⏎` opens it the way a click does, so a pull request with new comments opens at the
first of them. The hint bar names what opens, and VoiceOver reads it. The frame stays, so `→` `o` `→` `o`
works through several. `←` goes back one; `esc`, `↑` `↓` or a click elsewhere ends it. When the note
changes meanwhile, the frame stays on its link, or goes if the link is gone.

`l` opens the task's main link without any of this.

### Where was I

When you pause (`.`, or `⏎` on the active task) or start another task while one is active (`⏎`, or `⌘⏎` on a new one), the prompt
line asks where you stopped on the task you left. `⏎` saves the line; `esc` or an empty line skips it, `↓` in the empty
line skips it and goes on to the next task, and after 15 seconds without typing it closes by itself (not while VoiceOver
is on). The switch stands either way. A line with text in it stays until you save or skip it. While you work on that task again, the line shows under its title in
the floater and in the full view. A task has one such line: next time the prompt starts with it, selected,
and what you save takes its place. `⌘,` turns the question off.

It is a bullet under the task in your note, `- ⏸️ page 4, the table`, indented like the bullets
around it. It has no checkbox, so it is no task, and you can write, change or delete it by hand. It is an
undo step of its own. The next occurrence of a repeating task starts without it.

### The first small step

When you snooze a task for the third time (`s`), Trotzdem asks once what the first small step is. `⏎` saves it, `esc` or `↓` skips, and it
closes by itself like "Where was I". `-` in the empty line offers to give the task up, and `-` again cancels it. The step shows under the task
in the list, and in the floater while you work on it, until you save where you stopped instead. "First small step…" in the command palette (`⌘K`) changes it at any
time; emptied, the step is done. `⌘,` › Tasks turns the question off.

In your note it is a bullet under the task, `- 👣 find the key`, in the same place as where you stopped. Waiting tasks aren't
asked about, and neither are several snoozed at once. Pressing the same day again doesn't count as another snooze. How often a task was snoozed is kept on this Mac, not in your notes; with the second snooze a task
gets a block id (`^tro-…`), so the count stays with it when you edit or move it.

In a narrow window or with large text, the labels at the right of a task give way, so its title keeps a readable part: area and project go
first, then other tags, people and links; the due date and why a task is back stay longest. The selected task shows all its labels, below its title.

### Subtasks

A task on an indented line under another one is its subtask, as in Obsidian:

```markdown
- [ ] Plan the summer party #now #p/party
  - [x] Pick a day ✅ 2026-06-01
  - [ ] Find a room
  - [ ] Order the cake 📅 2026-06-12
```

In the lists the open subtasks stand indented under their parent, which says how many are done: `1/3`. A subtask takes its tier, area and
project from the parent where it has none itself; that is for showing and filtering, and nothing is added to your note. It also stands
by itself, with the parent's name in grey, when it is due, pinned or in the top 3, or has another tier than its parent. While you work
on a task, its open subtasks are right below it. A subtask is no inbox item, and counts in the title line only where it stands by itself.

`b` adds a subtask at the end, indented the way the note does it; days, people and projects work as in a [new task](#a-task-in-one-go). `⏎` saves it and is ready for
the next, `esc` or an empty line ends it.

`m` asks what the task goes under: type words of an open task, `↓` chooses. For a subtask the first choice is "To the top level", so
`m` `⏎` takes it out; it then stands below its former parent's lines and keeps the tier, area and project it had from there. Everything under a task moves
along, also into another note, and pins and links to it follow. `⌘Z` puts it all back in one step.

`x` or `-` on a task with open subtasks asks first, and the same key again finishes or cancels them too; `esc` leaves everything as it is. A repeating task
comes back without its subtasks: they stay with the finished one. A task from GitHub or a plugin that has subtasks stays when nobody waits for it any more.

### A copy of a task

`⌘D` puts a copy of the selected task right below it in the same note and goes to the copy, so `⌘D` `e` changes its text. The copy stays there in the list until the cursor
leaves it. It has the text and links, the tier, area, project, tags and people, the priority, the due and start date, "waiting for" and the repeat rule. It is created today, isn't in the top 3,
isn't pinned and isn't what you're working on, and where you stopped stays with the original. The copy of a finished task is open.

Subtasks and other lines under the task come along. The subtasks are all open again, so a list like "pack for a trip" can be used many times; cancelled ones stay out. A copied subtask stays
under the same parent. With several tasks selected each gets a copy, and the copies are selected then. One `⌘Z` takes them all out again.

A copy of a task from GitHub or a plugin is your own: nobody takes it out when the request is over. A waiting copy comes back like any waiting task when there is news for its link.

### What is done

`⇧X` also shows what you finished today, struck through where it was in the list, in the inbox and in All tasks. What had no place in the list
is at its end. `x` on one opens it again; one that repeats stays done, as the next one is there already. `⇧X` again hides them, and the next day starts without.

`r` `x`, or "What did I get done?" in the command palette (`⌘K`), lists finished tasks by day: `1` today, `2` this week, `3` last week, `4` the last 30 days. `g` groups them
by project, person, area or tag, `/` and `⌘F` narrow them, and `⌘C` copies the list as text without tags, or the tasks you selected. It goes by the
date behind `✅`; cancelled tasks aren't in it.

`⌘F` narrows the full view to one area (`a` then the area's letter), project (`+`), tag (`#`) or
person (`@`, the `#agenda/…` tags), with tab completing from what is in use. Nested projects and tags count (`+kitchen` shows
`#p/kitchen/tiles`). The filter stays on in All tasks, the inbox and the reviews, the title shows it, and
the task you're working on stays on top. `esc` or `⌘F` `esc` clears it; it also goes when the window
has been closed for more than 30 seconds. The floater always shows everything.

`g` regroups the view you are in: by due date (`d`: overdue, today, tomorrow, the next 7 days,
later, none), area (`a`), project (`+`), tag (`#`) or person (`@`). Tasks keep the view's order
inside a group, waiting-for tasks at the bottom; one with two tags or people is listed under each.
The grouping works with a filter and a search, stays on across views and goes like the filter.

## A task in one go

In a new task (`n`) you can type what the keys `d`, `@`, `+`, `#` and `!` would set. Under the field stands what was understood:

| You type | It becomes |
|---|---|
| `Buy bread fri` | due Friday. As the last words: a weekday, `tomorrow`, `2w`, `24.12.`, `2027-01-05`, also German (`freitag`, `morgen`), with or without "by", "on" or "bis" |
| `Send the numbers @mira`, `Ask @mira about the venue` | the person, if one of your tasks has them already. Inside a sentence the name stays: "Ask Mira about the venue" |
| `Order tiles +kitchen` | the project, if it is in use |
| `#a/home`, `#now`, `#errand` | tags, as your notes write them |
| `!1` to `!5` | priority, highest to lowest |
| `📅 fri`, `🛫 mon`, `🔁 every week` | due date, start date (hidden until then), repeat; anywhere in the text, with the days from above |

You don't have to know the signs. In the empty field, and when you pause at the start of a word, a list shows `📅` `🛫` `@` `#` `+` `!` `🔁`
with what they mean. Typing a meaning finds its sign, too (`due`, `person`, `repeat`). `tab` or `↓` takes one, and its values come next: days for
the dates, people for `@`. `⏎` still adds the task, and `esc` sends the signs away until the next task.

While you type `@`, `+` or `#`, a list shows the ones in use: `tab` takes the first, `↑` `↓` choose another, `tab` or `⏎` takes that
one, `esc` closes the list. `⇧tab` turns the last thing understood back into plain text, and once more the one before. A person
or project nobody has yet stays text until you press `⌘N`.

What could be meant as text is only offered: a number ("Buch 3"), "next week", or a day inside a sentence ("Slides for
today"). `tab` makes it the due date. Text that comes from elsewhere (the clipboard, a mail, a web page, Shortcuts) stays as
it is; only what you add to it is read. The list also comes in the fields of `@`, `#`, `+`, `⌘F` and `e`.

## Waiting for

`w` marks a task as waiting (`#wf`) right away. The hint bar then offers the days known from `d`: `w` `3` waits for three
days, `w` `m` for 4 weeks, `w` `e` until a day you type. The task gets that start date (`🛫`) and is gone until
then. Without a day, just go on: `↓`, `esc` or any other key, which does what it always does. One `⌘Z` takes back both.

On that day it stands under Today, at the bottom, still waiting, with "ask again" in front of its labels, until you change
it. `w` sends it on and asks again until when, so `w` `↓` `w` `↓` goes through several. It takes the old start date off the line.

Start dates from before you first ran this version don't count, so waiting tasks you snoozed long ago stay where they
are. A task that repeats by its start date alone doesn't ask either: it needs that date for the next one.

## The command palette

`⌘K` opens the command palette: everything Trotzdem can do, each with its key, also what has none, like "Check GitHub now",
"Choose the notes folder…" or "Privacy policy". It says at the top which task the commands act on, or how many.
Type part of a name or its first letters ("kw" finds Keep waiting), the key itself, or another word for it ("defer",
"font"); `↑` `↓` choose, `⏎` runs, `esc` or `⌘K` closes and leaves everything as it was. Second steps are found directly: "due
tomorrow", "weekly review", "group by project". What makes no sense right now isn't listed, and the last five you
used are on top. Settings are found by name too, and `⏎` goes to the one you chose. "What's new" opens [trotzdem.dev/changelog](https://trotzdem.dev/changelog), as it does in
Settings › General (download only). From the floater, `⌘K` opens the full view first, if Trotzdem has the keyboard.

`?` is the same card with the list of all keys, to read up on what each does. It narrows as you type ("repeat" finds
`⇧R`), `↑` `↓` and `⏎` run one on the selected task, `esc` clears what you typed and then closes. Lines that only
explain, and keys that do nothing right now, are there to read.

## Links to GitHub

Pull requests and issues on GitHub are links in a task's text; a click opens them in the browser:

| In the task | A link when |
|---|---|
| `[Faster product images](https://github.com/acme/web-shop/pull/12)`, a plain address, `acme/web-shop#12` | always; when the title itself names the reference, only that part is the link |
| `web-shop#12`, `web-shop PR 12` | your notes name that repository in full somewhere, for one owner only |
| `acme/web-shop PR #12` | your notes name a repository of `acme` in full somewhere |
| `#12`, `PR 12`, `issue 12` | the task also names one pull request or issue with that number in full or by its repository |
| `1154` | the same, unless it counts, dates or names something else ("1154 lines", "invoice 1154") |
| `12` or `2026`, as in "mark 12 ready" or "12's branch" | the same, and the words around it speak of a pull request |

Everything else stays text, also a mention Trotzdem can't be sure of. A `#12` stays a tag as well, and the notes
don't change. Editing a title (`e`) that names its own pull request makes the reference the link and the rest plain text.
A discussion is a link without a state. `⌘,` opens the settings, where the links can be turned off.

## Search

`/` opens a search field over the list you see: home, the inbox, a review or All tasks. The list
narrows as you type: a task stays when every word is in its text or its file path, and the task
you're working on stays on top. `↓` or `⏎` moves to the list, where every key works on the selected
task, and `/` goes back to the field. `⌘⏎` in the field adds what you typed as a new inbox task. `esc`
in the list clears the search; so does going to another view, except with `⌘/`, which takes the
words along to All tasks.

## Links to tasks

`⇧⌘C` copies a link like `tro://task/tro-1a2b3c?file=Areas/Home/Tasks.md`. Opening it, from
a note, a browser or `open` in a terminal, brings up the full view with that task selected: where it
is listed, or at the top of the home list. The part after `task/` is the task's block id, the
`^tro-1a2b3c` at the end of its line that Obsidian links to as well; the first link to a task adds
one (`⌘Z` takes it off again). The file is a hint: a task that moved to another note is found as
long as no other task has the same block id. A link to a task that is done says so.

## Mail, Slack and web pages

A task that links to a mail shows an envelope in front of its labels, one that links to Slack a
speech bubble; a click on it, or `l`, opens the mail in Mail or the message in Slack. Without either,
`l` opens the task's first web link, or else its first pull request or issue. `⌥⌘]` makes such tasks
(above). For a mail the link text is the subject, and for a page its title (on GitHub the reference, behind the title),
with brackets and `#12` kept as text rather than tags.

Slack's app opens a message only from its own `slack://` links, which name the workspace by its id;
a link like `https://sample-team.slack.com/archives/…` doesn't. Trotzdem learns the ids from Slack's window.
`⌥⌘]` in Slack notes the id of the workspace it captures from, for the domain of the message's link
(`sample-team`). A link of a domain Trotzdem doesn't know yet opens in the browser, whose Slack page hands it
to the app; once Slack shows the link's conversation, Trotzdem notes that workspace's id, and the next
links of that domain open straight in Slack. Both need the Accessibility permission. Slack also
keeps a list of its workspaces on the Mac, which Trotzdem reads where macOS lets it, but not for the App
Store version of Slack: macOS keeps Trotzdem out of its folder without asking (2026-12-21).

In Slack, `⌥⌘]` takes the message with the keyboard focus, else the one the pointer moved onto in
the last 10 seconds, else the thread open beside the channel, else the message under the pointer. A
small model in the gateway writes the title from the message or the whole thread, unless a [plugin](#plugins) does, and the channel or
the people follow in brackets: `[Review the preflight PR (#web-dev)](https://….slack.com/archives/…)`.
The model is Gemma 3 1B, downloaded on first use (879 MB, into `~/Library/Caches/TRO/models`). It
takes about 1.1 GB while loaded and is let go after 10 minutes unused. A capture waits up to 20
seconds for it, so the first one, while it downloads, takes the message's first words instead.

On ten made-up messages in English and German (2026-12-18) it wrote nine usable titles, each in the
language of its message, in under a second. It is told the language, from the message's common
words, and gets three examples in it: left to pick the language itself it switched to the one of its
examples. Qwen 2.5 (0.5B, 1.5B) and Qwen3 (0.6B, 1.7B) wrote fragments, copied the message or
printed their thinking. Apple's on-device model would need no download, but was not ready on this
Mac.

## All tasks

`⌘/` lists every open TRO task, the active one and the ones that start later included, by tier, then
waiting for and the inbox, with the search field open. A filter (`⌘F`) works here too.

## The inbox

`i` (or a click on the counts) lists what is left to process: open tasks without `#now`,
`#next`, `#later` or `#wf`, wherever they are in the vault. They are grouped by the note they
come from, notes with the oldest task first. Every key of the list works here, and the hints show
them all: `1` `2` `3` for a tier, `w` waiting for and `x` done or `-` cancel process a task. After `x` or `-`
it is gone and the next one is selected; after the others it stays until you go on with `↓`, so an area, a day or a priority can
come before or after the tier.

A task that gets a tier or `#wf` also gets the area of its folder when it has none
(`Areas/Home/` gives `#a/home`, and so on). The rows show that area in italics beforehand; "no
area" means `a` is the way to set one. Processing also sets `tro-last-process` in
`_org/tro-state.md`. `⌘Z` undoes both.

## Reminders

Trotzdem can empty a Reminders list into the inbox, for what you tell Siri or add on the phone. It is
off until you turn it on under Reminders in the settings (`⌘,`). The first time, macOS asks whether
Trotzdem may use Reminders; then look through your lists with `←` `→`, starting at the one new reminders go to.
Looking takes nothing. `⏎` on a list asks first, with its name and the number of open reminders: "Move the 5 open reminders of
“Shopping” to your inbox and complete them there?" Only a second `⏎` makes it the list and moves them; `esc`, or going
elsewhere, leaves everything as it was. Having them deleted in Reminders instead of completed is asked the same way. After
you turn the harvest off and on, choose the list again. `⌘Z` takes a list you just confirmed back: the tasks leave the
inbox, their reminders are open again, and the list is the one before. Reminders you had deleted can't come back.

Every minute, and each time the full view opens, the open reminders of the confirmed list become inbox
tasks, oldest first: the title, then the notes and the link, the priority (high, medium, low as
`⏫` `🔼` `🔽`), the due date and the day the reminder was made. Repeating reminders stay in
Reminders, because completing one makes the next.

### The top 3 on your iPhone and Watch

"Show today's top 3 in Reminders" in the same settings puts the open `#top3` tasks into a list of their
own, "Trotzdem Top 3", by title and without alarms. It is off until you turn it on. The list is
in iCloud, so it shows on every device you use Reminders on; when this Mac has no iCloud for Reminders,
the list is on this Mac only, and the settings say so. If iCloud refuses the list, the settings say why,
and Trotzdem tries again within a minute.

Tick a task there and it is done here, as `x` does it: a repeating task gets its next occurrence, and
`⌘Z` undoes it. The reminder then leaves the list, as it does when you finish or cancel the task here
or take it off the top 3. The two agree within seconds of a change here and within a minute of one
on the phone, or once the Mac is awake again. A reminder you delete or rename there comes back as it
was, and the task stays open. Reminders you add to that list yourself are left alone, and Trotzdem changes
no other list for this. The harvest above can't use this list.

A task in the list gets a block id (`^tro-…`) at the end of its line, the way a pin or a link does, and
keeps it. Turning this off removes the reminders Trotzdem put there, and the list if nothing else is in it.

The Mac app's `tro-reminders` helper talks to Reminders. macOS ties the permission to the app's
signature; an ad-hoc build is a new app to it, so after a rebuild it asks again. Build with
`SIGN="Apple Development: …"` to keep the permission across builds.

## Meetings

With "Show what I have for the people in a meeting" on (`⌘,`), your open tasks for someone show when you meet them. It is
off at first, and macOS asks for the calendar when you turn it on. From 10 minutes before a meeting until it ends, a section
under "Working on" says "In 8 min: Weekly with Mira", then "Now: Weekly with Mira", with the tasks tagged `#agenda/mira`,
waiting ones too. They show there in place of where they usually are, and every key works on them. Another meeting that
starts soon comes below, with its time. A task with a start date to come stays hidden unless it is waiting.

- **Small window and menu bar** say "Mira: 3 things" until the meeting ends. A click opens the list there.
- **Notification**: one per meeting, "Weekly with Mira: 3 things", without a sound. None once the meeting runs.
- **Nobody in it known yet**: before the meeting, the small window and the menu bar say "Weekly: who is who?", and the notification
  asks whether you have tasks for these people. A click opens the list with the question selected.
- `esc` on one of these tasks, or on the question, puts the meeting away for this time, as does "Put the meeting away" in the command palette (`⌘K`).
- **Privacy mode** (`⌥⌘P`) keeps all of this out of the menu bar. The notification then says only how much there is: "3 things for
  your next meeting", or "Do you have tasks for the people in it?" without the title. Turning it on
  also removes those with names that are still in Notification Centre.
- **Settings**: how long before (at the start, 2, 5, 10, 15 or 30 minutes), the notification, and which calendars to look in.

A meeting with nothing for its people doesn't show. All-day events don't count, nor do those you declined or that were
cancelled. Of a meeting with more than 15 invited, only people the note below knows count.

**Who is who** is in `_org/tro-people.md`, one line per tag:

```
- @tobi: Tobias Example, tobias@example.com
- @team: meeting "Team weekly"
- nobody: Nick Example, nick@example.org
```

Mail addresses decide, or the title of a meeting. When a name looks like one of your tags, the meeting asks: "Is Tobias
Example @tobi?" `y` is yes, `⇧Y` picks another tag, `⇧N` is nobody, and the answer goes into the note. The
next question follows, two at most at a time, first about those you have most for. `↑` from the first task selects the question. It
stays in view while you scroll. Lines of your own
stay as they are.

**Slack huddles** count too with "Also for Slack huddles" on (not in the App Store edition). While Slack uses the
microphone, Trotzdem reads from the huddle's window who else is in it, which needs the Accessibility permission. "Now:
Huddle with Mira" shows as soon as someone you have a tag for is there, and goes about 10 seconds after the huddle ends. If
the calendar has a meeting with the same people at that time, there is one section for both. In the note, a member of Slack
is `slack U0SAMPLE1`, which an answer to "Is Mira Example @mira?" adds. With Slack in another language than English, only
people the note already has that way are recognised.

Trotzdem only reads the calendar, on this Mac. Titles and names go neither to the network nor into its log. Of Slack it
reads no messages in a huddle and hears nothing.

## GitHub

Trotzdem can show the state of the pull requests and issues your open tasks link to, and bring a waiting task
back when something happens to them. It is off until you turn on "Connect to GitHub"
in the settings (`⌘,`).

GitHub's own symbols then stand in front of each link: open, draft, merged or closed, and for an open pull
request whether checks failed or run, whether it is approved or changes are requested, and whether it has
conflicts. A green check means one thing: the pull request has the approvals its branch asks for (at least one),
also when you may merge without them. Passed checks are in the tooltip, which says it all in words, like
"Open, checks passed, 1 of 2 approvals". Where GitHub doesn't say how many approvals a branch asks for and gives no
decision of its own, there is no green check. Links to `github.com` count, and
`acme/web-shop#12`, `web-shop#12` and `web-shop PR 12` where these are links (see [Links to GitHub](#links-to-github)).
The floater shows only the state itself.

An open pull request also gives its task a label:

| the label | when |
|---|---|
| `#git/ready-to-merge` | no conflicts, the checks passed or there are none, the reviews are in (see below), you may merge it, and GitHub would merge it now |
| `#git/changes-requested` | someone asked for changes |
| `#git/checks-failed` | a check failed |
| `#git/has-conflicts` | it has conflicts |
| `#git/waiting-for-review` | the approvals are not there yet, or a review that was asked for |

The reviews are in when the approvals its branch asks for are there. Where the branch asks for none, one approval is enough, and
none is needed when nobody was asked for a review and nobody looked without approving. Bots and your own accounts don't count. With several accounts, you may merge
what one of them may.

If several hold, the task shows the first in this order, also across all its links. So a task with one pull request to merge and one
with failed checks says ready to merge. A draft has no label, nor has one where something isn't known: while checks run, while GitHub is still working it out,
when it is behind a branch that wants it up to date, or when your key can't see how many approvals are needed.

You can filter (`⌘F` `#`), search and group by these labels like tags. A task that is back for the same reason says it once, as the reason, and is still found by the label. Searching (`/`) for `#git/` finds all that have one. "PRs ready to merge" in the command palette (`⌘K`) shows
those among all your tasks. They are never written into your notes, and aren't offered when you give a task a tag.
If you write such a tag into a note yourself, it is a tag like any other.

A waiting task comes back under Today, with the reason in front of its labels. Each has its switch in the settings:

| what happened | at first | the task says |
|---|---|---|
| all its pull requests and issues are merged or closed | on | merged, closed |
| changes are requested | on | changes requested |
| one is ready to merge | off | ready to merge |
| one is approved | on | approved |
| someone comments, also in a review or a reply | on | 1 comment, 3 comments, 9+ comments |
| there are conflicts | off | conflicts |
| the checks finish | off | checks passed, checks failed |
| someone pushes commits | off | new commits |

With several at once it says the first of them in this order; its tooltip lists all, with who and when. Your own
comments, reviews and commits don't count, from any of your accounts, nor do comments and commits of bots. Comments,
checks and commits count from the time Trotzdem first saw the pull request. While a waiting task is back, its links
also show the number of new comments, or that there are new commits, and `l` opens the first new comment.

`w` sends such a task back to waiting until something new happens; `w` again takes it off waiting for. Otherwise it
stays under Today until you change or finish it, or the reason is gone: an approval is withdrawn, a pull request
reopened.

To have it out of sight for a while, there are two ways. `s` and a day hides it until that day, whatever happens on GitHub; on the day it says
why it is back. `w` and a day waits until then or until something happens, whichever comes first: only what happens after you set the day
counts, the rest brings it back on the day. The date (`🛫`) in your note is the same for both; which one it was is kept on this Mac. A date
you set in another app works like `w`. Trotzdem never finishes it for you and writes nothing about it into your notes.

Trotzdem asks GitHub every minute, 5 minutes (the default), 15 minutes or hour, or only when it opens, and
when you open the full window, at most once a minute. "Check GitHub now" asks at once. When GitHub can't be
reached, the last known state stays, and the tooltip says from when it is. Merged and closed ones are asked for once
an hour.

While you're away from the computer it asks once an hour; "While you're away" in the settings makes that every 30 minutes, 2 or 4
hours, just as often as otherwise, or not at all. It never asks more often than while you're there. You're away after 5
minutes without keyboard, mouse or trackpad, in any app, and at once when the screen is locked or the display or the Mac
sleeps. Back at the computer, GitHub is asked at once if the usual interval has passed since the last time, else when it has.
For this, Trotzdem asks macOS how long ago the last input was, only while GitHub is on. It never sees what you type or
click, needs no permission for it, and keeps no record of when you were there.

### Tasks from GitHub

"Create new tasks when someone on GitHub needs you" in the settings, off at first, puts a task into the inbox when something is asked of you:

| what happened | at first | the task |
|---|---|---|
| someone asks you for a review, by name | on | Review: Faster product images acme/web#12 |
| someone asks for changes on your pull request | on | Address the changes: … |
| an issue is assigned to you | on | its title |
| someone mentions you | off | Reply: … |
| a team of yours is asked for a review | off | Review: … |
| checks fail on your pull request | off | Fix the checks: … |
| your pull request is ready to merge | off | Merge: … |

Only what happens after you turn it on counts, so nothing old arrives. There is one task per pull request or issue: if an open task already has its
link, there is no second one, and a waiting one comes back. What you ask of yourself doesn't count, from any of your accounts, nor
do requests of bots. A task you delete doesn't come back for the same request; for "Merge: …" that is as long as the pull request is open, whatever is pushed to it.
If you write a task of your own about the same pull request or issue later, the one from GitHub goes, unless you changed it.

When the request is over, because you reviewed it, it was merged or it went to someone else, a task you haven't touched goes by itself; a
message says so, and `⌘Z` brings it back. A task you gave a tier, a date or another text stays and says why the
request is over. Snoozing it in Trotzdem (`s`) is no change: it still goes when the request is over, then without a message.
A task to merge goes once the pull request is merged or closed, or when you ask someone for a review after all, and then comes again with the approval; it stays when new commits make it wait again. Trotzdem asks as often as it does for your links, and only reads on GitHub.

If GitHub doesn't let an account ask for one of these, the others go on, and the settings say so under that kind and
what to do. A key that only reads needs Pull requests for reviews, changes and what is ready to merge, Issues for what is assigned to you,
and both for mentions. GitHub doesn't show such keys all checks, whatever rights they have; for those take one key for
everything or GitHub CLI.

Every task with a link to GitHub has GitHub's logo; a click opens the link. It is on the right, and in front of the text of tasks that are
there because of GitHub: those Trotzdem made and takes out again, and your own while they are back. Once you change one it made, its logo is on the right.

A link no account can read has a crossed-out eye in front of it; the settings name its repository.

It needs an account: without one it can't ask, and the settings and the top of the list say so. It takes as many as
you have; for each repository it finds the one that can read it:

- **Accounts from GitHub CLI** (in the download): if you use `gh`, all its `github.com` accounts work at the
  flip of a switch. Their keys stay with `gh`, and its active account stays as it is.
- **An access key you create on GitHub**, which calls it a token: copy it, then `⏎` on "Add the key you copied". Two kinds work:

| in the settings | GitHub's name and its rights | reads |
|---|---|---|
| Create an access key | fine-grained token, read-only for Pull requests, Issues and Commit statuses | the repositories you choose of one owner, and public ones; GitHub may leave out the checks, and how many approvals a branch asks for |
| Create one key for everything | classic token, `repo` | all your repositories, in every organisation that allows such keys; it could also write |

The settings open GitHub's page for either, filled in. For a key that only reads they offer one for each owner in
your tasks that no account can read yet, with that owner chosen; the one for everything shows while there is such an owner, or when
your key can't see all checks. Two things GitHub leaves to you: under "Repository
access" pick "All repositories" or the ones you need, and the organisation may have to approve the key; until then
it reads only public repositories. An organisation that doesn't allow such keys isn't offered as the owner on
GitHub's page; one key for everything or GitHub CLI may still work there. Right after you add a key, the settings say how
many of your links it reads and which repositories it can't. A new key takes the place of an older one of the same
login that reads nothing more; keys for different owners stay side by side. With single sign-on you may have to approve a key for everything
for the organisation first; the settings say when, and `⏎` on the account opens the page. Keys are kept in this Mac's keychain, and `⌫` on an account removes its key.

When a key no longer works, a line over the list says so: `↑` `⏎` shows the account in the settings, where you can create and add a new key, and `esc` puts the line off until the key has worked again.

## Plugins

A plugin makes tasks from another service, the way Trotzdem does it with GitHub, writes the titles of the tasks you make from Slack, or suggests labels. This is in the download only.

- Add one in the settings (`⌘,`) under Plugins: `⏎` on "Add a plugin", then type its address on GitHub right there, such as `acme/desk-plugin`. Before you say yes you see which servers or which app on your Mac it asks, how you sign in and what it may do to your tasks, and then in the plugin's own words what happens to your data. Both stay on its page, under Privacy.
- Under Plugins, each one has a row that says how it stands: a new version, a sign-in it needs, a problem, on or off. `⏎` opens its page, and `esc` goes back to the list. After a sign-in in the browser the settings are back at that page when you open Trotzdem again within ten minutes.
- Its page has its own settings, such as which customer means which project and area. In such a table, `⏎` on a row lets you type what the tasks get: `+bakery #a/work !2`. The names in use are offered.
- It can put tasks in your top 3 or pin them only if you allow that. Pick a setting that needs it, and the question is right there.
- Trotzdem checks for new tasks every 5 minutes, and once an hour while you're away. "Check for new tasks now" does it at once.
- A new version is one line over the list: `↑` `⏎` shows what is new in what it may do and asks, `esc` puts it off until the next version. Trotzdem looks once a day and when you open Plugins in the settings, and "Look for a new version" does it at once; nothing is installed without your yes.
- One that writes titles gets the Slack message or thread you turn into a task. When it has no title within 10 seconds, the model on this Mac writes it.
- One that suggests labels does so only after you turn that on, on its page. Then the task you select, up to eight similar ones with their labels and the names of their notes, and the names of all your areas, projects, tags and people go to it. Until then, suggestions stay on this Mac. See [Suggestions](#suggestions).
- When you remove it, you choose whether the tasks you haven't changed stay.

A plugin runs apart from everything else. It can't open your notes, your files or your sign-in, and reaches only the servers and the one app on your Mac it named. It does get what you choose in its own settings, including names of projects, areas, tags and people, and the messages or tasks named above, and could send that to those servers or that app. It also acts there as you, so add only plugins you trust.
[docs/plugins.md](docs/plugins.md) has the details, and how to write one.

## Shortcuts and Spotlight

Trotzdem brings three actions, in Shortcuts and in Spotlight, without you building a shortcut first:

| action | what it does |
|---|---|
| Add a Task | asks for the text and puts the task in the inbox |
| What Am I On? | says the task you're working on |
| Finish the Current Task | finishes that task, as `x` does, and says which it was; `⌘Z` in Trotzdem undoes it |

They are there in English and German. No window opens; if Trotzdem isn't running, macOS starts it in the
background. Without a current task the last two say so and change nothing, and both need the Mac unlocked.
Each returns the task's text, so a shortcut of your own can go on with it.

## Focus

A Focus of your Mac can choose the areas Trotzdem shows. In System Settings › Focus, pick one, then Add Filter › Trotzdem. Choose
the areas; with "All but These" it shows the rest instead, so Work can show work and Personal everything else. "Privacy Mode"
turns privacy on for as long as the Focus lasts, unless you change it yourself meanwhile.

The list, the inbox and all tasks then say "Focus: work" at the top. Tasks without an area always show, and so do the task you are
working on and those for a meeting. Reviews and what you got done stay whole. `esc` shows all areas until the Focus changes;
the command palette (`⌘K`) has that too, and the way back.

## Reviews

`r` then `d`, `w` or `m` opens a review; TRO has one for each day, week and month. Each lists the
tasks to look at; the keys of the list change them, `j` keeps one and moves on, and `⌘⏎` marks the
review done (`tro-last-daily`, `-weekly` or `-monthly` in `_org/tro-state.md`). `esc` leaves without
marking it.

- Daily: the `#now` tasks by due date (overdue, today, the next 7 days, later, none) and the ones that
  start later. Opening it does the ceremony's first step: yesterday's top 3 lose `#top3`, and a
  `#top3` task without a tier gets `#now`. `t` picks today's top 3, and the title line counts along ("top 3: 2 of 3").
- Weekly: the `#next` tasks by area, then `#now` tasks older than a week without a due date. It
  notes how many `#next` tasks start later and which areas have no `#now` task.
- Monthly: every `#later` task by area.

The weekly review starts with up to three old tasks: the oldest of those open for more than 90 days that have no date to come, aren't active, pinned or in the
top 3 and don't repeat. `j` keeps one, `1` `2` `3` or a date plans it, `-` lets it go. It asks about the same ones until the review is done or the week is
over, and about one you kept again after 90 days.

## Suggestions

When a task is selected for a moment, what tasks like it carry hangs under it: an area, a project,
tags, waiting for. `4` to `0` take one; the others stay. Nothing moves when they come, and nothing
comes when there is nothing to add.

It works like this, all on this Mac:

1. The labelled tasks of the vault, done ones included, are the examples. Their text is embedded
   once per model; the vectors are kept in `~/Library/Caches/TRO/embeddings-<vault>-<model>.json`.
2. The eight examples most like the selected task vote: each label counts with how similar the
   tasks that have it are, and a label is offered when it reaches the bar of its kind: half the
   weight for an area, tags and waiting for, 30% for a project. Only areas, projects and tags that
   open tasks use count.

A plugin can suggest labels, too, once you turn that on (download only, see [Plugins](#plugins)). The suggestions from this Mac still come at once. When the task has been selected for a second, the plugin is asked, and what it adds comes
behind them on the next keys. The next time you select the task, its suggestions come first, from `4` on, without another question; when they have nothing to add, the ones from this Mac show. They are kept
until the task's text or note changes, for 30 days at most. Other labels, a date or a tier don't matter, and what the task has by now is left out.

The model runs in the gateway, with transformers.js. multilingual-e5-small is in the app. Another model comes
from Hugging Face into `~/Library/Caches/TRO/models` when you choose it with `⏎` (`←` `→` only look); until it is there, the line under
the task says how far the download is.

`⌘,` opens the settings, on the page you were on last. There are six pages: General, Tasks, Meetings, Reminders, GitHub and Shortcuts,
with `⌘1`, `⌘2` and so on, `tab` for the next one, or "Settings: GitHub" and the others in the command palette (`⌘K`). The field on top finds a setting by its
name, its page or what is said about it, also one that waits for a switch; `⏎` then shows it on its page. `↑` `↓` go to the settings
and back up into the field.

What is on or off has a box, ticked when it is on: space, `⏎` or a click switches it; `‹ ›` marks a choice for
`←` `→`. For the suggestions there are: on or off, the model, and the bar of each kind (`←` `→` in 5%
steps; lower offers more, and more wrong ones). The model and the bars are kept in
`~/Library/Application Support/TRO/settings.json`. On the 150 newest tasks, each with only the
tasks made before it as examples (2026-12-16, every bar at 50%):

| Model | Download | Per task | Area | Project | Waiting for |
| --- | --- | --- | --- | --- | --- |
| multilingual-e5-small (default) | in the app | 2 ms | 138 right, 5 wrong | 32, 1 | 14, 5 |
| EmbeddingGemma 300M | 326 MB | 34 ms | 139, 6 | 37, 2 | 11, 3 |
| Qwen3 Embedding 0.6B in Ollama | Ollama | 14 ms | 136, 8 | 31, 3 | 2, 2 |

There were 150 areas, 82 projects, 31 waiting for and 28 tags to find. Tags hardly ever come:
most are `#agenda/<person>`, and what goes on someone's agenda isn't in the task's words. With
multilingual-e5-small a project bar of 30% finds 47 projects with 4 wrong, and an area bar of 40%
142 areas with the same 5 wrong. The model takes about 1 GB while it embeds the examples and 0.8 GB
after.

The Ollama choice needs `ollama pull qwen3-embedding:0.6b` (about 0.7 GB in Ollama; it loads on the
first question and goes after 30 idle minutes). In a gateway started from a terminal, `TRO_EMBED_MODEL` and
`OLLAMA_HOST` change its model and address.

`TRO_CHAT_MODEL` adds a chat model that picks the labels from the eight instead, held to a JSON
schema of the labels in use; a pick other than the area stays only when the similar tasks back it
or the task names it (`mira` for `#agenda/mira`). It finds a few more labels, but costs far more
memory. On 30 labelled open tasks, with their labels taken off and moved to the inbox, with
the Ollama embeddings (2026-12-16):

| Who picks | Labels found | Wrong | Per task | Memory |
| --- | --- | --- | --- | --- |
| the eight vote (default) | 45 of 68 | 4 | 14 ms | 0.7 GB |
| `gemma4:e4b-mlx` | 47 of 68 | 8 | 0.2–0.4 s | 9.5 GB more |
| `gemma4:26b-mlx` | 53 of 68 | 5 | 0.5–0.9 s | 17 GB more |

## How it maps to TRO

The task you're working on carries `#doing`. Starting another task moves the tag, so there is at
most one. Everything else is TRO as it is: `#top3`, the tiers, `#wf`, `#a/…`, and the obsidian-tasks
emoji fields.

- The app counts the tasks the TRO base filter names (`core/rules.js`), with the
  status types from the vault's Tasks plugin settings. `scripts/parity.mjs` compares the result with the plugin's
  cache in a running Obsidian (`--all` compares every task).
- Pins are a note in the vault, `_org/tro-pins.md`: one block link per pinned task, in pin order,
  like `- [[Areas/Home/Tasks#^tro-1a2b3c]]`. Pinning adds a block id (`^tro-…`) to the task line
  if it has none; unpinning removes ids the app added and keeps your own. Done, cancel and delete unpin.
  The note has `doNotTrackTasks: true`, so Tasks ignores it, and you can reorder or edit it by hand.
- Top 3 follows the daily ceremony: a task without a due date gets today, and one without a tier
  gets `#now`.
- Done and cancel set the status and `✅`/`❌` date, and drop `#doing`. On a repeating task the app
  writes the next occurrence itself (`core/recurrence.js`), with the rule library the Tasks plugin
  uses and its settings where the vault has them (next one above or below, a created date, the
  scheduled date dropped). `scripts/recurrence-parity.mjs` compares it with the plugin in a running
  Obsidian: on 2026-12-16 all 153 lines matched, the 22 repeating tasks of the vault and made-up
  rules and dates. A rule the plugin can't read is refused, and the line stays as it is.
- Where you stopped is a bullet with `⏸️` under the task (`core/where.js`); the first one directly
  under a task counts, and a subtask has its own.
- An edit rewrites one line and leaves the rest of the file byte for byte. It first checks that the
  line is still what the app showed, and finds it again if it moved.

## Layout

- `core/`: parsing, the TRO filter, views and line edits. No I/O, so it runs in Node, browsers and
  Workers.
- `server/`: the gateway. It owns the vault on this Mac: file index and watcher, the API, HTTP.
- `web/`: the UI, served by the gateway. `commands.js` is the table of commands with their keys and names.
- `mac/`: the native window around the UI, and the helpers for Reminders and the keychain.

[docs/architecture.md](docs/architecture.md) explains how Slack and iOS fit in later.

## Build it

It needs Node 22 or later and Xcode. Plugins and their tests need the Node from nodejs.org: Homebrew's is in several files, and a plugin's sandbox lets it read only one.

```sh
npm ci
npm test
mac/build.sh full        # mac/build/full/Trotzdem.app
mac/build.sh store       # mac/build/store/Trotzdem.app
```

`mac/build.sh` names the variables for signing, and for a build that runs next to a Trotzdem you use. This
builds one and runs it once, hidden, with a vault of its own:

```sh
export TROTZDEM_ID=com.example.trotzdem TROTZDEM_PORT=47900 TROTZDEM_DATA="Trotzdem Test" TROTZDEM_SCHEME=trotest
mac/build.sh store && APP=mac/build/store/Trotzdem.app npm run test:app
```

To work on the gateway or the UI, run it without the app and open `http://127.0.0.1:47821/` in a browser
(`?mode=floater` shows the floater layout). There the suggestion model is downloaded on first use.

```sh
npm start -- --vault ~/vault
```

[docs/release.md](docs/release.md) says how a version is published.

## Licence

[GPL-3.0](LICENSE), © 2026 Benjamin Peter. The licences of what ships in the app are in it (Trotzdem ›
Licences). [CONTRIBUTING.md](CONTRIBUTING.md) has what a contribution needs.
