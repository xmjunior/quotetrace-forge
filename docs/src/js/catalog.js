/**
 * Product catalog with verified unit prices.
 * Each entry records its data source for full traceability.
 */

export const DEFAULT_CATALOG = [
  {
    id: 'P001',
    name: 'Industrial Safety Helmet',
    unit: 'unit',
    unitPrice: 24.99,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Safety Equipment',
    source: 'Supplier price list v2026-Q4, ref SH-100',
    lastVerified: '2026-11-01',
  },
  {
    id: 'P002',
    name: 'High-Visibility Vest (Class 3)',
    unit: 'unit',
    unitPrice: 18.50,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Safety Equipment',
    source: 'Supplier price list v2026-Q4, ref HV-300',
    lastVerified: '2026-11-01',
  },
  {
    id: 'P003',
    name: 'Steel-Toe Safety Boot',
    unit: 'pair',
    unitPrice: 89.00,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Footwear',
    source: 'Supplier price list v2026-Q4, ref SB-220',
    lastVerified: '2026-11-01',
  },
  {
    id: 'P004',
    name: 'Nitrile Gloves (box of 100)',
    unit: 'box',
    unitPrice: 12.75,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Hand Protection',
    source: 'Distributor catalogue #DC2026, pg. 44',
    lastVerified: '2026-10-15',
  },
  {
    id: 'P005',
    name: 'Ear Protection Earmuffs (NRR 25)',
    unit: 'unit',
    unitPrice: 31.20,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Hearing Protection',
    source: 'Distributor catalogue #DC2026, pg. 61',
    lastVerified: '2026-10-15',
  },
  {
    id: 'P006',
    name: 'Full-Face Respirator Mask',
    unit: 'unit',
    unitPrice: 74.50,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Respiratory Protection',
    source: 'Supplier price list v2026-Q4, ref RM-500',
    lastVerified: '2026-11-01',
  },
  {
    id: 'P007',
    name: 'P100 Filter Cartridge (pair)',
    unit: 'pair',
    unitPrice: 11.40,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Respiratory Protection',
    source: 'Supplier price list v2026-Q4, ref FC-P100',
    lastVerified: '2026-11-01',
  },
  {
    id: 'P008',
    name: 'First Aid Kit – 50 Person',
    unit: 'kit',
    unitPrice: 149.00,
    currency: 'USD',
    taxRate: 0.0,
    category: 'First Aid',
    source: 'Regulatory compliance pricing, OSHA 29 CFR 1910.151',
    lastVerified: '2026-09-01',
  },
  {
    id: 'P009',
    name: 'Safety Data Sheet Binder',
    unit: 'unit',
    unitPrice: 8.95,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Documentation',
    source: 'Office supplies price sheet OS-2026',
    lastVerified: '2026-10-01',
  },
  {
    id: 'P010',
    name: 'Hard-Hat Lamp Clip Mount',
    unit: 'unit',
    unitPrice: 6.50,
    currency: 'USD',
    taxRate: 0.08,
    category: 'Safety Equipment',
    source: 'Supplier price list v2026-Q4, ref LC-010',
    lastVerified: '2026-11-01',
  },
];

/** Look up a product by id or name (case-insensitive partial match). */
export function findProduct(catalog, query) {
  const q = query.trim().toLowerCase();
  return catalog.find(
    (p) =>
      p.id.toLowerCase() === q ||
      p.name.toLowerCase().includes(q)
  ) ?? null;
}

/** Import metadata is NOT a supplier-price verification record.
 * This flag is deliberately independent of a caller-supplied lastVerified date:
 * importing a CSV today cannot certify the price today.
 */
export function isUnverifiedImportProvenance(product) {
  const source = typeof product?.source === 'string' ? product.source.trim() : '';
  const status = typeof product?.provenanceStatus === 'string' ? product.provenanceStatus.trim() : '';
  return /^(?:Imported from|CSV import)(?:\s|$)/i.test(source) ||
    /^(?:IMPORTED_UNVERIFIED|UNVERIFIED_IMPORTED)$/i.test(status);
}

/** Validate a catalog entry. Returns array of error strings. */
export function validateCatalogFields(product) {
  const errors = [];
  if (!product.id || product.id.trim() === '') errors.push('Missing product ID');
  if (!product.name || product.name.trim() === '') errors.push('Missing product name');
  if (typeof product.unitPrice !== 'number' || !Number.isFinite(product.unitPrice))
    errors.push('Unit price must be a finite number');
  else if (product.unitPrice < 0) errors.push('Unit price cannot be negative');
  if (
    typeof product.taxRate !== 'number' ||
    !Number.isFinite(product.taxRate) ||
    product.taxRate < 0 ||
    product.taxRate > 1
  )
    errors.push('Tax rate must be between 0 and 1');
  if (typeof product.currency !== 'string' || !/^[A-Z]{3}$/i.test(product.currency.trim()))
    errors.push('Invalid currency: must be a 3-letter ISO code');
  return errors;
}

export function validateProduct(product) {
  const errors = validateCatalogFields(product);
  if (typeof product.source !== 'string' || !product.source.trim())
    errors.push('Missing catalog price source: unverified price cannot be approved as verified');
  if (isUnverifiedImportProvenance(product))
    errors.push('CSV import metadata is not verified supplier-price evidence');
  if (typeof product.lastVerified !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(product.lastVerified))
    errors.push('Missing or invalid catalog source verification date');
  return errors;
}
