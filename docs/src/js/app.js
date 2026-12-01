/**
 * QuoteTrace Forge — Main Application
 * Vanilla JS SPA with no build step or bundler required.
 */

import { store } from './store.js';
import { parseRequest } from './parser.js';
import {
  calculateQuote,
  approveQuote,
  rejectQuote,
  APPROVAL_STATES,
} from './engine.js';
import { formatCurrency } from './decimal.js';
import { validateProduct } from './catalog.js';
import { printQuote, buildQuoteHTML, downloadQuoteHTML } from './pdf.js';

// ─── Demo Scenarios ───────────────────────────────────────────────────────────

const DEMO_CUSTOMER = 'Bright Horizon Construction LLC';

const DEMO_GUIDED_REQUEST = `Hi,

We're setting up a new construction site for 25 workers.

We need 25 industrial safety helmets, 25 high-visibility vests (Class 3),
some steel-toe safety boots, 10 boxes of nitrile gloves,
15 ear protection earmuffs, 5 full-face respirator masks with 10 pairs of
P100 filter cartridges, 2 first aid kits (50 person), and 25 safety data
sheet binders.

Please quote in USD. Delivery to Houston, TX.

Thank you,
Bright Horizon Construction LLC`;

const DEMO_CLEAN_REQUEST = `Hi,

We're setting up a new construction site for 25 workers.

We need 25 industrial safety helmets, 25 high-visibility vests (Class 3),
25 pairs of steel-toe safety boots, 10 boxes of nitrile gloves,
15 ear protection earmuffs, 5 full-face respirator masks with 10 pairs of
P100 filter cartridges, 2 first aid kits (50 person), and 25 safety data
sheet binders.

Please quote in USD. Delivery to Houston, TX.

Thank you,
Bright Horizon Construction LLC`;

const GUARDRAIL_SCENARIOS = {
  ambiguous: {
    customer: 'Apex Site Services',
    text: 'Please send us some boots and 10 boxes of nitrile gloves. Quote in USD.',
    note: 'Loaded ambiguous phrase ("some boots") — blocked from silently defaulting to 3.',
  },
  p100: {
    customer: 'Metro Industrial Safety',
    text: 'We need 10 boxes of nitrile gloves, 25 vests, 15 earmuffs and 10 pairs of P100 filters. Quote in USD.',
    note: 'Loaded P100 code test — product code P100 is never turned into quantity 100.',
  },
  currency: {
    customer: 'Nordic Build GmbH',
    text: 'We need 10 safety helmets and 15 earmuffs. Please quote in EUR.',
    note: 'Loaded EUR request against USD catalog — currency mismatch blocks approval.',
  },
  duplicate: {
    customer: 'Harbor Works LLC',
    text: 'Site A needs 10 safety helmets, and Site B needs 5 safety helmets. Quote in USD.',
    note: 'Loaded duplicate line request — duplicate SKU blocks approval until resolved.',
  },
};

let resetConfirmTimer = null;
let resetArmed = false;

// ─── Toast Feedback ───────────────────────────────────────────────────────────

function showToast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.innerHTML = '';
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 200ms ease';
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

// ─── View Rendering ───────────────────────────────────────────────────────────

let lastRenderedView = null;

