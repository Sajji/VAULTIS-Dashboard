# VAULTIS Scorecard Dashboard

A zero-dependency, air-gapped-safe data governance scorecard that runs **inside your Collibra environment** — no external services, no build pipeline, no separate deployment infrastructure.

The name is an acronym for the seven data quality pillars the dashboard measures:

| Pillar | Name | Description |
|--------|------|-------------|
| **V** | Visible | Data assets are advertised and discoverable |
| **A** | Accessible | Assets have owners and clear access paths |
| **U** | Understandable | Assets are documented and comprehensible |
| **L** | Linked | Assets are related to their wider context |
| **T** | Trusted | Assets are approved, certified, and current |
| **I** | Interoperable | Assets follow common standards and formats |
| **S** | Secure | Assets carry classification and handling metadata |

---

## How It Works

VAULTIS is a single-page application served by Collibra's built-in image hosting at:

```
{your-collibra-url}/resources/images/vaultis/index.html
```

It uses the **same browser session** as Collibra (same-origin cookies + CSRF token), so no separate authentication is required. All configuration is persisted back into Collibra as **Custom Statuses** with reserved name prefixes — no database, no server, no file system access needed.

### Scoring Pipeline

1. **Measure configuration** — administrators define measures in the builder UI. Each measure targets a population (asset type + optional domain/community scope) and contains a tree of AND/OR/NOT conditions that can test:
   - **Attribute conditions** — string, numeric, date, boolean, and list attribute types
   - **Relation conditions** — outgoing or incoming relation counts by type
   - **Responsibility conditions** — role assignments (explicit **and** inherited from domain/community hierarchy)
   - **Status conditions** — lifecycle status membership

2. **Scoring run** — the engine pages through assets via the Collibra GraphQL Knowledge Graph API, evaluates every measure's rule tree per asset, and rolls scores up:
   - Asset pass/fail → measure score (% passed or weighted points)
   - Measure scores → pillar score (weighted average within pillar)
   - Pillar scores → composite VAULTIS score (0–100, configurable weights)

3. **Snapshot storage** — each completed run is stored as a snapshot in Collibra, enabling trend charts and delta indicators.

### Persistence Model

Every configuration object is serialised as `VAULTIS::<base64-JSON>` in the **description field** of a Collibra Custom Status. The status names follow a reserved naming scheme:

| Status name pattern | Contents |
|---------------------|----------|
| `VAULTIS_CFG_SETTINGS` | Dashboard settings (page size, sample thresholds, chart type) |
| `VAULTIS_CFG_PILLARS` | Pillar weights |
| `VAULTIS_CFG_MEASURE_<uuid>` | One status per saved measure |
| `VAULTIS_CFG_QA_<uuid>` | One status per Q&A question |
| `VAULTIS_SNAP_<iso-ts>` | Score snapshots (pruned to configurable cap) |

Statuses not matching the `VAULTIS_` prefix are never touched.

---

## Repository Structure

```
images/vaultis/
├── index.html              # Entry point — served by Collibra image hosting
├── css/
│   └── vaultis.css         # All styles (no external fonts or frameworks)
├── js/
│   ├── app.js              # Bootstrap, hash router, session init
│   ├── state.js            # Central app state + pub/sub
│   ├── api/
│   │   ├── client.js       # fetch wrapper, CSRF token, session
│   │   ├── graphql.js      # GraphQL Knowledge Graph query helpers + asset pager
│   │   └── rest.js         # REST 2.0 helpers (paginate, CRUD, responsibilities)
│   ├── engine/
│   │   ├── ruleEval.js     # Pure rule evaluation (AND/OR/NOT trees, all condition kinds)
│   │   └── scorer.js       # Population scorer, single-asset evaluator, scorecard rollup
│   ├── export/
│   │   └── exporters.js    # CSV, XLSX (SheetJS), and chart PNG exports
│   ├── model/
│   │   ├── measure.js      # Measure schema, condition factories, OPERATORS, default library
│   │   ├── operatingModel.js  # Live Collibra operating model cache (types, roles, etc.)
│   │   └── qa.js           # Q&A question model + attribute type provisioning
│   ├── store/
│   │   ├── statusStore.js  # Read/write config from Custom Status descriptions
│   │   └── configIO.js     # JSON backup export / import
│   └── ui/
│       ├── dom.js          # h(), select(), toast(), chart helpers
│       ├── execView.js     # Executive landing (composite score, pillar chart, trend)
│       ├── pillarView.js   # Pillar drill-down with measure list
│       ├── measureDetailView.js  # Measure detail (score, sample failures)
│       ├── measureBuilder.js     # Full measure editor (condition tree builder)
│       ├── assetDiveView.js      # Asset deep-dive (evaluate one asset across all measures)
│       ├── qaView.js             # Q&A steward form (read/write attribute answers)
│       └── adminView.js          # Admin panel (weights, settings, seed, backup, danger zone)
└── vendor/
    ├── chart.umd.min.js    # Chart.js 4.4.9 (vendored — no CDN)
    └── xlsx.full.min.js    # SheetJS 0.20.3 (vendored — no CDN)
```

---

## Views

### Executive (`#/exec`)
Composite VAULTIS score with trend delta, switchable radar/bar/line/polar chart across the seven pillars, per-pillar score tiles, and a **Run scoring** button with live progress. Export scorecard as XLSX or export the chart as PNG.

