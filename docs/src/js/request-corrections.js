/**
 * Customer quantity clarification ledger. No claim that a typed reference
 * verifies the customer's identity: it is human-recorded evidence only.
 * Only an ambiguous quantity *word* may be replaced; never silently rewrite
 * an explicit numeric quantity or a product noun.
 * LAB2/ChatGPT 2026-12-01, isolated experimental patch.
 */
const AMBIGUOUS_WORDS = new Set(['some ', 'a few ', 'several ', 'few ', 'many ']);
const MAX_CORRECTIONS = 10;
export function validateCorrectionLedger(requestText, ledger, lines=[]) {
  if (ledger == null) return true;
  const fail=msg=>{throw new Error('Customer correction ledger invalid: '+msg)};
  if (!ledger || Object.keys(ledger).sort().join('|')!=='corrections|originalRaw' ||
      typeof ledger.originalRaw!=='string' || !ledger.originalRaw.trim() ||
      !Array.isArray(ledger.corrections) || !ledger.corrections.length ||
      ledger.corrections.length>MAX_CORRECTIONS) fail('missing original text or excessive edits');
  let current=ledger.originalRaw;
  for (const e of ledger.corrections) {
    if (!e || Object.keys(e).sort().join('|')!=='newText|oldText|productId|quantity|recordedAt|reference|start')
      fail('unknown correction fields');
    if (typeof e.productId!=='string' || !e.productId || !Number.isSafeInteger(e.quantity) || e.quantity<1 || e.quantity>99999)
      fail('invalid product or quantity');
    if (typeof e.oldText!=='string' || !AMBIGUOUS_WORDS.has(e.oldText.toLowerCase()) ||
        typeof e.newText!=='string' || e.newText!==`${e.quantity} `) fail('numeric or unrecognized source rewrite');
    if (!Number.isInteger(e.start) || e.start<0 ||
        current.slice(e.start,e.start+e.oldText.length)!==e.oldText) fail('source correction offset or original words do not match');
    if (typeof e.reference!=='string' || e.reference.trim()!==e.reference || e.reference.length<8 || e.reference.length>160)
      fail('human-recorded customer confirmation reference required');
    if (typeof e.recordedAt!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.recordedAt) ||
        Number.isNaN(Date.parse(e.recordedAt))) fail('bad correction timestamp');
    current=current.slice(0,e.start)+e.newText+current.slice(e.start+e.oldText.length);
  }
  if (current!==requestText)fail('corrections do not reconstruct the quotation request exactly');
  const ids=new Set();
  for(const e of ledger.corrections) {
    if(ids.has(e.productId))fail('multiple amendments of the same product must be consolidated in the customer source');
    ids.add(e.productId);
    if(lines.length && !lines.some(l=>l.productId===e.productId && l.quantity===e.quantity && !l.quantityInferred && !l.quantityAmbiguous))
      fail('confirmed product and quantity differ from recalculated quote');
  }
  return true;
}
export function createConfirmedQuantityRevision(quote, productId, quantity, reference) {
  if (!quote || quote.approvalState!=='PENDING') throw new Error('Only a pending quotation can be clarified');
  const line=quote.lines?.find(l=>l.productId===productId);
  if(!line || (!line.quantityAmbiguous && !line.quantityInferred))throw new Error('Only inferred or ambiguous source quantities can use the customer clarification flow');
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>99999)throw new Error('Enter an exact whole-number customer-confirmed quantity (1–99999)');
  if(typeof reference!=='string'||reference.trim().length<8||reference.trim().length>160)
    throw new Error('Enter a customer confirmation reference (at least 8 characters), e.g. an email or call reference');
  const raw=quote.requestText;
  const span=line.sourceSpan;
  if(!span || !Number.isInteger(span.start) || span.start<0 || span.start>raw.length)throw new Error('Original source location unavailable');
  const prefix=raw.slice(Math.max(0,span.start-22),span.start);
  const choices=[...AMBIGUOUS_WORDS].sort((a,b)=>b.length-a.length);
  const matched=choices.find(x=>prefix.toLowerCase().endsWith(x));
  if(!matched)throw new Error('Ambiguous source phrase not safely replaceable; obtain a revised customer request instead');
  const start=span.start-matched.length;
  const oldText=raw.slice(start,span.start);
  const newText=`${quantity} `;
  const newRaw=raw.slice(0,start)+newText+raw.slice(span.start);
  const previous=quote.correctionLedger;
  const ledger={originalRaw:previous?.originalRaw??raw,corrections:[...(previous?.corrections??[]),{
    start,oldText,newText,productId,quantity,reference:reference.trim(),recordedAt:new Date().toISOString(),
  }]};
  validateCorrectionLedger(newRaw,ledger);
  return {newRaw,ledger};
}
