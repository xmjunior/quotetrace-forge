/**
 * QuoteTrace Forge — Financial Rules Engine
 * Deterministic, decimal-safe, fully traceable.
 * No AI, no external API — all calculations are verified here.
 */

import { add, multiply, round2 } from './decimal.js';
import { isUnverifiedImportProvenance } from './catalog.js';
import { validateLineItems, extractRequestedCurrency, reconcileRequest } from './parser.js';
import { assessApprovalCoverageRisk } from './coverage-certificate.js';
import { assessSourceFactRisks } from './source-facts.js';
import { validateCorrectionLedger } from './request-corrections.js';

export const APPROVAL_STATES = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
};

export const ISSUE_SEVERITY = {
  ERROR: 'ERROR',     // blocks approval
  WARNING: 'WARNING', // shown but does not block
};

const BLOCKING_ISSUE_TYPES = new Set([
  'MISSING_PRICE',
  'INVALID_TAX_RATE',
  'DUPLICATE',
  'INVALID_QUANTITY',
  'AMBIGUOUS_QUANTITY',
  'CURRENCY_MISMATCH',
]);

/**
 * Deterministic audit fingerprint (FNV-1a 64-bit hex) over canonical quote figures.
 * Runs synchronously with zero dependencies in both browser and Node.js.
 */
export function computeAuditHash(quote) {
  const canonical = JSON.stringify({
    quoteId: quote.quoteId,
    customer: quote.customer ?? '',
    requestText: quote.requestText ?? '',
    requestedCurrency: quote.requestedCurrency ?? null,
    ...(quote.correctionLedger ? {correctionLedger:quote.correctionLedger}:{}),
    requestReconciliation: quote.requestReconciliation ?? [],
    currency: quote.currency,
    subtotal: quote.subtotal,
    taxTotal: quote.taxTotal,
    grandTotal: quote.grandTotal,
    approvalState: quote.approvalState,
    approvedBy: quote.approvedBy ?? null,
    lines: (quote.lines ?? []).map((l) => ({
      id: l.productId,
      qty: l.quantity,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate,
      currency: l.currency,
      total: l.total,
      trace: (l.trace ?? []).map(t => ({
        step: t.step, formula: t.formula, value: t.value,
        source: t.source, verifiedDate: t.verifiedDate ?? null,
      })),
    })),
  });

  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < canonical.length; i++) {
    h1 ^= BigInt(canonical.charCodeAt(i));
    h1 = (h1 * h2) & mask;
  }
  return `QTF-AUDIT-${h1.toString(16).toUpperCase().padStart(16, '0')}`;
}

/**
 * Calculate a single line item.
 * Returns the item enriched with calculated fields and a trace array.
 */
