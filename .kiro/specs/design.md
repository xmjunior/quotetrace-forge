# QuoteTrace Forge — Technical Design

## Architecture
Single-page application, zero build step, zero npm dependencies.

```
quotetrace-forge/
├── index.html          # SPA shell, loads modules
├── server.js           # Zero-dep Node.js static file server
├── package.json        # Scripts only, no deps
├── src/
│   ├── css/main.css    # Full design system (CSS custom properties)
│   └── js/
│       ├── decimal.js  # Integer cent arithmetic
│       ├── catalog.js  # Product catalog + validation
│       ├── parser.js   # NL request parser (deterministic, local)
│       ├── engine.js   # Financial rules engine + approval gate
│       ├── store.js    # Reactive state store (localStorage)
│       ├── pdf.js      # HTML document builder + print
│       └── app.js      # UI rendering + event handling
└── tests/
    └── run-tests.js    # Self-contained test runner (no test harness)
```

## Key Design Decisions

### No bundler / no npm install
Avoids network dependency, build complexity, and sandbox approval friction.
ES modules load natively in modern browsers and Node.js v20+.

### Integer cent arithmetic
`toCents(x) = Math.round(x * 100)` eliminates floating-point accumulation errors.
All intermediate values stay in cents; only formatted for display at render time.

### Deterministic parser (no AI)
Two-strategy local parser: exact name match first, then keyword matching.
Quantity extracted from surrounding text using regex + number-word dictionary.
Confidence score communicates uncertainty to the reviewer.

### Reactive store
`store.dispatch(updater)` updates state, persists to localStorage, notifies all subscribers.
Single `renderApp()` subscriber re-renders the entire view — simple, predictable, no virtual DOM.

### Approval gate
`canApprove = errorCount === 0 && lines.length > 0` computed at quote creation time.
`approveQuote()` re-checks and throws — prevents race conditions from stale UI state.

## Data Flow
1. User pastes text → `parseRequest()` → array of `{productId, quantity, confidence}`
2. `calculateQuote(lines, catalog)` → `QuoteResult` with traces, issues, canApprove
3. User edits qty → `updateLineQty()` → `calculateQuote()` again (recalc)
4. User approves → `approveQuote(quote, name)` → updated quote with APPROVED state
5. Preview view → `buildQuoteHTML(quote)` → Blob URL → iframe src
6. Print → `window.print()` on the popup window
