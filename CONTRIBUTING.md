# Contributing

Bug reports, questions and pull requests are all welcome. Myosotis was built for
one novel's setting wiki, so plenty of reasonable features are simply missing;
proposing one is a fine first issue.

## Licence of contributions

Contributions are under the [MIT License](LICENSE), like the rest of the project.
By opening a pull request you confirm that yours is yours to give, including your
employer's or client's authorisation where that applies. You keep your copyright;
add your name to `AUTHORS.md` if you like.

## Before you open the pull request

```sh
bun run typecheck
```

Run the tests that cover your change (`bun test tests/<file>`), and describe in the
pull request how you tried it.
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