function renderApp() {
  const state = store.state;
  const viewChanged = lastRenderedView !== null && lastRenderedView !== state.activeView;
  lastRenderedView = state.activeView;
  renderNav(state);
  const main = document.getElementById('main-content');
  if (!main) return;

  switch (state.activeView) {
    case 'request': main.innerHTML = viewRequest(state); break;
    case 'catalog': main.innerHTML = viewCatalog(state); break;
    case 'review':  main.innerHTML = viewReview(state);  break;
    case 'preview': main.innerHTML = viewPreview(state); break;
    default:        main.innerHTML = viewRequest(state); break;
  }

  attachEventListeners(state);
  if (viewChanged) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function renderNav(state) {
  const steps = ['request', 'catalog', 'review', 'preview'];
  const labels = ['Request', 'Catalog', 'Review', 'Approve & Preview'];
  const doneMap = {
    request: state.currentQuote !== null,
    catalog: true,
    review:  state.currentQuote?.approvalState === APPROVAL_STATES.APPROVED,
    preview: state.currentQuote?.approvalState === APPROVAL_STATES.APPROVED,
  };
  const nav = document.getElementById('nav-steps');
  if (!nav) return;

  nav.innerHTML = steps.map((s, i) => {
    const cls = [
      'nav-step',
      s === state.activeView ? 'active' : '',
      doneMap[s] && s !== state.activeView ? 'done' : '',
    ].filter(Boolean).join(' ');
    const icon = doneMap[s] && s !== state.activeView ? '✓' : i + 1;
    return `<button class="${cls}" data-view="${s}" role="tab" aria-selected="${s === state.activeView}">
      <span class="nav-step-num">${icon}</span>${labels[i]}
    </button>`;
  }).join('');
}

// ─── View: Request ────────────────────────────────────────────────────────────

function viewRequest(state) {
  const q = state.currentQuote;
  const isApproved = q?.approvalState === APPROVAL_STATES.APPROVED;
  const linesHTML = q ? renderLineItemsEditable(q, isApproved) : '';

  return `
  <div class="demo-banner">
    <div class="demo-banner-icon">🏗️</div>
    <div>
      <h2>QuoteTrace Forge</h2>
      <p>Deterministic NL parsing + exact base-10 cent arithmetic + verified catalog provenance + hard human approval gate. Zero AI price invention.</p>
      <div class="demo-steps">
        <span class="demo-pill ${!q ? 'active' : ''}">1 · Parse Request</span>
        <span class="demo-pill ${q && !q.canApprove ? 'active' : ''}">2 · Catch &amp; Fix Errors</span>
        <span class="demo-pill ${q?.canApprove && !isApproved ? 'active' : ''}">3 · Review &amp; Approve</span>
        <span class="demo-pill ${isApproved ? 'active' : ''}">4 · Verified PDF</span>
      </div>
    </div>
    <div class="demo-actions">
      <button class="btn btn-accent btn-sm" id="btn-demo-guided">⚡ Guided Demo (Error → Fix)</button>
      <button class="btn btn-secondary btn-sm" id="btn-demo">✨ Load Clean Demo</button>
    </div>
  </div>

  <div class="two-col">
    <div>
      <div class="card mb-2">
        <div class="card-header">
          <div>
            <div class="card-title">Customer Request</div>
            <div class="card-subtitle">Paste the customer's enquiry text — the deterministic parser extracts products, quantities, and flags ambiguity</div>
          </div>
        </div>
        <div class="field">
          <label for="customer-name">Customer Name</label>
          <input type="text" id="customer-name" placeholder="e.g. Bright Horizon Construction LLC" value="${escHtml(state.customerName ?? '')}">
        </div>
        <div class="field">
          <label for="request-text">Request Text</label>
          <textarea id="request-text" rows="9" placeholder="Paste customer request here…">${escHtml(state.requestText ?? '')}</textarea>
        </div>
        <div class="flex gap-1" style="flex-wrap:wrap;">
          <button class="btn btn-primary" id="btn-parse">🔍 Parse &amp; Calculate</button>
          <button class="btn btn-secondary" id="btn-clear-request">Clear</button>
        </div>
        <div class="scenario-bar">
          <span class="scenario-label">Test Guardrails:</span>
          <button class="scenario-chip" data-scenario="ambiguous">⚠ "some boots"</button>
          <button class="scenario-chip" data-scenario="p100">🛡 P100 code check</button>
          <button class="scenario-chip" data-scenario="currency">💱 EUR mismatch</button>
          <button class="scenario-chip" data-scenario="duplicate">📋 Duplicate SKU</button>
        </div>
      </div>

      ${q ? `
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Parsed Line Items</div>
            <div class="card-subtitle">${isApproved ? 'Approved quotation is locked and immutable.' : 'Edit or confirm quantities, resolve issues, and inspect each 4-step calculation trace.'}</div>
          </div>
          <span class="badge badge-info">${q.lines.length} item${q.lines.length !== 1 ? 's' : ''}</span>
        </div>
        ${isApproved ? renderImmutableBar(q) : ''}
        ${renderIssues(q, !isApproved)}
        <div class="table-wrap">
          <table class="data-table" id="lines-table">
            <thead><tr>
              <th>Product</th><th>Qty</th>
              <th class="num">Unit Price</th><th class="num">Subtotal</th>
              <th class="num">Tax</th><th class="num">Total</th>
              <th>Status</th><th></th>
            </tr></thead>
            <tbody>${linesHTML}</tbody>
          </table>
        </div>
        ${!isApproved && state.showAddLine ? renderInlineAddLine(state.catalog) : ''}
        <div class="flex gap-1 mt-2" style="flex-wrap:wrap;">
          <button class="btn ${q.canApprove ? 'btn-primary' : 'btn-secondary'}" id="btn-go-review">
            ${q.canApprove ? '→ Go to Review & Approval' : '→ Inspect Approval Gate (Blocked)'}
          </button>
          ${!isApproved ? `<button class="btn btn-secondary" id="btn-add-line">${state.showAddLine ? '✕ Cancel Add' : '+ Add Product'}</button>` : ''}
        </div>
      </div>` : ''}
    </div>

    <div>
      ${q ? renderSummaryCard(q) : `
      <div class="card mb-2">
        <div class="empty-state">
          <div class="empty-state-icon">📋</div>
          <h3>No quote yet</h3>
          <p>Run the guided demo to see QuoteTrace Forge catch an ambiguous request, block approval, allow human correction, and seal a verified quotation.</p>
          <div class="flex gap-1 mt-2" style="justify-content:center;flex-wrap:wrap;">
            <button class="btn btn-primary" id="btn-demo-guided2">⚡ Guided Demo (Error → Fix)</button>
            <button class="btn btn-secondary" id="btn-demo2">✨ Clean Demo</button>
          </div>
        </div>
      </div>`}
      ${renderHistoryCard(state.quotes)}
    </div>
  </div>`;
}

function renderImmutableBar(q) {
  return `
  <div class="immutable-bar">
    <div>
      <strong>🔒 Immutable Approved Record</strong> — Approved by ${escHtml(q.approvedBy)} on ${formatDate(q.approvedAt)}
      ${q.auditHash ? `<div class="mt-1"><span class="audit-code">${escHtml(q.auditHash)}</span></div>` : ''}
    </div>
    <div class="flex gap-1">
      <button class="btn btn-primary btn-sm" id="btn-view-approved-doc">📄 View Document</button>
      <button class="btn btn-secondary btn-sm" id="btn-clone-revision">📋 Clone as New Revision</button>
    </div>
  </div>`;
}

function renderInlineAddLine(catalog) {
  return `
  <div class="inline-add-box" id="inline-add-box">
    <div>
      <label for="add-line-product" class="text-xs font-bold text-muted" style="display:block;margin-bottom:4px;">Product</label>
      <select id="add-line-product">
        ${catalog.map((p) => `<option value="${escHtml(p.id)}">${escHtml(p.id)} — ${escHtml(p.name)} (${formatCurrency(p.unitPrice, p.currency)})</option>`).join('')}
        <option value="UNKNOWN-SKU">UNKNOWN-SKU — Uncataloged Item (test missing-price block)</option>
      </select>
    </div>
    <div>
      <label for="add-line-qty" class="text-xs font-bold text-muted" style="display:block;margin-bottom:4px;">Quantity</label>
      <input type="number" id="add-line-qty" value="1" min="1" max="99999">
    </div>
    <button class="btn btn-primary" id="btn-confirm-add-line">Add Line</button>
  </div>`;
}

function renderSummaryCard(q) {
  const isMixed = q.currency === 'MIXED' || q.grandTotal == null;
  return `
  <div class="card mb-2">
    <div class="card-title mb-2">Quote Summary</div>
    ${isMixed ? `
      <div class="issues-box error mb-2" style="padding:12px;">
        <div class="issues-box-title" style="color:var(--danger);margin-bottom:4px;">💱 Totals Withheld</div>
        <div class="text-xs">Resolve currency mismatches or invalid lines before totals can be summed.</div>
      </div>` : `
      <div class="totals-box">
        <div class="totals-row"><span>Subtotal (${escHtml(q.currency)})</span><span>${formatCurrency(q.subtotal, q.currency)}</span></div>
        <div class="totals-row"><span>Tax (${escHtml(q.currency)})</span><span>${formatCurrency(q.taxTotal, q.currency)}</span></div>
        <div class="totals-row grand"><span>Grand Total</span><span>${formatCurrency(q.grandTotal, q.currency)}</span></div>
      </div>`}
    <div class="mt-2 text-xs text-muted">
      <strong>Quote ID:</strong> ${escHtml(q.quoteId)}<br>
      ${q.requestedCurrency ? `<strong>Requested Currency:</strong> ${escHtml(q.requestedCurrency)}<br>` : ''}
      <strong>Engine:</strong> Base-10 exact cents (round half-up)<br>
      <strong>Status:</strong> <span class="badge ${badgeClass(q.approvalState)}">${q.approvalState}</span><br>
      ${q.auditHash ? `<strong>Audit Seal:</strong> <span class="audit-code">${escHtml(q.auditHash)}</span>` : ''}
    </div>
    <div class="mt-2">
      <button class="btn ${q.canApprove ? 'btn-primary' : 'btn-secondary'} w-full" style="justify-content:center;" data-view="review" id="btn-summary-review">
        ${q.approvalState === APPROVAL_STATES.APPROVED
          ? '📄 View Approved Quote →'
          : q.canApprove
          ? '→ Go to Review & Approval'
          : '🚫 Inspect Approval Gate (Blocked)'}
      </button>
    </div>
  </div>`;
}

function renderHistoryCard(quotes) {
  if (!quotes || quotes.length === 0) return '';
  return `
  <div class="card">
    <div class="card-title mb-1">Audit History</div>
    <div class="text-xs text-muted mb-2">Saved quotations in this session (${quotes.length})</div>
    <div class="history-list">
      ${quotes.slice(0, 6).map((hq) => `
        <div class="history-item">
          <div>
            <div style="font-weight:700;">${escHtml(hq.quoteId)}</div>
            <div class="text-xs text-muted">${escHtml(hq.customer || 'Unnamed customer')} · ${hq.grandTotal != null ? formatCurrency(hq.grandTotal, hq.currency) : 'Unresolved'}</div>
          </div>
          <div class="flex items-center gap-1">
            <span class="badge ${badgeClass(hq.approvalState)}">${hq.approvalState}</span>
            <button class="btn btn-ghost btn-sm load-history-btn" data-quote-id="${escHtml(hq.quoteId)}">Open</button>
          </div>
        </div>`).join('')}
    </div>
  </div>`;
}

function renderLineItemsEditable(quote, isApproved) {
  const issueMap = new Map();
  for (const issue of quote.issues ?? []) {
    if (issue.lineIndex >= 0) {
      if (!issueMap.has(issue.lineIndex)) issueMap.set(issue.lineIndex, []);
      issueMap.get(issue.lineIndex).push(issue);
    }
  }

  return quote.lines.map((line, i) => {
    const lineIssues = issueMap.get(i) ?? [];
    const hasHardError = !!line.error || lineIssues.some((x) => x.type !== 'AMBIGUOUS_QUANTITY' && x.severity === 'ERROR');
    const isAmbiguous = Boolean(line.quantityAmbiguous || line.quantityInferred);
    const rowClass = hasHardError ? 'has-error' : isAmbiguous ? 'has-ambiguous' : '';

    return `
    <tr data-line="${i}" class="${rowClass}">
      <td>
        <div style="font-weight:600;font-size:.88rem;">${escHtml(line.productName ?? line.productId)}</div>
        <div class="text-xs text-muted">${escHtml(line.productId)}${line.unit ? ' · ' + escHtml(line.unit) : ''}${line.currency ? ' · ' + escHtml(line.currency) : ''}</div>
      </td>
      <td style="width:110px;">
        <input type="number" class="qty-input" data-line="${i}"
          value="${Number.isFinite(line.quantity) ? line.quantity : ''}" min="1" max="99999"
          ${isApproved ? 'disabled' : ''}
          style="width:82px;padding:5px 8px;text-align:right;">
        ${isAmbiguous && !isApproved ? `<div><button class="confirm-qty-btn" data-line="${i}" title="Confirm this exact quantity">✓ Confirm ${line.quantity}</button></div>` : ''}
      </td>
      <td class="num">${line.unitPrice != null ? formatCurrency(line.unitPrice, line.currency ?? 'USD') : '<span style="color:var(--danger);font-weight:700;">MISSING</span>'}</td>
      <td class="num">${line.subtotal != null ? formatCurrency(line.subtotal, line.currency ?? 'USD') : '—'}</td>
      <td class="num">${line.taxRate != null ? (line.taxRate * 100).toFixed(1) + '%' : '—'}</td>
      <td class="num" style="font-weight:700;">
        ${line.total != null ? formatCurrency(line.total, line.currency ?? 'USD') : '<span style="color:var(--danger)">ERROR</span>'}
      </td>
      <td>
        <span class="conf-${line.confidence ?? 'high'} text-xs font-bold">${escHtml(line.confidence ?? 'high')}</span>
        ${line.quantityAmbiguous
          ? `<div class="text-xs" style="color:var(--warning);font-weight:600;">ambiguous "${escHtml(line.ambiguousPhrase ?? '')}"</div>`
          : line.quantityInferred
          ? `<div class="text-xs" style="color:var(--warning);font-weight:600;">qty inferred</div>`
          : ''}
        ${lineIssues.some((x) => x.type === 'DUPLICATE') ? `<div class="text-xs" style="color:var(--danger);font-weight:700;">duplicate</div>` : ''}
        ${lineIssues.some((x) => x.type === 'CURRENCY_MISMATCH') ? `<div class="text-xs" style="color:var(--danger);font-weight:700;">currency mismatch</div>` : ''}
      </td>
      <td>
        <div style="display:flex;gap:4px;align-items:center;">
          ${(line.trace?.length ?? 0) > 0
            ? `<button class="btn btn-ghost btn-sm btn-icon trace-btn" data-line="${i}" title="Show 4-step evidence trail">🔍</button>`
            : ''}
          ${!isApproved
            ? `<button class="btn btn-ghost btn-sm btn-icon delete-line-btn" data-line="${i}" title="Remove line">✕</button>`
            : ''}
        </div>
        ${(line.trace?.length ?? 0) > 0 ? `
        <div class="trace-panel hidden" id="trace-${i}">
          ${line.trace.map((t) => `
            <div class="trace-step">
              <span class="trace-step-label">${escHtml(t.step)}</span>
              <span class="trace-step-formula">${escHtml(t.formula)}</span>
              <span class="trace-step-value">${typeof t.value === 'number' ? formatCurrency(t.value, line.currency ?? 'USD') : escHtml(String(t.value))}</span>
              <span class="trace-source">📌 ${escHtml(t.source)}${t.verifiedDate ? ` · verified ${escHtml(t.verifiedDate)}` : ''}</span>
            </div>`).join('')}
        </div>` : ''}
      </td>
    </tr>`;
  }).join('');
}

// ─── View: Catalog ────────────────────────────────────────────────────────────

function viewCatalog(state) {
  const items = state.catalog;
  const currencyOptions = ['USD', 'EUR', 'GBP', 'CAD'];

  return `
  <div class="card-header" style="margin-bottom:20px;">
    <div>
      <h2 style="font-size:1.3rem;color:var(--neutral-800);">Verified Product Catalog</h2>
      <div class="text-sm text-muted mt-1">All unit prices carry named supplier sources and verification dates. Inline edits recalculate unapproved quotes immediately.</div>
    </div>
    <button class="btn btn-secondary" id="btn-reset-catalog">↺ Reset Catalog Defaults</button>
  </div>
  <div class="catalog-grid" id="catalog-grid">
    ${items.map((p, i) => renderCatalogCard(p, i, currencyOptions)).join('')}
  </div>`;
}

function renderCatalogCard(p, i, currencyOptions) {
  const errors = validateProduct(p);
  const hasErr = errors.length > 0;
  const priceValue = typeof p.unitPrice === 'number' && Number.isFinite(p.unitPrice) ? p.unitPrice : '';
  const taxValue = typeof p.taxRate === 'number' && Number.isFinite(p.taxRate) ? (p.taxRate * 100).toFixed(1) : '';

  return `
  <div class="catalog-item ${hasErr ? 'error-border' : ''}" data-catalog-idx="${i}">
    <div class="catalog-item-header">
      <span class="catalog-item-id">${escHtml(p.id)}</span>
      <span class="chip">${escHtml(p.category)}</span>
    </div>
    <div class="catalog-item-name">${escHtml(p.name)}</div>
    <div style="display:flex;gap:10px;align-items:flex-end;margin-bottom:10px;flex-wrap:wrap;">
      <div>
        <div class="text-xs text-muted">Unit Price (${escHtml(p.currency || '—')})</div>
        <input type="number" class="catalog-price-input ${hasErr && priceValue === '' ? 'error' : ''}" data-idx="${i}"
          value="${priceValue}" min="0" step="0.01" placeholder="Missing"
          style="width:104px;padding:5px 8px;font-weight:700;font-size:.95rem;color:var(--brand-600);">
      </div>
      <div>
        <div class="text-xs text-muted">Tax Rate</div>
        <div style="display:flex;align-items:center;gap:4px;">
          <input type="number" class="catalog-tax-input" data-idx="${i}"
            value="${taxValue}" min="0" max="100" step="0.1"
            style="width:68px;padding:5px 8px;">
          <span class="text-sm text-muted">%</span>
        </div>
      </div>
      <div>
        <div class="text-xs text-muted">Currency</div>
        <select class="catalog-currency-input" data-idx="${i}" style="width:78px;padding:5px 6px;">
          ${currencyOptions.map((c) => `<option value="${c}" ${p.currency === c ? 'selected' : ''}>${c}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="catalog-item-meta">Per ${escHtml(p.unit)} · ${escHtml(p.currency)}</div>
    <div class="catalog-source">
      📌 ${escHtml(p.source)} <span class="text-xs text-muted">· ${escHtml(p.lastVerified)}</span>
    </div>
    ${hasErr ? `<div class="issues-box error mt-1" style="padding:8px 10px;margin-bottom:0;"><ul style="margin:0;">${errors.map((e) => `<li>${escHtml(e)}</li>`).join('')}</ul></div>` : ''}
  </div>`;
}

// ─── View: Review ─────────────────────────────────────────────────────────────

function viewReview(state) {
  const q = state.currentQuote;
  if (!q) {
    return `<div class="card"><div class="empty-state"><div class="empty-state-icon">📋</div><h3>No quote to review</h3><p>Go back to the Request tab and parse a customer request first.</p><button class="btn btn-primary mt-2" data-view="request" id="btn-back-request">← Back to Request</button></div></div>`;
  }

  const isMixed = q.currency === 'MIXED' || q.grandTotal == null;

  return `
  <div class="two-col">
    <div>
      <div class="card mb-2">
        <div class="card-header">
          <div>
            <div class="card-title">Quote Review</div>
            <div class="card-subtitle">${escHtml(q.quoteId)} · Created ${formatDate(q.createdAt)}</div>
          </div>
          <span class="badge ${badgeClass(q.approvalState)}">${q.approvalState}</span>
        </div>
        ${q.requestText ? `<div style="margin-bottom:16px;padding:12px 16px;background:var(--neutral-50);border-radius:var(--radius-sm);border-left:3px solid var(--brand-600);font-style:italic;font-size:.88rem;color:var(--neutral-600);white-space:pre-line;">"${escHtml(q.requestText)}"</div>` : ''}
        ${q.customer ? `<div class="mb-2 text-sm"><strong>Customer:</strong> ${escHtml(q.customer)}</div>` : ''}
        ${renderIssues(q, false)}
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr>
              <th>Product</th><th>Qty</th>
              <th class="num">Unit Price</th><th class="num">Subtotal</th>
              <th class="num">Tax</th><th class="num">Total</th>
              <th>Trail</th>
            </tr></thead>
            <tbody>
              ${q.lines.map((line, i) => `
              <tr class="${line.error ? 'has-error' : (line.quantityAmbiguous || line.quantityInferred) ? 'has-ambiguous' : ''}">
                <td>
                  <div style="font-weight:600;font-size:.88rem;">${escHtml(line.productName ?? line.productId)}</div>
                  <div class="text-xs text-muted">${escHtml(line.productId)}${line.currency ? ' · ' + escHtml(line.currency) : ''}</div>
                </td>
                <td>
                  ${Number.isFinite(line.quantity) ? `${line.quantity} ${escHtml(line.unit ?? '')}` : '<span style="color:var(--danger);font-weight:700;">INVALID</span>'}
                  ${line.quantityAmbiguous ? `<div class="text-xs" style="color:var(--warning);font-weight:600;">ambiguous</div>` : line.quantityInferred ? `<div class="text-xs" style="color:var(--warning);font-weight:600;">inferred</div>` : ''}
                </td>
                <td class="num">${line.unitPrice != null ? formatCurrency(line.unitPrice, line.currency ?? 'USD') : '<span style="color:var(--danger)">MISSING</span>'}</td>
                <td class="num">${line.subtotal != null ? formatCurrency(line.subtotal, line.currency ?? 'USD') : '—'}</td>
                <td class="num">${line.taxRate != null ? (line.taxRate * 100).toFixed(1) + '%' : '—'}</td>
                <td class="num" style="font-weight:700;">${line.total != null ? formatCurrency(line.total, line.currency ?? 'USD') : '<span style="color:var(--danger)">ERROR</span>'}</td>
                <td>
                  ${(line.trace?.length ?? 0) > 0 ? `
                  <button class="btn btn-ghost btn-sm trace-btn" data-line="${i}">🔍 View</button>
                  <div class="trace-panel hidden" id="trace-${i}">
                    ${line.trace.map((t) => `
                      <div class="trace-step">
                        <span class="trace-step-label">${escHtml(t.step)}</span>
                        <span class="trace-step-formula">${escHtml(t.formula)}</span>
                        <span class="trace-step-value">${typeof t.value === 'number' ? formatCurrency(t.value, line.currency ?? 'USD') : escHtml(String(t.value))}</span>
                        <span class="trace-source">📌 ${escHtml(t.source)}${t.verifiedDate ? ` · verified ${escHtml(t.verifiedDate)}` : ''}</span>
                      </div>`).join('')}
                  </div>` : '<span class="text-xs text-muted">—</span>'}
                </td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div>
      ${isMixed ? `
      <div class="issues-box error mb-2">
        <div class="issues-box-title" style="color:var(--danger);">💱 Totals Withheld</div>
        <div class="text-xs">Fix mismatched currencies or invalid line items to compute verified totals.</div>
      </div>` : `
      <div class="totals-box mb-2">
        <div class="card-title mb-2">Totals (${escHtml(q.currency)})</div>
        <div class="totals-row"><span>Subtotal</span><span>${formatCurrency(q.subtotal, q.currency)}</span></div>
        <div class="totals-row"><span>Tax</span><span>${formatCurrency(q.taxTotal, q.currency)}</span></div>
        <div class="totals-row grand"><span>Grand Total</span><span>${formatCurrency(q.grandTotal, q.currency)}</span></div>
      </div>`}

      ${renderApprovalPanel(q)}
    </div>
  </div>`;
}

function renderApprovalPanel(q) {
  if (q.approvalState === APPROVAL_STATES.APPROVED) {
    return `
    <div class="approval-panel approved">
      <div class="approval-icon">✅</div>
      <div class="approval-title">Quote Approved &amp; Sealed</div>
      <div class="approval-desc">
        Approved by <strong>${escHtml(q.approvedBy)}</strong><br>${formatDate(q.approvedAt)}
        ${q.auditHash ? `<div class="mt-1"><span class="audit-code">${escHtml(q.auditHash)}</span></div>` : ''}
      </div>
      <div class="flex gap-1" style="justify-content:center;flex-wrap:wrap;">
        <button class="btn btn-primary btn-lg" id="btn-go-preview">📄 View &amp; Print Document →</button>
        <button class="btn btn-secondary" id="btn-clone-revision">📋 Clone as Revision</button>
      </div>
    </div>`;
  }
  if (q.approvalState === APPROVAL_STATES.REJECTED) {
    return `
    <div class="approval-panel rejected">
      <div class="approval-icon">❌</div>
      <div class="approval-title">Quote Rejected</div>
      <div class="approval-desc">${escHtml(q.rejectionReason)}</div>
      <button class="btn btn-secondary" id="btn-revise">← Revise Quote</button>
    </div>`;
  }
  if (!q.canApprove) {
    return `
    <div class="approval-panel blocked">
      <div class="approval-icon">🚫</div>
      <div class="approval-title">Approval Blocked</div>
      <div class="approval-desc">Hard gate active: resolve all ${q.errorCount} blocking error${q.errorCount !== 1 ? 's' : ''} before this quotation can be approved.</div>
      <div class="flex gap-1" style="justify-content:center;flex-wrap:wrap;">
        <button class="btn btn-primary" data-view="request" id="btn-fix-errors">← Return &amp; Fix Errors</button>
        <button class="btn btn-secondary" data-view="catalog">Check Catalog</button>
      </div>
    </div>`;
  }
  return `
  <div class="approval-panel can-approve card">
    <div class="approval-icon">👤</div>
    <div class="approval-title">Ready for Approval</div>
    <div class="approval-desc">Zero errors detected. Every price is catalog-sourced and calculated in exact base-10 cents.</div>
    <div class="field" style="text-align:left;">
      <label for="approver-name">Approver Full Name</label>
      <input type="text" id="approver-name" placeholder="e.g. Sarah Johnson" style="width:100%;">
    </div>
    <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
      <button class="btn btn-success btn-lg" id="btn-approve">✅ Approve Quotation</button>
      <button class="btn btn-danger" id="btn-reject">Reject</button>
    </div>
    <div id="reject-form" class="hidden" style="text-align:left;margin-top:16px;">
      <div class="field">
        <label for="reject-reason">Rejection Reason</label>
        <textarea id="reject-reason" rows="3" placeholder="Explain why this quote is being rejected…"></textarea>
      </div>
      <button class="btn btn-danger" id="btn-confirm-reject">Confirm Rejection</button>
    </div>
  </div>`;
}

// ─── View: Preview ────────────────────────────────────────────────────────────

function viewPreview(state) {
  const q = state.currentQuote;
  if (!q) {
    return `<div class="card"><div class="empty-state"><div class="empty-state-icon">📄</div><h3>No quotation to preview</h3><p>Parse and approve a customer request first.</p><button class="btn btn-primary mt-2" data-view="request">← Back to Request</button></div></div>`;
  }

  return `
  <div class="card-header" style="margin-bottom:20px;flex-wrap:wrap;gap:12px;">
    <div>
      <h2 style="font-size:1.3rem;">Quotation Document</h2>
      <div class="text-sm text-muted mt-1">
        ${escHtml(q.quoteId)} · <span class="badge ${badgeClass(q.approvalState)}">${q.approvalState}</span>
        ${q.auditHash ? `· <span class="audit-code">${escHtml(q.auditHash)}</span>` : ''}
      </div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="btn btn-secondary" data-view="review">← Back to Review</button>
      <button class="btn btn-secondary" id="btn-download-html">⬇ Download HTML</button>
      <button class="btn btn-primary" id="btn-print">🖨️ Print / Save PDF</button>
      <button class="btn btn-secondary" id="btn-new-quote">+ New Quote</button>
    </div>
  </div>
  <div class="card" style="padding:0;overflow:hidden;">
    <iframe id="preview-frame" style="width:100%;height:820px;border:none;"
      title="Quotation Preview"></iframe>
  </div>`;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function renderIssues(q, allowQuickFixes = false) {
  if (q.issues.length === 0) {
    return `<div class="issues-box success mb-2">
      <div class="issues-box-title" style="color:var(--success);margin-bottom:0;">✅ No issues detected — quote is valid and ready for approval</div>
    </div>`;
  }
  const errors = q.issues.filter((i) => i.severity === 'ERROR');
  const warnings = q.issues.filter((i) => i.severity === 'WARNING');
  const hasDuplicates = errors.some((e) => e.type === 'DUPLICATE');
  let html = '';

  if (errors.length) {
    html += `<div class="issues-box error mb-2">
      <div class="issues-box-title" style="color:var(--danger);justify-content:space-between;flex-wrap:wrap;">
        <span>🚫 ${errors.length} error${errors.length !== 1 ? 's' : ''} — approval blocked</span>
        ${allowQuickFixes && hasDuplicates ? `<button class="btn btn-secondary btn-sm" id="btn-merge-duplicates">Merge Duplicate Lines</button>` : ''}
      </div>
      <ul>${errors.map((e) => `<li>${escHtml(e.message)}</li>`).join('')}</ul>
    </div>`;
  }
  if (warnings.length) {
    html += `<div class="issues-box warning mb-2">
      <div class="issues-box-title" style="color:var(--warning);">⚠️ ${warnings.length} warning${warnings.length !== 1 ? 's' : ''}</div>
      <ul>${warnings.map((w) => `<li>${escHtml(w.message)}</li>`).join('')}</ul>
    </div>`;
  }
  return html;
}

function badgeClass(state) {
  if (state === APPROVAL_STATES.APPROVED) return 'badge-approved';
  if (state === APPROVAL_STATES.REJECTED) return 'badge-rejected';
  return 'badge-pending';
}

function escHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-US', {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch (_) {
    return iso;
  }
}

// ─── Event Listeners ──────────────────────────────────────────────────────────

function attachEventListeners(state) {
  const on = (id, evt, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(evt, fn);
  };

  // Nav tabs & data-view buttons
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.dispatch({ activeView: btn.dataset.view, showAddLine: false });
    });
  });

  // Top-bar Reset (2-click safe confirm, no blocking browser dialog)
  const resetBtn = document.getElementById('btn-nav-reset');
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = 'true';
    resetBtn.addEventListener('click', () => {
      if (!resetArmed) {
        resetArmed = true;
        resetBtn.textContent = 'Confirm Reset?';
        resetBtn.classList.add('btn-danger');
        resetBtn.classList.remove('btn-secondary');
        resetConfirmTimer = setTimeout(() => {
          resetArmed = false;
          resetBtn.textContent = '↺ Reset';
          resetBtn.classList.remove('btn-danger');
          resetBtn.classList.add('btn-secondary');
        }, 3500);
        return;
      }
      clearTimeout(resetConfirmTimer);
      resetArmed = false;
      resetBtn.textContent = '↺ Reset';
      resetBtn.classList.remove('btn-danger');
      resetBtn.classList.add('btn-secondary');
      store.reset();
      showToast('All data reset to verified defaults.', 'info');
    });
  }

  // Request view actions
  on('btn-demo-guided', 'click', loadGuidedDemo);
  on('btn-demo-guided2', 'click', loadGuidedDemo);
  on('btn-demo', 'click', loadCleanDemo);
  on('btn-demo2', 'click', loadCleanDemo);
  on('btn-parse', 'click', parseAndCalculate);
  on('btn-clear-request', 'click', () => {
    store.dispatch({ requestText: '', customerName: '', currentQuote: null, showAddLine: false });
    showToast('Cleared current request.', 'info');
  });
  on('btn-go-review', 'click', () => store.dispatch({ activeView: 'review', showAddLine: false }));
  on('btn-add-line', 'click', () => store.dispatch((s) => ({ ...s, showAddLine: !s.showAddLine })));
  on('btn-confirm-add-line', 'click', confirmInlineAddLine);
  on('btn-merge-duplicates', 'click', mergeDuplicateLines);
  on('btn-view-approved-doc', 'click', () => store.dispatch({ activeView: 'preview' }));
  on('btn-clone-revision', 'click', cloneQuoteAsRevision);

  // Guardrail quick-test chips
  document.querySelectorAll('[data-scenario]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const scenario = GUARDRAIL_SCENARIOS[chip.dataset.scenario];
      if (!scenario) return;
      store.dispatch({
        requestText: scenario.text,
        customerName: scenario.customer,
        showAddLine: false,
      });
      parseAndCalculate();
      showToast(scenario.note, 'info');
    });
  });

  // Quantity inputs (editing confirms the quantity!)
  document.querySelectorAll('.qty-input').forEach((input) => {
    input.addEventListener('change', (e) => {
      const idx = parseInt(e.target.dataset.line, 10);
      const raw = e.target.value.trim();
      const qty = raw === '' ? NaN : Number(raw);
      updateLineQty(idx, qty);
    });
  });

  // One-click confirm quantity buttons for ambiguous/inferred items
  document.querySelectorAll('.confirm-qty-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.line, 10);
      confirmLineQty(idx);
    });
  });

  // Trace toggles
  document.querySelectorAll('.trace-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = btn.dataset.line;
      const panel = document.getElementById(`trace-${idx}`);
      if (panel) panel.classList.toggle('hidden');
    });
  });

  // Delete line
  document.querySelectorAll('.delete-line-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.line, 10);
      deleteLine(idx);
    });
  });

  // History loader
  document.querySelectorAll('.load-history-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.quoteId;
      const found = (store.state.quotes ?? []).find((q) => q.quoteId === id);
      if (found) {
        store.dispatch({
          currentQuote: JSON.parse(JSON.stringify(found)),
          customerName: found.customer ?? '',
          requestText: found.requestText ?? '',
          activeView: found.approvalState === APPROVAL_STATES.APPROVED ? 'preview' : 'review',
        });
      }
    });
  });

  // Catalog inputs (allow clearing/invalidating to test missing-price blocking!)
  document.querySelectorAll('.catalog-price-input').forEach((input) => {
    input.addEventListener('change', (e) => {
      const idx = parseInt(e.target.dataset.idx, 10);
      const raw = e.target.value.trim();
      const val = raw === '' ? null : parseFloat(raw);
      const catalog = [...store.state.catalog];
      catalog[idx] = { ...catalog[idx], unitPrice: val };
      store.dispatch({ catalog });
      recalcCurrentQuote();
    });
  });
  document.querySelectorAll('.catalog-tax-input').forEach((input) => {
    input.addEventListener('change', (e) => {
      const idx = parseInt(e.target.dataset.idx, 10);
      const raw = e.target.value.trim();
      const pct = raw === '' ? NaN : parseFloat(raw);
      const catalog = [...store.state.catalog];
      catalog[idx] = { ...catalog[idx], taxRate: Number.isFinite(pct) ? pct / 100 : NaN };
      store.dispatch({ catalog });
      recalcCurrentQuote();
    });
  });
  document.querySelectorAll('.catalog-currency-input').forEach((select) => {
    select.addEventListener('change', (e) => {
      const idx = parseInt(e.target.dataset.idx, 10);
      const catalog = [...store.state.catalog];
      catalog[idx] = { ...catalog[idx], currency: e.target.value };
      store.dispatch({ catalog });
      recalcCurrentQuote();
    });
  });
  on('btn-reset-catalog', 'click', () => {
    store.resetCatalog();
    recalcCurrentQuote();
    showToast('Catalog restored to verified defaults.', 'success');
  });

  // Review view
  on('btn-approve', 'click', handleApprove);
  on('btn-reject', 'click', () => {
    const form = document.getElementById('reject-form');
    if (form) form.classList.toggle('hidden');
  });
  on('btn-confirm-reject', 'click', handleReject);
  on('btn-revise', 'click', () => store.dispatch({ activeView: 'request' }));
  on('btn-go-preview', 'click', () => store.dispatch({ activeView: 'preview' }));

  // Preview view
  on('btn-print', 'click', () => {
    const q = store.state.currentQuote;
    const frame = document.getElementById('preview-frame');
    if (!q) return;
    const res = printQuote(q, frame);
    if (!res.ok) {
      showToast(res.reason, 'warning');
    }
  });
  on('btn-download-html', 'click', () => {
    const q = store.state.currentQuote;
    if (!q) return;
    downloadQuoteHTML(q);
    showToast(`Downloaded ${q.quoteId}.html`, 'success');
  });
  on('btn-new-quote', 'click', () => {
    const cur = store.state.currentQuote;
    if (cur) store.saveToHistory(cur);
    store.dispatch((s) => ({
      ...s,
      currentQuote: null,
      requestText: '',
      customerName: '',
      activeView: 'request',
      showAddLine: false,
    }));
    showToast('Previous quote saved to Audit History. Ready for a new request.', 'info');
  });

  // Persist request text & customer name WITHOUT full DOM re-render (preserves cursor focus!)
  const reqText = document.getElementById('request-text');
  if (reqText) {
    reqText.addEventListener('input', (e) => store.updateSilent({ requestText: e.target.value }));
  }
  const custName = document.getElementById('customer-name');
  if (custName) {
    custName.addEventListener('input', (e) => store.updateSilent({ customerName: e.target.value }));
  }

  // Render preview iframe synchronously via srcdoc (same-origin, print-safe, zero blob leak)
  if (state.activeView === 'preview' && state.currentQuote) {
    const frame = document.getElementById('preview-frame');
    if (frame) {
      frame.srcdoc = buildQuoteHTML(state.currentQuote);
    }
  }
}

