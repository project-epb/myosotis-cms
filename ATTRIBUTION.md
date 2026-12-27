# Attribution

An additional term under section 7(b) of the GNU Affero General Public License,
version 3 (`LICENSE`), applied to Myosotis by its copyright holder.

## The attribution

Myosotis carries its author attribution in two places.

**In the application**, on the About tab of the settings (`/settings/about`,
source `src/client/ui/settings/PoweredBy.tsx`), linked from a "Powered by
Myosotis" line at the foot of the settings sidebar:

> Powered by Myosotis · © dragon-fish 及 Myosotis 贡献者

**On the pages it serves to visitors**, public pages and share links alike, in
the footer (source `siteFoot` in `src/server/site.ts`):

> Powered by Myosotis

The footer Myosotis ships with, which sets the name as its logo, is a default
and an example. The look is yours to choose; the line itself has to stay.

Both link to <https://github.com/project-epb/myosotis-cms>. Both are part of the
Appropriate Legal Notices the Program displays: the first to the people who use
the application, the second to the people who read what it publishes.

## The term

Any version of the Program that you convey, or that people other than you
interact with over a network, must preserve both attributions:

- **legible**: the first where users would look for the program's legal
  notices, such as a settings page or an About page; the second on every public
  page and share page the Program renders, at a size and contrast an ordinary
  reader can read. Hiding it with a style sheet or a script, with nothing
  in its place, counts as removing it;
- **with the link** to the upstream repository, as an ordinary link that
  visitors can follow;
- **saying so**: "Powered by" followed by the name. In the footer the name may be
  - plain text: "Myosotis", "myocms" or "myo";
  - any logo from the [brand assets](docs/brand/README.md) that spells the name;
  - any other of those logos, with the name in text beside it;
- **with the copyright line** on the About tab. It may be translated, and further
  names may be added after it.

You may restyle them to match your design, move them to another reasonable
place on the same page, and add your own notices beside them. You may also
hide the default footer and write your own, as long as yours carries the line and
the link. The rest of the About tab is a description
and may be changed.

## What it does not require

- No logo: if the flower does not suit your site, one line of plain text with the
  link is enough.
- Nothing on a website you build yourself from the CMS API, and nothing in API
  responses, feeds, or content and components embedded in other sites. The term
  covers only the pages Myosotis itself renders.
- Nothing for an instance whose pages nobody but you can open: section 2 of the
  AGPL leaves that unconditional.
- It does not replace your own source offer. If you modify the Program, section
  13 asks you to offer **your** version's source; the attribution link keeps
  pointing upstream.

## Removing it

Holders of a commercial licence may remove either attribution or both — see
`COMMERCIAL-LICENSING.md`. Nobody else may.
