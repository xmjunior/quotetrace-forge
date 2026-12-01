---
inclusion: always
---

# QuoteTrace Forge — Coding & Execution Standards

## Command execution rules (reduce approval prompts)
- Always run tests via `node tests/run-tests.js` from `quotetrace-forge/` — never create ad-hoc debug scripts.
- Always start the server via `node server.js` from `quotetrace-forge/`.
- Never invent one-off shell commands for debugging. Use the existing test runner instead.
- Group file writes into logical batches. Never write one file then immediately run a command.
- Prefer `package.json` scripts (`npm test`, `npm start`) over raw `node` invocations where possible.
- Never use `node --test` (hangs in sandboxed Windows environment). Use `node tests/run-tests.js`.

## Code standards
- All arithmetic must use `src/js/decimal.js` helpers (integer cent arithmetic). Never use raw `+` on currency values.
- Every price must reference its catalog source in the `trace` array.
- Approval gate: `approveQuote()` must throw if `canApprove === false`. This is a hard requirement.
- ES modules throughout (`type: "module"` in package.json). No CommonJS.
- No external npm packages. Node.js built-ins and vanilla browser APIs only.
- All HTML escaping via `escHtml()` before inserting user data into the DOM.

## Security
- No `eval()`, `innerHTML` with unsanitised data, or dynamic `import()` from user input.
- Server (`server.js`) must validate path is within project root before serving files.
- No credentials, API keys or secrets anywhere in the codebase.

## Quality gates (must pass before done)
- `node tests/run-tests.js` exits 0 with 0 failures.
- Application loads in browser without console errors.
- Full workflow (parse → review → approve → preview/print) works end-to-end.
