/**
 * LAB 2 proof-of-concept: fail-closed *human-accountable* request approval.
 * Does not claim NLP completeness or reviewer identity authentication.
 * This is intentionally separate from the currently deployed public engine.
 */
import { calculateQuote, approveQuote } from './engine.js';
import { buildEvidence } from './evidence.js';
import { validateCorrectionLedger } from './request-corrections.js';
const insist=(v,message)=>{if(!v)throw new Error('Strict approval blocked: '+message)};
export async function approveWithFullRequestReview(quote,catalog,review,currentRequestText=quote?.requestText) {
  insist(quote && typeof quote==='object' && quote.approvalState==='PENDING','Invalid or already completed quote');
  insist(typeof quote.requestText==='string'&&quote.requestText.trim().length>0,'Original request missing');
  insist(quote.requestText===currentRequestText,'Request edited after quote calculation');
  insist(review?.reviewedEntireRequest===true&&typeof review.reviewer==='string'&&review.reviewer.trim(),'Human reviewer must attest full request');
  insist(Array.isArray(review.decisions)&&review.decisions.length>0,'Missing explicit source-span decisions');
  let cursor=0;const included=[];const byId=new Set();
  for(const d of review.decisions){
    insist(Number.isInteger(d.start)&&Number.isInteger(d.end)&&d.start===cursor&&d.end>d.start&&d.end<=quote.requestText.length,'Unreviewed or overlapping request text');
    insist(quote.requestText.slice(d.start,d.end)===d.text,'Source span does not match original');
    insist(['INCLUDED','EXCLUDED','CONTEXT'].includes(d.status),'Unresolved request disposition');
    if(d.status==='INCLUDED'){
      insist(typeof d.productId==='string'&&Number.isSafeInteger(d.quantity)&&d.quantity>0,'Invalid included decision');
      insist(!byId.has(d.productId),'Duplicate included product decision');
      byId.add(d.productId);included.push(d);
    }else {
      insist(d.productId===null&&d.quantity===null,'Excluded/context spans cannot link to billed item');
      if(/[\p{L}\p{N}]/u.test(d.text)){
        insist(typeof d.reason==='string'&&d.reason.trim().length>=5,'Nonbillable commercial/context span requires an explicit review reason');
      }
    }
    cursor=d.end;
  }
  insist(cursor===quote.requestText.length,'Unreviewed request tail');
  insist(included.length===quote.lines?.length,'Included source decisions do not match billable lines');
  for(const l of quote.lines){insist(included.some(x=>x.productId===l.productId&&x.quantity===l.quantity),`Unreviewed or mismatched line ${l.productId}`)}
  insist(Array.isArray(catalog)&&catalog.length>0,'Authoritative catalog unavailable');
  try {validateCorrectionLedger(quote.requestText,quote.correctionLedger,quote.lines)}
  catch(e){insist(false,e.message)}
  const simple=quote.lines.map(l=>({productId:l.productId,productName:l.productName,quantity:l.quantity,
    quantityInferred:Boolean(l.quantityInferred),quantityAmbiguous:Boolean(l.quantityAmbiguous),sourceSpan:l.sourceSpan ?? null}));
  // Recalculate from original lines + independent catalog input; never trust cached quote total.
  const rebuilt=calculateQuote(simple,catalog,{requestText:quote.requestText,quoteId:quote.quoteId,
    customer:quote.customer,createdAt:quote.createdAt,requestedCurrency:quote.requestedCurrency,
    correctionLedger:quote.correctionLedger});
  insist(rebuilt.canApprove,`Recomputed quote still has ${rebuilt.errorCount} blocking errors`);
  insist(rebuilt.currency===quote.currency,'Quote currency changed since approval preview');
  insist(rebuilt.grandTotal===quote.grandTotal&&rebuilt.taxTotal===quote.taxTotal&&rebuilt.subtotal===quote.subtotal,'Quote figures changed since calculation');
  // Hardening: source metadata may change without subtotal change; compare FULL price lookup and trace.
  for(let i=0;i<rebuilt.lines.length;i++){
    const original=quote.lines[i],fresh=rebuilt.lines[i];
    insist(original.productId===fresh.productId && original.unitPrice===fresh.unitPrice&&original.taxRate===fresh.taxRate,'Catalog price or tax changed');
    insist(JSON.stringify(original.trace)===JSON.stringify(fresh.trace),'Trace/source data changed');
  }
  const approved=approveQuote(rebuilt,review.reviewer.trim(),{catalog,review,
    currentRequestText,currentCustomerName:quote.customer});
  // A separate artifact is linked to the reviewed complete original input.
  const {evidence,externalDigest}=await buildEvidence(approved,review);
  return {approved,evidence,externalDigest};
}
