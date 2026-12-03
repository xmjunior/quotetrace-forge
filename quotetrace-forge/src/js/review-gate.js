/**
 * Experimental V3: explicit, full-source manual request review model.
 * The segmentation is a viewing aid, NOT an NLP completeness guarantee.
 * No status is inferred or auto-confirmed. Human must label every span.
 * Authorship: LAB 2 / ChatGPT, not Kiro.
 */
import { computeAuditHash } from './engine.js';

const STATES = new Set(['INCLUDED','EXCLUDED','CONTEXT']);
const MAX_TEXT_LENGTH = 12000;
const MAX_SEGMENTS = 250;

function splitText(raw, start, end) {
  if (start >= end) return [];
  const section = raw.slice(start, end);
  // Exact offsets preserved: separators belong to the preceding segment.
  const boundaries = /[,;.!?\n]+(?:\s+)?|\b(?:and|plus|also)\b\s*/gi;
  let cursor = 0;
  const result = [];
  for (const match of section.matchAll(boundaries)) {
    const stop = match.index + match[0].length;
    if (stop > cursor) result.push({start:start+cursor,end:start+stop,kind:'TEXT',suggestedProduct:null});
    cursor=stop;
  }
  if (cursor<section.length) result.push({start:start+cursor,end,kind:'TEXT',suggestedProduct:null});
  return result;
}

export function buildReviewDraft(quote) {
  if (!quote || typeof quote.requestText !== 'string' || !quote.requestText.trim()) throw new Error('Original request required');
  const raw=quote.requestText;
  if(raw.length>MAX_TEXT_LENGTH) throw new Error('Request too large for this review interface');
  const mentions=(quote.requestReconciliation??[])
    .filter(r=>r.sourceSpan && Number.isInteger(r.sourceSpan.start)&&Number.isInteger(r.sourceSpan.end))
    .map(r=>({start:r.sourceSpan.start,end:r.sourceSpan.end,kind:'MENTION',suggestedProduct:r.productId??null}))
    .filter(r=>r.start>=0&&r.end>r.start&&r.end<=raw.length)
    .sort((a,b)=>a.start-b.start || b.end-a.end);
  const segments=[];let cursor=0;
  for(const m of mentions){
    if(m.start<cursor)continue; // suppress overlapping mention aliases
    segments.push(...splitText(raw,cursor,m.start));segments.push(m);cursor=m.end;
  }
  segments.push(...splitText(raw,cursor,raw.length));
  if(!segments.length||segments.length>MAX_SEGMENTS)throw new Error('Request review exceeds safe segment limit');
  const decisions=segments.map((s,i)=>({id:i,start:s.start,end:s.end,text:raw.slice(s.start,s.end),
    kind:s.kind,suggestedProduct:s.suggestedProduct,
    status:'',productId:null,quantity:null,reason:''}));
  const assembled=decisions.map(d=>d.text).join('');
  if(assembled!==raw)throw new Error('Full text coverage was not preserved');
  return {version:'qtf-human-review-v1',quoteId:quote.quoteId,
    quoteAuditHash:computeAuditHash(quote),requestText:raw,
    reviewedEntireRequest:false,reviewer:'',decisions};
}

export function reviewMatchesQuote(quote,draft,currentRequestText,currentCustomerName) {
  if(!quote||!draft||draft.quoteId!==quote.quoteId || draft.version!=='qtf-human-review-v1')return false;
  if(quote.requestText!==currentRequestText || draft.requestText!==quote.requestText)return false;
  if((quote.customer??'')!==(currentCustomerName??''))return false;
  if(draft.quoteAuditHash!==computeAuditHash(quote))return false;
  return true;
}

export function validateReviewDraft(quote,draft,currentRequestText,currentCustomerName){
  if(!reviewMatchesQuote(quote,draft,currentRequestText,currentCustomerName))throw new Error('Review stale: request, customer, catalog, or quote changed. Review again.');
  if(!draft.reviewedEntireRequest)throw new Error('Confirm that you reviewed every source segment');
  if(typeof draft.reviewer!=='string'||!draft.reviewer.trim())throw new Error('Human reviewer name is required');
  const text=quote.requestText,lines=quote.lines??[];
  let cursor=0;const included=new Set();
  for(const [idx,d] of draft.decisions.entries()){
    if(!Number.isInteger(d.start)||!Number.isInteger(d.end)||d.start!==cursor||d.end<=d.start||d.end>text.length||d.text!==text.slice(d.start,d.end)){
      throw new Error(`Invalid or unreviewed source segment ${idx+1}`);
    }
    if(!STATES.has(d.status))throw new Error(`Segment ${idx+1} has not been classified`);
    if(d.status==='INCLUDED'){
      if(!d.productId||!Number.isSafeInteger(d.quantity)||d.quantity<=0)throw new Error(`Segment ${idx+1}: select a product and exact quantity`);
      const matching=lines.filter(l=>l.productId===d.productId&&l.quantity===d.quantity);
      if(matching.length!==1||included.has(d.productId))throw new Error(`Segment ${idx+1}: included item does not uniquely match quote`);
      included.add(d.productId);
    } else {
      if(d.productId!==null||d.quantity!==null)throw new Error(`Segment ${idx+1}: nonincluded text cannot be billed`);
      // For meaningful context/exclusions require a human explanation. This is
      // explicit accountability, NOT proof their interpretation is correct.
      if(/[\p{L}\p{N}]/u.test(d.text) && (typeof d.reason!=='string'||d.reason.trim().length<5)){
        throw new Error(`Segment ${idx+1}: provide a reason for ${d.status.toLowerCase()} text`);
      }
    }
    cursor=d.end;
  }
  if(cursor!==text.length)throw new Error('Original request tail was not reviewed');
  if(included.size!==lines.length)throw new Error('Every billable line requires its own included source segment');
  return {reviewer:draft.reviewer.trim(),reviewedEntireRequest:true,
    decisions:draft.decisions.map(d=>({start:d.start,end:d.end,text:d.text,status:d.status,
      productId:d.status==='INCLUDED'?d.productId:null,
      quantity:d.status==='INCLUDED'?d.quantity:null,
      reason:d.status==='INCLUDED'?'':(typeof d.reason==='string'?d.reason.trim():'')}))};
}

export function summarizeReview(draft) {
  const stats={total:0,unreviewed:0,included:0,excluded:0,context:0};
  for(const d of draft?.decisions??[]){stats.total++;if(!d.status)stats.unreviewed++;
    else if(d.status==='INCLUDED')stats.included++;
    else if(d.status==='EXCLUDED')stats.excluded++;
    else if(d.status==='CONTEXT')stats.context++;
  }
  return stats;
}
