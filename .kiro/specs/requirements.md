# QuoteTrace Forge — Requirements Specification

## Problem Statement
Sales teams waste time and introduce errors when creating quotations manually from customer emails.
Prices get invented, calculations go unchecked, and there is no audit trail when disputes arise.

## Solution
A web application that transforms a free-text customer request into a verified, traceable,
human-approved business quotation — with every price sourced, every calculation shown, and
approval gated on zero errors.

## Functional Requirements

### FR-01 Request Parsing
- Accept free-text customer requests.
- Extract product names, quantities, and requirements using a local deterministic parser.
- Confidence-score each extraction (high / medium / low).
- Infer quantity = 1 when no number is present and flag it as inferred.

### FR-02 Product Catalog
- Maintain an editable catalog of products with unit price, tax rate, currency, and data source.
- Every price entry must record its source document and verification date.
- Support inline price editing; recalculate quote immediately on change.
- Validate all catalog entries; surface errors clearly.

### FR-03 Financial Calculations
- Use integer cent arithmetic (×100) to avoid IEEE 754 rounding errors.
- For each line: subtotal = unitPrice × quantity; tax = subtotal × taxRate; total = subtotal + tax.
- Accumulate totals with the same cent arithmetic.
- Expose a 4-step evidence trace per line (Price Lookup → Subtotal → Tax → Line Total).

### FR-04 Issue Detection
- ERROR (blocks approval): missing price, duplicate product, invalid quantity (≤ 0).
- WARNING (shown, non-blocking): quantity > 10,000.
- Display all issues prominently; count errors in the approval gate check.

### FR-05 Human Approval
- Approval requires: zero errors AND approver name.
- `approveQuote()` must throw if either condition is not met.
- Support rejection with a mandatory reason.
- Approved quotes are immutable (cannot be re-edited without creating a new quote).

### FR-06 Document Generation
- Generate a printable HTML quotation with: header, line items table, totals, evidence trail, approval status.
- Render in an iframe preview; open print dialog via `window.print()`.
- No third-party PDF library required.

### FR-07 Demo Experience
- One-click "Load Demo" pre-fills a realistic construction company request.
- Full workflow navigable in under 2 minutes.

## Non-Functional Requirements
- No external API calls, no paid services, no npm packages beyond Node.js built-ins.
- Runs as a static site served by a zero-dependency Node.js HTTP server.
- Responsive layout (works at ≥ 768 px).
- All test suite (node tests/run-tests.js) passes with exit code 0.