// ─── Actions ──────────────────────────────────────────────────────────────────

function loadGuidedDemo() {
  store.dispatch({
    requestText: DEMO_GUIDED_REQUEST,
    customerName: DEMO_CUSTOMER,
    showAddLine: false,
  });
  parseAndCalculate();
  showToast('Guided demo loaded: ambiguous "some boots" caught & blocking approval. Set qty to 25 to resolve.', 'warning');
}

function loadCleanDemo() {
  store.dispatch({
    requestText: DEMO_CLEAN_REQUEST,
    customerName: DEMO_CUSTOMER,
    showAddLine: false,
  });
  parseAndCalculate();
  showToast('Clean 9-item construction request parsed ($5,285.44). Ready for review.', 'success');
}

function parseAndCalculate() {
  const state = store.state;
  const text = document.getElementById('request-text')?.value ?? state.requestText ?? '';
  const customer = document.getElementById('customer-name')?.value ?? state.customerName ?? '';

  if (!text.trim()) {
    showToast('Please enter a customer request first.', 'warning');
    return;
  }

  const parsed = parseRequest(text, state.catalog);
  if (parsed.length === 0) {
    showToast('No catalog products recognized in this request. Try a demo or check the Catalog tab.', 'warning');
    return;
  }

  const quote = calculateQuote(parsed, state.catalog, {
    customer: customer.trim(),
    requestText: text,
  });

  store.dispatch({
    currentQuote: quote,
    requestText: text,
    customerName: customer.trim(),
    showAddLine: false,
  });
}

