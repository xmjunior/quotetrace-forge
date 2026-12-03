/**
 * Natural-language request parser.
 * Deterministic local rules — no AI/external API calls.
 * Extracts product references, quantities, ambiguity flags, and requested currency.
 */

/** Exact number words only (ambiguous words like "some", "a few", "several" are NEVER mapped to numbers). */
const EXACT_NUMBER_WORDS = {
  'twenty-five': 25,
  'twenty five': 25,
  'one dozen': 12,
  'a dozen': 12,
  dozen: 12,
  hundred: 100,
  ninety: 90,
  eighty: 80,
  seventy: 70,
  sixty: 60,
  fifty: 50,
  forty: 40,
  thirty: 30,
  twenty: 20,
  nineteen: 19,
  eighteen: 18,
  seventeen: 17,
  sixteen: 16,
  fifteen: 15,
  fourteen: 14,
  thirteen: 13,
  twelve: 12,
  eleven: 11,
  ten: 10,
  nine: 9,
  eight: 8,
  seven: 7,
  six: 6,
  five: 5,
  four: 4,
  three: 3,
  two: 2,
  one: 1,
};

const EXACT_WORD_PATTERNS = Object.entries(EXACT_NUMBER_WORDS).map(([word, value]) => ({
  word,
  value,
  regex: new RegExp(`\\b${escapeRegex(word)}\\b`, 'gi'),
}));

/** Ambiguous quantity phrases that must NEVER silently turn into concrete counts. */
const AMBIGUOUS_PATTERNS = [
  /\b(\d[\d,]*\s*(?:-|to|or)\s*\d[\d,]*)\b/i,
  /\b((?:approx\.?|approximately|about|around|roughly|maybe|circa)\s+\d[\d,]*)\b/i,
  /(~\s*\d[\d,]*)/i,
  /\b(a\s+couple\s+of|a\s+couple|couple\s+of|a\s+few|a\s+bunch\s+of|a\s+handful\s+of|some|several|few|many|various|assorted|multiple|numerous|tbd|tba|unsure|unknown)\b/i,
];

const UNIT_WORDS = 'boxes?|pairs?|units?|sets?|kits?|pieces?|rolls?|bags?|packs?|cartons?|cases?|bundles?|binders?|mounts?|clips?|masks?|helmets?|vests?|boots?|gloves?|earmuffs?|cartridges?|filters?';
const CONTAINER_UNITS = 'boxes?|pairs?|units?|sets?|kits?|pieces?|rolls?|bags?|packs?|cartons?|cases?|bundles?';