### Asset Deep Dive (`#/assets`)
Search for any asset by type and name. Evaluates the asset against every applicable measure and shows a per-condition pass/fail table. Also displays Q&A answers for the asset.

### Q&A (`#/qa`)
Structured steward questionnaire. Admins define questions (per pillar, mapped to Collibra attribute types); stewards pick an asset and fill in answers through the dashboard, which writes attribute values back via the REST API.

### Admin (`#/admin`)
- **Pillar weights** — adjust and normalise the percentage contribution of each pillar to the composite score
- **Settings** — GraphQL page size, snapshot retention cap, sample thresholds
- **Seed default measures** — auto-wires 14 starter measures (2 per pillar) against your live operating model
- **Backup & restore** — export the full configuration as a JSON file; import from a previous export
- **Danger zone** — wipe all VAULTIS configuration statuses

---

## Default Measures

Seeding creates two starter measures per pillar, automatically mapped to your operating model at seed time:

| Pillar | Measure | Condition |
|--------|---------|-----------|
| V | Description populated | `Description` attribute not empty |
| V | Meaningful description length | `Description` ≥ 40 characters |
| A | Owner assigned | `Owner` responsibility ≥ 1 (explicit or inherited) |
| A | Steward assigned | `Steward` responsibility ≥ 1 (explicit or inherited) |
| U | Definition provided | `Definition` attribute not empty |
| U | Examples documented | `Example` attribute not empty |
| L | Linked to business context | `is related to` relation ≥ 1 |
| L | Technical lineage present | `is implemented by` relation ≥ 1 |
| T | Approved status | Status is `Accepted` or `Approved` |
| T | Recently reviewed | `Last Review Date` within 365 days |
| I | Format / standard declared | `Data Format` attribute not empty |
| I | Conforms to naming standard | `Code` attribute not empty |
| S | Security classification set | `Security Classification` attribute not empty |
| S | PII flag determined | `Personally Identifiable Information` attribute not empty |

Any condition that does not resolve against your operating model is left unmapped (the measure is flagged *unconfigured* and excluded from scoring until mapped).

---

## Scoring Details

### Condition types

| Kind | What it checks |
|------|---------------|
| Attribute | String (notEmpty, contains, equals, regex, minLength), Numeric (=, ≠, <, >, between), Date (before, after, withinDays, betweenDates), Boolean (isTrue, isFalse), List (oneOf, anyOf, notEmpty) |
| Relation | Outgoing or incoming relation count ≥ N by relation type |
| Responsibility | Named role count ≥ N — walks the **full community ancestry** (asset → domain → community → parent community → …), so inherited ownership is always detected |
| Status | Asset's current status is a member of a specified set |

### Scoring modes
- **Pass / fail** — an asset passes if its rule tree evaluates to true; score = % of assets passing
- **Points** — each condition carries a point value; score = earned / max × 100 (partial credit per condition)

### Large populations
When a population exceeds the configured `sampleThreshold` (default 250,000 assets), the engine automatically falls back to a random sample of `sampleSize` (default 50,000) assets and flags the result as *estimated*.

---

## Technical Notes

- **No build step** — vanilla ES modules; open `index.html` directly or serve via Collibra.
- **Air-gapped safe** — all libraries are vendored; no CDN calls at runtime.
- **Same-origin only** — relies on Collibra session cookies; must be opened from the same domain as Collibra (unauthenticated access redirects to `/signin`).
- **Operating model cache** — the live model (asset types, attribute types, relation types, statuses, domains, communities, roles) is fetched once per browser session and cached in `sessionStorage` for 30 minutes.
- **No polling** — the executive view displays the most recent snapshot from storage on load; a fresh scoring run must be explicitly triggered.

---

## Installation (Collibra Console)

> See `publishing.txt` for the original deployment notes.

1. In the **Collibra Console**, go to **Backup & Restore** and create a backup of **Customizations only**. This generates a `.zip` file — download it.
2. Using a tool such as **7-Zip** (or any archiver that can add files to a zip without extracting it first), add the entire `images/vaultis/` folder into the zip at the path `images/vaultis/`.
3. In the Collibra Console, upload the modified zip and run a **Restore** from it.
4. Once Collibra restarts, navigate to:
   ```
   https://{your-collibra-url}/images/vaultis/index.html
   ```
5. Log into Collibra first (if not already), then open the URL above. The dashboard will boot, load the operating model, and prompt you to configure measures.

### First-run setup
1. Go to **Admin → Seed default measures** to load the starter set.
2. Review each measure in the builder; any conditions that could not be auto-matched will be highlighted as unmapped.
3. Set **Pillar weights** so they sum to 100% (or use **Normalize to 100**).
4. Return to the **Executive** view and click **Run scoring**.

### Backup
Use **Admin → Export config JSON** to download a portable backup of all measures, questions, and settings. This file can be imported into any Collibra instance running VAULTIS via **Admin → Import config JSON**.

---

## Dependencies

| Library | Version | Purpose | Source |
|---------|---------|---------|--------|
| Chart.js | 4.4.9 | Pillar radar / bar / line / polar charts | Vendored (`vendor/chart.umd.min.js`) |
| SheetJS (xlsx) | 0.20.3 | XLSX scorecard export | Vendored (`vendor/xlsx.full.min.js`) |

No npm packages, no Node.js runtime, no build tools required to run the dashboard.

---

## License

Distributed under the terms specified in the repository `LICENSE` file (if present). Contact the maintainer before redistributing or modifying for commercial purposes.