function updateLineQty(lineIdx, qty) {
  const state = store.state;
  const cur = state.currentQuote;
  if (!cur || cur.approvalState === APPROVAL_STATES.APPROVED) return;

  const lines = cur.lines.map((l, i) =>
    i === lineIdx
      ? {
          ...l,
          quantity: qty,
          quantityInferred: false,
          quantityAmbiguous: false,
          ambiguousPhrase: null,
          confidence: Number.isInteger(qty) && qty > 0 ? 'high' : 'low',
        }
      : l
  );

  const newQuote = calculateQuote(lines, state.catalog, {
    quoteId: cur.quoteId,
    createdAt: cur.createdAt,
    customer: cur.customer,
    requestText: cur.requestText,
    requestedCurrency: cur.requestedCurrency,
  });
  store.dispatch({ currentQuote: newQuote });
}

function confirmLineQty(lineIdx) {
  const state = store.state;
  const cur = state.currentQuote;
  if (!cur || cur.approvalState === APPROVAL_STATES.APPROVED) return;
  const target = cur.lines[lineIdx];
  if (!target) return;
  updateLineQty(lineIdx, target.quantity);
  showToast(`Confirmed quantity (${target.quantity}) for ${target.productName}.`, 'success');
}

function deleteLine(lineIdx) {
  const state = store.state;
  const cur = state.currentQuote;
  if (!cur || cur.approvalState === APPROVAL_STATES.APPROVED) return;

  const lines = cur.lines.filter((_, i) => i !== lineIdx);
  if (lines.length === 0) {
    store.dispatch({ currentQuote: null });
    return;
  }
  const newQuote = calculateQuote(lines, state.catalog, {
    quoteId: cur.quoteId,
    createdAt: cur.createdAt,
    customer: cur.customer,
    requestText: cur.requestText,
    requestedCurrency: cur.requestedCurrency,
  });
  store.dispatch({ currentQuote: newQuote });
}

