# QuoteTrace Forge — Demo Script
## Kiroween 2026 · 2-Minute Presentation (Frankenstein Category)

---

### OPENING (15 seconds)

> "Every sales team knows this nightmare: a customer sends a messy email asking for
> equipment, someone copies numbers into a spreadsheet, guesses what 'some boots' means,
> misreads a product code like P100 as a quantity, makes a rounding mistake, and sends an
> unverified quote with zero audit trail. QuoteTrace Forge stops that cold."

---

### STEP 1: MESSY REQUEST → REAL ERROR CAUGHT (25 seconds)

Open `http://localhost:3000` and click **"⚡ Guided Demo (Error → Fix)"**.

> "Here is a realistic email from Bright Horizon Construction LLC. Notice two classic traps:
> '10 pairs of P100 filter cartridges' — where a naive parser reads P100 as 100 units —
> and 'some steel-toe safety boots' — an ambiguous quantity."

Point to the parsed table:
- **P100 Filter Cartridge**: accurately parsed as **10 pairs** (not 100!)
- **Nitrile Gloves**: **10 boxes**, **Vests**: **25**, **Earmuffs**: **15**
- **Steel-Toe Safety Boots**: highlighted in amber with **`ambiguous "some"`** and a red banner: **`🚫 1 error — approval blocked`**

> "QuoteTrace Forge never invents prices and never silently turns 'some boots' into 3 units.
> It flags the ambiguity and locks the approval gate."

---

### STEP 2: HARD APPROVAL GATE (15 seconds)

Click **"→ Inspect Approval Gate (Blocked)"** to open the **Review** tab.

> "Even if someone jumps straight to Review, the hard approval gate blocks sign-off.
> In code, `approveQuote()` independently re-verifies every line, currency, and error —
> missing prices, duplicates, EUR-vs-USD mismatches, or ambiguous quantities all throw."

---

### STEP 3: HUMAN CORRECTION & EVIDENCE TRAIL (30 seconds)

Click **"← Return & Fix Errors"**. Change **Steel-Toe Safety Boots** quantity to **`25`**.

> "Once the sales rep confirms 25 pairs with the customer and enters 25, the blocker clears
> instantly and the quote recalculates to **$5,285.44** — using exact base-10 integer cent
> arithmetic with commercial round-half-up (`1.005 → 1.01`), zero floating-point drift."

Click **🔍** on the **Industrial Safety Helmet** row.

> "Every single line carries a 4-step evidence trail: exact supplier catalog reference,
> verification date, subtotal formula, tax calculation, and line total."

---

### STEP 4: IMMUTABLE APPROVAL & PRINT-READY QUOTATION (25 seconds)

Click **"→ Go to Review & Approval"**, enter **"Sarah Johnson"**, and click **"✅ Approve Quotation"**.

> "Approval creates an immutable record with a deterministic audit seal (`QTF-AUDIT-...`)
> and opens the print-ready quotation document with the complete calculation evidence trail
> embedded. One click prints to PDF or downloads a standalone HTML archive."

Click **"🖨️ Print / Save PDF"** (or show the Preview document & **"⬇ Download HTML"**).

---

### CLOSING (10 seconds)

> "QuoteTrace Forge: deterministic NL parsing, exact base-10 cent arithmetic, verified
> catalog provenance, and a hard human approval gate — built spec-first in Kiro IDE with
> `.kiro/` specs and steering files preserved, backed by 78 automated tests with zero failures."

---

## Alignment with Kiroween Judging Criteria

| Criterion | Demonstrated Evidence |
|---|---|
| Real-world impact | Prevents real B2B quoting errors (ambiguous quantities, code/qty confusion, currency mismatches, unapproved drafts) |
| Substantial Kiro use | Spec-driven architecture (`.kiro/specs/`), steering standards (`.kiro/steering/`), 7 vanilla ES modules, 78 passing tests |
| Product design & usability | 4-step flow, instant error highlighting, 1-click guardrail demos, inline add/edit, immutable audit history |
| Innovation & differentiation | Zero-dependency Frankenstein fusion: deterministic span parser + BigInt decimal engine + anti-spoofing gate + audit seal |
| Presentation quality | Complete problem → block → fix → verified PDF story in under 2 minutes |
