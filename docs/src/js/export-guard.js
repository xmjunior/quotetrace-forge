/**
 * Approved export gate: SHA-256 and exact presentation snapshot binding.
 * Browser Web Crypto; no external services, no identity-authentication claim.
 * Only a separately preserved trusted digest can detect full local substitution.
 */
import { canonicalJSON, sha256 } from './evidence.js';

const AMBIGUOUS_CORRECTIONS=new Set(['some ','a few ','several ','few ','many ']);
function verifyProvenanceRaw(provenance){
  const fail=(x)=>{throw new Error('Invalid independently checked customer amendment: '+x)};
  if(!provenance || Object.keys(provenance).sort().join('|')!=='corrections|originalRaw' ||
     typeof provenance.originalRaw!=='string'||!provenance.originalRaw.trim() ||
     !Array.isArray(provenance.corrections)||provenance.corrections.length<1||provenance.corrections.length>10)
    fail('schema');
  let text=provenance.originalRaw;const ids=new Set();
  for(const e of provenance.corrections){
    if(!e || Object.keys(e).sort().join('|')!=='newText|oldText|productId|quantity|recordedAt|reference|start')fail('unknown fields');
    if(typeof e.productId!=='string'||!e.productId||ids.has(e.productId)||!Number.isSafeInteger(e.quantity)||e.quantity<1||e.quantity>99999)fail('quantity or SKU');
    ids.add(e.productId);
    if(typeof e.oldText!=='string'||!AMBIGUOUS_CORRECTIONS.has(e.oldText.toLowerCase())||e.newText!==String(e.quantity)+' ')fail('nonambiguous edit');
    if(!Number.isInteger(e.start)||e.start<0||text.slice(e.start,e.start+e.oldText.length)!==e.oldText)fail('offset');
    if(typeof e.reference!=='string'||e.reference.trim()!==e.reference||e.reference.length<8||e.reference.length>160)fail('reference');
    if(typeof e.recordedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.recordedAt)||Number.isNaN(Date.parse(e.recordedAt)))fail('timestamp');
    text=text.slice(0,e.start)+e.newText+text.slice(e.start+e.oldText.length);
  }
  return text;
}