function mergeDuplicateLines() {
  const state = store.state;
  const cur = state.currentQuote;
  if (!cur || cur.approvalState === APPROVAL_STATES.APPROVED) return;

  const merged = [];
  const byId = new Map();
  for (const line of cur.lines) {
    if (byId.has(line.productId)) {
      const existing = byId.get(line.productId);
      if (Number.isInteger(existing.quantity) && Number.isInteger(line.quantity)) {
        existing.quantity += line.quantity;
      }
    } else {
      const copy = { ...line };
      byId.set(line.productId, copy);
      merged.push(copy);
    }
  }

  const newQuote = calculateQuote(merged, state.catalog, {
    quoteId: cur.quoteId,
    createdAt: cur.createdAt,
    customer: cur.customer,
    requestText: cur.requestText,
    requestedCurrency: cur.requestedCurrency,
  });
  store.dispatch({ currentQuote: newQuote });
  showToast('Merged duplicate product lines.', 'success');
}

function recalcCurrentQuote() {
  const state = store.state;
  const cur = state.currentQuote;
  // Approved quotes are immutable snapshots (FR-05): never silently mutate them
  if (!cur || cur.approvalState === APPROVAL_STATES.APPROVED) return;

  const newQuote = calculateQuote(cur.lines, state.catalog, {
    quoteId: cur.quoteId,
    createdAt: cur.createdAt,
    customer: cur.customer,
    requestText: cur.requestText,
    requestedCurrency: cur.requestedCurrency,
  });
  store.dispatch({ currentQuote: newQuote });
}