/** Built-in product keyword rules (ordered longest/most-specific first within each product). */
const KEYWORD_RULES = [
  {
    productId: 'P001',
    patterns: [
      /\bindustrial\s+safety\s+helmets?\b/gi,
      /\bsafety\s+helmets?\b/gi,
      /\bhard[- ]?hats?\b/gi,
      /\bhelmets?\b/gi,
    ],
  },
  {
    productId: 'P002',
    patterns: [
      /\bhigh[- ]visibility\s+vests?(?:\s*\(\s*class\s*\d+\s*\))?/gi,
      /\bvisibility\s+vests?\b/gi,
      /\bhigh[- ]vis\s+vests?\b/gi,
      /\bhigh[- ]vis\b/gi,
      /\bvests?\b/gi,
    ],
  },
  {
    productId: 'P003',
    patterns: [
      /\bsteel[- ]toe\s+safety\s+boots?\b/gi,
      /\bsteel[- ]toe\s+boots?\b/gi,
      /\bsafety\s+boots?\b/gi,
      /\bsteel[- ]toe\b/gi,
      /\bboots?\b/gi,
    ],
  },
  {
    productId: 'P004',
    patterns: [
      /\bnitrile\s+gloves?(?:\s*\(\s*box\s+of\s+\d+\s*\))?/gi,
      /\bgloves?\b/gi,
      /\bnitrile\b/gi,
    ],
  },
  {
    productId: 'P005',
    patterns: [
      /\bear\s+protection\s+earmuffs?(?:\s*\(\s*nrr\s*\d+\s*\))?/gi,
      /\bhearing\s+protection\s+earmuffs?\b/gi,
      /\bearmuffs?(?:\s*\(\s*nrr\s*\d+\s*\))?/gi,
      /\bear\s+muffs?\b/gi,
      /\bhearing\s+protection\b/gi,
      /\bear\s+protection\b/gi,
    ],
  },
  {
    productId: 'P006',
    patterns: [
      /\bfull[- ]face\s+respirator\s+masks?\b/gi,
      /\bfull[- ]face\s+respirators?\b/gi,
      /\brespirator\s+masks?\b/gi,
      /\bfull[- ]face\s+masks?\b/gi,
      /\brespirators?\b/gi,
      /\bface\s+masks?\b/gi,
    ],
  },
  {
    productId: 'P007',
    patterns: [
      /\bp100\s+filter\s+cartridges?(?:\s*\(\s*pair\s*\))?/gi,
      /\bp100\s+filters?\b/gi,
      /\bp100\s+cartridges?\b/gi,
      /\bfilter\s+cartridges?\b/gi,
      /\bp100\b/gi,
      /\bcartridges?\b/gi,
    ],
  },
  {
    productId: 'P008',
    patterns: [
      /\bfirst[- ]aid\s+kits?(?:\s*(?:[-–]\s*\d+\s*person|\(\s*\d+\s*person\s*\)))?/gi,
      /\bfirst[- ]aid\b/gi,
      /\bmedical\s+kits?\b/gi,
      /\baid\s+kits?\b/gi,
    ],
  },
  {
    productId: 'P009',
    patterns: [
      /\bsafety\s+data\s+sheet\s+binders?\b/gi,
      /\bsafety\s+data\s+sheets?\b/gi,
      /\bsds\s+binders?\b/gi,
      /\bsds\b/gi,
      /\bbinders?\b/gi,
    ],
  },
  {
    productId: 'P010',
    patterns: [
      /\bhard[- ]hat\s+lamp\s+clip\s+mounts?\b/gi,
      /\blamp\s+clip\s+mounts?\b/gi,
      /\blamp\s+clips?\b/gi,
      /\bhat\s+lamps?\b/gi,
      /\bhead[- ]?lamp\s+mounts?\b/gi,
    ],
  },
];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strip/mask product codes, model references, pack-size parentheticals,
 * and technical spec numbers so they can NEVER be mistaken for quantities.
 */
