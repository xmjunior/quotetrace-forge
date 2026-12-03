/**
 * QuoteTrace Forge experimental proof export (LAB2, not Kiro).
 * No runtime dependency; runs under WebCrypto in browser and Node 22+.
 * An independent *external* expected digest is required to detect substitution.
 * This does NOT certify that a human's semantic interpretation is true.
 */
import { validateCorrectionLedger } from './request-corrections.js';
const ALLOWED = new Set(['USD','EUR','GBP','CAD','AUD','CHF','MXN','BRL','INR']);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const req = (ok, message) => { if (!ok) throw new Error(message); };
const clean = v => { req(typeof v === 'string' && v.trim().length > 0, 'Required text is missing'); return v.trim(); };

function realDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const dt = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(dt.valueOf()) && dt.toISOString().slice(0,10) === s;
}

function cents(v, label) {
  req(typeof v === 'number' && Number.isFinite(v) && v >= 0, `${label}: invalid amount`);
  const value = String(v);
  req(/^\d+(?:\.\d{1,2})?$/.test(value), `${label}: two-decimal currency precision required`);
  const [whole,fraction=''] = value.split('.');
  const n = BigInt(whole)*100n+BigInt((fraction+'00').slice(0,2));
  req(n <= BigInt(Number.MAX_SAFE_INTEGER), `${label}: amount too large`);
  return Number(n);
}
function basisPoints(v) {
  req(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1, 'Invalid tax rate');
  const s = String(v);
  req(/^\d+(?:\.\d{1,4})?$/.test(s), 'Tax rate must use at most four decimals');
  const [whole, frac=''] = s.split('.');
  return Number(BigInt(whole)*10000n+BigInt((frac+'0000').slice(0,4)));
}
function safeMinor(v, label) {
  const n = cents(v,label);req(Number.isSafeInteger(n),`${label}: unsafe minor amount`);return n;
}
function calcMinor(price, qty, taxBps) {
  const sub = BigInt(price) * BigInt(qty);
  const tax = (sub*BigInt(taxBps)+5000n)/10000n; // nonnegative half-up
  const total = sub + tax;
  req(total <= BigInt(Number.MAX_SAFE_INTEGER), 'Monetary overflow');
  return {subtotalMinor:Number(sub),taxMinor:Number(tax),totalMinor:Number(total)};
}
export function canonicalJSON(x) {
  if (x===null || typeof x === 'string' || typeof x === 'boolean') return JSON.stringify(x);
  if (typeof x === 'number') {req(Number.isSafeInteger(x), 'Noninteger in canonical JSON');return JSON.stringify(x);}
  if (Array.isArray(x)) return `[${x.map(canonicalJSON).join(',')}]`;
  req(isObject(x),'Noncanonical data type');
  return `{${Object.keys(x).sort().map(k=>`${JSON.stringify(k)}:${canonicalJSON(x[k])}`).join(',')}}`;
}
export async function sha256(text) {
  const subtle = globalThis.crypto?.subtle;
  req(Boolean(subtle), 'SHA-256 Web Crypto is unavailable');
  const b = new Uint8Array(await subtle.digest('SHA-256',new TextEncoder().encode(text)));
  return Array.from(b, n=>n.toString(16).padStart(2,'0')).join('');
}

/**
 * `review` must come from an explicit human step, NEVER be auto-filled by parser.
 * Fields: reviewer, reviewedEntireRequest, decisions[] with spans and links.
 */
