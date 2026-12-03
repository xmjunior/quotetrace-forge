/**
 * QuoteTrace Forge — CSV Catalog Importer
 * Smart & Secure browser-based CSV import wizard.
 *
 * Exports (all pure, side-effect-free except mountImporter):
 *   parseCSV(text)                           → { headers, rows }
 *   normaliseHeader(raw)                     → string
 *   ALIAS_TABLE                              → Map<string, string>
 *   buildMapping(headers)                    → [{ raw, canonical }]
 *   applyMapping(rows, mapping)              → Record<string,string>[]
 *   validateRow(record, catalog, allIds)     → ValidatedRow
 *   executeMerge(batch, currentCatalog, fn)  → CatalogProduct[]
 *   mountImporter(rootEl, catalog, dispatch, showToast, escHtml) → void
 */

import { validateCatalogFields } from './catalog.js';
import { toCents, fromCents } from './decimal.js';

// ─── 1. RFC 4180 CSV Parser ───────────────────────────────────────────────────

export function parseCSV(text) {
  if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) throw new Error('CSV exceeds the supported size');
  text = text.replace(/^\uFEFF/, '');
  const records = []; let row = [], field = '', quoted = false, closed = false;
  function pushField() {
    if (field.length > 4096 || row.length >= 80) throw new Error('CSV field or column limit exceeded');
    row.push(field.trim()); field = ''; closed = false;
  }
  function pushRow() {
    pushField();
    if (row.length !== 1 || row[0] !== '') records.push(row);
    if (records.length > 2001) throw new Error('CSV maximum is 2000 data rows');
    row = [];
  }
  for (let i=0; i<text.length; i++) {
    const ch=text[i];
    if (quoted) {
      if (ch==='"' && text[i+1]==='"') {field+='"';i++;}
      else if (ch==='"') {quoted=false;closed=true;}
      else field+=ch;
    } else if (ch===',') pushField();
    else if (ch==='\r'||ch==='\n') { if(ch==='\r'&&text[i+1]==='\n')i++; pushRow(); }
    else if (ch==='"') {
      if(closed||field.trim()!=='')throw new Error('Malformed CSV quote');
      field='';quoted=true;
    } else if(closed) {if(!/\s/u.test(ch))throw new Error('Unexpected characters after closing quote');}
    else field+=ch;
    if(field.length>4096)throw new Error('CSV field limit exceeded');
  }
  if(quoted)throw new Error('Unclosed CSV quote');
  if(row.length||field.length||closed)pushRow();
  if(!records.length)return {headers:[],rows:[]};
  const [headers,...rows]=records;
  if(rows.some(r=>r.length!==headers.length))throw new Error('CSV row column count does not match header');
  return {headers,rows};
}

// ─── 2. Header Normalisation & Alias Table ────────────────────────────────────