function stripNonQuantityTokens(segment) {
  let s = segment;

  // Parenthetical specs/pack counts like (box of 100), (50 person), (Class 3), (NRR 25)
  s = s.replace(/\(\s*(?:box|pack|case|bag|carton|bundle|roll|set|kit|pair)s?\s+of\s+\d+\s*\)/gi, ' ');
  s = s.replace(/\(\s*(?:class|type|grade|level|size|nrr)\s*[-:]?\s*\d+\s*\)/gi, ' ');
  s = s.replace(/\(\s*\d+\s*[- ]?(?:person|people|pack|pk|count|ct)\s*\)/gi, ' ');

  // "10 boxes of 100" -> keep "10 boxes of" and strip the pack size "100"
  s = s.replace(
    new RegExp(`(\\b\\d[\\d,]*\\s+(?:${CONTAINER_UNITS})\\s+of)\\s+\\d[\\d,]*\\b`, 'gi'),
    '$1 '
  );

  // Currency/price literals like $25.00, €10, USD 25
  s = s.replace(/[$€£¥]\s*\d[\d,]*(?:\.\d+)?/g, ' ');
  s = s.replace(/\b(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|MXN|BRL)\s*\d[\d,]*(?:\.\d+)?\b/gi, ' ');

  // Technical spec phrases: Class 3, NRR 25, OSHA 29 CFR 1910.151, Type 1, Size 10, pg. 44
  s = s.replace(/\b(?:class|type|grade|level|size|nrr|ansi|osha|cfr|iso|en|pg\.?|page|ref\.?|sku|model|part|no\.?|item|ver\.?|v)\s*[-:#]?\s*\d+(?:\.\d+)*\b/gi, ' ');

  // Hyphenated alphanumeric codes: SH-100, HV-300, FC-P100, OS-2026, 50-person, 100-pack
  s = s.replace(/\b[a-z]+-\d+[a-z0-9-]*\b/gi, ' ');
  s = s.replace(/\b\d+-[a-z][a-z0-9-]*\b/gi, ' ');

  // Alphanumeric product/model codes: P100, P001, N95, KN95, 3M, DC2026
  s = s.replace(/\b[a-z]+\d+[a-z0-9]*\b/gi, ' ');
  s = s.replace(/\b\d+[a-z]+[a-z0-9]*\b/gi, ' ');

  // Non-order measurements / headcounts: 25 workers, 50 person, 5 mil, 10 mm
  s = s.replace(/\b\d[\d,]*\s+(?:person|people|workers?|employees?|staff|crew|days?|weeks?|months?|years?|hours?|mil|mm|cm|m|inch|inches|ft|oz|lbs?|kg|g|ml|l|volts?|watts?)\b/gi, ' ');

  return s;
}

/**
 * Find all non-overlapping product mentions in requestText with exact character spans.
 */
function findProductMentions(requestText, catalog) {
  const candidates = [];

  // Build dynamic exact/flexible patterns from catalog names first (highest specificity)
  for (const product of catalog) {
    const tokens = product.name
      .replace(/[()–—]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    // Exact catalog name with flexible whitespace (handles wrapped lines like "safety data\nsheet binder")
    const exactFlex = product.name
      .trim()
      .split(/\s+/)
      .map(escapeRegex)
      .join('\\s+');
    if (exactFlex) {
      const re = new RegExp(`(?<!\\w)${exactFlex}s?(?!\\w)`, 'gi');
      for (const m of requestText.matchAll(re)) {
        candidates.push({
          start: m.index,
          end: m.index + m[0].length,
          rawText: m[0],
          productId: product.id,
          product,
          matchKind: 'exact',
          priority: 100 + m[0].length,
        });
      }
    }

    // Also match base catalog name without parenthetical/dash suffix (e.g. "Nitrile Gloves", "First Aid Kit")
    const baseName = product.name.replace(/\s*(?:\([^)]*\)|[–—-]\s*\d+.*)$/, '').trim();
    if (baseName && baseName.toLowerCase() !== product.name.toLowerCase() && baseName.length >= 4) {
      const baseFlex = baseName
        .split(/\s+/)
        .map(escapeRegex)
        .join('\\s+');
      const re = new RegExp(`(?<!\\w)${baseFlex}s?(?!\\w)`, 'gi');
      for (const m of requestText.matchAll(re)) {
        candidates.push({
          start: m.index,
          end: m.index + m[0].length,
          rawText: m[0],
          productId: product.id,
          product,
          matchKind: 'exact',
          priority: 90 + m[0].length,
        });
      }
    }

    // Match explicit catalog ID mention (e.g., "5 x P001" or "P007")
    if (product.id && tokens.length > 0) {
      const idRe = new RegExp(`\\b${escapeRegex(product.id)}\\b`, 'gi');
      for (const m of requestText.matchAll(idRe)) {
        candidates.push({
          start: m.index,
          end: m.index + m[0].length,
          rawText: m[0],
          productId: product.id,
          product,
          matchKind: 'exact',
          priority: 85 + m[0].length,
        });
      }
    }
  }

  // Keyword rules for catalog products
  for (const rule of KEYWORD_RULES) {
    const product = catalog.find((p) => p.id === rule.productId);
    if (!product) continue;
    for (const pattern of rule.patterns) {
      pattern.lastIndex = 0;
      for (const m of requestText.matchAll(pattern)) {
        candidates.push({
          start: m.index,
          end: m.index + m[0].length,
          rawText: m[0],
          productId: product.id,
          product,
          matchKind: 'keyword',
          priority: 50 + m[0].length,
        });
      }
    }
  }

  // Sort by priority desc, then longer span desc, then earlier start asc
  candidates.sort((a, b) =>
    b.priority - a.priority ||
    (b.end - b.start) - (a.end - a.start) ||
    a.start - b.start
  );

  // Select non-overlapping spans
  const selected = [];
  for (const cand of candidates) {
    const overlaps = selected.some(
      (s) => cand.start < s.end && cand.end > s.start
    );
    if (!overlaps) {
      selected.push(cand);
    }
  }

  // Order by text position
  selected.sort((a, b) => a.start - b.start);

  // Merge adjacent mentions of the SAME product with only whitespace/modifiers between them
  // (e.g. "P001 industrial safety helmet" -> single mention)
  const merged = [];
  for (const m of selected) {
    const prev = merged[merged.length - 1];
    if (prev && prev.productId === m.productId) {
      const between = requestText.slice(prev.end, m.start);
      if (/^[\s\-–:/()]*$/.test(between)) {
        prev.end = m.end;
        prev.rawText = requestText.slice(prev.start, prev.end);
        if (m.matchKind === 'exact') prev.matchKind = 'exact';
        continue;
      }
    }
    merged.push(m);
  }

  return merged;
}

/**
 * Isolate the clause immediately preceding a product mention.
 */
/** Protect decimal dots and thousands commas from clause delimiters. */
function protectNumericPunctuation(text) {
  return text.replace(/(?<=\d)\.(?=\d)/g, '\uE010').replace(/(?<=\d),(?=\d)/g, '\uE011');
}
function restoreNumericPunctuation(text) {
  return text.replace(/\uE010/g, '.').replace(/\uE011/g, ',');
}

/** Negative buying instructions are exclusions, not items to invoice. */
function isExplicitExclusion(leftClause) {
  return /\b(?:do\s+not\s+(?:include|add|quote|order|supply|bill)|don'?t\s+(?:include|add|quote|order|supply|bill)|exclude(?:d|s|ing)?|without|but\s+not)\b/i.test(leftClause)
    || /(?:^|\s)no\s+(?:-?\d[\d,]*)?\s*$/i.test(leftClause);
}

/** Decimal counts are not silently rounded to whole product units. */
function unsafeNumericQuantity(cleaned) {
  const decimal = cleaned.match(/(?:^|[^\w])(-?\d+\.\d+)(?!\w)/);
  if (decimal) return decimal[1];
  const europeanDecimal = cleaned.match(/(?:^|[^\w])(-?\d{1,3},\d{1,2})(?!\d)/);
  return europeanDecimal?.[1] ?? null;
}

function isolateLeftClause(rawBefore) {
  // Cut at blank lines or explicit bullet starts
  let seg = rawBefore.split(/\r?\n\s*\r?\n|\r?\n\s*[-*•]\s*/).pop() ?? rawBefore;

  // Replace remaining single newlines with spaces so wrapped prose stays intact
  seg = seg.replace(/[\r\n\t]+/g, ' ').replace(/  +/g, ' ');

  // Cut at sentence/clause delimiters and item connectors
  seg = protectNumericPunctuation(seg).split(/[.!?;,]+|\b(?:and|with|plus|also)\b/i).pop() ?? seg;
  seg = restoreNumericPunctuation(seg);

  // Cut after request-intro phrases so headcounts earlier in the sentence don't leak
  const introSplit = seg.split(
    /\b(?:we\s+need|we\s+want|we\s+require|need|want|require|please\s+send(?:\s+us)?|send\s+us|please\s+quote(?:\s+for)?|quote\s+for|looking\s+for|order(?:ing)?)\b/i
  );
  seg = introSplit.pop() ?? seg;

  return seg.trim();
}

/**
 * Isolate the short clause immediately following a product mention (before next item/clause).
 */
function isolateRightClause(rawAfter) {
  let seg = protectNumericPunctuation(rawAfter).split(/\r?\n|[.!?;,]+|\b(?:and|with|plus|also)\b/i)[0] ?? '';
  return restoreNumericPunctuation(seg).replace(/\s+/g, ' ').trim();
}

function detectAmbiguity(clause) {
  for (const pattern of AMBIGUOUS_PATTERNS) {
    const m = clause.match(pattern);
    if (m) return (m[1] ?? m[0]).trim();
  }
  return null;
}

function extractQuantityFromLeft(leftClause) {
  if (!leftClause) {
    return { quantity: null, ambiguousPhrase: null };
  }

  // First check explicit ambiguity (e.g., "some", "a few", "10-15", "about 10")
  const ambiguous = detectAmbiguity(leftClause);
  const cleaned = stripNonQuantityTokens(leftClause).replace(/\s+/g, ' ').trim();
  const unsafeNumber = unsafeNumericQuantity(cleaned);
  if (unsafeNumber) return { quantity: null, ambiguousPhrase: unsafeNumber };

  // Check if ambiguity is a range or approximation — always treat as ambiguous even though digits exist
  if (ambiguous && /\d/.test(ambiguous)) {
    return { quantity: null, ambiguousPhrase: ambiguous };
  }

  // 1. Explicit "<number> <unit> (of)?" pattern closest to product
  const unitRe = new RegExp(
    `(?:^|\\s)(-?\\d[\\d,]*)\\s*(?:x|×)?\\s*(?:${CONTAINER_UNITS})(?:\\s+of)?(?:\\s+[a-z-]+){0,3}\\s*$`,
    'i'
  );
  const unitMatch = cleaned.match(unitRe);
  if (unitMatch) {
    const n = parseInt(unitMatch[1].replace(/,/g, ''), 10);
    if (!Number.isNaN(n)) return { quantity: n, ambiguousPhrase: null };
  }

  // 2. Explicit multiplier like "10 x" or "10 ×" or "qty 10"
  const multMatch = cleaned.match(/(?:^|\s)(?:qty\.?|quantity)?\s*[:=]?\s*(-?\d[\d,]*)\s*(?:x|×)?\s*$/i);
  if (multMatch) {
    const n = parseInt(multMatch[1].replace(/,/g, ''), 10);
    if (!Number.isNaN(n)) return { quantity: n, ambiguousPhrase: null };
  }

  // 3. Standalone integer remaining in cleaned left clause (take the closest/last one)
  const digits = [...cleaned.matchAll(/(?:^|[\s(])(-?\d[\d,]*)(?=$|[\s)])/g)];
  if (digits.length > 0) {
    const last = digits[digits.length - 1];
    const n = parseInt(last[1].replace(/,/g, ''), 10);
    if (!Number.isNaN(n)) return { quantity: n, ambiguousPhrase: null };
  }

  // 4. Exact number words with strict word boundaries (take closest/last match)
  let bestIdx = -1;
  let bestVal = null;
  for (const { value, regex } of EXACT_WORD_PATTERNS) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(cleaned)) !== null) {
      if (m.index > bestIdx) {
        bestIdx = m.index;
        bestVal = value;
      }
    }
  }
  if (bestVal !== null) {
    return { quantity: bestVal, ambiguousPhrase: null };
  }

  // 5. If vague quantifier like "some", "a few", "several" was present, report ambiguity
  if (ambiguous) {
    return { quantity: null, ambiguousPhrase: ambiguous };
  }

  return { quantity: null, ambiguousPhrase: null };
}