const digestPattern=/^[a-f0-9]{64}$/;
function parseBound(state) {
  const quote=state?.currentQuote, bundle=state?.proofBundle;
  if(quote?.approvalState!=='APPROVED'||!bundle||bundle.quoteId!==quote.quoteId ||
    bundle.auditHash!==quote.auditHash || state.requestText!==quote.requestText ||
    state.customerName!==(quote.customer??'') || typeof bundle.evidence!=='string'||
    typeof bundle.externalDigest!=='string')return null;
  try {
    const env=JSON.parse(bundle.evidence);
    const p=env.payload;
    const expected=bundle.externalDigest.trim();
    if(!digestPattern.test(expected)||env.sha256!==expected ||
      !['qtf-evidence-v3','qtf-evidence-v4'].includes(p?.schema)||p.quoteId!==quote.quoteId ||
      p.quote?.presentationJSON!==JSON.stringify(quote) ||
      p.request?.raw!==quote.requestText ||
      p.quote?.customer!==quote.customer ||
      p.quote?.approvedBy!==quote.approvedBy ||
      p.quote?.approvedAt!==quote.approvedAt) return null;
    const snapshot=JSON.parse(p.quote.presentationJSON);
    if(snapshot.approvalState!=='APPROVED')return null;
    return {quote:snapshot,bundle,env,expected};
  }catch{return null;}
}
// Financial and schema validation is deliberately separate from the quote
// engine and from mere digest comparison. The trusted digest alone could be
// replaced beside a malformed payload in an entirely client-controlled app.
// This independent browser implementation follows the portable Node verifier
// without importing it (which is not browser-compatible).
function verifyFinancialEnvelope(env) {
  const require = (condition,reason) => {if(!condition)throw new Error('Independent evidence validation failed: '+reason)};
  const own = (o,names) => require(o && typeof o==='object' && !Array.isArray(o) &&
    Object.keys(o).sort().join('|')===names.slice().sort().join('|'),'unexpected evidence schema');
  const safe = n => Number.isSafeInteger(n)&&n>=0;
  const actualDate = s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
    const d=new Date(s+'T00:00:00Z');return !Number.isNaN(d.valueOf())&&d.toISOString().slice(0,10)===s;};
  const minor = (v)=>{
    require(typeof v==='number'&&Number.isFinite(v)&&v>=0,'negative or nonfinite money');
    const s=String(v);require(/^\d+(?:\.\d{1,2})?$/.test(s),'invalid money precision');
    const [whole,dec='']=s.split('.');const n=BigInt(whole)*100n+BigInt((dec+'00').slice(0,2));
    require(n<=BigInt(Number.MAX_SAFE_INTEGER),'money overflow');return Number(n);
  };
  own(env,['payload','sha256']);
  const p=env.payload;own(p,['schema','quoteId','request','quote','limits']);
  require(['qtf-evidence-v3','qtf-evidence-v4'].includes(p.schema),'unsupported proof version');
  own(p.limits,['sourceStatus','notSignature','semanticCoverageHumanAttested']);
  require(p.limits.sourceStatus==='DEMO'&&p.limits.notSignature===true&&p.limits.semanticCoverageHumanAttested===true,'misrepresented supplier trust');
  const r=p.request;own(r,p.schema==='qtf-evidence-v4'?['raw','decisions','reviewedEntireRequest','reviewer','provenance']:['raw','decisions','reviewedEntireRequest','reviewer']);
  if (p.schema==='qtf-evidence-v4'){
    require(Boolean(r.provenance),'missing correction ledger');
    const reconstructed=verifyProvenanceRaw(r.provenance);
    require(reconstructed===r.raw,'corrections fail to reproduce approved raw request');
  }
  require(r.reviewedEntireRequest===true && typeof r.raw==='string'&&r.raw.trim() && typeof r.reviewer==='string'&&r.reviewer.trim(),'missing human review');
  require(Array.isArray(r.decisions)&&r.decisions.length>0,'missing source decisions');
  let end=0;const reviewed=[];
  for(const d of r.decisions){
    own(d,['start','end','text','status','productId','quantity','reason']);
    require(Number.isInteger(d.start)&&Number.isInteger(d.end)&&d.start===end&&d.end>end&&d.end<=r.raw.length&&r.raw.slice(d.start,d.end)===d.text,'uncovered source text');
    require(['INCLUDED','EXCLUDED','CONTEXT'].includes(d.status),'unknown review status');
    require(typeof d.reason==='string'&&d.reason===d.reason.trim()&&d.reason.length<=1000,'bad review reason');
    if(d.status==='INCLUDED'){
      require(typeof d.productId==='string'&&d.productId&&safe(d.quantity)&&d.quantity>0&&d.reason==='','bad included item');
      reviewed.push(d);
    }else{
      require(d.productId===null&&d.quantity===null,'nonbilled source linked to product');
      if(/[\p{L}\p{N}]/u.test(d.text))require(d.reason.length>=5,'missing rationale');
    }
    end=d.end;
  }
  require(end===r.raw.length,'unreviewed source tail');
  const q=p.quote;own(q,['currency','customer','createdAt','requestedCurrency','presentationJSON','lines','subtotalMinor','taxMinor','grandTotalMinor','approvedBy','approvedAt']);
  require(typeof q.presentationJSON==='string'&&q.presentationJSON.length>0,'missing presentation');
  const snap=JSON.parse(q.presentationJSON);
  require(JSON.stringify(snap)===q.presentationJSON && snap.approvalState==='APPROVED' && snap.quoteId===p.quoteId &&
    snap.requestText===r.raw && snap.customer===q.customer && snap.createdAt===q.createdAt &&
    snap.requestedCurrency===q.requestedCurrency && snap.currency===q.currency &&
    (p.schema!=='qtf-evidence-v4'||canonicalJSON(snap.correctionLedger)===canonicalJSON(r.provenance)) &&
    (p.schema==='qtf-evidence-v4'||!snap.correctionLedger) &&
    snap.approvedBy===q.approvedBy && snap.approvedAt===q.approvedAt,'presentation differs from evidence');
  require(actualDate(q.createdAt.slice(0,10))&&typeof q.customer==='string' && q.approvedBy===r.reviewer &&
    typeof q.approvedAt==='string'&&!Number.isNaN(Date.parse(q.approvedAt)),'bad approval metadata');
  require(Array.isArray(q.lines)&&q.lines.length>0&&Array.isArray(snap.lines)&&snap.lines.length===q.lines.length&&
    snap.canApprove===true&&snap.errorCount===0,'invalid quotation lines');
  require(minor(snap.subtotal)===q.subtotalMinor&&minor(snap.taxTotal)===q.taxMinor&&minor(snap.grandTotal)===q.grandTotalMinor,'presentation totals disagree with proof');
  const seen=new Set();let sub=0n,tax=0n,total=0n;
  for(const [i,l] of q.lines.entries()){
    own(l,['productId','productName','quantity','unit','currency','unitPriceMinor','taxBasisPoints','subtotalMinor','taxMinor','totalMinor','source','sourceDate','sourceStatus']);
    const shown=snap.lines[i];
    require(typeof l.productId==='string'&&l.productId&&!seen.has(l.productId),'duplicate item');seen.add(l.productId);
    require(l.currency===q.currency && l.sourceStatus==='DEMO' && typeof l.source==='string'&&l.source.trim()&&actualDate(l.sourceDate),'currency/source invalid');
    require(safe(l.unitPriceMinor)&&safe(l.taxBasisPoints)&&l.taxBasisPoints<=10000&&safe(l.quantity)&&l.quantity>0,'money inputs invalid');
    require(shown.productId===l.productId&&shown.productName===l.productName&&shown.unit===l.unit &&
      shown.quantity===l.quantity&&shown.currency===l.currency&&
      minor(shown.unitPrice)===l.unitPriceMinor&&shown.taxRate===l.taxBasisPoints/10000&&
      minor(shown.subtotal)===l.subtotalMinor&&minor(shown.taxAmount)===l.taxMinor&&minor(shown.total)===l.totalMinor&&
      !shown.quantityInferred&&!shown.quantityAmbiguous&&!shown.error,'display line differs from proof');
    require(Array.isArray(shown.trace)&&shown.trace.some(t=>t.step==='Unit Price Lookup'&&t.value===shown.unitPrice&&t.source===l.source&&t.verifiedDate===l.sourceDate),'price trace mismatch');
    const sb=BigInt(l.unitPriceMinor)*BigInt(l.quantity);
    const tb=(sb*BigInt(l.taxBasisPoints)+5000n)/10000n;const gt=sb+tb;
    require([sb,tb,gt].every(n=>n<=BigInt(Number.MAX_SAFE_INTEGER)),'line overflow');
    require(l.subtotalMinor===Number(sb)&&l.taxMinor===Number(tb)&&l.totalMinor===Number(gt),'line arithmetic mismatch');
    sub+=sb;tax+=tb;total+=gt;
  }
  require([sub,tax,total].every(n=>n<=BigInt(Number.MAX_SAFE_INTEGER)),'quote overflow');
  require(q.subtotalMinor===Number(sub)&&q.taxMinor===Number(tax)&&q.grandTotalMinor===Number(total),'quote arithmetic mismatch');
  if(p.schema==='qtf-evidence-v4')for(const e of r.provenance.corrections)
    require(q.lines.some(l=>l.productId===e.productId&&l.quantity===e.quantity),'customer correction differs from billed product');
  require(reviewed.length===q.lines.length&&q.lines.every(l=>reviewed.some(d=>d.productId===l.productId&&d.quantity===l.quantity)),'source review-to-bill mismatch');
  return true;
}
/** Cheap UI eligibility, NOT yet cryptographic verification. */
export function hasBoundApprovedEvidence(state){return Boolean(parseBound(state));}
/** Fail closed and obtain precisely the immutable representation included in signed-over bytes. */
export async function requireVerifiedExport(state){
  const matched=parseBound(state);
  if(!matched)throw new Error('Approved document/evidence mismatch or unverified legacy approval');
  const {quote,env,expected,bundle}=matched;
  // Capture exact bytes before the asynchronous crypto operation. Never return
  // a potentially different mutable bundle.evidence after the await.
  const verifiedEvidenceBytes=bundle.evidence;
  const verifiedDigestBytes=bundle.externalDigest;
  if(verifiedEvidenceBytes!==canonicalJSON(env)+'\n')
    throw new Error('Evidence bytes are not the canonical approved export');
  const computed=await sha256(canonicalJSON(env.payload));
  if(computed!==env.sha256||computed!==expected)
    throw new Error('Evidence SHA-256 mismatch: approved export blocked');
  // Passing hash equality is necessary, NOT sufficient for financial validity.
  verifyFinancialEnvelope(env);
  if(state?.proofBundle!==bundle || bundle.evidence!==verifiedEvidenceBytes ||
     bundle.externalDigest!==verifiedDigestBytes || JSON.stringify(state.currentQuote)!==env.payload.quote.presentationJSON)
    throw new Error('Evidence or quotation changed during cryptographic verification');
  return {quote,evidence:verifiedEvidenceBytes,externalDigest:verifiedDigestBytes};
}