export function normaliseHeader(raw) {
  return String(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export const ALIAS_TABLE = new Map([
  // id
  ['id',              'id'],
  ['productid',       'id'],
  ['sku',             'id'],
  ['itemid',          'id'],
  ['code',            'id'],
  // name
  ['name',            'name'],
  ['productname',     'name'],
  ['description',     'name'],
  ['item',            'name'],
  ['title',           'name'],
  // unit
  ['unit',            'unit'],
  ['uom',             'unit'],
  ['measure',         'unit'],
  ['unitofmeasure',   'unit'],
  // unitPrice
  ['unitprice',       'unitPrice'],
  ['price',           'unitPrice'],
  ['cost',            'unitPrice'],
  ['rate',            'unitPrice'],
  ['listprice',       'unitPrice'],
  // currency
  ['currency',        'currency'],
  ['currencycode',    'currency'],
  ['curr',            'currency'],
  ['iso',             'currency'],
  // taxRate
  ['taxrate',         'taxRate'],
  ['tax',             'taxRate'],
  ['vat',             'taxRate'],
  ['vatrate',         'taxRate'],
  // category
  ['category',        'category'],
  ['cat',             'category'],
  ['group',           'category'],
  ['productcategory', 'category'],
  ['productgroup',    'category'],
  // source
  ['source',          'source'],
  ['supplier',        'source'],
  ['vendor',          'source'],
  ['origin',          'source'],
  ['ref',             'source'],
  // lastVerified
  ['lastverified',    'lastVerified'],
  ['verifieddate',    'lastVerified'],
  ['updated',         'lastVerified'],
  ['date',            'lastVerified'],
]);

// ─── 3. Header Mapping ────────────────────────────────────────────────────────

export function buildMapping(headers) {
  return headers.map(raw => ({
    raw,
    canonical: ALIAS_TABLE.get(normaliseHeader(raw)) ?? '(ignore)',
  }));
}

export function applyMapping(rows, mapping) {
  const selected=mapping.filter(m=>m.canonical!=='(ignore)').map(m=>m.canonical);
  if(new Set(selected).size!==selected.length || selected.some(f=>!CANONICAL_FIELDS.includes(f)))throw new Error('Duplicate or unsupported column mapping');
  if(rows.some(row=>row.length!==mapping.length))throw new Error('Row width differs from mapping');
  return rows.map(row => {
    const record = {};
    mapping.forEach(({ canonical }, i) => {
      if (canonical !== '(ignore)') {
        record[canonical] = row[i] ?? '';
      }
    });
    return record;
  });
}

// ─── 4. Row Validation ────────────────────────────────────────────────────────

const ID_ALLOWLIST = /^[A-Za-z0-9\-_]+$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/i;

/**
 * Determine the majority currency in a batch for mixed-currency detection.
 * Returns the most common currency string, or null if batch is empty.
 */
function getMajorityCurrency(allIds_unused, records) {
  const freq = new Map();
  for (const r of records) {
    if (r.currency) {
      const c = r.currency.trim().toUpperCase();
      freq.set(c, (freq.get(c) ?? 0) + 1);
    }
  }
  if (freq.size === 0) return null;
  let max = 0, majority = null;
  for (const [k, v] of freq) {
    if (v > max) { max = v; majority = k; }
  }
  return majority;
}

export function validateRow(record, existingCatalog, allIdsInBatch) {
  const errors = [];
  const warnings = [];

  // Strict decimal syntax; reject partial numbers, commas, exponent notation and unsafe cents.
  const rawPrice = String(record.unitPrice ?? '').trim();
  let unitPrice = null;
  if (/^-?\d+(?:\.\d{1,2})?$/.test(rawPrice) && rawPrice.length <= 16) {
    const cents=toCents(rawPrice);
    if(Number.isSafeInteger(cents) && Math.abs(cents)<=100000000000) unitPrice=fromCents(cents);
    else errors.push('unitPrice exceeds supported range');
  } else errors.push('unitPrice must be an explicit decimal with at most two decimal places');

  // Preserve legacy fraction/percent inputs, but never silently interpret the boundary 1.
  const rawTax = String(record.taxRate ?? '').trim();
  let taxRate = NaN;
  const explicitPercent = rawTax.endsWith('%');
  const taxNumber = explicitPercent ? rawTax.slice(0,-1) : rawTax;
  if (/^\d+(?:\.\d{1,6})?$/.test(taxNumber) && taxNumber.length<=12) {
    const parsedTax=Number(taxNumber);
    if(!explicitPercent && parsedTax===1) errors.push('Ambiguous tax rate 1: use 1% or 100% explicitly');
    else if(parsedTax<=100)taxRate=explicitPercent || parsedTax>1 ? parsedTax/100 : parsedTax;
  }
  if(!Number.isFinite(taxRate) && !errors.some(e=>e.startsWith('Ambiguous tax')))errors.push('taxRate must be a decimal from 0 to 100 or an explicit percentage');

  // Build product object for validateProduct()
  const product = {
    id: (record.id ?? '').trim(),
    name: (record.name ?? '').trim(),
    unit: (record.unit ?? 'unit').trim(),
    unitPrice: unitPrice !== null ? unitPrice : undefined,
    currency: (record.currency ?? '').trim().toUpperCase(),
    taxRate,
    category: (record.category ?? '').trim(),
    source: (record.source ?? '').trim(),
    lastVerified: (record.lastVerified ?? '').trim(),
  };

  // Run validateProduct() checks
  const vpErrors = validateCatalogFields({ ...product, unitPrice: unitPrice ?? -1 });
  // Only include errors from validateProduct that aren't about negative price
  // (we handle price sign ourselves below)
  for (const e of vpErrors) {
    if (e.includes('negative')) continue;
    if (e.startsWith('Tax rate') && !Number.isFinite(taxRate)) continue;
    if (e.startsWith('Unit price') && unitPrice===null) continue;
    errors.push(e);
  }

  // id character allowlist
  if (product.id && !ID_ALLOWLIST.test(product.id)) {
    errors.push(`id "${product.id}" contains invalid characters (only A-Z, 0-9, hyphen, underscore allowed)`);
  }

  // currency pattern
  if (product.currency && !CURRENCY_PATTERN.test(product.currency) && !errors.some(e=>e.startsWith('Invalid currency'))) {
    errors.push(`currency "${product.currency}" is not a valid 3-letter ISO code`);
  }

  // Price checks
  if (unitPrice !== null) {
    if (unitPrice < 0) {
      errors.push('unitPrice cannot be negative');
    } else if (unitPrice === 0) {
      warnings.push('unitPrice is zero — please verify this is intentional');
    }
  }

  // Duplicate id within batch
  const id = product.id;
  if (id && allIdsInBatch.filter(x => x.toLowerCase() === id.toLowerCase()).length > 1) {
    errors.push(`Duplicate id "${id}" found in this CSV — each product must have a unique id`);
  }

  // Existing catalog id → Warning (update, not error)
  if(id && existingCatalog.some(p=>p.id.toLowerCase()===id.toLowerCase()&&p.id!==id))errors.push('Product ID differs only by case from an existing ID');
  const existingMatch = id && existingCatalog.some(p => p.id === id);
  if (existingMatch && !errors.some(e => e.includes('Duplicate'))) {
    warnings.push(`id "${id}" already exists in the catalog — this row will overwrite the existing entry`);
  }

  // Determine status
  let status;
  if (errors.length > 0) {
    status = 'Error';
  } else if (warnings.length > 0) {
    status = 'Warning';
  } else {
    status = 'Valid';
  }

  return { record, product, errors, warnings, status };
}

/**
 * Validate an entire batch, adding mixed-currency warnings after individual row checks.
 * Returns ValidatedRow[] with mixed-currency warnings injected.
 */
export function validateBatch(records, existingCatalog) {
  const allIds = records.map(r => (r.id ?? '').trim());

  // First pass: individual validation
  const validated = records.map(r => validateRow(r, existingCatalog, allIds));

  // Mixed-currency detection: collect unique currencies from non-error rows
  const currencies = records
    .map(r => (r.currency ?? '').trim().toUpperCase())
    .filter(c => CURRENCY_PATTERN.test(c));

  const uniqueCurrencies = new Set(currencies);
  if (uniqueCurrencies.size > 1) {
    // Find majority
    const freq = new Map();
    for (const c of currencies) freq.set(c, (freq.get(c) ?? 0) + 1);
    let max = 0, majority = null;
    for (const [k, v] of freq) { if (v > max) { max = v; majority = k; } }

    // Add warning to rows whose currency is not majority
    for (let i = 0; i < validated.length; i++) {
      const rowCurrency = (records[i].currency ?? '').trim().toUpperCase();
      if (CURRENCY_PATTERN.test(rowCurrency) && rowCurrency !== majority) {
        if (!validated[i].warnings.some(w => w.includes('mixed'))) {
          validated[i].warnings.push(`Mixed currencies detected: this row uses ${rowCurrency} but the majority is ${majority}`);
          if (validated[i].status === 'Valid') validated[i].status = 'Warning';
        }
      }
    }

    // If all currencies are unique (all minority), warn all
    if (max === 1) {
      for (let i = 0; i < validated.length; i++) {
        const rowCurrency = (records[i].currency ?? '').trim().toUpperCase();
        if (CURRENCY_PATTERN.test(rowCurrency)) {
          if (!validated[i].warnings.some(w => w.includes('mixed'))) {
            validated[i].warnings.push(`Mixed currencies detected in this CSV`);
            if (validated[i].status === 'Valid') validated[i].status = 'Warning';
          }
        }
      }
    }
  }

  return validated;
}

// ─── 5. Merge ─────────────────────────────────────────────────────────────────

function applySourceTag(product, tag) {
  const existing = product.source ? String(product.source).trim() : '';
  const newSource = existing ? `${existing}; ${tag}` : tag;
  return { ...product, source: newSource, claimedLastVerified: product.lastVerified || '', lastVerified: '', importedAt: new Date().toISOString().slice(0, 10), provenanceStatus: 'IMPORTED_UNVERIFIED' };
}

export function executeMerge(batch, currentCatalog, filename) {
  if(!Array.isArray(batch)||batch.length===0||batch.length>2000)throw new Error('Invalid import batch');
  const seen=new Set();
  for(const p of batch){
    const id=p?.id;
    if(typeof id!=='string'||!ID_ALLOWLIST.test(id)||seen.has(id.toLowerCase())||currentCatalog.some(x=>x.id.toLowerCase()===id.toLowerCase()&&x.id!==id))throw new Error('Invalid or duplicate import ID');
    if(validateCatalogFields(p).length||p.unitPrice>1000000000||!Number.isSafeInteger(toCents(p.unitPrice)))throw new Error('Invalid import row');
    seen.add(id.toLowerCase());
  }
  const today = new Date().toISOString().slice(0, 10);
  const tag = `Imported from ${filename} on ${today}`;
  const patchMap = new Map(batch.map(r => [r.id, r]));
  const updated = currentCatalog.map(existing =>
    patchMap.has(existing.id)
      ? applySourceTag(patchMap.get(existing.id), tag)
      : existing
  );
  const existingIds = new Set(currentCatalog.map(p => p.id));
  const added = batch
    .filter(r => !existingIds.has(r.id))
    .map(r => applySourceTag(r, tag));
  return [...updated, ...added];
}

// ─── 6. UI Wizard ─────────────────────────────────────────────────────────────

const CANONICAL_FIELDS = ['id', 'name', 'unit', 'unitPrice', 'currency', 'taxRate', 'category', 'source', 'lastVerified', '(ignore)'];

/**
 * Mount the CSV importer wizard into rootEl.
 * @param {HTMLElement} rootEl   - container element in the DOM
 * @param {Array}       catalog  - current catalog array from state
 * @param {Function}    dispatch - store.dispatch
 * @param {Function}    showToast
 * @param {Function}    escHtml  - injected to avoid circular import
 * @param {Function}    rerenderCatalog - called after successful merge
 */
export function mountImporter(rootEl, catalog, dispatch, showToast, escHtml, rerenderCatalog) {
  if (!rootEl) return;

  // Phase state
  let importerState = {
    phase: 'idle',
    filename: null,
    rawText: null,
    headers: [],
    mapping: [],
    validatedRows: [],
    errorMessage: null,
  };

  function render() {
    switch (importerState.phase) {
      case 'mapping': renderMappingStep(); break;
      case 'preview': renderPreviewStep(); break;
      default: rootEl.innerHTML = '';
    }
    if (importerState.phase === 'mapping' || importerState.phase === 'preview') rootEl.scrollIntoView?.({block:'start',behavior:'instant'});
  }

  function close() {
    fileInput.remove();
    rootEl.innerHTML = '';
    importerState = { ...importerState, phase: 'idle' };
  }

  // ── File reading ──
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.csv';
  fileInput.style.display = 'none';
  document.body.appendChild(fileInput);

  fileInput.addEventListener('cancel', close);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) { close(); return; }
    fileInput.remove();

    // 2 MB guard
    if (file.size > 2 * 1024 * 1024) {
      showToast(`File "${escHtml(file.name)}" exceeds the 2 MB limit. Please split the file.`, 'error');
      close();
      return;
    }

    importerState.filename = file.name;
    importerState.phase = 'reading';
    rootEl.innerHTML = `<div class="card" style="padding:20px;text-align:center;">
      <div style="font-size:1.5rem;">⏳</div>
      <div>Reading <strong>${escHtml(file.name)}</strong>…</div>
    </div>`;

    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target.result;
      if(!rootEl.isConnected)return;
      let headers, rows;
      try { ({headers,rows}=parseCSV(text)); } catch(err) { showToast(err.message,'error'); close(); return; }
      if (rows.length === 0) {
        showToast('The CSV file contains no data rows (only a header or is empty).', 'warning');
        close();
        return;
      }
      importerState.rawText = text;
      importerState.headers = headers;
      importerState.mapping = buildMapping(headers);
      importerState.phase = 'mapping';
      render();
    };
    reader.onerror = () => {
      showToast('Failed to read the file. Please try again.', 'error');
      close();
    };
    reader.readAsText(file);
    fileInput.value = '';
  });

  // Trigger file picker immediately
  fileInput.click();

  // ── Mapping step ──
  function renderMappingStep() {
    const rows = importerState.mapping.map(({ raw, canonical }, i) => `
      <tr>
        <td style="padding:6px 10px;font-family:monospace;font-size:.87rem;">${escHtml(raw)}</td>
        <td style="padding:6px 10px;">
          <select data-map-idx="${i}" style="width:160px;padding:4px 6px;">
            ${CANONICAL_FIELDS.map(f => `<option value="${escHtml(f)}" ${f === canonical ? 'selected' : ''}>${escHtml(f)}</option>`).join('')}
          </select>
        </td>
      </tr>`).join('');

    rootEl.innerHTML = `
    <div class="card" style="margin-top:16px;">
      <div class="card-header">
        <div>
          <div class="card-title">Column Mapping — ${escHtml(importerState.filename)}</div>
          <div class="card-subtitle">Verify that each CSV column maps to the correct catalog field. Change any mapping with the dropdown.</div>
        </div>
        <button id="csv-cancel-mapping" class="btn btn-secondary btn-sm">✕ Cancel</button>
      </div>
      <div id="csv-mapping-error" style="display:none;color:var(--danger);font-size:.88rem;margin-bottom:8px;"></div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>CSV Column</th><th>Maps to field</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="margin-top:12px;display:flex;gap:8px;">
        <button id="csv-confirm-mapping" class="btn btn-primary">Confirm Mapping →</button>
        <button id="csv-cancel-mapping2" class="btn btn-secondary">Cancel</button>
      </div>
    </div>`;

    document.getElementById('csv-cancel-mapping')?.addEventListener('click', close);
    document.getElementById('csv-cancel-mapping2')?.addEventListener('click', close);
    document.getElementById('csv-confirm-mapping')?.addEventListener('click', () => {
      // Read current dropdown values
      const selects = rootEl.querySelectorAll('[data-map-idx]');
      selects.forEach(sel => {
        importerState.mapping[parseInt(sel.dataset.mapIdx, 10)].canonical = sel.value;
      });

      // Validate id and name are mapped
      const hasId = importerState.mapping.some(m => m.canonical === 'id');
      const hasName = importerState.mapping.some(m => m.canonical === 'name');
      const errEl = document.getElementById('csv-mapping-error');
      if (!hasId || !hasName) {
        const missing = [!hasId && 'id', !hasName && 'name'].filter(Boolean).join(' and ');
        errEl.textContent = `Error: you must map at least one column to "${missing}" before proceeding.`;
        errEl.style.display = 'block';
        return;
      }
      errEl.style.display = 'none';

      // Parse rows
      const { rows } = parseCSV(importerState.rawText);
      try {
        const records = applyMapping(rows, importerState.mapping);
        importerState.validatedRows = validateBatch(records, catalog);
      } catch(err) {errEl.textContent=err.message;errEl.style.display='block';return;}
      importerState.phase = 'preview';
      render();
    });
  }

  // ── Preview step ──
  function renderPreviewStep() {
    const vrows = importerState.validatedRows;
    const validCount   = vrows.filter(r => r.status === 'Valid').length;
    const warnCount    = vrows.filter(r => r.status === 'Warning').length;
    const errorCount   = vrows.filter(r => r.status === 'Error').length;
    const hasErrors    = errorCount > 0;

    const fields = importerState.mapping
      .map(m => m.canonical)
      .filter(f => f !== '(ignore)');

    const statusBadge = (s) => {
      const cls = s === 'Valid' ? 'color:var(--success)' : s === 'Warning' ? 'color:var(--warning)' : 'color:var(--danger)';
      return `<span style="${cls};font-weight:700;">${escHtml(s)}</span>`;
    };

    const tableRows = vrows.map(({ record, product, errors, warnings, status }) => {
      const cells = fields.map(f => {
        const value = product[f];
        const display = f==='taxRate' && Number.isFinite(value) ? `${Number((value*100).toFixed(6))}%` : value == null || (typeof value==='number' && !Number.isFinite(value)) ? String(record[f] ?? '—') : String(value);
        return `<td style="font-size:.82rem;">${escHtml(display)}</td>`;
      }).join('');
      const issues = [...errors.map(e => `<div style="color:var(--danger);font-size:.78rem;">✗ ${escHtml(e)}</div>`),
                      ...warnings.map(w => `<div style="color:var(--warning);font-size:.78rem;">⚠ ${escHtml(w)}</div>`)].join('');
      return `<tr>${cells}<td>${statusBadge(status)}</td><td>${issues || '<span class="text-xs text-muted">—</span>'}</td></tr>`;
    }).join('');

    const headerCells = [...fields.map(f => `<th>${escHtml(f)}</th>`), '<th>Status</th>', '<th>Issues</th>'].join('');

    rootEl.innerHTML = `
    <div class="card" style="margin-top:16px;">
      <div class="card-header">
        <div>
          <div class="card-title">Import Preview — ${escHtml(importerState.filename)}</div>
          <div class="card-subtitle">
            ${escHtml(String(vrows.length))} row${vrows.length !== 1 ? 's' : ''}:
            <span style="color:var(--success);font-weight:700;">${escHtml(String(validCount))} valid</span>,
            <span style="color:var(--warning);font-weight:700;">${escHtml(String(warnCount))} warnings</span>,
            <span style="color:var(--danger);font-weight:700;">${escHtml(String(errorCount))} errors</span>
          </div>
        </div>
        <button id="csv-cancel-preview" class="btn btn-secondary btn-sm">✕ Cancel</button>
      </div>
      <div class="issues-box warning mb-2">Tax: values below 1 are fractions, above 1 are percentages; write 1% or 100% explicitly (bare 1 is rejected). All imported prices remain UNVERIFIED. Importing a file does not verify supplier prices. Existing IDs are replaced only on confirmation; imported rows cannot authorize quotations.</div>
      ${hasErrors ? `<div class="issues-box error mb-2"><div class="issues-box-title" style="color:var(--danger);">🚫 Import blocked — resolve all ${escHtml(String(errorCount))} error${errorCount !== 1 ? 's' : ''} in your CSV before confirming.</div></div>` : ''}
      <div class="table-wrap" style="max-height:420px;overflow-y:auto;">
        <table class="data-table">
          <thead><tr>${headerCells}</tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
      <div style="margin-top:12px;display:flex;gap:8px;align-items:center;">
        <button id="csv-confirm-import" class="btn btn-primary" ${hasErrors ? 'disabled' : ''}>
          ✅ Confirm Import (${escHtml(String(vrows.length))} row${vrows.length !== 1 ? 's' : ''})
        </button>
        <button id="csv-cancel-preview2" class="btn btn-secondary">Cancel</button>
        ${hasErrors ? `<span style="color:var(--danger);font-size:.85rem;">Fix errors to enable import</span>` : ''}
      </div>
    </div>`;

    document.getElementById('csv-cancel-preview')?.addEventListener('click', close);
    document.getElementById('csv-cancel-preview2')?.addEventListener('click', close);

    if (!hasErrors) {
      document.getElementById('csv-confirm-import')?.addEventListener('click', () => {
        const batch = vrows.map(r => r.product);
        if(!rootEl.isConnected)return;
        try {
          const newCatalog=executeMerge(batch,catalog,importerState.filename);
          const added=newCatalog.length-catalog.length;
          const updated=vrows.length-added;
          dispatch(state => {
            if(JSON.stringify(state.catalog)!==JSON.stringify(catalog))throw new Error('Catalog changed; reopen import preview');
            return {...state,catalog:newCatalog};
          });
          showToast(`Import complete: ${added} product${added !== 1 ? 's' : ''} added, ${updated} updated; supplier verification pending.`, 'success');
          close();
          if (typeof rerenderCatalog === 'function') rerenderCatalog();
        } catch (err) {
          showToast('Import failed: ' + err.message, 'error');
        }
      });
    }
  }
}