function confirmInlineAddLine() {
  const state = store.state;
  const cur = state.currentQuote;
  if (cur?.approvalState === APPROVAL_STATES.APPROVED) return;

  const prodSelect = document.getElementById('add-line-product');
  const qtyInput = document.getElementById('add-line-qty');
  const productId = prodSelect?.value;
  const qty = parseInt(qtyInput?.value ?? '1', 10);

  if (!productId) return;
  const product = state.catalog.find((p) => p.id === productId);
  const newLine = {
    productId,
    productName: product ? product.name : 'Uncataloged Item',
    quantity: Number.isNaN(qty) ? 0 : qty,
    confidence: 'high',
    quantityInferred: false,
    quantityAmbiguous: false,
    ambiguousPhrase: null,
  };

  const lines = [...(cur?.lines ?? []), newLine];
  const newQuote = calculateQuote(lines, state.catalog, {
    quoteId: cur?.quoteId,
    createdAt: cur?.createdAt,
    customer: cur?.customer ?? state.customerName ?? '',
    requestText: cur?.requestText ?? state.requestText ?? '',
    requestedCurrency: cur?.requestedCurrency,
  });
  store.dispatch({ currentQuote: newQuote, showAddLine: false });
}

function cloneQuoteAsRevision() {
  const state = store.state;
  const cur = state.currentQuote;
  if (!cur) return;
  store.saveToHistory(cur);

  const clonedLines = cur.lines.map((l) => ({
    productId: l.productId,
    productName: l.productName,
    quantity: l.quantity,
    confidence: 'high',
    quantityInferred: false,
    quantityAmbiguous: false,
    ambiguousPhrase: null,
  }));

  const revision = calculateQuote(clonedLines, state.catalog, {
    customer: cur.customer,
    requestText: cur.requestText,
    requestedCurrency: cur.requestedCurrency,
  });

  store.dispatch({ currentQuote: revision, activeView: 'request' });
  showToast(`Created editable draft revision ${revision.quoteId}. Original approved quote preserved in Audit History.`, 'info');
}