function extractQuantityFromRight(rightClause) {
  if (!rightClause) return { quantity: null, ambiguousPhrase: null };

  // Strip pack/spec parentheticals first so "(50 person)", "(Class 3)", "(box of 100)", "(NRR 25)" are ignored
  const cleaned = stripNonQuantityTokens(rightClause).replace(/\s+/g, ' ').trim();
  if (!cleaned) return { quantity: null, ambiguousPhrase: null };
  const unsafeNumber = unsafeNumericQuantity(cleaned);
  if (unsafeNumber) return { quantity: null, ambiguousPhrase: unsafeNumber };

  const ambiguous = detectAmbiguity(cleaned);
  if (ambiguous && /\d/.test(ambiguous)) {
    return { quantity: null, ambiguousPhrase: ambiguous };
  }

  // Only accept explicit post-item quantity formats:
  // e.g. ": 10", "- 10", "x 10", "× 10", "qty 10", "(10 pairs)", "(10 boxes)", "(10)"
  const explicitPatterns = [
    new RegExp(`^\\(\\s*(-?\\d[\\d,]*)\\s*(?:${UNIT_WORDS})?\\s*\\)`, 'i'),
    new RegExp(`^(?:[:=–—-]|x|×|qty\\.?|quantity)\\s*(-?\\d[\\d,]*)\\b`, 'i'),
    new RegExp(`^(-?\\d[\\d,]*)\\s+(?:${CONTAINER_UNITS})\\b`, 'i'),
  ];

  for (const re of explicitPatterns) {
    const m = cleaned.match(re);
    if (m) {
      const n = parseInt(m[1].replace(/,/g, ''), 10);
      if (!Number.isNaN(n)) return { quantity: n, ambiguousPhrase: null };
    }
  }

  if (ambiguous) {
    return { quantity: null, ambiguousPhrase: ambiguous };
  }

  return { quantity: null, ambiguousPhrase: null };
}