export async function buildEvidence(quote, review) {
  const amended=Boolean(quote?.correctionLedger);
  req(isObject(quote) && quote.approvalState === 'APPROVED', 'Only approved quotations can be exported');
  req(isObject(review) && review.reviewedEntireRequest===true, 'Explicit full-request review is mandatory');
  const reviewer=clean(review.reviewer), approver=clean(quote.approvedBy);
  req(reviewer===approver,'Reviewer and quote approver differ');
  const raw=quote.requestText;
  if(amended) validateCorrectionLedger(raw,quote.correctionLedger,quote.lines);
  req(typeof raw==='string' && raw.trim().length>0,'Original request text is missing');
  const quoteId=clean(quote.quoteId);
  req(Array.isArray(review.decisions) && review.decisions.length>0,'Missing human item dispositions');
  const covered=review.decisions.map(d=>{
    req(isObject(d) && Number.isInteger(d.start) && Number.isInteger(d.end) && d.start>=0 && d.end>d.start && d.end<=raw.length, 'Bad source span');
    req(raw.slice(d.start,d.end)===d.text,'Decision text does not match request');
    req(['INCLUDED','EXCLUDED','CONTEXT'].includes(d.status),'Unknown review disposition');
    let reason='';
    if(d.status==='INCLUDED') {
      req(typeof d.productId==='string' && Number.isSafeInteger(d.quantity) && d.quantity>0,'Bad included item decision');
    } else {
      req(d.productId===null && d.quantity===null,'Nonincluded item cannot be linked to billed item');
      reason=typeof d.reason==='string'?d.reason.trim():'';
      req(reason.length<=1000,'Review reason too long');
      if(/[\p{L}\p{N}]/u.test(d.text))req(reason.length>=5,'Explicit reason required for nonbillable text');
    }
    return {start:d.start,end:d.end,text:d.text,status:d.status,productId:d.productId,quantity:d.quantity,reason};
  });
  req(covered[0].start===0 && covered.every((d,i)=>i===0 || d.start===covered[i-1].end) && covered.at(-1).end===raw.length,'Request must have an explicit disposition for every character, including contextual text');
  const lines=quote.lines??[];req(Array.isArray(lines)&&lines.length>0,'No quotation lines');
  let sub=0n,tax=0n,total=0n; const ids=new Set();const currency=clean(quote.currency).toUpperCase();req(ALLOWED.has(currency),'Unsupported currency');
  const verifiedLines=lines.map(l=>{
    const id=clean(l.productId);req(!ids.has(id),'Duplicate item');ids.add(id);
    req(Number.isSafeInteger(l.quantity)&&l.quantity>0,'Invalid quantity');
    req(!l.quantityInferred&&!l.quantityAmbiguous&&!l.error,'Unconfirmed line');
    req(l.currency===currency,'Line/quote currency mismatch');
    const unitPriceMinor=cents(l.unitPrice,`${id} price`),taxBasisPoints=basisPoints(l.taxRate);
    const computed=calcMinor(unitPriceMinor,l.quantity,taxBasisPoints);
    for(const [f,expected] of [['subtotal',computed.subtotalMinor],['taxAmount',computed.taxMinor],['total',computed.totalMinor]])req(safeMinor(l[f],`${id} ${f}`)===expected,`Financial mismatch ${id}.${f}`);
    const lookup=l.trace?.find(t=>t.step==='Unit Price Lookup');
    req(isObject(lookup)&&lookup.value===l.unitPrice,'Missing or mismatched price trace');
    const source=clean(lookup.source);req(realDate(lookup.verifiedDate),'Invalid source date');
    const entry={productId:id,productName:clean(l.productName),quantity:l.quantity,unit:clean(l.unit),currency,
      unitPriceMinor,taxBasisPoints,...computed,source,sourceDate:lookup.verifiedDate,
      sourceStatus:'DEMO', // the provided catalog has illustrative source labels, not audited vendor records
    };
    sub+=BigInt(computed.subtotalMinor);tax+=BigInt(computed.taxMinor);total+=BigInt(computed.totalMinor);
    return entry;
  });
  req(covered.filter(d=>d.status==='INCLUDED').length===verifiedLines.length,'Each billed line requires its own explicit review decision');
  for(const l of verifiedLines) req(covered.some(d=>d.status==='INCLUDED' && d.productId===l.productId && d.quantity===l.quantity),`No source decision for ${l.productId}`);
  req(safeMinor(quote.subtotal,'subtotal')===Number(sub) && safeMinor(quote.taxTotal,'tax')===Number(tax) && safeMinor(quote.grandTotal,'grand total')===Number(total),'Quote totals mismatch');
  req(typeof quote.approvedAt==='string' && !Number.isNaN(Date.parse(quote.approvedAt)),'Missing approval timestamp');
  const payload={schema:amended?'qtf-evidence-v4':'qtf-evidence-v3',quoteId,request:{raw,decisions:covered,reviewedEntireRequest:true,reviewer,
    ...(amended?{provenance:quote.correctionLedger}:{})},
    quote:{currency,customer:typeof quote.customer==='string'?quote.customer:'',createdAt:clean(quote.createdAt),requestedCurrency:quote.requestedCurrency??null,
      presentationJSON:JSON.stringify(quote),lines:verifiedLines,subtotalMinor:Number(sub),taxMinor:Number(tax),grandTotalMinor:Number(total),approvedBy:approver,approvedAt:quote.approvedAt},
    limits:{sourceStatus:'DEMO',notSignature:true,semanticCoverageHumanAttested:true}};
  const digest=await sha256(canonicalJSON(payload));
  return {evidence:canonicalJSON({payload,sha256:digest})+'\n',externalDigest:digest+'\n'};
}