export function calculateLineItem(item, catalog) {
  const product = catalog.find((p) => p.id === item.productId);

  if (!product) {
    return {
      ...item,
      unitPrice: null,
      subtotal: null,
      taxAmount: null,
      total: null,
      error: `Product ${item.productId} not found in catalog`,
      trace: [],
    };
  }

  if (
    typeof product.unitPrice !== 'number' ||
    !Number.isFinite(product.unitPrice) ||
    product.unitPrice < 0
  ) {
    return {
      ...item,
      productName: product.name,
      unit: product.unit,
      unitPrice: null,
      taxRate: product.taxRate,
      currency: product.currency,
      subtotal: null,
      taxAmount: null,
      total: null,
      error: `Product ${product.id} has a missing or invalid unit price`,
      trace: [],
    };
  }

  if (
    typeof product.taxRate !== 'number' ||
    !Number.isFinite(product.taxRate) ||
    product.taxRate < 0 ||
    product.taxRate > 1
  ) {
    return {
      ...item,
      productName: product.name,
      unit: product.unit,
      unitPrice: product.unitPrice,
      taxRate: null,
      currency: product.currency,
      subtotal: null,
      taxAmount: null,
      total: null,
      error: `Product ${product.id} has an invalid tax rate`,
      trace: [],
    };
  }

  if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
    return {
      ...item,
      productName: product.name,
      unit: product.unit,
      unitPrice: product.unitPrice,
      taxRate: product.taxRate,
      currency: product.currency,
      subtotal: null,
      taxAmount: null,
      total: null,
      error: `Invalid quantity ${item.quantity} for ${product.name}`,
      trace: [],
    };
  }

  const unitPrice = round2(product.unitPrice);
  const subtotal = round2(multiply(unitPrice, item.quantity));
  const taxRate = product.taxRate;
  const taxAmount = round2(multiply(subtotal, taxRate));
  const total = round2(add(subtotal, taxAmount));

  const trace = [
    {
      step: 'Unit Price Lookup',
      formula: `Catalog[${product.id}].unitPrice`,
      value: unitPrice,
      source: product.source,
      verifiedDate: product.lastVerified,
    },
    {
      step: 'Subtotal',
      formula: `${unitPrice.toFixed(2)} × ${item.quantity} ${product.unit}${item.quantity !== 1 ? 's' : ''}`,
      value: subtotal,
      source: 'Engine calculation (exact decimal cents)',
    },
    {
      step: 'Tax',
      formula: `${subtotal.toFixed(2)} × ${(taxRate * 100).toFixed(1)}%`,
      value: taxAmount,
      source: `Tax rate from catalog[${product.id}] (round half-up)`,
    },
    {
      step: 'Line Total',
      formula: `${subtotal.toFixed(2)} + ${taxAmount.toFixed(2)}`,
      value: total,
      source: 'Engine calculation (exact decimal cents)',
    },
  ];

  return {
    ...item,
    productName: product.name,
    unit: product.unit,
    unitPrice,
    taxRate,
    currency: typeof product.currency === 'string' ? product.currency.trim().toUpperCase() : product.currency,
    subtotal,
    taxAmount,
    total,
    trace,
    error: isUnverifiedImportProvenance(product)
      ? 'Imported catalog price has not been independently verified against supplier evidence' : null,
  };
}

/**
 * Calculate the full quote from a list of line items and the catalog.
 * Returns a complete QuoteResult with totals, issues and approval state.
 */
