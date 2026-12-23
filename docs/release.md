# Releasing

A tag publishes the download:

```sh
git tag v1.0.0 && git push origin v1.0.0
```

The App Store edition of the same version goes to App Review when you say so, for example once Apple has
released the one before:

```sh
gh workflow run release.yml --ref v1.0.0
```

`.github/workflows/release.yml` runs the tests, then one of two jobs:

- **Download**: builds the full edition, signs it with the Developer ID, has Apple notarise it, staples the
  ticket and attaches `Trotzdem.zip` to a GitHub release.
- **App Store**: builds the store edition, signs it, has App Store Connect check it, uploads it with the texts
  in `fastlane/metadata` and submits it. Apple releases it on approval.

`v1.0.0-rc1` is a rehearsal of both: the download becomes a draft release, and the store package is checked but not
uploaded. Put what is new into `fastlane/metadata/en-US/release_notes.txt` before tagging a version for the App Store (the first version
has none). A version that App Review rejected needs a new tag.

## Secrets

They are in the environment `release`, which only `v*` tags may use. Pull requests, from forks too, run
`ci.yml`, which uses none.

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
