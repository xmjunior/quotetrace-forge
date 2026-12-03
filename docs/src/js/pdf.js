/**
 * Document generation — builds a printable HTML page, then uses
 * iframe/window.print() for Print-to-PDF or standalone HTML download.
 * No third-party library needed.
 */

import { formatCurrency } from './decimal.js';
import { APPROVAL_STATES } from './engine.js';

export function buildQuoteHTML(quote) {
  const isApproved = quote.approvalState === APPROVAL_STATES.APPROVED;
  const isRejected = quote.approvalState === APPROVAL_STATES.REJECTED;
  const isBlocked = !isApproved && !isRejected && !quote.canApprove;
  const isMixedCurrency = quote.currency === 'MIXED';

  const statusBadge = isApproved
    ? `<span class="badge badge-approved">APPROVED</span>`
    : isRejected
    ? `<span class="badge badge-rejected">REJECTED</span>`
    : isBlocked
    ? `<span class="badge badge-rejected">BLOCKED · ERRORS</span>`
    : `<span class="badge badge-pending">DRAFT · PENDING APPROVAL</span>`;

  const bannerHTML = isApproved
    ? `<div class="status-banner banner-approved">
         <strong>✓ VERIFIED &amp; APPROVED QUOTATION</strong> — Approved by ${escHtml(quote.approvedBy)} on ${formatDate(quote.approvedAt)}
         ${quote.auditHash ? `<div class="audit-seal">Audit Seal: <code>${escHtml(quote.auditHash)}</code></div>` : ''}
       </div>`
    : isRejected
    ? `<div class="status-banner banner-rejected">
         <strong>✕ REJECTED QUOTATION</strong> — Reason: ${escHtml(quote.rejectionReason)}
       </div>`
    : isBlocked
    ? `<div class="status-banner banner-rejected">
         <strong>🚫 APPROVAL BLOCKED (${quote.errorCount} ERROR${quote.errorCount !== 1 ? 'S' : ''}) — NOT VALID FOR CUSTOMER RELEASE</strong>
         <ul>${(quote.issues ?? [])
           .filter((i) => i.severity === 'ERROR')
           .map((e) => `<li>${escHtml(e.message)}</li>`)
           .join('')}</ul>
       </div>`
    : `<div class="status-banner banner-draft">
         <strong>DRAFT — PENDING HUMAN APPROVAL</strong> — Verify all figures and approve in QuoteTrace Forge before releasing to customer.
       </div>`;

  const linesHTML = (quote.lines ?? [])
    .map((line) => {
      const qtyLabel = Number.isInteger(line.quantity)
        ? `${line.quantity}${line.unit ? ' ' + escHtml(line.unit) : ''}`
        : `<span class="error">${escHtml(String(line.quantity))}</span>`;
      const flags = [];
      if (line.quantityAmbiguous) flags.push(`Ambiguous (${escHtml(line.ambiguousPhrase ?? 'unconfirmed')})`);
      else if (line.quantityInferred) flags.push('Inferred qty');
      if (line.error) flags.push(escHtml(line.error));
      const noteHTML = flags.length ? `<div class="line-note">${flags.join(' · ')}</div>` : '';

      return `
    <tr>
      <td>${escHtml(line.productId)}</td>
      <td>${escHtml(line.productName)}${noteHTML}</td>
      <td class="num">${qtyLabel}</td>
      <td class="num">${line.unitPrice != null ? formatCurrency(line.unitPrice, line.currency ?? 'USD') : '<span class="error">MISSING</span>'}</td>
      <td class="num">${line.subtotal != null ? formatCurrency(line.subtotal, line.currency ?? 'USD') : '—'}</td>
      <td class="num">${line.taxRate != null ? (line.taxRate * 100).toFixed(1) + '%' : '—'}</td>
      <td class="num">${line.total != null ? formatCurrency(line.total, line.currency ?? 'USD') : '<span class="error">ERROR</span>'}</td>
    </tr>`;
    })
    .join('');

  const traceHTML = (quote.lines ?? [])
    .filter((l) => l.trace && l.trace.length > 0)
    .map(
      (line) => `
      <div class="trace-block">
        <h4>${escHtml(line.productName)} × ${line.quantity} (${escHtml(line.currency ?? 'USD')})</h4>
        <table class="trace-table">
          <thead><tr><th>Step</th><th>Formula</th><th class="num">Value</th><th>Source</th></tr></thead>
          <tbody>
            ${line.trace
              .map(
                (t) => `<tr>
              <td>${escHtml(t.step)}</td>
              <td class="mono">${escHtml(t.formula)}</td>
              <td class="num">${typeof t.value === 'number' ? formatCurrency(t.value, line.currency ?? 'USD') : escHtml(String(t.value))}</td>
              <td>${escHtml(t.source)}${t.verifiedDate ? ` <em>(verified ${escHtml(t.verifiedDate)})</em>` : ''}</td>
            </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    )
    .join('');

  const totalsHTML = isMixedCurrency || quote.grandTotal == null
    ? `<div class="status-banner banner-rejected" style="margin-top:8px;">
         <strong>Totals withheld:</strong> Mismatched currencies or unresolved line errors prevent computing a single grand total.
       </div>`
    : `<table class="totals-table">
         <tr><td>Subtotal (${escHtml(quote.currency)})</td><td class="num">${formatCurrency(quote.subtotal, quote.currency)}</td></tr>
         <tr><td>Tax (${escHtml(quote.currency)})</td><td class="num">${formatCurrency(quote.taxTotal, quote.currency)}</td></tr>
         <tr class="grand-total"><td>Grand Total (${escHtml(quote.currency)})</td><td class="num">${formatCurrency(quote.grandTotal, quote.currency)}</td></tr>
       </table>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Quotation ${escHtml(quote.quoteId)}</title>
  <style>
    * { box-sizing: border-box; }
    @page { margin: 14mm; }
    body { font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; color: #1a1a2e; margin: 0; padding: 32px; font-size: 13px; line-height: 1.5; background: #fff; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #4f46e5; padding-bottom: 16px; margin-bottom: 20px; }
    .logo { font-size: 22px; font-weight: 800; color: #4f46e5; letter-spacing: -0.5px; }
    .logo span { color: #f59e0b; }
    .meta { text-align: right; font-size: 12px; color: #64748b; }
    .meta strong { font-size: 15px; color: #1a1a2e; }
    .status-banner { padding: 12px 16px; border-radius: 8px; margin-bottom: 18px; font-size: 12.5px; }
    .status-banner ul { margin: 6px 0 0; padding-left: 18px; }
    .banner-approved { background: #ecfdf5; border: 1px solid #6ee7b7; color: #065f46; }
    .banner-rejected { background: #fef2f2; border: 1px solid #fca5a5; color: #991b1b; }
    .banner-draft { background: #fffbeb; border: 1px solid #fcd34d; color: #92400e; }
    .audit-seal { margin-top: 4px; font-size: 11.5px; color: #047857; }
    code, .mono { font-family: 'Consolas', 'Courier New', monospace; font-size: 11.5px; }
    h2 { font-size: 15px; color: #4f46e5; margin: 22px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    th { background: #f1f5f9; color: #475569; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; padding: 8px 10px; text-align: left; }
    td { padding: 8px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .line-note { font-size: 11px; color: #b45309; margin-top: 2px; }
    .totals-table { width: 340px; margin-left: auto; break-inside: avoid; }
    .totals-table td { padding: 5px 10px; }
    .grand-total td { font-weight: 700; font-size: 15px; color: #4f46e5; border-top: 2px solid #4f46e5; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; }
    .badge-approved { background: #d1fae5; color: #065f46; }
    .badge-pending { background: #fef3c7; color: #92400e; }
    .badge-rejected { background: #fee2e2; color: #991b1b; }
    .trace-block { margin-bottom: 14px; break-inside: avoid; }
    .trace-block h4 { font-size: 12.5px; color: #334155; margin: 0 0 6px; }
    .trace-table th, .trace-table td { font-size: 11px; padding: 6px 8px; }
    .error { color: #dc2626; font-weight: 600; }
    .footer { margin-top: 32px; border-top: 1px solid #e2e8f0; padding-top: 12px; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    em { color: #64748b; font-size: 11px; }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="logo">QuoteTrace <span>Forge</span></div>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">Traceable Business Quotation System</div>
    </div>
    <div class="meta">
      <div><strong>${escHtml(quote.quoteId)}</strong></div>
      <div>Created: ${formatDate(quote.createdAt)}</div>
      <div style="margin-top:6px;">${statusBadge}</div>
    </div>
  </div>

  ${bannerHTML}

  ${quote.customer ? `<div><strong>Customer:</strong> ${escHtml(quote.customer)}</div>` : ''}
  ${quote.requestedCurrency ? `<div style="font-size:12px;color:#475569;"><strong>Requested Currency:</strong> ${escHtml(quote.requestedCurrency)}</div>` : ''}
  ${quote.requestText ? `<div style="margin-top:8px;padding:10px 12px;background:#f8fafc;border-radius:6px;border-left:3px solid #4f46e5;font-style:italic;color:#475569;white-space:pre-line;">"${escHtml(quote.requestText)}"</div>` : ''}

  ${quote.correctionLedger ? `<div style="padding:10px 12px;margin-top:10px;background:#fff7ed;border-left:3px solid #d97706;font-size:11px;">
    <strong>Customer quantity clarification recorded — operator-attested, not independently authenticated.</strong>
    <div style="white-space:pre-wrap;overflow-wrap:anywhere;">Original wording: ${escHtml(quote.correctionLedger.originalRaw)}</div>
    ${quote.correctionLedger.corrections.map(c=>`<div>SKU ${escHtml(c.productId)}: ${escHtml(c.oldText.trim())} → ${c.quantity} · reference ${escHtml(c.reference)}</div>`).join('')}
  </div>`:''}

  <h2>Line Items</h2>
  <table>
    <thead>
      <tr>
        <th>ID</th><th>Product</th><th class="num">Qty</th>
        <th class="num">Unit Price</th><th class="num">Subtotal</th>
        <th class="num">Tax</th><th class="num">Total</th>
      </tr>
    </thead>
    <tbody>${linesHTML}</tbody>
  </table>

  ${totalsHTML}

  <h2>Calculation Evidence Trail</h2>
  ${traceHTML || '<p style="color:#64748b;">No verified calculation traces available until line errors are resolved.</p>'}

  <div class="footer">
    <div>Engine v${escHtml(quote.engineVersion)} · ${escHtml(quote.engineNote)}</div>
    <div>${quote.auditHash ? `Audit: ${escHtml(quote.auditHash)} · ` : ''}Generated: ${formatDate(new Date().toISOString())}</div>
  </div>
</body>
</html>`;
}

/**
 * Print the quotation using the rendered preview iframe when available
 * (avoids browser pop-up blockers), falling back to a dedicated print window.
 */
export function printQuote(quote, iframeEl = null) {
  if (iframeEl && iframeEl.contentWindow) {
    try {
      iframeEl.contentWindow.focus();
      iframeEl.contentWindow.print();
      return { ok: true, method: 'iframe' };
    } catch (_) {
      // Fall through to popup window
    }
  }

  const html = buildQuoteHTML(quote);
  const win = window.open('', '_blank', 'width=920,height=720');
  if (!win) {
    return {
      ok: false,
      reason: 'Pop-up blocked. Use Download HTML or allow pop-ups to print.',
    };
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 250);
  return { ok: true, method: 'popup' };
}

/**
 * Download the complete self-contained HTML quotation with embedded evidence trail.
 */
export function downloadQuoteHTML(quote) {
  const html = buildQuoteHTML(quote);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${quote.quoteId || 'quotation'}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
