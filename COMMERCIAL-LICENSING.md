# Commercial licensing

Myosotis is **dual-licensed**. There are two separate grants, and you pick one:

```
               ┌── GNU AGPL v3.0 only + attribution term   (free to everyone)
Myosotis ──────┤
               └── separate commercial terms               (by agreement, this page)
```

The free side is the unmodified AGPL (`LICENSE`) plus one additional term:
keep the "Powered by Myosotis" attribution in the settings and in the footer of
public and share pages (`ATTRIBUTION.md`). The name and logo are covered by
neither grant (`TRADEMARKS.md`).

If the free side's conditions do not work for you, contact dragon-fish
(<xiaoyujundesu@outlook.com>). This page is a description and a contact
address; the commercial licence itself is a separate agreement signed at the
time.

## Does any of this apply to you?

Myosotis is network software, so what decides your obligations is not
distribution but **whether your instance is a Public Service**:

> **A Public Service** is a running instance made available to members of the
> general public (including through open or request-based sign-up), or to
> customers, clients or other third parties as part of a product or service —
> whether or not anyone pays for it.
>
> An instance used only by you, the members of your household, people you
> personally invite, or the members, employees and contractors of your own
> organisation acting in that capacity, is not a Public Service.

Readers of the sites and APIs your instance publishes do not make it a Public
Service: what counts is who is given the application itself.

| What you are doing | What applies |
| --- | --- |
| Running an instance **used only by you** | **Nothing.** Modify anything; section 2 of the AGPL attaches no conditions |
| Running an instance for your household, people you invite, your team or your company | Changes to the code: offer them to **those users** — nobody else |
| **Publishing** public pages or share links from any of these | Keep the "Powered by Myosotis" line in their footer |
| **Distributing** a modified Myosotis | Its Corresponding Source, under the AGPL |
| Running a **Public Service**, paid or free | Offer its users the source of the **whole** instance under the AGPL — or take the commercial licence |

Section 13 of the AGPL is why the second row reaches so few people: the source
offer runs to the people interacting with your instance, not to the public. A
repository link handed to your own team discharges it.

**The AGPL asks for source, not for money.** Charging users of a Public Service
is permitted, as long as everything it runs is offered to them under the AGPL.

## Which one do you need?

The free side is enough to:

- deploy Myosotis for yourself, your team or your company, on your own
  Cloudflare account
- publish websites from its content, through the CMS API with no attribution at
  all, or as public pages with the footer line kept
- read, study, fork and learn from the code
- run a Public Service whose complete source you offer to its users under the
  AGPL

You need the commercial licence to:

- run a Public Service without offering its source — a hosted offering built
  on a closed fork, for example
- combine the code into a work under a licence incompatible with the AGPL
- remove the "Powered by Myosotis" attribution from the settings, or from the
  footer of public and share pages (white-label)

A website that only reads content through the CMS API is a separate program
talking to Myosotis over the network, not a work based on it; the AGPL does not
reach its code. Where the line falls in an unusual case is a question worth
asking a lawyer rather than a README.

## Why dual licensing is possible here

The copyright holder may license their own work under as many terms as they
like. That stays true for outside contributions only because contributors grant
the rights needed to sublicense their work under alternative terms; they keep
their own copyright. See `CONTRIBUTING.md`.

## What this does not cover

The dual licence applies to **this repository's own code and documentation**.
Third-party components keep their own terms (`NOTICE.md`), and the name and logo
have their own page (`TRADEMARKS.md`). A commercial licence to this code is not
a licence to anything in `NOTICE.md`, nor to Cloudflare's services, nor to the
content you store in your instance.
