#!/usr/bin/env node
/** Independent Node 20+ verifier. No imports from QuoteTrace Forge source. */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const requireValid=(condition,message)=>{if(!condition)throw new Error(message)};
const obj=x=>x!==null && typeof x==='object' && !Array.isArray(x);
const keys=(x,expected)=>requireValid(obj(x) && Object.keys(x).sort().join('|')===expected.slice().sort().join('|'),'Invalid schema keys: '+expected.join(','));
function canon(v){
 if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
 if(typeof v==='number'){requireValid(Number.isSafeInteger(v),'Fractional or unsafe number');return JSON.stringify(v)}
 if(Array.isArray(v))return '['+v.map(canon).join(',')+']';
 requireValid(obj(v),'Invalid value type');return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}';
}
const APPROVABLE_AMBIGUITIES=new Set(['some ','a few ','several ','few ','many ']);
function replayCorrectionProvenance(prov){
  const required=(ok,why)=>requireValid(ok,'Bad customer correction: '+why);
  keys(prov,['corrections','originalRaw']);
  required(typeof prov.originalRaw==='string'&&prov.originalRaw.trim()&&Array.isArray(prov.corrections)&&
    prov.corrections.length>=1&&prov.corrections.length<=10,'schema');
  let current=prov.originalRaw;const unique=new Set();
  for(const entry of prov.corrections){
    keys(entry,['start','oldText','newText','productId','quantity','reference','recordedAt']);
    required(typeof entry.productId==='string'&&entry.productId&&!unique.has(entry.productId)&&
      Number.isSafeInteger(entry.quantity)&&entry.quantity>0&&entry.quantity<=99999,'product or quantity');
    unique.add(entry.productId);
    required(typeof entry.oldText==='string'&&APPROVABLE_AMBIGUITIES.has(entry.oldText.toLowerCase())&&
      entry.newText===`${entry.quantity} `,'source rewrite is not an ambiguous quantity token');
    required(Number.isInteger(entry.start)&&entry.start>=0&&
      current.slice(entry.start,entry.start+entry.oldText.length)===entry.oldText,'source offset mismatch');
    required(typeof entry.reference==='string'&&entry.reference.trim()===entry.reference&&
      entry.reference.length>=8&&entry.reference.length<=160,'unverified confirmation reference absent');
    required(typeof entry.recordedAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.recordedAt)&&
      !Number.isNaN(Date.parse(entry.recordedAt)),'timestamp');
    current=current.slice(0,entry.start)+entry.newText+current.slice(entry.start+entry.oldText.length);
  }
  return current;
}

