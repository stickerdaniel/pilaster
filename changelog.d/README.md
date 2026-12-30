# Changelog fragments

A `feat`, `fix` or breaking (`type!:`) pull request that changes the package adds one file here with the name `<PR number>.<type>.md`. `<type>` is `feat`, `fix` or `breaking`. The file has one sentence for a user, of at most 90 characters, and no link to the pull request.

One pull request with the next version in [release/package.json](../release/package.json) and all fragments in [CHANGELOG.md](../CHANGELOG.md) stays open ([release-pr.yml](../.github/workflows/release-pr.yml)). To publish the package, press "Approve workflows to run" there, wait for `Check`, and merge it ([release.yml](../.github/workflows/release.yml)).
