# Contributing

Bug reports, questions and pull requests are all welcome. Myosotis was built for
one novel's setting wiki, so plenty of reasonable features are simply missing;
proposing one is a fine first issue.

## Licence of contributions

Myosotis is under the MIT License with an attribution condition
([LICENSE](LICENSE)), and dragon-fish may release someone from that condition for
a fee ([COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md)). For that to cover the
whole project, contributions come in under the plain
[MIT License](https://opensource.org/license/mit), without the condition.

By ticking the box in the pull request template you confirm that:

1. **You license your contribution under the MIT License**, so it can be released
   under this project's licence and under paid agreements.
2. **It is yours to give**, including your employer's or client's authorisation
   where that applies.

You keep your copyright, and your name stays in the commit history and in
`AUTHORS.md`. A pull request without the box ticked is not merged.

## Before you open the pull request

```sh
bun run typecheck
```

There is no test suite yet: describe in the pull request how you tried the change.
Schema changes go through Drizzle: edit `src/server/db/schema.ts`, run
`bun run db:generate`, and commit the generated migration with the code. Never
edit a migration that has already been released.

## Practical notes

- **Comments in English.** A comment exists so a mistake is not repeated: write
  the external constraint, the pothole somebody fell into and what it cost, the
  outright prohibition. Not history, not before/after comparisons. When you
  change the logic, rewrite the comment instead of appending to it.
- **Conventional Commits**, in English.
- **Code ported from elsewhere keeps its notice**: name its origin and copyright
  in the file and add it to `NOTICE.md`.
- **Never log or echo a credential.** API tokens are stored hashed and shown
  once; keep it that way.
- The interface is Chinese for now; i18n contributions are welcome.