/**
 * Extract explicitly requested currency (e.g. "Please quote in EUR", "prices in GBP").
 * Returns 3-letter uppercase ISO currency code or null.
 */
export function extractRequestedCurrency(requestText) {
  if (!requestText || typeof requestText !== 'string') return null;

  const isoList = 'USD|EUR|GBP|CAD|AUD|JPY|CHF|MXN|BRL';
  const patterns = [
    new RegExp(`\\b(?:quote|quoted|price|priced|pricing|bill|billed|invoice|invoiced|pay|payable|currency|totals?)\\s*(?:in|is|:)?\\s*(${isoList})\\b`, 'i'),
    new RegExp(`\\bin\\s+(${isoList})\\b`, 'i'),
    new RegExp(`\\b(${isoList})\\s+(?:quote|quotation|pricing|prices|currency)\\b`, 'i'),
  ];

  for (const re of patterns) {
    const m = requestText.match(re);
    if (m) return m[1].toUpperCase();
  }

  const wordMap = [
    { re: /\b(?:euros?)\b/i, code: 'EUR' },
    { re: /\b(?:british\s+pounds?|pounds?\s+sterling)\b/i, code: 'GBP' },
    { re: /\b(?:canadian\s+dollars?)\b/i, code: 'CAD' },
    { re: /\b(?:us\s+dollars?)\b/i, code: 'USD' },
  ];
  for (const { re, code } of wordMap) {
    if (re.test(requestText)) return code;
  }

  return null;
}