export function calculateQuote(lineItems, catalog, metadata = {}) {
  const requestedCurrency = metadata.requestedCurrency
    ? String(metadata.requestedCurrency).trim().toUpperCase()
    : extractRequestedCurrency(metadata.requestText ?? '');

  const validationIssues = validateLineItems(lineItems, catalog, { requestedCurrency });
  const requestReconciliation = reconcileRequest(metadata.requestText ?? '', lineItems, catalog);
  for (const record of requestReconciliation) {
    if (record.status === 'UNKNOWN') {
      validationIssues.push({lineIndex: -1, productId: null, type: 'UNRESOLVED_REQUEST',
        message: `Unrecognized requested item: "${record.rawText}". Resolve before approval.`});
    } else if (record.status === 'PENDING_CONFIRMATION') {
      validationIssues.push({lineIndex: -1, productId: record.productId, type: 'UNRESOLVED_REQUEST',
        message: `Requested item "${record.rawText}" is missing from the quotation.`});
    } else if (record.status === 'EXCLUDED' && lineItems.some(line => line.productId === record.productId)) {
      validationIssues.push({lineIndex: -1, productId: record.productId, type: 'EXCLUDED_ITEM',
        message: `An explicitly excluded item "${record.rawText}" appears on the quotation.`});
    }
  }

  const calculatedLines = lineItems.map((item) =>
    calculateLineItem(item, catalog)
  );

  // Determine currency across valid calculated lines
  const lineCurrencies = new Set(
    calculatedLines
      .map((l) => (typeof l.currency === 'string' ? l.currency.trim().toUpperCase() : ''))
      .filter((c) => /^[A-Z]{3}$/.test(c))
  );

  const hasMixedCurrencies = lineCurrencies.size > 1;
  const quoteCurrency = hasMixedCurrencies
    ? 'MIXED'
    : lineCurrencies.size === 1
    ? [...lineCurrencies][0]
    : requestedCurrency ?? 'USD';

  // Accumulate totals (only when currencies are consistent)
  let subtotalSum = hasMixedCurrencies ? null : 0;
  let taxSum = hasMixedCurrencies ? null : 0;
  let totalSum = hasMixedCurrencies ? null : 0;

  if (!hasMixedCurrencies) {
    for (const line of calculatedLines) {
      if (line.error || line.subtotal == null || line.taxAmount == null || line.total == null) {
        continue;
      }
      subtotalSum = add(subtotalSum, line.subtotal);
      taxSum = add(taxSum, line.taxAmount);
      totalSum = add(totalSum, line.total);
    }

    subtotalSum = round2(subtotalSum);
    taxSum = round2(taxSum);
    totalSum = round2(totalSum);
  }

  // Build deduplicated issue list with explicit severities
  const issues = validationIssues.map((v) => ({
    ...v,
    severity: BLOCKING_ISSUE_TYPES.has(v.type)
      ? ISSUE_SEVERITY.ERROR
      : v.type === 'SUSPICIOUS_QUANTITY'
      ? ISSUE_SEVERITY.WARNING
      : ISSUE_SEVERITY.ERROR,
  }));

  const errorCount = issues.filter((i) => i.severity === ISSUE_SEVERITY.ERROR).length;
  const canApprove = errorCount === 0 && calculatedLines.length > 0 && !hasMixedCurrencies;

  const quoteId = metadata.quoteId ?? generateQuoteId();
  const createdAt = metadata.createdAt ?? new Date().toISOString();

  const quote = {
    quoteId,
    createdAt,
    customer: metadata.customer ?? '',
    requestText: metadata.requestText ?? '',
    requestedCurrency: requestedCurrency ?? null,
    requestReconciliation,
    ...(metadata.correctionLedger ? {correctionLedger:JSON.parse(JSON.stringify(metadata.correctionLedger))}:{}),
    lines: calculatedLines,
    subtotal: subtotalSum,
    taxTotal: taxSum,
    grandTotal: totalSum,
    currency: quoteCurrency,
    issues,
    errorCount,
    canApprove,
    approvalState: APPROVAL_STATES.PENDING,
    approvedBy: null,
    approvedAt: null,
    rejectionReason: null,
    engineVersion: '7.5-kiro-csv-lab2',
    engineNote:
      'Catalog references in the demonstration are illustrative, not independent supplier verification. Exact base-10 cent arithmetic (round half-up).',
  };

  quote.auditHash = computeAuditHash(quote);
  return quote;
}

/**
 * Independently verify that a quote satisfies all approval invariants.
 * Prevents bypassing the approval gate by spoofing `quote.canApprove = true`.
 */
