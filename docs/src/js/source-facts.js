/**
 * V7 source-fact gate: constrain billed SKU and quantity to original request.
 * All inputs are untrusted browser data. This is a second, deterministic
 * comparison with the raw customer text, NOT authenticated customer consent,
 * semantic NLP, a cryptographic signature, or an AI inference service.
 *
 * Source changes or ambiguous quantities require the customer request to be
 * corrected and parsed again; a reviewer's assertion alone is insufficient.
 */
import {parseRequest, reconcileRequest} from './parser.js';

const hasSpan = x => x && Number.isInteger(x.start) && Number.isInteger(x.end);
const spanEquals = (a,b) => hasSpan(a) && hasSpan(b) && a.start===b.start && a.end===b.end;
const covers = (whole,part) => whole.start<=part.start && whole.end>=part.end;

export function assessSourceFactRisks(quote,review,catalog) {
  const errors=[];
  const raw=quote?.requestText;
  if (typeof raw!=='string' || !raw.trim() || !Array.isArray(catalog)) return ['original request or catalog unavailable'];
  if (!Array.isArray(review?.decisions)) return ['human review unavailable'];
  const original = parseRequest(raw,catalog);
  const originalMentions = reconcileRequest(raw,original,catalog).filter(x=>hasSpan(x.sourceSpan));
  const bySource=new Map();
  for(const rec of originalMentions){
    const key=`${rec.sourceSpan.start}:${rec.sourceSpan.end}`;
    if(bySource.has(key)) errors.push(`ambiguous overlapping source mentions at ${key}`);
    bySource.set(key,rec);
  }
  const bound=new Set();
  const accountedExclusions=new Set();
  const lines=quote.lines??[];
  for(const d of review.decisions){
    if(d.status!=='INCLUDED' && d.status!=='EXCLUDED')continue;
    const candidates=originalMentions.filter(x=>covers(d,x.sourceSpan));
    if(d.status==='EXCLUDED'){
      const excluded=candidates.filter(x=>x.status==='EXCLUDED');
      if(excluded.length!==1)errors.push(`exclusion lacks an explicit source product at characters ${d.start}-${d.end}`);
      else accountedExclusions.add(`${excluded[0].sourceSpan.start}:${excluded[0].sourceSpan.end}`);
      continue;
    }
    const included=candidates.filter(x=>x.status!=='EXCLUDED' && x.productId===d.productId);
    if(included.length!==1)errors.push(`billed ${d.productId} is not supported by the reviewed source words at ${d.start}-${d.end}`);
    else {
      const x=included[0];
      const key=`${x.sourceSpan.start}:${x.sourceSpan.end}`;
      if(bound.has(key)) errors.push(`source product at ${key} was billed more than once`);
      bound.add(key);
      const parsed=original.find(y=>y.productId===d.productId && spanEquals(y.sourceSpan,x.sourceSpan));
      if(!parsed)errors.push(`source item ${d.productId} cannot be independently parsed`);
      else if(parsed.quantityInferred || parsed.quantityAmbiguous){
        errors.push(`source quantity for ${d.productId} requires customer-confirmed revised request`);
      }else if(parsed.quantity!==d.quantity){
        errors.push(`quantity ${d.quantity} on ${d.productId} disagrees with original customer quantity ${parsed.quantity}`);
      }
    }
  }
  for(const rec of originalMentions){
    const key=`${rec.sourceSpan.start}:${rec.sourceSpan.end}`;
    if(rec.status==='EXCLUDED'){
      if(!accountedExclusions.has(key)) errors.push(`explicitly excluded ${rec.productId} was not reviewed as EXCLUDED`);
    }else if(!bound.has(key)) errors.push(`original source product ${rec.productId} at ${key} has no billed line`);
  }
  for(const l of lines){
    const candidates=originalMentions.filter(x=>x.productId===l.productId && x.status!=='EXCLUDED');
    if(candidates.length!==1)errors.push(`billed ${l.productId} has no unique original product reference`);
    else if(l.sourceSpan && !spanEquals(l.sourceSpan,candidates[0].sourceSpan))
      errors.push(`source span of ${l.productId} was altered`);
    const reviewed=review.decisions.filter(d=>d.status==='INCLUDED' && d.productId===l.productId && d.quantity===l.quantity);
    if(reviewed.length!==1)errors.push(`line ${l.productId} lacks one matching source quantity and SKU`);
  }
  return [...new Set(errors)];
}
