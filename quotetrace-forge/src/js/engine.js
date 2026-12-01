/**
 * QuoteTrace Forge — Financial Rules Engine
 * Deterministic, decimal-safe, fully traceable.
 * No AI, no external API — all calculations are verified here.
 */

import { add, multiply, round2 } from './decimal.js';
import { validateLineItems, extractRequestedCurrency } from './parser.js';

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
    error: null,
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
    engineVersion: '1.1.0',
    engineNote:
      'All prices sourced from verified catalog. Calculations use exact base-10 cent arithmetic (round half-up).',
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
  if (quote.currency === 'MIXED' || quote.grandTotal == null || !Number.isFinite(quote.grandTotal)) {
    blockers.push('Totals are invalid or currencies are mismatched');
  }

  const seenIds = new Set();
  const currencies = new Set();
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
  }

  if (currencies.size > 1) {
    blockers.push(`Mismatched line currencies (${[...currencies].join(', ')})`);
  }

  return blockers;
}

/**
 * Approve a quote. Returns updated immutable quote or throws if not approvable.
 */
export function approveQuote(quote, approverName) {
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