function findApprovalBlockers(quote) {
  const blockers = [];
  if (!quote || typeof quote !== 'object') {
    return ['Quote object is missing'];
  }
  if (!Array.isArray(quote.lines) || quote.lines.length === 0) {
    blockers.push('Quote has no line items');
  }
  if (!quote.canApprove) {
    blockers.push(`${quote.errorCount ?? 1} error(s) remain`);
  }
  if (typeof quote.errorCount === 'number' && quote.errorCount > 0) {
    blockers.push(`errorCount is ${quote.errorCount}`);
  }
  if ((quote.issues ?? []).some((i) => i.severity === ISSUE_SEVERITY.ERROR)) {
    blockers.push('Blocking validation errors are present');
  }
  if ((quote.requestReconciliation ?? []).some(r => ['UNKNOWN', 'PENDING_CONFIRMATION'].includes(r.status))) {
    blockers.push('Unresolved original request items remain');
  }
  if ((quote.requestReconciliation ?? []).some(r => r.status === 'EXCLUDED' &&
      (quote.lines ?? []).some(l => l.productId === r.productId))) {
    blockers.push('An explicitly excluded item appears in the quotation');
  }
  if (quote.currency === 'MIXED' || quote.grandTotal == null || !Number.isFinite(quote.grandTotal)) {
    blockers.push('Totals are invalid or currencies are mismatched');
  }

  const seenIds = new Set();
  const currencies = new Set();
  let checkedSubtotal = 0;
  let checkedTax = 0;
  let checkedTotal = 0;
  let canRecompute = Array.isArray(quote.lines) && quote.lines.length > 0;
  for (const line of quote.lines ?? []) {
    if (line.error) blockers.push(`Line "${line.productName ?? line.productId}" has error: ${line.error}`);
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      blockers.push(`Invalid quantity on "${line.productName ?? line.productId}"`);
    }
    if (line.quantityAmbiguous || line.quantityInferred) {
      blockers.push(`Unconfirmed/ambiguous quantity on "${line.productName ?? line.productId}"`);
    }
    if (typeof line.unitPrice !== 'number' || !Number.isFinite(line.unitPrice) || line.unitPrice < 0) {
      blockers.push(`Missing or invalid price on "${line.productName ?? line.productId}"`);
    }
    if (typeof line.total !== 'number' || !Number.isFinite(line.total)) {
      blockers.push(`Missing line total on "${line.productName ?? line.productId}"`);
    }
    const priceTrace = (line.trace ?? []).find(t => t.step === 'Unit Price Lookup');
    if (!priceTrace || typeof priceTrace.source !== 'string' || !priceTrace.source.trim() ||
        typeof priceTrace.verifiedDate !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(priceTrace.verifiedDate)) {
      blockers.push(`Missing catalog source or source date on "${line.productName ?? line.productId}"`);
    }
    if (seenIds.has(line.productId)) {
      blockers.push(`Duplicate product "${line.productId}"`);
    }
    seenIds.add(line.productId);
    if (line.currency) {
      const c = String(line.currency).trim().toUpperCase();
      currencies.add(c);
      if (quote.requestedCurrency && c !== quote.requestedCurrency) {
        blockers.push(`Currency mismatch (${c} vs requested ${quote.requestedCurrency})`);
      }
    }

    // Independently recompute every amount. Merely checking finite figures
    // permits an attacker to rewrite grandTotal while preserving canApprove.
    const priceOK = Number.isFinite(line.unitPrice) && line.unitPrice >= 0;
    const qtyOK = Number.isInteger(line.quantity) && line.quantity > 0;
    const taxOK = Number.isFinite(line.taxRate) && line.taxRate >= 0 && line.taxRate <= 1;
    if (!priceOK || !qtyOK || !taxOK) {
      canRecompute = false;
      blockers.push(`Line arithmetic inputs invalid for ${line.productId}`);
      continue;
    }
    const recalculatedSubtotal = multiply(line.unitPrice, line.quantity);
    const recalculatedTax = multiply(recalculatedSubtotal, line.taxRate);
    const recalculatedTotal = add(recalculatedSubtotal, recalculatedTax);
    for (const [field, expected] of [
      ['subtotal', recalculatedSubtotal],
      ['taxAmount', recalculatedTax],
      ['total', recalculatedTotal],
    ]) {
      if (!Number.isFinite(line[field]) || round2(line[field]) !== round2(expected)) {
        blockers.push(`Incorrect line ${field} for ${line.productId}`);
      }
    }
    checkedSubtotal = add(checkedSubtotal, recalculatedSubtotal);
    checkedTax = add(checkedTax, recalculatedTax);
    checkedTotal = add(checkedTotal, recalculatedTotal);
  }

  if (canRecompute) {
    for (const [field, expected] of [
      ['subtotal', checkedSubtotal],
      ['taxTotal', checkedTax],
      ['grandTotal', checkedTotal],
    ]) {
      if (!Number.isFinite(quote[field]) || round2(quote[field]) !== round2(expected)) {
        blockers.push(`Incorrect quotation ${field}`);
      }
    }
  }

  // Detect quote or provenance changes since the quote was calculated.
  // This is not authentication and not a cryptographic signature.
  if (quote.auditHash && quote.auditHash !== computeAuditHash(quote)) {
    blockers.push('Quote evidence was modified after calculation');
  }

  if (currencies.size > 1) {
    blockers.push(`Mismatched line currencies (${[...currencies].join(', ')})`);
  }

  return blockers;
}

/**
 * Mandatory approval-boundary verification (V5): this is the single low-level
 * engine entry point. A 2-argument call MUST NEVER approve a quote.
 *
 * `review` is a human assertion, not proof of semantic accuracy or identity.
 * `catalog` must be a frozen supplier snapshot; caller-controlled catalog and
 * client-side JavaScript are NOT a server-side trusted authorization boundary.
 */