/**
 * Tokenise a request string into candidate product mentions with quantities.
 * Returns an array of:
 *   { rawText, productId, productName, quantity, quantityInferred, quantityAmbiguous, ambiguousPhrase, confidence }
 */
export function parseRequest(requestText, catalog) {
  if (!requestText || typeof requestText !== 'string' || !Array.isArray(catalog)) {
    return [];
  }

  const mentions = findProductMentions(requestText, catalog);
  const results = [];

  for (let i = 0; i < mentions.length; i++) {
    const m = mentions[i];
    const prevEnd = i > 0 ? mentions[i - 1].end : 0;
    const nextStart = i + 1 < mentions.length ? mentions[i + 1].start : requestText.length;

    const rawBefore = requestText.slice(Math.max(prevEnd, m.start - 120), m.start);
    const rawAfter = requestText.slice(m.end, Math.min(nextStart, m.end + 50));

    const leftClause = isolateLeftClause(rawBefore);
    const rightClause = isolateRightClause(rawAfter);

    // Never include a specifically excluded product in the billable lines.
    if (isExplicitExclusion(leftClause)) continue;

    const leftRes = extractQuantityFromLeft(leftClause);
    let qty = leftRes.quantity;
    let ambiguousPhrase = leftRes.ambiguousPhrase;

    if (qty === null && !ambiguousPhrase) {
      const rightRes = extractQuantityFromRight(rightClause);
      qty = rightRes.quantity;
      ambiguousPhrase = rightRes.ambiguousPhrase;
    }

    const quantityInferred = qty === null;
    const quantityAmbiguous = Boolean(ambiguousPhrase);
    const finalQty = qty !== null ? qty : 1;

    let confidence;
    if (quantityAmbiguous || quantityInferred) {
      confidence = 'low';
    } else if (m.matchKind === 'exact') {
      confidence = 'high';
    } else {
      confidence = 'medium';
    }

    results.push({
      rawText: m.rawText,
      sourceSpan: { start: m.start, end: m.end },
      productId: m.productId,
      productName: m.product.name,
      quantity: finalQty,
      quantityInferred,
      quantityAmbiguous,
      ambiguousPhrase: ambiguousPhrase ?? null,
      confidence,
    });
  }

  return results;
}

/**
 * Conservative request-to-quote reconciliation. This is NOT a general NLP
 * guarantee: clauses that cannot be confidently interpreted block approval.
 * Every output includes the request phrase and an explicit classification.
 */
