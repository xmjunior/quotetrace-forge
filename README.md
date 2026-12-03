# QuoteTrace Forge
**One missing quantity. A $2,306.88 difference.**

In a synthetic industrial procurement scenario, the request for “some steel-toe safety boots” is not ready for approval. If a system silently assumed one pair instead of the confirmed 25, the quotation would be $2,978.56 instead of $5,285.44 — a $2,306.88 difference (43.65% of the correct total), holding all other lines fixed. QuoteTrace Forge blocks that ambiguity, preserves the clarification and requires a source review. This is a counterfactual simulation, not a measured loss or customer saving.

## Inspiration
Industrial sales estimators and procurement teams often receive requests that mix product names, vague quantities, commercial terms and non-billable context. A polished quotation can conceal missing information or an incorrect amount. QuoteTrace Forge makes that uncertainty visible before approval.

## What it does
QuoteTrace Forge transforms a free-text request into a traceable quotation. It combines a deterministic parser, catalog provenance, decimal financial calculations, source reconciliation, explicit human approval and portable evidence. A reviewer can preserve the original request, document a customer clarification and inspect the link between each source segment and the quotation. Unresolved quantities, currencies and source coverage block approval rather than disappear into a guessed total.

A mapped CSV import helps maintain the catalog: preview, cancel or confirm changes. Imported prices are explicitly unverified. Their claimed source and date do not turn into verified facts; totals and approval remain withheld when they are used. The app preserves approved history across catalog changes.

## Why Frankenstein
Instead of asking an AI model to invent a final quote, the project joins technologies with different responsibilities: language-oriented input, deterministic extraction, exact accounting, review controls, an import workflow and independent SHA-256 evidence verification. The result is a commercial workflow designed to make both a correct calculation and a justified decision visible.

## How Kiro was used
Kiro IDE provided the original specification-driven foundation: `.kiro/specs/requirements.md` (FR-01–FR-07) and `.kiro/specs/design.md` defined parsing, catalog, accounting and review. The initial quantity inference was later hardened into a mandatory clarification before approval. `.kiro/steering/coding-standards.md` specified integer-cent arithmetic, escaping, the engine-level approval gate and reproducible browser/test checks. Kiro also implemented the CSV importer; its original evidence recorded 116 passing tests (78 original plus 38 CSV tests). Subsequent integration preserved the distinction between importing and independently verifying a price. Later AI-assisted integration and independent testing tightened approval and provenance requirements; the original specs are historical rather than a claim that every later change was authored by Kiro. The CSV Quick Spec was not recovered in the final archive, so we do not claim to provide it. A separate Kiro Crew app demonstrates read-only MCP tools for procurement dossier auditing. Kiro Crew and the web application are separate projects; no automatic interoperability is claimed. Contributor roles and ownership must be stated accurately before submission.

## Demonstration and evidence
The synthetic guided request includes an unresolved quantity. Recording a clarification for 25 pairs and reconciling the request produces the demonstrated quote: USD 4,916.00 subtotal + USD 369.44 tax = USD 5,285.44. After manual review, approved evidence can be exported and checked by a separate verifier against an independently retained digest. The recorded acceptance checks rejected three manipulated copies and preserved approved history after a catalog update.

V7.5.2 includes the final targeted browser fix. Local verification and the external browser validation reports support the described behavior; these are development tests, not official competition results. The demo catalog and all customer data are synthetic. The app does not independently authenticate suppliers or customer consent, issue a digital signature, or guarantee that all possible requests can be parsed. A hash stored beside mutable data is not by itself an independent trust anchor.

## Run and test
Requirements: Node.js 20 or later. No npm package installation is required.

```sh
cd quotetrace-forge
node server.js
```
Open `http://localhost:3000/` and choose Guided Demo. Resolve the ambiguous quantity, document the clarification reference, review the source and approve. Use synthetic data only.

From the repository root:
```sh
node quotetrace-forge/tests/run-tests.js
node proof/test-integrated-csv.mjs
node proof/test-v751-final-ux.mjs
node proof/verify-evidence.mjs proof/fixtures/synthetic-approved-evidence.json proof/fixtures/TRUSTED_EXPECTED_SHA256.txt
```
The bundled digest is a synthetic fixture; retain a trusted digest independently for a real verification workflow.

The original root `.kiro` specifications describe the initial design; runtime behavior takes precedence for subsequent hardening. See the MIT license. No private logs or historical source archives are required to run the app.
