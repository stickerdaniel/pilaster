# Changelog fragments

A `feat`, `fix` or breaking (`type!:`) pull request that changes the package adds one file here with the name `<PR number>.<type>.md`. `<type>` is `feat`, `fix` or `breaking`. The file has one sentence for a user, of at most 90 characters, and no link to the pull request. The pull request for a release folds all of them into [CHANGELOG.md](../CHANGELOG.md):

```sh
uvx --from towncrier==26.9.0 towncrier build --version <x.y.z> --yes
```