export function reconcileRequest(requestText, lineItems, catalog) {
  if (!requestText || typeof requestText !== 'string') return [];
  const mentions = findProductMentions(requestText, catalog);
  const records = [];
  for (let i = 0; i < mentions.length; i++) {
    const mention = mentions[i];
    const prevEnd = i ? mentions[i - 1].end : 0;
    const left = isolateLeftClause(requestText.slice(Math.max(prevEnd, mention.start - 120), mention.start));
    const excluded = isExplicitExclusion(left);
    const corresponding = lineItems.find(line =>
      line.productId === mention.productId &&
      (line.sourceSpan?.start === mention.start || !line.sourceSpan));
    records.push({
      productId: mention.productId,
      rawText: mention.rawText,
      sourceSpan: { start: mention.start, end: mention.end },
      status: excluded ? 'EXCLUDED' : !corresponding ? 'PENDING_CONFIRMATION'
        : corresponding.quantityAmbiguous || corresponding.quantityInferred ? 'AMBIGUOUS'
        : 'RECOGNIZED_INCLUDED',
      explanation: excluded ? 'Customer explicitly excluded this item'
        : !corresponding ? 'Mention in original request has no quoted line'
        : corresponding.quantityAmbiguous || corresponding.quantityInferred
        ? 'Quantity requires confirmation' : 'Matched to quotation line',
    });
  }

  // Only inspect ordering phrases; delivery addresses, headcounts and email
  // signatures must never be mistaken for requested products.
  const safe = protectNumericPunctuation(requestText);
  const blocks = safe.split(/\r?\n\s*\r?\n|(?<=[.!?])\s+/);
  const intent = /\b(?:please\s+quote(?:\s+for)?|we\s+(?:need|want|require)|(?:need|want|require|order|send\s+us|quote\s+for))\b/i;
  for (const block of blocks) {
    const match = block.match(intent);
    if (!match) continue;
    const requested = block.slice((match.index ?? 0) + match[0].length);
    // Single newlines often wrap a product name ("safety data\nsheet binders").
    // Only blank lines mark separate blocks; don't invent an unknown SKU on a wrap.
    const clauses = requested.replace(/\r?\n/g, ' ').split(/\s*[,;]+\s*|\b(?:and|plus|also)\b/gi);
    for (const raw of clauses) {
      const clause = restoreNumericPunctuation(raw).trim().replace(/\s+/g, ' ');
      if (!clause) continue;
      if (findProductMentions(clause, catalog).length) continue;
      if (isExplicitExclusion(clause) || /\b(?:do\s+not\s+include|exclude|without)\b/i.test(clause)) continue;
      // A clause with a count (or vague quantifier) and substantive words is
      // an unresolved requested item. Avoid currency-only / context phrases.
      const candidate = /(?:^|\s)(?:-?\d[\d,.]*|some|several|few|many|a\s+few|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|hundred)\s+(?:(?:pairs?|boxes?|packs?|units?|sets?|pieces?|of|x)\s+){0,3}[a-z][a-z-]*(?:\s+[a-z][a-z-]*)*/i.test(clause);
      if (candidate && !/\b(?:workers?|staff|people|employees|site|days?|weeks?|hours?|delivery|address|in\s+(?:USD|EUR|GBP|BRL))\b/i.test(clause)) {
        records.push({
          productId: null,
          rawText: clause,
          status: 'UNKNOWN',
          explanation: 'Unrecognized requested item; human disposition is required before approval',
        });
      }
    }
  }
  return records;
}

/**
 * Validate parsed or manually edited line items for the quote engine.
 * Returns array of issue objects: { lineIndex, productId, type, message }
 */
