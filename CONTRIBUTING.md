# Contributing

Bug reports and ideas are welcome as issues.

Trotzdem is under GPL-3.0 and is also published in the Mac App Store, whose terms the GPL alone does not
allow. As the only author, Benjamin Peter can permit that for his own code, not for yours. So a pull request is
merged only if you say in it:

> I wrote this contribution. I license it under GPL-3.0, and I also permit Benjamin Peter to distribute it
> as part of Trotzdem through the Mac App Store.

The same goes for code you bring from elsewhere: its licence has to allow both.

Run `npm test` first; for changes in `mac/`, also `npm run test:app` ([README](README.md#build-it)).

The title is a conventional commit such as `fix: the token is kept`, and a change that users notice says so under
"What's new" in the description. Both are described in [docs/release.md](docs/release.md#a-pull-request).
