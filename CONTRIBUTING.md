# Contributing

Bug reports, questions and pull requests are all welcome. SILI cms was built for
one novel's setting wiki, so plenty of reasonable features are simply missing;
proposing one is a fine first issue.

## The inbound licence grant

This project is dual-licensed: the GNU AGPL version 3 only (`AGPL-3.0-only`) with
an attribution term for everyone, and separate commercial terms from the
copyright holder (`COMMERCIAL-LICENSING.md`). What you contribute is released to
everyone under the AGPL like the rest of the repository.

The commercial grant is only possible if the copyright holder may license
**every** part of the project under both sets of terms — including your
contribution. The grant is made by ticking the licence box in the pull request
template. Ticking it, you agree that:

1. **You grant dragon-fish a licence broad enough to relicense your work**: a
   perpetual, worldwide, non-exclusive, royalty-free, irrevocable licence to
   use, reproduce, modify, prepare derivative works of, publicly display,
   publicly perform, make available, distribute and **sublicense** your
   contribution — on its own and as part of the project as a whole — **under
   any licence terms, including proprietary ones**.
2. **You grant a patent licence on the same footing**, under any patent claims
   you own or control that your contribution necessarily infringes.
3. **You keep your copyright.** This is a licence, not an assignment.
4. **Your attribution stays** in the commit history and in `AUTHORS.md`.
5. **The contribution is yours to give**, including your employer's or client's
   authorisation where that applies, and it carries no licence that conflicts
   with the above.

**A pull request without the box ticked is not merged, and no grant is made.**
Saying so out loud is a reasonable position; the likely outcome is that the
change gets reimplemented instead.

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