export function validateLineItems(lineItems, catalog, options = {}) {
  const issues = [];
  const seenIds = new Map();
  const currenciesSeen = new Set();
  const requestedCurrency = options.requestedCurrency
    ? String(options.requestedCurrency).trim().toUpperCase()
    : null;

  lineItems.forEach((item, i) => {
    const label = item.productName ?? item.productId;
    const product = catalog.find((p) => p.id === item.productId);

    // 1. Missing product or missing/invalid catalog price
    if (!product) {
      issues.push({
        lineIndex: i,
        productId: item.productId,
        type: 'MISSING_PRICE',
        message: `Product "${label}" not found in catalog`,
      });
    } else {
      if (
        typeof product.unitPrice !== 'number' ||
        !Number.isFinite(product.unitPrice) ||
        product.unitPrice < 0
      ) {
        issues.push({
          lineIndex: i,
          productId: item.productId,
          type: 'MISSING_PRICE',
          message: `Product "${product.name}" has a missing or invalid unit price`,
        });
      }

      if (
        typeof product.taxRate !== 'number' ||
        !Number.isFinite(product.taxRate) ||
        product.taxRate < 0 ||
        product.taxRate > 1
      ) {
        issues.push({
          lineIndex: i,
          productId: item.productId,
          type: 'INVALID_TAX_RATE',
          message: `Product "${product.name}" has an invalid tax rate`,
        });
      }

      // Supplier/provenance metadata must be present before a line can be
      // considered source-backed. Nonempty demo labels are NOT independent verification.
      if (typeof product.source !== 'string' || !product.source.trim() ||
          typeof product.lastVerified !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(product.lastVerified)) {
        issues.push({
          lineIndex: i,
          productId: item.productId,
          type: 'UNVERIFIED_PRICE_SOURCE',
          message: `Product "${product.name}" lacks a documented price source or source date`,
        });
      }

      // Currency checks
      const curr = typeof product.currency === 'string' ? product.currency.trim().toUpperCase() : '';
      if (!/^[A-Z]{3}$/.test(curr)) {
        issues.push({
          lineIndex: i,
          productId: item.productId,
          type: 'CURRENCY_MISMATCH',
          message: `Product "${product.name}" has an invalid currency code ("${product.currency ?? ''}")`,
        });
      } else {
        currenciesSeen.add(curr);
        if (requestedCurrency && curr !== requestedCurrency) {
          issues.push({
            lineIndex: i,
            productId: item.productId,
            type: 'CURRENCY_MISMATCH',
            message: `Currency mismatch for "${product.name}": customer requested ${requestedCurrency}, catalog price is in ${curr}`,
          });
        }
      }
    }

    // 2. Duplicate product detection
    if (seenIds.has(item.productId)) {
      issues.push({
        lineIndex: i,
        productId: item.productId,
        type: 'DUPLICATE',
        message: `Product "${label}" appears more than once (duplicate of line ${seenIds.get(item.productId) + 1})`,
      });
    } else {
      seenIds.set(item.productId, i);
    }

    // 3. Invalid quantity
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      issues.push({
        lineIndex: i,
        productId: item.productId,
        type: 'INVALID_QUANTITY',
        message: `Invalid quantity ${item.quantity} for "${label}" (must be a positive whole number)`,
      });
    }

    // 4. Ambiguous or unconfirmed inferred quantity
    if (item.quantityAmbiguous) {
      const phrase = item.ambiguousPhrase ? `"${item.ambiguousPhrase}"` : 'ambiguous phrase';
      issues.push({
        lineIndex: i,
        productId: item.productId,
        type: 'AMBIGUOUS_QUANTITY',
        message: `Ambiguous quantity (${phrase}) for "${label}" — confirm exact quantity before approval`,
      });
    } else if (item.quantityInferred) {
      issues.push({
        lineIndex: i,
        productId: item.productId,
        type: 'AMBIGUOUS_QUANTITY',
        message: `No explicit quantity found for "${label}" (defaulted to ${item.quantity}) — confirm exact quantity before approval`,
      });
    }

    // 5. Excessive quantity sanity check (warning)
    if (Number.isInteger(item.quantity) && item.quantity > 10000) {
      issues.push({
        lineIndex: i,
        productId: item.productId,
        type: 'SUSPICIOUS_QUANTITY',
        message: `Quantity ${item.quantity} for "${label}" exceeds 10,000 — please verify`,
      });
    }
  });

  // 6. Mixed currencies across line items
  if (currenciesSeen.size > 1) {
    const list = [...currenciesSeen].sort().join(', ');
    issues.push({
      lineIndex: -1,
      productId: null,
      type: 'CURRENCY_MISMATCH',
      message: `Mismatched currencies across quote lines (${list}) — all lines must use the same currency`,
    });
  }

  return issues;
}