const APPROVED_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'MXN', 'BRL', 'INR']);
function realSourceDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
function assertFullSourceReview(quote, approverName, authorization) {
  const fail = reason => { throw new Error(`Quote ${quote?.quoteId ?? '(unknown)'} cannot be approved: ${reason}`); };
  if (!authorization || typeof authorization !== 'object') fail('explicit full-request review and frozen catalog are required');
  const {catalog, review, currentRequestText, currentCustomerName} = authorization;
  if (!Array.isArray(catalog) || catalog.length === 0) fail('authoritative catalog snapshot is missing');
  if (!quote || quote.approvalState !== APPROVAL_STATES.PENDING) fail('quote must be pending');
  if (!quote.requestText || typeof quote.requestText !== 'string' || !quote.requestText.trim()) fail('original request is missing');
  if (quote.requestText !== currentRequestText) fail('request changed since review');
  try{validateCorrectionLedger(quote.requestText,quote.correctionLedger,quote.lines)}
  catch(e){fail(e.message)}
  if ((quote.customer ?? '') !== currentCustomerName) fail('customer changed since review');
  if (typeof quote.auditHash !== 'string' || quote.auditHash !== computeAuditHash(quote)) fail('missing or changed quote fingerprint');
  if (!review || review.reviewedEntireRequest !== true || review.reviewer?.trim() !== approverName.trim()) fail('named human attestation missing');
  if (!Array.isArray(review.decisions) || !review.decisions.length) fail('no source-span decisions');

  let cursor = 0;
  const items = new Map();
  for (const d of review.decisions) {
    if (!d || !Number.isInteger(d.start) || !Number.isInteger(d.end) ||
        d.start !== cursor || d.end <= d.start || d.end > quote.requestText.length ||
        quote.requestText.slice(d.start, d.end) !== d.text) fail('source text is not fully covered');
    if (!['INCLUDED', 'EXCLUDED', 'CONTEXT'].includes(d.status)) fail('unresolved source span');
    if (d.status === 'INCLUDED') {
      if (typeof d.productId !== 'string' || !Number.isSafeInteger(d.quantity) || d.quantity <= 0 ||
          (d.reason != null && d.reason !== '')) fail('invalid included review decision');
      if (items.has(d.productId)) fail('same product was included twice in human review');
      items.set(d.productId, d.quantity);
    } else {
      if (d.productId !== null || d.quantity !== null) fail('nonbilled span links to billable product');
      const reason = d.reason;
      if (typeof reason !== 'string' || reason.length > 1000 || reason !== reason.trim() ||
          (/[a-zà-ÿ0-9]{3,}/iu.test(d.text) && reason.trim().length < 5))
        fail('nonbilled span needs explicit human reason');
    }
    cursor = d.end;
  }
  if (cursor !== quote.requestText.length) fail('unreviewed request tail');
  if (!Array.isArray(quote.lines) || quote.lines.length !== items.size) fail('billable lines do not match reviewed items');
  for (const line of quote.lines) {
    if (items.get(line.productId) !== line.quantity) fail(`unreviewed quantity or SKU ${line.productId}`);
  }

  if (!APPROVED_CURRENCIES.has(quote.currency) ||
      (quote.requestedCurrency && quote.requestedCurrency !== quote.currency)) fail('unapproved or inconsistent currency');

  for (const line of quote.lines) {
    const p = catalog.find(x => x.id === line.productId);
    if (!p) fail(`catalog SKU ${line.productId} missing`);
    if (!APPROVED_CURRENCIES.has(p.currency) || line.currency !== quote.currency || p.currency !== quote.currency)
      fail(`unsupported or changed currency for ${line.productId}`);
    if (typeof p.source !== 'string' || !p.source.trim() || !realSourceDate(p.lastVerified))
      fail(`invalid price source/date for ${line.productId}`);
    if (isUnverifiedImportProvenance(p)) fail(`unverified imported supplier price for ${line.productId}`);
    const lookup = line.trace?.find(t => t.step === 'Unit Price Lookup');
    if (!lookup || lookup.value !== line.unitPrice || lookup.source !== p.source || lookup.verifiedDate !== p.lastVerified)
      fail(`price/provenance lookup changed for ${line.productId}`);
  }

  const sourceFactRisks = assessSourceFactRisks(quote, review, catalog);
  if (sourceFactRisks.length) fail('source fact binding failed: '+sourceFactRisks[0]);

  // Independent negative coverage certificate: human CONTEXT classification
  // cannot silently dismiss an unrecognized commercial source clause.
  const coverageRisks=assessApprovalCoverageRisk(quote);
  if(coverageRisks.length) fail('source request not independently reconciled: '+coverageRisks[0]);

  // Do not trust quote totals, lines, cached reconciliations, or self-recomputed
  // client fingerprints; rebuild all visible financial facts from frozen catalog.
  const inputs = quote.lines.map(l => ({productId:l.productId, productName:l.productName,
    quantity:l.quantity, quantityInferred:Boolean(l.quantityInferred),
    quantityAmbiguous:Boolean(l.quantityAmbiguous), sourceSpan:l.sourceSpan ?? null}));
  const rebuilt = calculateQuote(inputs, catalog, {quoteId:quote.quoteId, customer:quote.customer,
    createdAt:quote.createdAt, requestText:quote.requestText, requestedCurrency:quote.requestedCurrency,
    correctionLedger:quote.correctionLedger});
  if (!rebuilt.canApprove || rebuilt.errorCount) fail('recomputed quote contains blocking validation errors');
  if (rebuilt.auditHash !== quote.auditHash || rebuilt.currency !== quote.currency ||
      rebuilt.subtotal !== quote.subtotal || rebuilt.taxTotal !== quote.taxTotal ||
      rebuilt.grandTotal !== quote.grandTotal || rebuilt.lines.length !== quote.lines.length)
    fail('quote no longer matches independent catalog calculation');
  for (let i=0;i<quote.lines.length;i++) {
    const original=quote.lines[i], fresh=rebuilt.lines[i];
    for (const key of ['productId','productName','quantity','unit','unitPrice','taxRate','currency','subtotal','taxAmount','total'])
      if (original[key] !== fresh[key]) fail(`changed calculated ${key} on line ${i}`);
    if (JSON.stringify(original.trace) !== JSON.stringify(fresh.trace)) fail(`changed price trace on line ${i}`);
  }
  return review;
}

