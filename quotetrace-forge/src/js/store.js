/**
 * Application state store — simple reactive store for the UI.
 * No external library needed.
 */

import { DEFAULT_CATALOG } from './catalog.js';

const STORAGE_KEY = 'qtf_state_v2';
const MAX_HISTORY = 20;

function cloneCatalog(items = DEFAULT_CATALOG) {
  return JSON.parse(JSON.stringify(items));
}

function createDefaultState() {
  return {
    catalog: cloneCatalog(DEFAULT_CATALOG),
    quotes: [],
    historyProofs: {},
    currentQuote: null,
    reviewDraft: null,
    proofBundle: null,
    requestText: '',
    customerName: '',
    activeView: 'request', // 'request' | 'catalog' | 'review' | 'preview'
    showAddLine: false,
    demoStep: 0,
  };
}

class Store {
  constructor() {
    this._state = this._load();
    this._listeners = [];
  }

  _load() {
    try {
      if (typeof localStorage === 'undefined') return createDefaultState();
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        return {
          ...createDefaultState(),
          ...saved,
          showAddLine: false,
        };
      }
    } catch (_) {}
    return createDefaultState();
  }

  _save() {
    try {
      if (typeof localStorage === 'undefined') return;
      const toSave = { ...this._state, showAddLine: false };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch (_) {}
  }

  get state() {
    return this._state;
  }

  subscribe(listener) {
    this._listeners.push(listener);
    return () => {
      this._listeners = this._listeners.filter((l) => l !== listener);
    };
  }

  dispatch(updater) {
    if (typeof updater === 'function') {
      this._state = updater(this._state);
    } else {
      this._state = { ...this._state, ...updater };
    }
    this._save();
    this._listeners.forEach((l) => l(this._state));
  }

  /**
   * Update state and persist without triggering full DOM re-render
   * (prevents losing input/textarea cursor focus while typing).
   */
  updateSilent(patch) {
    this._state = { ...this._state, ...patch };
    this._save();
  }

  /** Save or update a quote in the audit history list. */
  saveToHistory(quote,proofBundle=this._state.proofBundle) {
    if (!quote || !quote.quoteId) return;
    const prior=(this._state.quotes??[]).find(q=>q.quoteId===quote.quoteId);
    const priorProof=this._state.historyProofs?.[quote.quoteId];
    const eligible=quote.approvalState==='APPROVED' && proofBundle?.quoteId===quote.quoteId &&
      proofBundle?.auditHash===quote.auditHash && typeof proofBundle?.evidence==='string';
    const retainedTrusted=prior?.approvalState==='APPROVED' && priorProof?.quoteId===prior.quoteId &&
      priorProof?.auditHash===prior.auditHash && typeof priorProof?.evidence==='string';
    // Approved records with a proof are immutable history. An ordinary input
    // edit/new-quote button must not destroy or silently replace their proof.
    const historic=(retainedTrusted && !eligible) ? prior : quote;
    const existing=(this._state.quotes??[]).filter(q=>q.quoteId!==quote.quoteId);
    const updated=[JSON.parse(JSON.stringify(historic)), ...existing].slice(0,MAX_HISTORY);
    const proofById={...(this._state.historyProofs??{})};
    if(eligible)proofById[quote.quoteId]=JSON.parse(JSON.stringify(proofBundle));
    else if(!retainedTrusted)delete proofById[quote.quoteId];
    const retained=new Set(updated.map(q=>q.quoteId));
    for(const id of Object.keys(proofById))if(!retained.has(id))delete proofById[id];
    this._state={...this._state,quotes:updated,historyProofs:proofById};
    this._save();
  }

  /** Reset only the product catalog to verified defaults. */
  resetCatalog() {
    this.dispatch({ catalog: cloneCatalog(DEFAULT_CATALOG) });
  }

  reset() {
    this._state = createDefaultState();
    this._save();
    this._listeners.forEach((l) => l(this._state));
  }
}

export const store = new Store();
