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
    currentQuote: null,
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
  saveToHistory(quote) {
    if (!quote || !quote.quoteId) return;
    const existing = (this._state.quotes ?? []).filter((q) => q.quoteId !== quote.quoteId);
    const updated = [JSON.parse(JSON.stringify(quote)), ...existing].slice(0, MAX_HISTORY);
    this._state = { ...this._state, quotes: updated };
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
