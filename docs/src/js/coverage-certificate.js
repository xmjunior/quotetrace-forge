/**
 * Experimental V6: independent conservative approval coverage challenge.
 * SOURCE INDEPENDENCE: Evaluates original request text and quote source spans,
 * not human CONTEXT labels nor the parser's 'no issues' flag.
 * No LLM, external API, billing or hidden vendor knowledge.
 * Limits: a structural risk detector, NOT semantic proof of complete NLP.
 */

const NUM_WORDS = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|veinte|cien|ciento|mil)\b/iu;
const NEGATIONS = /\b(?:omit|exclude|excluding|cancel|cancelled|without|no\s+need|not\s+required|not\s+including|do\s+not\s+need|do\s+not\s+include|leave\s+out|skip|except|sans|sin|excluir|excluye|excluyendo|cancelar)\b/iu;
// Explicit numeric bounds and price ceilings are commercial requirements, not
// an exact unit count: the current quote engine has no contractual price-cap
// or availability policy. Fail closed until the customer confirms an exact
// order (or a future separately verifiable condition handler is implemented).
function unresolvedCommercialConstraints(raw){
  const reasons=[];
  const uncertainQty = /\b(?:at\s+(?:most|least)\b|no\s+(?:more|less)\s+than\b|up\s+to\s+\d|less\s+than\s+\d|more\s+than\s+\d|between\s+\d+[\s\S]{0,15}\band\s+\d+|from\s+\d+\s+to\s+\d+)\b/iu;
  const quotedPricePolicy = /\b(?:unit\s+price|price\s+per\s+(?:unit|item|box|pair)|price\s+cap|maximum\s+(?:unit\s+)?price|budget\s+(?:of|under|below|at\s+most)|not\s+exceed\s+[$€£]|no\s+more\s+than\s+[$€£])\b/iu;
  if(uncertainQty.test(raw))reasons.push('source contains quantity bounds or ranges, not an exact quantity');
  if(quotedPricePolicy.test(raw))reasons.push('source contains a price limit/budget that this catalog cannot enforce');
  // A per-group order is not an exact line quantity without resolving its
  // distribution and group count. Do not treat trailing allocation as context.
  const allocation = /\b(?:each\s+of\b|for\s+each\b|for\s+every\b|(?:per|each)\s+(?:crew|team|worker|employee|person|site|location|department|shift|branch|group|project|station|household|pessoa|equipe|turno|equipo|grupo)s?\b|(?:crews?|teams?|workers?|employees?|people|sites?|locations?|departments?|shifts?|branches?|groups?)\s+each\b|(?:por|para\s+cada)\s+(?:equipe|equipo|grupo|turno|persona|pessoa)s?\b)/iu;
  // Allocation markers with an additional amount/scope cannot be accepted as
  // narrative context. Keep this check independent of the parser's line count.
  // "8 total for two teams" can remain a total, but "6 apiece for 3 teams"
  // cannot. Do not infer multiplication from prose or override source facts.
  const quantityToken = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|many|dozens?)`;
  const allocationScope = new RegExp(String.raw`\b(?:apiece|a\s+piece|per\s+group|each\s+one|individually|respectively|twice|thrice|double|triple)\b[^.;!?\n]{0,55}\b${quantityToken}\b|\b${quantityToken}\b[^.;!?\n]{0,55}\b(?:apiece|a\s+piece|each\s+one|twice|thrice|double|triple)\b|\b(?:per|for\s+(?:each|every)(?:\s+one\s+of)?)\s+${quantityToken}\b|\bper\s+(?:warehouse|office|store|building|floor|room|school|class|facility|unit|vehicle|truck|machine|person)s?\b`, 'iu');
  if(allocation.test(raw)||allocationScope.test(raw))reasons.push('source contains a per-group allocation requiring exact independently reconciled total quantity');
  // Preserve ordinary destination/date context, but no freight or service
  // price/inclusion promise can be inferred merely from the product subtotal.
  const service = '(?:delivery|shipping|freight|transport(?:ation)?|installation|documentation|handling|entrega|env[ií]o|frete|transporte)';
  const obligation = '(?:free(?:\\s+of\\s+charge)?|no\\s+(?:extra\\s+|additional\\s+)?(?:cost|charge|fee)|at\\s+no\\s+cost|zero\\s+(?:cost|charge|fee)|included|inclusive|complimentary|prepaid|paid\\s+by|capped|maximum|not\\s+exceed(?:ing)?|gr[áa]tis|gratuito|sem\\s+custo|sin\\s+costo|inclu[ií]d[oa])';
  const serviceTerms=new RegExp('(?:\\b'+service+'\\b[^.;!?\\n]{0,55}\\b'+obligation+'\\b|\\b'+obligation+'\\b[^.;!?\\n]{0,30}\\b'+service+'\\b)','iu');
  if(serviceTerms.test(raw))reasons.push('source contains a service cost or inclusion condition not verified by the quote');
  return reasons;
}

const MATERIALS = new Set(['leather','nitrile','latex','vinyl','rubber','steel','aluminum','aluminium','plastic','cotton','wood','ceramic','welding','disposable']);
const CURRENCIES = new Set(['USD','EUR','GBP','BRL','INR','CAD','AUD','CHF','MXN','JPY','CNY','AED','ZAR','PLN','SEK','NOK','DKK','TRY']);
// Standard Intl metadata, not a handwritten list of country-currency phrases.
const CURRENCY_NAMES = (()=>{
  try {
    const names=new Intl.DisplayNames(['en'],{type:'currency'});
    // CLDR supplies actual plural currency forms, not merely singular+s
    // (Brazilian real -> Brazilian reais, British pound -> British pounds).
    return Intl.supportedValuesOf('currency').flatMap(code=>{
      const values=new Set([names.of(code)?.toLowerCase()]);
      try {
        const fmt=new Intl.NumberFormat('en',{style:'currency',currency:code,currencyDisplay:'name'});
        for(const n of [1,2,5])for(const part of fmt.formatToParts(n))
          if(part.type==='currency')values.add(part.value.toLowerCase());
      } catch(_) {}
      return [...values].filter(name=>name&&name.toUpperCase()!==code).map(name=>({code,name}));
    });
  } catch(_) {return [];}
})();

function partition(raw) {
  const out=[]; let cursor=0;
  const separators=/[,;.!?\n]+|\b(?:as\s+well\s+as|together\s+with|along\s+with|and|plus|also|y|mais|e)\b|\s*[&+]\s*/giu;
  for(const match of raw.matchAll(separators)){
    if(match.index>cursor)out.push({start:cursor,end:match.index,text:raw.slice(cursor,match.index)});
    cursor=match.index+match[0].length;
  }
  if(cursor<raw.length)out.push({start:cursor,end:raw.length,text:raw.slice(cursor)});
  return out;
}
function isContextOnly(s) {
  const text=s.trim().replace(/[.!?,;]+$/u,'').trim();
  if(!text || !/[\p{L}\p{N}]/u.test(text))return true;
  // Whitelist EXACT metadata shapes, never an arbitrary clause containing
  // words like delivery/site or ending in Inc/LLC. Those used to conceal items.
  return /^(?:hi|hello|dear|thank\s+you|thanks|regards|sincerely)(?:\s+[\p{L}\s]+)?$/iu.test(text)
    || /^(?:delivery\s+to|delivery\s+by|delivery\s+in|delivery\s+on|shipping\s+to|shipping\s+by|shipping\s+in|shipping\s+on|shipment\s+to|shipment\s+by|shipment\s+in|shipment\s+on|delivery\s+address\s*:|ship\s+to|deliver\s+to|address\s*:|for\s+delivery\b)[\p{L}\p{N}\s,:.\-]*$/iu.test(text)
    || /^for\s+\d+\s+(?:workers|staff|people|days|employees|crew)$/iu.test(text)
    || /^(?:we(?:'re|\s+are)\s+setting\s+up\b|we\s+(?:have|employ)\s+\d+\s+(?:staff|workers|people)\b)[\p{L}\p{N}\s'-]*$/iu.test(text)
    || /^(?:please\s+quote\s+in|quote\s+in|payable\s+in)\s+[A-Z]{3}$/iu.test(text)
    || /^(?:reference|ref|job\s+reference|purchase\s+order)\s*:\s*[A-Z0-9][A-Z0-9-]*$/iu.test(text)
    || /^payment\s+net\s+\d{1,3}\s+days$/iu.test(text)
    || /^for\s+[\p{L}\s'-]+\s+(?:LLC|GmbH|Ltd|Inc|Corporation)$/iu.test(text)
    || /^(?:[\p{L}\s'-]+\s+(?:LLC|GmbH|Ltd|Inc|Corporation))$/iu.test(text);
}
function linePrefixIsUnverified(prefix, product) {
  // The source product may be a catalog alias. However an *extra* adjective
  // between its quantity and recognized name cannot be fabricated by a match
  // on the generic word "boots"/"gloves". Do not claim a qualification which
  // appears nowhere in the catalog description.
  const suffix=prefix.split(/(?:[,;.!?]|\b(?:and|plus|also|with|include|add|need|order|quote|require|want)\b)/iu).pop()??prefix;
  let remaining=suffix
    .replace(/\b\d[\d,.\s]*\b/gu,' ')
    .replace(/\b(?:please|we|us|exactly|precisely|qty|quantity|x|of|the|a|an|for|to|in|some|several|few|no|more|than|pairs?|boxes?|packs?|units?|sets?|pieces?|cartons?|cases?|bundles?|rolls?|bags?|kits?)\b/giu,' ')
    .replace(/[\s\-–—():]+/gu,' ').trim();
  if(!remaining)return false;
  // Exact catalog names can contain descriptive words when the parser selected
  // a shortened alias. Reject only descriptors truly absent from catalog name.
  const known=String(product?.productName??'').toLowerCase();
  return remaining.toLowerCase().split(/\s+/u).some(token=>token.length>1 && !known.includes(token));
}
function sourceMentions(quote) {
  return (quote.requestReconciliation??[])
    .filter(x=>x.status==='RECOGNIZED_INCLUDED'&&x.sourceSpan&&Number.isInteger(x.sourceSpan.start)&&Number.isInteger(x.sourceSpan.end))
    .map(x=>({...x.sourceSpan,productId:x.productId}));
}

export function assessApprovalCoverageRisk(quote){
  const failures=[];
  const raw=String(quote?.requestText??'');
  if(!raw.trim())return ['original request missing'];
  failures.push(...unresolvedCommercialConstraints(raw));
  const mentions=sourceMentions(quote);
  const exclusions=(quote.requestReconciliation??[]).filter(x=>x.status==='EXCLUDED'&&x.sourceSpan);
  if(!mentions.length)return ['no product mentions confirmed in original request'];

  // Mixed intent and exclusions are deliberately held for reformulation or a
  // dedicated audited exclusion flow; a free-text CONTEXT reason is not enough.
  // Scoped exclusions are a valid business instruction, but only when a
  // known item was actually classified EXCLUDED and has a human decision.
  // Grouped exclusion scope remains intentionally conservative.
  if(/\b(?:without|excluding|except|do\s+not\s+include|omit)\b[^.;!?\n]*\band\b/iu.test(raw))
    failures.push('compound exclusion scope is ambiguous');
  if(NEGATIONS.test(raw) && !(quote.requestReconciliation??[]).some(x=>x.status==='EXCLUDED'))
    failures.push('negation was not linked to an excluded source item');
  if(/\b\d{1,3}[\u00a0\u202f ]\d{3}\b/u.test(raw))failures.push('space-grouped quantity is not reliably represented');

  // Catch currency changes the product-name parser did not notice. USD/EUR
  // etc must be extracted from original *currency instruction*, not from SKU.
  for(const m of raw.matchAll(/\b(?:in|currency|invoice\s+in|quoted\s+in|pay\s+in|payable\s+in)\s+([A-Z]{3})\b/gu)){
    if(!CURRENCIES.has(m[1]))failures.push(`unrecognized source currency instruction ${m[1]}`);
    else if(m[1]!==quote.currency)failures.push(`explicit source currency ${m[1]} differs from quote ${quote.currency}`);
  }

  // Recognize spelled-out ISO currency names via the platform Intl registry.
  // E.g. 'in Indian rupees' must not silently turn into a USD quotation.
  const lowerRaw=raw.toLowerCase();
  // Explicit local names and common currency symbols not covered by English
  // display names. Keep bare "real" scoped to a currency instruction.
  const aliases=[{code:'BRL',pattern:/\b(?:in|currency|em|en|payable\s+in)\s+(?:brazilian\s+reals?|brazilian\s+reais|reais|reales\s+brasile[ñn]os)\b|R\$\s*\d/iu}];
  for(const {code,pattern} of aliases)if(code!==quote.currency&&pattern.test(raw))
    failures.push(`explicit source currency ${code} differs from quote ${quote.currency}`);
  for(const {code,name} of CURRENCY_NAMES){
    if(code===quote.currency)continue;
    if(name.length<6)continue;
    const variant=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const rx=new RegExp('\\b(?:in|currency|invoice in|quote in|quoted in|payable in)\\s+'+variant+'s?\\b','iu');
    if(rx.test(lowerRaw))failures.push(`source currency name ${name} differs from quote ${quote.currency}`);
  }

  // Whole-request clause ledger: each independently requested fragment has
  // to be reconciled, not merely the first recognized noun in a long clause.
  for(const c of partition(raw)){
    const s=c.text.trim();if(!s||isContextOnly(s))continue;
    const clauseIncluded=mentions.filter(m=>m.start<c.end && m.end>c.start).sort((a,b)=>a.start-b.start);
    const clauseExcluded=exclusions.filter(m=>m.sourceSpan.start<c.end && m.sourceSpan.end>c.start);
    if(!clauseIncluded.length && clauseExcluded.length){
      const left=raw.slice(c.start,clauseExcluded[0].sourceSpan.start);
      if(!NEGATIONS.test(left))failures.push('excluded item has no explicit local negation');
      if(clauseExcluded.length!==1)failures.push('multiple exclusions require separated confirmation');
      continue;
    }
    if(!clauseIncluded.length){
      // A two-letter region after a fully recognized shipping-address clause
      // is administrative geography, not an unnamed additional product.
      if(/^[A-Z]{2}$/u.test(s) && /(?:delivery\s+to|shipping\s+to|shipment\s+to|address\s*:)[^.;!?\n]*,\s*$/iu.test(raw.slice(Math.max(0,c.start-100),c.start)))continue;
      failures.push(`source clause has no matched catalog product: ${s.slice(0,70)}`);
      continue;
    }
    // If a known product starts the clause but another item appears after it,
    // a recognized match must not silently cover that entire clause. E.g.
    // "helmets for shipment with 4 face shields".
    const end=clauseIncluded.at(-1).end;
    const trailing=raw.slice(end,c.end);
    // An extra number outside a product mention is not silently a quantity.
    // Permit tightly scoped metadata and an exact parenthetical catalog
    // descriptor; an unsupported numerical suffix must be clarified.
    const tail=trailing.trim();
    const lastProduct=quote.lines?.find(x=>x.productId===clauseIncluded.at(-1).productId);
    const normalizedDescriptor=tail.slice(1,-1).replace(/\s+/gu,' ').toLowerCase();
    const catalogDescriptor=String(lastProduct?.productName??'').match(/(?:\(([^()]+)\)|[–—]\s*([^()]+))$/u);
    const exactDescriptor=/^\([\p{L}\p{N}\s-]+\)$/u.test(tail)&&!!catalogDescriptor&&(catalogDescriptor[1]??catalogDescriptor[2]).trim().replace(/\s+/gu,' ').toLowerCase()===normalizedDescriptor;
    const exactContext=/^(?:total\s+)?for\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:workers|staff|people|days|employees|crew)$/iu.test(tail)
      || /^total\s+for\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+teams?$/iu.test(tail)
      || /^for\s+[\p{L}\s'-]+\s+(?:LLC|GmbH|Ltd|Inc|Corporation)$/iu.test(tail)
      || /^with\s+(?:shipment|shipping|delivery)\s+in\s+\d+\s+days?$/iu.test(tail)
      || /^(?:for\s+)?(?:shipment|shipping|delivery)\s+(?:to|by|on|in)\s+[\p{L}\p{N}\s-]+$/iu.test(tail)
      || /^(?:reference|ref|job\s+reference|purchase\s+order)\s*:\s*[A-Z0-9][A-Z0-9-]*$/iu.test(tail)
      || /^payment\s+net\s+\d{1,3}\s+days$/iu.test(tail);
    const continuation=/^with\s+\d+\s+(?:pairs?|boxes?|sets?|packs?)\s+of$/iu.test(tail);
    if ((/\d/u.test(tail)||NUM_WORDS.test(tail)) && !exactDescriptor && !exactContext && !continuation)
      failures.push('additional numeric scope after catalog item requires independent quantity or condition reconciliation');
    const unfinishedWrappedItem=/\b(?:with|and|plus)\s+\d+\s+(?:pairs?|boxes?|sets?|packs?)\s+of\s*$/iu.test(trailing);
    if(!unfinishedWrappedItem &&
      (/\b(?:with|including|include|add|plus|need|requires?|order|request|along\s+with)\s+(?:\d+|[a-z]+\s+)?[\p{L}\p{N}][\p{L}\p{N}\s-]*/iu.test(trailing) ||
       /\bfor\s+(?:shipment|delivery|freight|packing)\s+(?:of|including)\s+(?:\d+\s+)?[\p{L}]/iu.test(trailing)) &&
      !/\b(?:with\s+\d+\s+(?:workers|staff|people|days)|with\s+(?:delivery|shipping|installation|documentation))\b/iu.test(trailing))
      failures.push(`unreconciled request after catalog item: ${trailing.trim().slice(0,70)}`);
    if(/\b\d+\s+(?:per|each)\s+(?:box|pack|case|carton|bundle)\b/iu.test(c.text))
      failures.push('container multiplier needs exact independent unit conversion');
    let prevEnd=c.start;
    for(const m of clauseIncluded){
      const product=quote.lines?.find(x=>x.productId===m.productId);
      if(!product)continue;
      const before=raw.slice(prevEnd,m.start);
      if(NUM_WORDS.test(before))failures.push('number words require exact source quantity reconciliation');
      // Never price n "dozen" as n units, or n boxes of per-unit products.
      if(/\b(?:dozens?|gross)\b/iu.test(before))failures.push('quantity multiplier requires explicit conversion');
      // Catalog prices quoted per box must not treat 10 individual gloves as
      // 10 *boxes* of 100. Require a unit in the source itself, even if a human
      // labels the generic noun INCLUDED. The catalog's pack size is explicit.
      if(String(product.unit??'').toLowerCase()==='box' &&
        !/\b(?:box(?:es)?|packs?|cartons?|cases?)\b/iu.test(before+' '+raw.slice(m.start,Math.min(c.end,m.end+45))))
        failures.push(`source did not request catalog billing unit box for ${m.productId}`);
      const containers=before.match(/\b\d+\s+(box(?:es)?|packs?|cartons?|cases?|bundles?|pairs?)\b/iu);
      if(containers){
        const noun=containers[1].replace(/(?:es|s)$/iu,'').toLowerCase();
        const unit=String(product.unit??'').toLowerCase();
        if(noun!==unit)failures.push(`request unit ${noun} differs from catalog unit ${unit}`);
      }
      if(linePrefixIsUnverified(before,product))
        failures.push(`unsupported product qualifier near ${m.productId}: ${before.trim().slice(-70)}`);
      const knownName=String(product.productName??'').toLowerCase();
      const localPhrase=raw.slice(prevEnd,m.end).toLowerCase();
      for(const term of MATERIALS){
        const re=new RegExp(`\\b${term}\\b`,'u');
        if(re.test(localPhrase) && !re.test(knownName))
          failures.push(`source qualifier ${term} not supported by quoted product ${m.productId}`);
      }
      prevEnd=m.end;
    }
  }
  return [...new Set(failures)];
}
