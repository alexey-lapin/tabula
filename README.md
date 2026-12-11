# Tabula

A calm, beautiful start page for your browser. Quick access to categorized shortcuts for the places you visit most.

## Project Structure

```text
/
├── src/
│   ├── components/     # UI components
│   ├── data/
│   │   └── links.yaml  # Configure your links and categories here
│   ├── layouts/
│   │   └── Layout.astro
│   └── pages/
│       └── index.astro
└── package.json
```

## Commands

All commands are run from the root of the project:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm test`                | Runs the unit tests                              |

## Customization

Edit `src/data/links.yaml` to add your own categories and links. Each category supports:

- `name` - Category title
- `cols` - Relative width weight, used only when JavaScript is off (see Layout)
- `accent` - Accent color (hex code)
- `description` - Short description
- `links` - Array of links with label, url, and description

### Layout

Cards are packed automatically, so you don't size them by hand:

- Each card is as wide as its content needs (longest label plus chips), rounded up
  to whole columns of at least 240px. Labels and chip groups never wrap mid-text.
- Each card is as tall as its own content; a tall card no longer stretches the
  rest of its row.
- Later cards move up into gaps left by short ones, so on wide screens a card can
  appear before one listed earlier in `links.yaml`. Keyboard tab order still
  follows the file.
- As the window narrows the column count drops, and a card that needs more than
  half the row takes all of it. Phones get a single column.

Packing is done by a small inline script that measures the cards. Without
JavaScript the page falls back to a plain wrapping flow in file order, where
`cols` sets how much each card stretches to fill its line. Cards with no content
(old `{ cols: N }` spacers) are hidden.

### Search

Start typing anywhere on the page to search; `/` also jumps to the field. Every
word must appear in the link's label, its description, or the name of a card it
sits in, so `repo lib` narrows to the links in the "repo lib" card. Links that
don't match are hidden, along with cards left empty, and the matches are
highlighted.

- If the last word names one of a row's chips, that chip is picked: `proc uat`
  targets the UAT chip of the processor row. A bare `uat` is plain text.
- The best match starts selected. Up/Down move through the results, and Enter
  opens the selected link or picked chip. On a row of chips with none picked,
  Enter moves focus to its chips so you can choose one.
- Esc clears the search; Esc again leaves the field.

The field floats on the title's line, centered on the page, so it takes no
space. Where it would cover the title (narrow windows, long titles) it folds
into a search button above the title and opens when you type, press `/`, or
tap the button. Without JavaScript neither is shown.

### Variants

A link can fan out into several destinations — the same service across `dev`,
`uat`, and `prd`, say. The label then becomes plain text and each variant
renders as a colored monospace chip, which keeps a whole matrix of environments
in one compact card.

Define variants once under `variantDefs`, then select them by name with
`variants`:

```yaml
variantDefs:
  dev: { color: "#60c4a2", vars: { env: dev,  branch: develop } }
  prd: { color: "#ff6b6b", vars: { env: prod, branch: main } }

categories:
  - name: "Swagger UI"
    accent: "#5da8ff"
    variants: [dev, prd]      # every link in this card shows both chips
    links:
      - label: "Orders API"
        url: "https://orders.{{env}}.example.com/swagger-ui"
      - label: "Billing API"
        url: "https://billing.{{env}}.example.com/swagger-ui"
        variants: [dev]       # this link shows only dev
```

`variantDefs` always defines; `variants` always selects:

| Where           | Key           | Meaning                                          |
| :-------------- | :------------ | :----------------------------------------------- |
| root            | `variantDefs` | Declare variants available everywhere             |
| card            | `variantDefs` | Redefine them locally, merged over the inherited  |
| card            | `variants`    | Which chips its links show; nested cards inherit  |
| link            | `variants`    | Which chips this link shows; replaces the card's  |

- Card definitions merge field by field, so you can override just a color or a
  single var and keep the rest.
- Each variant's `vars` are merged over the card's `vars` before `{{token}}`
  substitution, and a variant may carry its own `url` to opt out of the
  template entirely. Selecting an undefined name fails the build.
- Chips without an explicit `color` fall back to the card's `accent`.
- `variants: []` opts a single link out of a variant card — it renders as an
  ordinary clickable row using its own `url`.

Built with [Astro](https://astro.build).