const money=n=>Number.isSafeInteger(n)&&n>=0;
const realDate=s=>{if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return !Number.isNaN(d.valueOf())&&d.toISOString().slice(0,10)===s;};
const allow=new Set(['USD','EUR','GBP','CAD','AUD','CHF','MXN','BRL','INR']);
export function verifyEvidence(json,externalDigest){
 try{
  requireValid(/^[a-f0-9]{64}$/.test(externalDigest),'External trusted digest missing or invalid');
  const original=JSON.parse(json);
  keys(original,['payload','sha256']);
  requireValid(json.trim()===canon(original),'Evidence JSON is not in canonical form');
  requireValid(/^[a-f0-9]{64}$/.test(original.sha256),'Internal digest malformed');
  const bytes=canon(original.payload);
  const computed=createHash('sha256').update(bytes,'utf8').digest('hex');
  requireValid(computed===externalDigest,'Trusted external SHA-256 mismatch');
  requireValid(computed===original.sha256,'Internal SHA-256 mismatch');
  const p=original.payload;keys(p,['schema','quoteId','request','quote','limits']);
  requireValid(['qtf-evidence-v3','qtf-evidence-v4'].includes(p.schema) && typeof p.quoteId==='string' && p.quoteId.trim().length>0,'Unsupported evidence schema');
  keys(p.limits,['sourceStatus','notSignature','semanticCoverageHumanAttested']);
  requireValid(p.limits.notSignature===true && p.limits.semanticCoverageHumanAttested===true && p.limits.sourceStatus==='DEMO','Invalid evidence limitations');
  keys(p.request,p.schema==='qtf-evidence-v4'?['raw','decisions','reviewedEntireRequest','reviewer','provenance']:['raw','decisions','reviewedEntireRequest','reviewer']);
  const req=p.request;
  if(p.schema==='qtf-evidence-v4'){
    const original=replayCorrectionProvenance(req.provenance);
    requireValid(original===req.raw,'Customer amendments do not reconstruct quoted request');
  }
  requireValid(typeof req.raw==='string'&&req.raw.trim().length>0 && typeof req.reviewer==='string'&&req.reviewer.trim().length>0 && req.reviewedEntireRequest===true,'Missing human review');
  requireValid(Array.isArray(req.decisions)&&req.decisions.length>0,'Missing request dispositions');
  let lastEnd=0;
  for(const d of req.decisions){
    keys(d,['start','end','text','status','productId','quantity','reason']);
    requireValid(Number.isInteger(d.start)&&Number.isInteger(d.end)&&d.start===lastEnd&&d.end>d.start&&d.end<=req.raw.length,'Overlapping or uncovered source text');
    requireValid(req.raw.slice(d.start,d.end)===d.text,'Request span text mismatch');
    requireValid(['INCLUDED','EXCLUDED','CONTEXT'].includes(d.status),'Invalid disposition');
    requireValid(typeof d.reason==='string' && d.reason.length<=1000 && d.reason===d.reason.trim(),'Invalid review reason');
    if(d.status==='INCLUDED'){
      requireValid(typeof d.productId==='string'&&d.productId.length>0&&Number.isSafeInteger(d.quantity)&&d.quantity>0,'Invalid linked disposition');
      requireValid(d.reason==='', 'Included line cannot have unrelated rationale');
    } else {
      requireValid(d.productId===null&&d.quantity===null,'Nonincluded line wrongly linked');
      if(/[\p{L}\p{N}]/u.test(d.text))requireValid(d.reason.length>=5,'Missing nonbillable review rationale');
    }
    lastEnd=d.end;
  }
  requireValid(lastEnd===req.raw.length,'Source tail not reviewed');
  const q=p.quote;keys(q,['currency','customer','createdAt','requestedCurrency','presentationJSON','lines','subtotalMinor','taxMinor','grandTotalMinor','approvedBy','approvedAt']);
  requireValid(allow.has(q.currency),'Unsupported currency');
  requireValid(q.approvedBy===req.reviewer && typeof q.approvedBy==='string'&&q.approvedBy.trim().length>0 && typeof q.approvedAt==='string'&&!Number.isNaN(Date.parse(q.approvedAt)),'Invalid approval metadata');
  // Bound the exact customer-facing document to the same trusted digest.
  requireValid(typeof q.presentationJSON==='string' && q.presentationJSON.length>0,'Missing frozen presentation');
  const snap=JSON.parse(q.presentationJSON);
  requireValid(obj(snap) && JSON.stringify(snap)===q.presentationJSON,'Presentation must be a stable JSON object');
  requireValid(snap.approvalState==='APPROVED' && snap.quoteId===p.quoteId &&
    snap.requestText===req.raw && snap.customer===q.customer && snap.createdAt===q.createdAt &&
    snap.requestedCurrency===q.requestedCurrency && snap.currency===q.currency &&
    (p.schema!=='qtf-evidence-v4'||canon(snap.correctionLedger)===canon(req.provenance)) &&
    (p.schema==='qtf-evidence-v4'||!snap.correctionLedger) &&
    snap.approvedBy===q.approvedBy && snap.approvedAt===q.approvedAt,
    'Frozen presentation does not match attested request/customer/quote');
  requireValid(typeof q.customer==='string' && typeof q.createdAt==='string' &&
    !Number.isNaN(Date.parse(q.createdAt)) &&
    (q.requestedCurrency===null || allow.has(q.requestedCurrency)),
    'Invalid frozen customer/timestamp/requested currency');
  requireValid(Array.isArray(snap.lines)&&snap.lines.length===q.lines.length &&
    snap.errorCount===0 && snap.canApprove===true &&
    typeof snap.auditHash==='string' && snap.auditHash.length>0 &&
    typeof snap.engineVersion==='string' && typeof snap.engineNote==='string',
    'Missing or inconsistent frozen document metadata');
  const minor=v=>{
    requireValid(typeof v==='number' && Number.isFinite(v) && v>=0, 'Invalid presentation money');
    const s=String(v);requireValid(/^\d+(?:\.\d{1,2})?$/.test(s),'Presentation cents precision error');
    const [whole,dec='']=s.split('.');
    const n=BigInt(whole)*100n+BigInt((dec+'00').slice(0,2));
    requireValid(n<=BigInt(Number.MAX_SAFE_INTEGER),'Presentation financial overflow');
    return Number(n);
  };
  requireValid(minor(snap.subtotal)===q.subtotalMinor &&
    minor(snap.taxTotal)===q.taxMinor && minor(snap.grandTotal)===q.grandTotalMinor,
    'Frozen document totals disagree with financial proof');
  requireValid(Array.isArray(q.lines)&&q.lines.length>0,'Missing quote lines');
  const seen=new Set();let sub=0n,tax=0n,total=0n;
  for(const [index,l] of q.lines.entries()){
    const shown=snap.lines[index];
    keys(l,['productId','productName','quantity','unit','currency','unitPriceMinor','taxBasisPoints','subtotalMinor','taxMinor','totalMinor','source','sourceDate','sourceStatus']);
    requireValid(typeof l.productId==='string'&&l.productId&& !seen.has(l.productId),'Duplicate or missing item identifier');seen.add(l.productId);
    requireValid(l.currency===q.currency,'Line currency mismatch');
    requireValid(obj(shown) && shown.productId===l.productId &&
      shown.productName===l.productName && shown.quantity===l.quantity &&
      shown.unit===l.unit && shown.currency===l.currency &&
      minor(shown.unitPrice)===l.unitPriceMinor &&
      typeof shown.taxRate==='number' && shown.taxRate===l.taxBasisPoints/10000 &&
      minor(shown.subtotal)===l.subtotalMinor && minor(shown.taxAmount)===l.taxMinor &&
      minor(shown.total)===l.totalMinor &&
      !shown.quantityInferred && !shown.quantityAmbiguous && !shown.error,
      'Frozen document line item differs from attested price/quantity');
    requireValid(Array.isArray(shown.trace) && shown.trace.some(t=>
      t.step==='Unit Price Lookup' && t.value===shown.unitPrice &&
      t.source===l.source && t.verifiedDate===l.sourceDate),
      'Frozen document price provenance differs from attested source');
    requireValid(typeof l.productName==='string'&&l.productName.length>0&&typeof l.unit==='string'&&l.unit.length>0,'Missing product information');
    requireValid(Number.isSafeInteger(l.quantity)&&l.quantity>0 && money(l.unitPriceMinor)&&Number.isSafeInteger(l.taxBasisPoints)&&l.taxBasisPoints>=0&&l.taxBasisPoints<=10000,'Invalid financial inputs');
    requireValid(typeof l.source==='string'&&l.source.trim().length>0&&realDate(l.sourceDate)&&l.sourceStatus==='DEMO','Bad source or false verification claim');
    const sb=BigInt(l.unitPriceMinor)*BigInt(l.quantity);
    const tb=(sb*BigInt(l.taxBasisPoints)+5000n)/10000n;
    const gt=sb+tb;
    requireValid([sb,tb,gt].every(v=>v<=BigInt(Number.MAX_SAFE_INTEGER)),'Overflow');
    requireValid(l.subtotalMinor===Number(sb)&&l.taxMinor===Number(tb)&&l.totalMinor===Number(gt),'Line arithmetic mismatch: '+l.productId);
    sub+=sb;tax+=tb;total+=gt;
  }
  requireValid([sub,tax,total].every(v=>v<=BigInt(Number.MAX_SAFE_INTEGER)),'Quote overflow');
  requireValid(q.subtotalMinor===Number(sub)&&q.taxMinor===Number(tax)&&q.grandTotalMinor===Number(total),'Quote arithmetic mismatch');
  if(p.schema==='qtf-evidence-v4')for(const e of req.provenance.corrections)
    requireValid(q.lines.some(l=>l.productId===e.productId&&l.quantity===e.quantity),'Customer correction SKU/quantity mismatches billed proof');
  const linked=req.decisions.filter(x=>x.status==='INCLUDED');
  requireValid(linked.length===q.lines.length,'Disposition count differs from billed items');
  for(const l of q.lines) requireValid(linked.some(d=>d.productId===l.productId&&d.quantity===l.quantity),'Billed item lacks human source-span disposition');
  for(const d of req.decisions)if(d.status==='EXCLUDED')requireValid(!q.lines.some(l=>l.productId===d.productId&&d.productId!==null),'Excluded billed item');
  return {ok:true,reason:'PASS — external SHA-256, envelope, declared review and arithmetic verified. Semantic interpretation and reviewer identity NOT authenticated.'};
 }catch(e){return {ok:false,reason:'FAIL — '+e.message};}
}
if(process.argv[1]?.endsWith('verify-evidence.mjs')){
 const args=process.argv.slice(2);
 if(args.length!==2){console.error('Usage: node verify-evidence.mjs <evidence.json> <trusted-external-digest.txt>');process.exit(2)}
 const result=verifyEvidence(readFileSync(args[0],'utf8'),readFileSync(args[1],'utf8').trim().toLowerCase());
 console.log(result.reason);process.exit(result.ok?0:1);
}
