# Releasing

A change reaches `main` as one squashed pull request, and that releases it. Nobody tags by hand.

## A pull request

Its title and description become the commit on `main`. The title is a conventional commit, and its type decides the
version:

| title | version | for |
| --- | --- | --- |
| `feat: …` | 1.2.0 → 1.3.0 | something new |
| `fix: …`, `perf: …` | 1.2.0 → 1.2.1 | a fix, or an improvement to something that is there already |
| `feat!: …`, `fix!: …` | 1.2.0 → 2.0.0 | something people have to act on |
| `docs`, `test`, `ci`, `chore`, `refactor`, `style`, `build` | none | what no user notices |

An improvement to an existing feature is `fix:`, also when it adds a setting. To take a change back, write
`fix: …` and say what is gone; GitHub's own "Revert …" is no valid title.

A change that releases something has a section in its description, one list item for each thing a user notices:

```md
## What's new

- Trotzdem checks GitHub less often while you're away.
- It reads who is in a Slack huddle. **Download only**
```

It is shown word for word with the release and on [trotzdem.dev/changelog](https://trotzdem.dev/changelog). **Download only** at the end of
an item says that the App Store edition doesn't have it. The check "Pull request text" (`title.yml`) wants the section for
these types and refuses it for the others. It also refuses `BREAKING CHANGE:` without a `!` in the title, and
`[skip ci]` or `[skip release]`, with which a change would be left out unseen.

GitHub wraps the description at about 72 characters when it squashes. The notes join such lines again, so a merge with GitHub's
button needs nothing more. What a merge would write is the field `viewerMergeBodyText(mergeType: SQUASH)` of a pull request in GitHub's GraphQL API.

CI (`ci.yml`) runs once for each commit of a pull request, on what it gives together with `main`; a newer commit ends the run
before it. A branch without a pull request gets one by hand: `gh workflow run ci.yml --ref <branch>`.

## What happens then

1. `version.yml` runs the tests on `main`. Then semantic-release looks at the commits since the last version tag. If one of
   them releases something, it tags the commit and starts `release.yml` on the tag. That workflow has no secrets. Nothing is
   committed to `main`.
2. `release.yml` tests the tag, builds the full edition, signs it with the Developer ID, has Apple notarise it, staples the
   ticket and publishes `Trotzdem.zip` as a GitHub release, with a `Trotzdem.json` by which the app finds it. The website
   reads the zip from there.

When several changes are merged close together, the run of the newest one releases them all. An older run finds
that `main` has moved on and does nothing.

semantic-release has a folder and a lockfile of its own, `scripts/release`, so it is in neither the app nor its licences.
`npm ci --ignore-scripts && npm test` there tries it on made-up histories; it needs Node 26.

**To release nothing**, choose a type that doesn't. The commits stay unreleased until the next version, which is
worked out from all of them; a `fix:` that is merged is released with the next run.

## When something fails

- **No runner.** GitHub often has no Mac for 15 minutes and gives up. `repeat.yml` repeats such a run, up to 8 attempts, and
  only when every failed job never started for that reason. After 8 attempts, repeat it by hand later.
- **A test, the build or Apple's notarisation.** Open the run and choose "Re-run failed jobs". It is the same tag, so the
  same version. What is published already isn't built or changed again, and the highest version stays the latest.
- **The tag is there, but nothing started.** Re-run the failed job of `version.yml`, or start the release by hand:

  ```sh
  gh workflow run release.yml --ref v1.2.1
  ```
- **The version itself is broken.** Merge another `fix:`. A tag that is out is never moved.

## The App Store

The App Store edition of a version goes to App Review only when you say so, for example once Apple has released the one
before:

```sh
gh workflow run release.yml --ref v1.2.1 -f edition=store
```

This builds the store edition, signs it, has App Store Connect check it, uploads it with the texts in `fastlane/metadata`
and submits it. Apple releases it on approval. What is new for the App Store is in
`fastlane/metadata/en-US/release_notes.txt` and has to be in the tag, so change it in a pull request before the version you
send (the first version has none). A version that App Review rejected needs a new one. A version that was withdrawn before
it was out keeps its record in App Store Connect, and the next one you send gives that record its number.

The tags up to `v1.2.1` have the workflow of their time, which knows no edition and always sends the App Store
edition: leave out `-f edition=store` for those.

## By hand, and rehearsals

A tag `vX.Y.Z` pushed by hand publishes the download the same way, and the next version counts from it.
`v1.3.0-rc1` is a rehearsal of both editions: the download becomes a draft release, and the store package is checked but
not uploaded. It doesn't count as a version. A prerelease always needs such a suffix
(`v1.3.0-beta.1`): the website sometimes reads GitHub's public feed, which doesn't say what is one.

## The contract with the website

trotzdem.dev/changelog reads GitHub's API, or the public feed of the releases when the API refuses, and shows every release after `v1.2.0` that is neither a draft nor a prerelease.
One without the heading `## What's new` and list items under it is left out:

- its version is `tag_name`, its date `published_at`;
- its items are the list items (`- `, one line each) between the line `## What's new` and the next line that starts with
  `## `. There is at least one. New features come first, the newest on top, then fixes;
- an item that ends in `**Download only**` is not in the App Store edition;
- an item is Markdown from a pull request: text, not HTML to trust.

A change without the section, which only a direct push can bring, is listed by its title. After the items come `## Download`
with how to install it, and the link to all changes. `scripts/release/notes.js` writes this, and
`test/release/release.test.js` holds it to the contract. Anyone who edits a release on GitHub has to keep to it too.

## Secrets

They are in the environment `release`, which only `v*` tags may use, so only `release.yml` on a tag has them. Pull requests,
from forks too, run `ci.yml` and `title.yml`, which use none, and so does `version.yml`.

| Secret | What |
| --- | --- |
| `DEVELOPER_ID_P12` | certificate "Developer ID Application" with its key, base64 |
| `APPLE_DISTRIBUTION_P12` | certificate "Apple Distribution" with its key, base64 |
| `MAC_INSTALLER_P12` | certificate "3rd Party Mac Developer Installer" with its key, base64 |
| `APPLE_P12_PASSWORD` | the password of the three files |
| `APPLE_STORE_PROFILE` | Mac App Store provisioning profile for `com.benpeter.trotzdem`, base64 |
| `ASC_KEY_P8`, `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect API key (App Manager): the `.p8` base64, its id, the issuer |

## Before the first submission, by hand in App Store Connect

The API can't do these, or not with this key:

1. The app record: macOS, "Trotzdem", `com.benpeter.trotzdem`.
2. App Privacy: no data collected.
3. EU trader status.
4. Age rating, content rights, price (free) and countries.
5. Screenshots, and the contact for App Review.

Later versions need none of it, unless Apple changes its questions or its agreements.

## Settings of the repository

The automation relies on these, under Settings:

- General → Pull Requests: only "Allow squash merging", with "Pull request title and description" as the default message.
- Actions → General → Workflow permissions: "Read repository contents". Each job asks for what it needs beyond that.
- Environments → `release`: deployment only from tags `v*`.
- Rules → Rulesets, for `main`: a pull request before merging, and the checks "text", "test" and "versions". None for tags `v*` that
  would keep GitHub Actions from creating them.
