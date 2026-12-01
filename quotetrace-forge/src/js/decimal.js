/**
 * Decimal-safe arithmetic helpers.
 * Uses exact base-10 BigInt scaling and integer cent arithmetic (×100)
 * with commercial round-half-up (half away from zero) so IEEE 754 binary
 * float quirks (such as 1.005 * 100 === 100.49999999999999) never corrupt money.
 * All public functions accept and return JavaScript numbers (2 dp).
 */

function parseDecimalString(raw) {
  let s = raw.trim().toLowerCase();
  if (!s) throw new RangeError(`Invalid decimal value: "${raw}"`);

  let sign = 1n;
  if (s.startsWith('-')) {
    sign = -1n;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }

  let exp = 0;
  const eIdx = s.indexOf('e');
  if (eIdx !== -1) {
    exp = parseInt(s.slice(eIdx + 1), 10);
    if (!Number.isInteger(exp)) throw new RangeError(`Invalid exponent in "${raw}"`);
    s = s.slice(0, eIdx);
  }

  const dotIdx = s.indexOf('.');
  let fracLen = 0;
  let digitStr = s;
  if (dotIdx !== -1) {
    fracLen = s.length - dotIdx - 1;
    digitStr = s.slice(0, dotIdx) + s.slice(dotIdx + 1);
  }

  if (!/^\d+$/.test(digitStr)) {
    throw new RangeError(`Invalid decimal value: "${raw}"`);
  }

  let digits = BigInt(digitStr);
  if (digits === 0n) return { sign: 1n, digits: 0n, scale: 0 };

  let scale = fracLen - exp;
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }

  return { sign, digits, scale };
}

function parseDecimal(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError(`Invalid numeric value: ${value}`);
    }
    if (value === 0) return { sign: 1n, digits: 0n, scale: 0 };
    return parseDecimalString(String(value));
  }
  if (typeof value === 'string') {
    return parseDecimalString(value);
  }
  throw new RangeError(`Invalid numeric value: ${value}`);
}

/**
 * Round a base-10 scaled BigInt (sign * digits / 10^scale) to integer cents
 * using commercial round-half-up (half away from zero).
 */
function roundScaledToCents(sign, digits, scale) {
  if (digits === 0n) return 0;

  let centsBig;
  if (scale <= 2) {
    centsBig = digits * (10n ** BigInt(2 - scale));
  } else {
    const divisor = 10n ** BigInt(scale - 2);
    const q = digits / divisor;
    const r = digits % divisor;
    centsBig = r * 2n >= divisor ? q + 1n : q;
  }

  const signed = sign * centsBig;
  return signed === 0n ? 0 : Number(signed);
}

export function toCents(amount) {
  const { sign, digits, scale } = parseDecimal(amount);
  return roundScaledToCents(sign, digits, scale);
}

export function fromCents(cents) {
  if (!Number.isFinite(cents)) throw new RangeError(`Invalid cents value: ${cents}`);
  return cents === 0 ? 0 : cents / 100;
}

export function add(a, b) {
  return fromCents(toCents(a) + toCents(b));
}

export function subtract(a, b) {
  return fromCents(toCents(a) - toCents(b));
}

export function multiply(amount, factor) {
  // Exact decimal multiplication before round-half-up to integer cents
  const a = parseDecimal(amount);
  const f = parseDecimal(factor);
  const sign = a.sign * f.sign;
  const digits = a.digits * f.digits;
  const scale = a.scale + f.scale;
  return fromCents(roundScaledToCents(sign, digits, scale));
}

export function divide(amount, divisor) {
  const d = parseDecimal(divisor);
  if (d.digits === 0n) throw new Error('Division by zero');
  const a = parseDecimal(amount);
  if (a.digits === 0n) return 0;

  const sign = a.sign * d.sign;
  // Exact cents = (a.digits / 10^a.scale) / (d.digits / 10^d.scale) * 100
  const expShift = d.scale + 2 - a.scale;
  let num = a.digits;
  let den = d.digits;
  if (expShift >= 0) {
    num *= 10n ** BigInt(expShift);
  } else {
    den *= 10n ** BigInt(-expShift);
  }

  const q = num / den;
  const r = num % den;
  const rounded = r * 2n >= den ? q + 1n : q;
  const signed = sign * rounded;
  return fromCents(signed === 0n ? 0 : Number(signed));
}

export function round2(n) {
  return fromCents(toCents(n));
}

export function formatCurrency(amount, currency = 'USD') {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  const code = typeof currency === 'string' && /^[A-Z]{3}$/i.test(currency.trim())
    ? currency.trim().toUpperCase()
    : null;
  if (code) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch (_) {
      // Fallback for non-ISO currency labels
    }
  }
  return `${amount.toFixed(2)}${currency ? ` ${currency}` : ''}`;
}