function handleApprove() {
  const name = document.getElementById('approver-name')?.value?.trim();
  if (!name) {
    showToast('Please enter your full name to approve this quotation.', 'warning');
    document.getElementById('approver-name')?.focus();
    return;
  }
  try {
    const approved = approveQuote(store.state.currentQuote, name);
    store.saveToHistory(approved);
    store.dispatch({ currentQuote: approved, activeView: 'preview' });
    showToast(`Quotation ${approved.quoteId} approved & sealed by ${approved.approvedBy}.`, 'success');
  } catch (e) {
    showToast(e.message, 'error');
  }
}

function handleReject() {
  const reason = document.getElementById('reject-reason')?.value?.trim();
  if (!reason) {
    showToast('Please enter a rejection reason.', 'warning');
    document.getElementById('reject-reason')?.focus();
    return;
  }
  try {
    const rejected = rejectQuote(store.state.currentQuote, reason);
    store.saveToHistory(rejected);
    store.dispatch({ currentQuote: rejected });
    showToast(`Quotation ${rejected.quoteId} rejected and logged in Audit History.`, 'info');
  } catch (e) {
    showToast(e.message, 'error');
  }
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

store.subscribe(renderApp);
renderApp();

// Reveal app immediately on module execution (never blocked on external fonts)
const loadingScreen = document.getElementById('loading-screen');
const appShell = document.getElementById('app-shell');
if (appShell) appShell.style.display = '';
if (loadingScreen) {
  loadingScreen.style.opacity = '0';
  setTimeout(() => loadingScreen.remove(), 220);
}
