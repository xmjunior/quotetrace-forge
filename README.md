# QuoteTrace Forge

**Kiroween 2026 — Frankenstein Category**

**[▶ Open the live demo](https://quotetrace-forge-kiroween.onrender.com/)** · No account or API key required · Click **Guided Demo (Error → Fix)** to see the approval blocker, human correction, evidence trail and audited quotation.

> Transform messy customer requests into reliable, traceable, human-approved business quotations.

---

## What It Does

QuoteTrace Forge solves a real problem for sales and procurement teams: turning a customer's
free-text enquiry email into a verified, auditable quotation — without inventing prices,
without IEEE 754 rounding errors, without turning product codes or vague phrases into fake quantities,
and without letting anyone approve a quote that still has open errors.

**The unique combination ("Frankenstein"):**

| Component | Approach |
|---|---|
| Request interpretation | Deterministic local span-based parser (no AI API, code/spec isolation, ambiguity detection) |
| Price sourcing | Verified catalog with named source documents and verification dates |
| Arithmetic | Exact base-10 BigInt cent arithmetic — commercial round half-up (`1.005 → 1.01`), zero IEEE 754 drift |
| Evidence trail | 4-step trace per line (lookup → subtotal → tax → total) + deterministic audit seal |
| Approval gate | Hard, anti-spoofing gate: blocks approval on missing prices, duplicates, invalid/ambiguous qty, or currency mismatches |
| Document generation | Printable HTML quotation (iframe Print-to-PDF + standalone HTML download) with full audit trail |

---

## Quick Start

**Requirements:** Node.js v20 or later (tested on v24). Zero npm dependencies — no `npm install` needed.

```bash
# 1. Enter the application directory
cd quotetrace-forge

# 2. Start the server (listens on both 127.0.0.1 and ::1 for reliable localhost access)
node server.js

# 3. Open in Chrome / any modern browser
# http://localhost:3000
```

No build step, no external packages, no paid APIs.

---

## Run Tests

```bash
cd quotetrace-forge
node tests/run-tests.js
```

Expected output: **78 passed, 0 failed** (57 original Kiro tests + 21 adversarial regression tests).

The test suite covers:
- Exact decimal arithmetic & commercial round half-up (`1.005 → 1.01`, `1.00 × 0.145 → 0.15`, `-1.005 → -1.01`)
- Catalog validation (required fields, finite prices/tax rates, 3-letter ISO currencies)
- Deterministic NL parser (exact quantity extraction, `P100`/spec code immunity, ambiguous phrase blocking, currency detection)
- Financial engine & hard approval gate (deduplicated issues, anti-spoofing re-validation, immutability, mixed/requested currency blocks, audit hash)
- Printable HTML output (XSS escaping, approval banners, mixed-currency safety) & static server path-traversal defense

---

## 2-Minute Demo Walkthrough (Error → Block → Fix → Verified Quote)

1. **Open** `http://localhost:3000`
2. **Click "⚡ Guided Demo (Error → Fix)"** — loads a realistic Bright Horizon Construction LLC enquiry with `"some steel-toe safety boots"` and `"10 pairs of P100 filter cartridges"`
3. **Inspect automatic guardrails** — `P100` is extracted accurately as **10 pairs** (never `100`), while `"some boots"` is caught as **AMBIGUOUS** (never silently turned into `3`) and triggers **`🚫 1 error — approval blocked`**
4. **Click "→ Inspect Approval Gate (Blocked)"** — see the red **Approval Blocked** hard gate preventing premature sign-off
5. **Return & correct** — change Steel-Toe Safety Boots quantity to **25**; the error clears instantly and totals recalculate to exact **`$5,285.44`**
6. **Click "🔍"** on any line — inspect the 4-step evidence trail with supplier price list references and verification dates
7. **Go to Review**, enter your name, and click **"✅ Approve Quotation"** — creates an immutable, audit-sealed quotation (`QTF-AUDIT-...`)
8. **Preview opens automatically** — click **"🖨️ Print / Save PDF"** or **"⬇ Download HTML"**

*(Prefer the straight-through clean scenario? Click **"✨ Load Clean Demo"** or use the one-click **Test Guardrails** chips for `"some boots"`, `P100`, `EUR mismatch`, and `Duplicate SKU`.)*

---

## Application Structure

```
QuoteTrace-Forge-2026/
├── .kiro/                   # Original Kiro specs & steering files (preserved verbatim)
│   ├── specs/
│   │   ├── requirements.md
│   │   └── design.md
│   └── steering/
│       └── coding-standards.md
├── quotetrace-forge/
│   ├── index.html           # SPA shell — no bundler
│   ├── server.js            # Zero-dependency dual-stack loopback Node.js HTTP server
│   ├── package.json         # Scripts only, zero dependencies
│   ├── src/
│   │   ├── css/main.css     # Complete responsive design system
│   │   └── js/
│   │       ├── decimal.js   # Exact base-10 BigInt cent arithmetic (round half-up)
│   │       ├── catalog.js   # Verified product catalog + validation
│   │       ├── parser.js    # Deterministic span-based NL parser + ambiguity/currency rules
│   │       ├── engine.js    # Financial rules engine + anti-spoofing approval gate + audit hash
│   │       ├── store.js     # Reactive localStorage state store + audit history
│   │       ├── pdf.js       # Printable HTML document builder + iframe Print / HTML export
│   │       └── app.js       # UI views, inline editing, immutability, & event handling
│   └── tests/
│       └── run-tests.js     # 78-test suite (57 original + 21 adversarial, zero deps)
├── DEMO_SCRIPT.md           # 2-minute video walkthrough script
├── LICENSE                  # MIT License
└── README.md
```

---

## Kiro's Contribution

This application was designed and built in Kiro IDE using:
- Spec-driven development (`.kiro/specs/requirements.md` and `.kiro/specs/design.md`)
- Steering rules (`.kiro/steering/coding-standards.md`) governing zero-dependency architecture, cent arithmetic, approval gating, and security
- Autopilot mode across all 7 source modules and the original 57-test suite
- Independent QA hardening & adversarial regression testing layered cleanly on top of Kiro's architecture

All `.kiro/` files are preserved untouched at the repository root as development evidence.

---

## License

MIT — see [LICENSE](LICENSE)
