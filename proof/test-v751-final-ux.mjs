/** Targeted source + UI-handler checks; not a real-browser/layout acceptance. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DEFAULT_CATALOG} from '../quotetrace-forge/src/js/catalog.js';
import {parseCSV,applyMapping,buildMapping,validateRow,validateBatch,executeMerge} from '../quotetrace-forge/src/js/csv-importer.js';
import {parseRequest} from '../quotetrace-forge/src/js/parser.js';
import {calculateQuote} from '../quotetrace-forge/src/js/engine.js';
const row={id:'TEST-001',name:'Helmet',unit:'unit',unitPrice:'50.00',currency:'USD',taxRate:'1'};
let n=0;const check=(name,fn)=>{fn();n++;console.log('PASS '+name)};
for(const taxRate of ['1','1.0','01','1.000000'])check('ambiguous tax blocked: '+taxRate,()=>{const r=validateRow({...row,taxRate},[],[row.id]);assert.equal(r.status,'Error');assert.match(r.errors.join(' '),/1% or 100%/)});
for(const [taxRate,value] of [['1%',.01],['100%',1],['0.08',.08],['8',.08],['1.5',.015],['0',0]])check('explicit or established tax convention: '+taxRate,()=>{const r=validateRow({...row,taxRate},[],[row.id]);assert.equal(r.status,'Valid');assert.equal(r.product.taxRate,value)});
for(const taxRate of ['abc','101%','1e1','1,0','-1',''])check('invalid tax rejected '+JSON.stringify(taxRate),()=>assert.equal(validateRow({...row,taxRate},[],[row.id]).status,'Error'));
const fixtures=new URL('./fixtures/v751-qa/',import.meta.url);
function load(name){let {headers,rows}=parseCSV(fs.readFileSync(new URL(name,fixtures),'utf8'));return validateBatch(applyMapping(rows,buildMapping(headers)),DEFAULT_CATALOG)}
check('exact Antigravity boundary fixture is blocked',()=>{const r=load('boundary_tax_one.csv');assert.equal(r.length,1);assert.equal(r[0].status,'Error')});
check('exact Antigravity malformed fixture still rejected',()=>{const r=load('malformed_rows.csv');assert.equal(r.length,6);assert(r.every(x=>x.status==='Error'))});
check('exact Antigravity valid aliased CSV still merges',()=>{const r=load('valid_aliased.csv');assert.equal(r.length,2);assert(!r.some(x=>x.status==='Error'));assert.equal(executeMerge(r.map(x=>x.product),DEFAULT_CATALOG,'fixture.csv').length,11)});
const nodes=new Map();let scrollCount=0,picker;
const node=id=>({id,style:{},innerHTML:'',textContent:'',value:'',checked:false,isConnected:true,dataset:{},handlers:{},addEventListener(k,f){this.handlers[k]=f},appendChild(){},remove(){},click(){},scrollIntoView(){scrollCount++},querySelectorAll(){return []},classList:{add(){},remove(){}},setAttribute(){}});
for(const id of ['main-content','nav-steps','toast-root','app-shell','loading-screen','btn-import-csv','csv-importer-root','csv-mapping-error','csv-confirm-mapping','csv-confirm-import','csv-cancel-preview','csv-cancel-mapping','csv-cancel-preview2','approver-name','review-full-confirm','review-name-notice','review-readiness-title'])nodes.set(id,node(id));
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
globalThis.document={getElementById:id=>nodes.get(id)??null,querySelectorAll:()=>[],createElement:tag=>{const el=node(tag);if(tag==='input')picker=el;return el},body:{appendChild(){}}};globalThis.window={scrollTo(){}};globalThis.FileReader=class{readAsText(f){this.onload({target:{result:f.text}})}};
await import('../quotetrace-forge/src/js/app.js');const {store}=await import('../quotetrace-forge/src/js/store.js');const html=()=>nodes.get('main-content').innerHTML;
store.dispatch({activeView:'catalog'});
check('wizard is before catalog grid',()=>assert(html().indexOf('id="csv-importer-root"')<html().indexOf('id="catalog-grid"')));
const txt=fs.readFileSync(new URL('boundary_tax_one.csv',fixtures),'utf8');nodes.get('btn-import-csv').handlers.click();picker.files=[{name:'boundary.csv',size:txt.length,text:txt}];picker.handlers.change();nodes.get('csv-confirm-mapping').handlers.click();
check('actual handlers request scrolling on mapping and preview',()=>assert.equal(scrollCount,2));
check('boundary preview shows useful error and disables confirmation',()=>{const h=nodes.get('csv-importer-root').innerHTML;assert.match(h,/Ambiguous tax rate 1/);assert.match(h,/id="csv-confirm-import"[^>]+disabled/);assert.doesNotMatch(h,/>NaN</);assert.match(h,/1 row\)/)});
nodes.get('csv-cancel-preview').handlers.click();
function setQuote(raw,cat,view){const q=calculateQuote(parseRequest(raw,cat),cat,{requestText:raw,customer:'Synthetic QA'});store.dispatch({currentQuote:q,requestText:raw,customerName:'Synthetic QA',catalog:cat,activeView:view,reviewDraft:null,proofBundle:null});return q;}
let cat=executeMerge(load('valid_aliased.csv').map(x=>x.product),DEFAULT_CATALOG,'fixture.csv');let q=setQuote('Please quote 8 safety helmets.',cat,'request');
check('unverified request totals and line withheld',()=>{assert.equal(q.canApprove,false);assert.match(html(),/Totals Withheld/);assert.match(html(),/UNVERIFIED PRICE/);assert.doesNotMatch(html(),/Grand Total<\/span>/)});
store.dispatch({activeView:'review'});check('unverified Review totals withheld and approve absent',()=>{assert.match(html(),/Totals Withheld/);assert.doesNotMatch(html(),/id="btn-approve"/)});
store.dispatch({activeView:'catalog'});check('catalog imported provenance clearly labeled',()=>assert.match(html(),/UNVERIFIED CSV IMPORT/));
setQuote('Please quote 8 safety helmets.',DEFAULT_CATALOG,'review');check('name precedes final attestation',()=>assert(html().indexOf('id="approver-name"')>=0 && html().indexOf('id="approver-name"')<html().indexOf('id="review-full-confirm"')));
setQuote('Please quote 6 safety helmets for each of 3 crews.',DEFAULT_CATALOG,'request');check('source coverage risk CTA accurately blocked',()=>assert.match(html(),/Inspect Approval Gate \(Blocked\)/));
console.log(`${n}/${n} focused checks PASS (simulated DOM / data validation only)`);