/**
 * Approve a quote. Returns an updated immutable quote or throws.
 * Third argument requires full human review, current raw input and frozen catalog.
 * Security limit: a local JavaScript app cannot authenticate human identity.
 */
export function approveQuote(quote, approverName, authorization) {
  if (quote?.approvalState === APPROVAL_STATES.APPROVED) {
    throw new Error(`Quote ${quote.quoteId} is already approved and immutable`);
  }

  const blockers = findApprovalBlockers(quote);
  if (blockers.length > 0) {
    throw new Error(
      `Quote ${quote?.quoteId ?? '(unknown)'} cannot be approved: ${blockers[0]}`
    );
  }

  if (!approverName || typeof approverName !== 'string' || approverName.trim() === '') {
    throw new Error('Approver name is required');
  }
  assertFullSourceReview(quote, approverName, authorization);

  const approved = {
    ...quote,
    approvalState: APPROVAL_STATES.APPROVED,
    approvedBy: approverName.trim(),
    approvedAt: new Date().toISOString(),
    rejectionReason: null,
  };
  approved.auditHash = computeAuditHash(approved);
  return approved;
}

/**
 * Reject a quote with a reason.
 */
export function rejectQuote(quote, reason) {
  if (quote?.approvalState === APPROVAL_STATES.APPROVED) {
    throw new Error(`Quote ${quote.quoteId} is already approved and cannot be rejected`);
  }
  if (!reason || typeof reason !== 'string' || reason.trim() === '') {
    throw new Error('Rejection reason is required');
  }
  const rejected = {
    ...quote,
    approvalState: APPROVAL_STATES.REJECTED,
    rejectionReason: reason.trim(),
    approvedBy: null,
    approvedAt: null,
  };
  rejected.auditHash = computeAuditHash(rejected);
  return rejected;
}

function generateQuoteId() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `QTF-${ts}-${rand}`;
}
