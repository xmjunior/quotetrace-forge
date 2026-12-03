import assert from 'node:assert/strict';
import { DEFAULT_CATALOG, validateProduct } from '../src/js/catalog.js';
import { calculateQuote, approveQuote, APPROVAL_STATES } from '../src/js/engine.js';

function makeAttempt(product) {
  const catalog=DEFAULT_CATALOG.map(p=>p.id===product.id?product:p);
  const raw='8 safety helmets', customer='Synthetic buyer';
  const quote=calculateQuote([{productId:'P001',productName:product.name,quantity:8}],catalog,{requestText:raw,customer});
  const review={reviewer:'Synthetic QA', reviewedEntireRequest:true, decisions:[
    {start:0,end:raw.length,text:raw,status:'INCLUDED',productId:'P001',quantity:8,reason:''}
  ]};
  return () => approveQuote(quote,'Synthetic QA',{catalog,review,currentRequestText:raw,currentCustomerName:customer});
}
const [real]=DEFAULT_CATALOG;
const forged={...real,source:'Imported from supplier.csv on 2026-12-02',lastVerified:'2026-12-02'};
assert.ok(validateProduct(forged).length>0,'CSV import alone is NOT supplier verification; catalog validation must block');
assert.throws(makeAttempt(forged),/cannot be approved|unverified|import/i,'V7.2 must reject imported-only catalog source at approval');
const status={...real,provenanceStatus:'IMPORTED_UNVERIFIED'};
assert.ok(validateProduct(status).length>0,'Source status must explicitly mark unverified imported entries');
assert.throws(makeAttempt(status),/cannot be approved|unverified|import/i,'Explicitly unverified product must not be approved');
assert.equal(validateProduct(real).length,0,'Old defaults stay compatible');
assert.equal(makeAttempt(real)().approvalState,APPROVAL_STATES.APPROVED,'Old default demonstrator remains approvable');
console.log('PASS import-origin provenance fail-closed: 6 assertions');
