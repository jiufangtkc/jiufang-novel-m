import { readFileSync } from 'node:fs';
import React, { Profiler, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as copy from '../copy/termAutocompleteCopy';
import type { ChapterNode } from '../data/demo';
import type { FileCard } from '../db/projectFile';
import { CURRENT_SCHEMA_VERSION } from '../db/migrations';
import {
  getSharedTermIndexBuildCount,
  resetSharedTermIndexCacheForTest,
  type AutocompleteMatch,
} from '../domain/termAutocomplete';
import { CATEGORY_CHARACTER } from '../domain/cardCategories';
import * as autoSaveDomain from '../domain/autoSave';
import * as caretLayout from '../editor/caretLayout';
import { LayoutProvider } from '../layout';
import { SYMBOL_BAR_STORAGE_KEY, resetSymbolBarSession } from '../state/symbolBarSetting';
import { EditorPane } from '../screens/EditorPane';
import { SampleProvider, useSample } from '../state/sampleStore';
import { demoFixtureState } from '../state/testing/sampleFixture';
import { TermAutocompleteBar } from './TermAutocompleteBar';
import { WritingCardsDrawer } from './WritingCardsDrawer';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const SIMPLIFIED_CHARS =
  /[删暂记说这为没现还进时请标样选会备储复预关条满丢仅写显确认实体处个变无损坏较资击顿问号单书叹]/u;

function renderBar(props: {
  disabled?: boolean;
  initialMatch?: AutocompleteMatch;
}) {
  return renderToStaticMarkup(
    React.createElement(
      SampleProvider,
      { initialState: demoFixtureState() },
      React.createElement(TermAutocompleteBar, {
        textareaRef: { current: null },
        projectId: 'fog',
        isComposingRef: { current: false },
        disabled: props.disabled ?? false,
        onFallbackInputRef: { current: null },
        onOpenCard: () => undefined,
        initialMatch: props.initialMatch,
      }),
    ),
  );
}

/* ---------- 輕量純 Node DOM（供 React 19 createRoot 實際掛載 EditorPane 測試）---------- */

type ListenerEntry = { listener: EventListenerOrEventListenerObject; capture: boolean };

class MiniEventTarget {
  private _listeners = new Map<string, ListenerEntry[]>();

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (!listener) return;
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this._listeners.get(type) ?? [];
    if (!list.some((item) => item.listener === listener && item.capture === capture)) {
      list.push({ listener, capture });
      this._listeners.set(type, list);
    }
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    if (!listener) return;
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this._listeners.get(type);
    if (!list) return;
    const next = list.filter((item) => !(item.listener === listener && item.capture === capture));
    if (next.length > 0) this._listeners.set(type, next);
    else this._listeners.delete(type);
  }

  _invokeListeners(event: Event, phaseCapture: boolean | 'all'): boolean {
    const list = this._listeners.get(event.type);
    if (!list || list.length === 0) return true;
    let stoppedImmediate = false;
    const origStopImm = event.stopImmediatePropagation;
    Object.defineProperty(event, 'stopImmediatePropagation', {
      configurable: true,
      value: () => {
        stoppedImmediate = true;
        if (typeof origStopImm === 'function') origStopImm.call(event);
      },
    });
    for (const entry of [...list]) {
      if (phaseCapture !== 'all' && entry.capture !== phaseCapture) continue;
      if (typeof entry.listener === 'function') entry.listener.call(this, event);
      else entry.listener.handleEvent(event);
      if (stoppedImmediate) break;
    }
    return !event.defaultPrevented;
  }

  dispatchEvent(event: Event): boolean {
    const path: MiniEventTarget[] = [];
    let cur: unknown = this;
    while (cur instanceof MiniEventTarget) {
      path.push(cur);
      cur = (cur as { parentNode?: unknown }).parentNode ?? null;
    }
    const last = path[path.length - 1];
    const ownerDoc = (this as { ownerDocument?: MiniEventTarget | null }).ownerDocument ?? null;
    if (ownerDoc && last !== ownerDoc) path.push(ownerDoc);

    let stopped = false;
    const origStop = event.stopPropagation;
    Object.defineProperty(event, 'stopPropagation', {
      configurable: true,
      value: () => {
        stopped = true;
        if (typeof origStop === 'function') origStop.call(event);
      },
    });
    Object.defineProperty(event, 'target', { configurable: true, value: this });

    for (let i = path.length - 1; i >= 1 && !stopped; i -= 1) {
      Object.defineProperty(event, 'currentTarget', { configurable: true, value: path[i] });
      path[i]!._invokeListeners(event, true);
    }
    if (!stopped) {
      Object.defineProperty(event, 'currentTarget', { configurable: true, value: this });
      this._invokeListeners(event, 'all');
    }
    if (event.bubbles) {
      for (let i = 1; i < path.length && !stopped; i -= -1) {
        Object.defineProperty(event, 'currentTarget', { configurable: true, value: path[i] });
        path[i]!._invokeListeners(event, false);
      }
    }
    return !event.defaultPrevented;
  }
}

function toDataKey(attr: string): string {
  return attr.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function toDataAttr(prop: string): string {
  return `data-${prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
}

function splitTopComma(input: string): string[] {
  return input.split(',').map((s) => s.trim()).filter(Boolean);
}

function matchSimpleSelector(el: MiniElement, compound: string): boolean {
  let rest = compound.trim();
  if (!rest) return false;
  const tagMatch = rest.match(/^([a-zA-Z0-9_-]+)/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[1]!.toLowerCase()) return false;
    rest = rest.slice(tagMatch[1]!.length);
  }
  while (rest.length > 0) {
    if (rest.startsWith('#')) {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m || el.id !== m[1]) return false;
      rest = rest.slice(m[0].length);
      continue;
    }
    if (rest.startsWith('.')) {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m || !el.classList.contains(m[1]!)) return false;
      rest = rest.slice(m[0].length);
      continue;
    }
    if (rest.startsWith('[')) {
      const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
      if (!m) return false;
      const attr = m[1]!;
      const expected = m[2] ?? m[3] ?? m[4];
      const actual = el.getAttribute(attr);
      if (expected === undefined) {
        if (actual === null) return false;
      } else if (actual !== expected) {
        return false;
      }
      rest = rest.slice(m[0].length);
      continue;
    }
    return false;
  }
  return true;
}

function matchesSelector(el: MiniElement, selector: string): boolean {
  for (const part of splitTopComma(selector)) {
    const tokens = part.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/);
    let idx = tokens.length - 1;
    if (!matchSimpleSelector(el, tokens[idx]!)) continue;
    idx -= 1;
    let cur: MiniElement | null = el;
    let ok = true;
    while (idx >= 0) {
      if (tokens[idx] === '>') {
        idx -= 1;
        cur = cur?.parentElement ?? null;
        if (!cur || !matchSimpleSelector(cur, tokens[idx]!)) {
          ok = false;
          break;
        }
        idx -= 1;
      } else {
        let p: MiniElement | null = cur?.parentElement ?? null;
        while (p && !matchSimpleSelector(p, tokens[idx]!)) p = p.parentElement;
        if (!p) {
          ok = false;
          break;
        }
        cur = p;
        idx -= 1;
      }
    }
    if (ok) return true;
  }
  return false;
}

class MiniNode extends MiniEventTarget {
  readonly nodeType: number;
  readonly nodeName: string;
  ownerDocument: MiniDocument | null = null;
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];

  constructor(nodeType: number, nodeName: string, ownerDocument: MiniDocument | null) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get parentElement(): MiniElement | null {
    return this.parentNode instanceof MiniElement ? this.parentNode : null;
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): MiniNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get previousSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i > 0 ? this.parentNode.childNodes[i - 1]! : null;
  }

  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 && i + 1 < this.parentNode.childNodes.length
      ? this.parentNode.childNodes[i + 1]!
      : null;
  }

  get isConnected(): boolean {
    let cur: MiniNode | null = this;
    while (cur) {
      if (cur.nodeType === 9) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  contains(other: MiniNode | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  appendChild<T extends MiniNode>(child: T): T {
    return this.insertBefore(child, null);
  }

  insertBefore<T extends MiniNode>(child: T, ref: MiniNode | null): T {
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.insertBefore(item, ref);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument ?? (this.nodeType === 9 ? (this as unknown as MiniDocument) : null);
    if (!ref) {
      this.childNodes.push(child);
    } else {
      const idx = this.childNodes.indexOf(ref);
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
    }
    return child;
  }

  removeChild<T extends MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChild<T extends MiniNode>(next: MiniNode, old: T): T {
    this.insertBefore(next, old);
    return this.removeChild(old);
  }

  replaceChildren(...nodes: Array<MiniNode | string>): void {
    for (const c of [...this.childNodes]) this.removeChild(c);
    for (const n of nodes) {
      if (typeof n === 'string') {
        if (this.ownerDocument) this.appendChild(this.ownerDocument.createTextNode(n));
      } else {
        this.appendChild(n);
      }
    }
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  get textContent(): string {
    if (this.nodeType === 3 || this.nodeType === 8) return (this as unknown as { data: string }).data;
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    const s = val == null ? '' : String(val);
    if (this.nodeType === 3 || this.nodeType === 8) {
      (this as unknown as { data: string }).data = s;
      return;
    }
    for (const c of [...this.childNodes]) this.removeChild(c);
    if (s && this.ownerDocument) this.appendChild(this.ownerDocument.createTextNode(s));
  }
}

class MiniText extends MiniNode {
  data: string;
  constructor(data: string, ownerDocument: MiniDocument) {
    super(3, '#text', ownerDocument);
    this.data = data;
  }
  get nodeValue(): string {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = v == null ? '' : String(v);
  }
}

class MiniComment extends MiniNode {
  data: string;
  constructor(data: string, ownerDocument: MiniDocument) {
    super(8, '#comment', ownerDocument);
    this.data = data;
  }
}

class MiniDocumentFragment extends MiniNode {
  constructor(ownerDocument: MiniDocument) {
    super(11, '#document-fragment', ownerDocument);
  }
}

class MiniElement extends MiniNode {
  readonly tagName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  private _attrs = new Map<string, string>();
  private _styleMap = new Map<string, string>();
  style: Record<string, unknown>;
  dataset: Record<string, string>;
  disabled = false;
  readOnly = false;
  type = '';
  tabIndex = 0;
  scrollTop = 0;
  scrollLeft = 0;
  scrollHeight = 400;
  clientHeight = 400;
  offsetTop = 0;
  offsetHeight = 24;

  constructor(tagName: string, ownerDocument: MiniDocument) {
    const upper = tagName.toUpperCase();
    super(1, upper, ownerDocument);
    this.tagName = upper;
    const styleMap = this._styleMap;
    this.style = new Proxy(
      {
        setProperty: (k: string, v: string) => {
          styleMap.set(k, v);
        },
        removeProperty: (k: string) => {
          styleMap.delete(k);
          return '';
        },
        getPropertyValue: (k: string) => styleMap.get(k) ?? '',
      } as Record<string, unknown>,
      {
        get: (target, prop: string) => (prop in target ? target[prop] : (styleMap.get(prop) ?? '')),
        set: (target, prop: string, val) => {
          if (prop in target) target[prop] = val;
          else styleMap.set(prop, val == null ? '' : String(val));
          return true;
        },
      },
    );
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_, prop: string) => this._attrs.get(toDataAttr(prop)),
      set: (_, prop: string, val: string) => {
        this._attrs.set(toDataAttr(prop), String(val));
        return true;
      },
      deleteProperty: (_, prop: string) => {
        this._attrs.delete(toDataAttr(prop));
        return true;
      },
    });
  }

  get id(): string {
    return this._attrs.get('id') ?? '';
  }
  set id(v: string) {
    this._attrs.set('id', String(v));
  }

  get className(): string {
    return this._attrs.get('class') ?? '';
  }
  set className(v: string) {
    this._attrs.set('class', v == null ? '' : String(v));
  }

  get classList() {
    const list = () => (this._attrs.get('class') ?? '').split(/\s+/).filter(Boolean);
    const save = (items: string[]) => this._attrs.set('class', items.join(' '));
    return {
      contains: (c: string) => list().includes(c),
      add: (...cs: string[]) => {
        const set = new Set(list());
        for (const c of cs) if (c) set.add(c);
        save([...set]);
      },
      remove: (...cs: string[]) => {
        const drop = new Set(cs);
        save(list().filter((c) => !drop.has(c)));
      },
      toggle: (c: string, force?: boolean) => {
        const has = list().includes(c);
        const next = force ?? !has;
        if (next && !has) save([...list(), c]);
        else if (!next && has) save(list().filter((x) => x !== c));
        return next;
      },
    };
  }

  getAttribute(name: string): string | null {
    return this._attrs.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: string): void {
    const key = name.toLowerCase();
    const val = String(value);
    this._attrs.set(key, val);
    if (key === 'disabled') this.disabled = true;
    if (key === 'readonly') this.readOnly = true;
    if (key === 'type') this.type = val;
    if (key.startsWith('data-')) void toDataKey(key);
  }

  removeAttribute(name: string): void {
    const key = name.toLowerCase();
    this._attrs.delete(key);
    if (key === 'disabled') this.disabled = false;
    if (key === 'readonly') this.readOnly = false;
  }

  hasAttribute(name: string): boolean {
    return this._attrs.has(name.toLowerCase());
  }

  get innerHTML(): string {
    return '';
  }
  set innerHTML(_v: string) {
    for (const c of [...this.childNodes]) this.removeChild(c);
  }

  focus(): void {
    const doc = this.ownerDocument;
    if (!doc) return;
    const prev = doc.activeElement;
    if (prev === this) return;
    doc.activeElement = this;
    if (prev && prev instanceof MiniElement) {
      prev.dispatchEvent(new Event('blur', { bubbles: false }));
    }
    this.dispatchEvent(new Event('focus', { bubbles: false }));
    this.dispatchEvent(new Event('focusin', { bubbles: true }));
  }

  blur(): void {
    const doc = this.ownerDocument;
    if (!doc || doc.activeElement !== this) return;
    doc.activeElement = doc.body;
    this.dispatchEvent(new Event('blur', { bubbles: false }));
  }

  click(): void {
    const ev = new Event('click', { bubbles: true, cancelable: true });
    this.dispatchEvent(ev);
  }

  getBoundingClientRect() {
    return { top: 0, left: 0, right: 400, bottom: 400, width: 400, height: 400, x: 0, y: 0 };
  }

  getAnimations() {
    return [];
  }

  attachEvent() {}
  detachEvent() {}

  matches(selector: string): boolean {
    return matchesSelector(this, selector);
  }

  closest(selector: string): MiniElement | null {
    let cur: MiniElement | null = this;
    while (cur) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MiniElement[] {
    const found: MiniElement[] = [];
    const walk = (node: MiniNode) => {
      for (const c of node.childNodes) {
        if (c instanceof MiniElement) {
          if (matchesSelector(c, selector)) found.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class MiniTextAreaElement extends MiniElement {
  private _value = '';
  defaultValue = '';
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
  selectionDirection: 'forward' | 'backward' | 'none' = 'none';

  constructor(ownerDocument: MiniDocument) {
    super('textarea', ownerDocument);
  }

  get value(): string {
    return this._value;
  }
  set value(v: string) {
    this._value = v == null ? '' : String(v);
  }

  setSelectionRange(start: number | null, end: number | null): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
}

class MiniInputElement extends MiniElement {
  private _value = '';
  defaultValue = '';
  checked = false;
  defaultChecked = false;
  constructor(ownerDocument: MiniDocument) {
    super('input', ownerDocument);
  }
  get value(): string {
    return this._value;
  }
  set value(v: string) {
    this._value = v == null ? '' : String(v);
  }
}

class MiniDocument extends MiniNode {
  documentElement: MiniElement;
  head: MiniElement;
  body: MiniElement;
  activeElement: MiniElement | null;
  defaultView: unknown = null;
  visibilityState: 'visible' | 'hidden' = 'visible';
  fonts = { ready: Promise.resolve() };

  constructor() {
    super(9, '#document', null);
    this.ownerDocument = this;
    this.documentElement = new MiniElement('html', this);
    this.head = new MiniElement('head', this);
    this.body = new MiniElement('body', this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  hasFocus(): boolean {
    return true;
  }

  createElement(tagName: string): MiniElement {
    const lower = tagName.toLowerCase();
    if (lower === 'textarea') return new MiniTextAreaElement(this);
    if (lower === 'input') return new MiniInputElement(this);
    return new MiniElement(tagName, this);
  }

  createElementNS(ns: string, tagName: string): MiniElement {
    const el = this.createElement(tagName);
    el.namespaceURI = ns;
    return el;
  }

  createTextNode(data: string): MiniText {
    return new MiniText(data, this);
  }

  createComment(data: string): MiniComment {
    return new MiniComment(data, this);
  }

  createDocumentFragment(): MiniDocumentFragment {
    return new MiniDocumentFragment(this);
  }

  querySelectorAll(selector: string): MiniElement[] {
    return this.documentElement.querySelectorAll(selector);
  }

  querySelector(selector: string): MiniElement | null {
    return this.documentElement.querySelector(selector);
  }

  getElementById(id: string): MiniElement | null {
    return this.querySelector(`#${id}`);
  }
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

interface MountedHarness {
  doc: MiniDocument;
  container: MiniElement;
  root: Root;
  flushFrames: () => void;
  cleanup: () => void;
}

function installMiniDom(
  options: {
    pointerFine?: boolean;
    symbolBarEnabled?: boolean;
    innerWidth?: number;
    innerHeight?: number;
  } = {},
): MountedHarness {
  const doc = new MiniDocument();
  const container = doc.createElement('div');
  doc.body.appendChild(container);

  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  if (options.symbolBarEnabled !== undefined) {
    localStore.setItem(SYMBOL_BAR_STORAGE_KEY, options.symbolBarEnabled ? '1' : '0');
  }

  let nextFrameId = 1;
  const frameQueue = new Map<number, FrameRequestCallback>();
  const requestAnimationFrameMock = (cb: FrameRequestCallback) => {
    const id = nextFrameId++;
    frameQueue.set(id, cb);
    return id;
  };
  const cancelAnimationFrameMock = (id: number) => {
    frameQueue.delete(id);
  };
  const flushFrames = () => {
    let guard = 0;
    while (frameQueue.size > 0 && guard < 20) {
      guard += 1;
      const batch = [...frameQueue.entries()];
      frameQueue.clear();
      for (const [, cb] of batch) cb(performance.now());
    }
  };

  const width = options.innerWidth ?? 1024;
  const height = options.innerHeight ?? 768;
  const visualViewport = Object.assign(new MiniEventTarget(), {
    width,
    height,
    offsetTop: 0,
    offsetLeft: 0,
  });

  class MiniIFrameElement extends MiniElement {}

  const pointerFine = options.pointerFine ?? true;
  const win = Object.assign(new MiniEventTarget(), {
    document: doc,
    location: { pathname: '/p/fog/write/ch-1', search: '', hash: '' },
    innerWidth: width,
    innerHeight: height,
    screen: { width, height },
    localStorage: localStore,
    sessionStorage: sessionStore,
    visualViewport,
    Node: MiniNode,
    Element: MiniElement,
    HTMLElement: MiniElement,
    HTMLTextAreaElement: MiniTextAreaElement,
    HTMLInputElement: MiniInputElement,
    HTMLIFrameElement: MiniIFrameElement,
    Text: MiniText,
    DocumentFragment: MiniDocumentFragment,
    matchMedia: (query: string) => ({
      matches: query.includes('pointer: fine') ? pointerFine : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
    getComputedStyle: () => ({
      lineHeight: '24px',
      paddingTop: '0px',
      paddingBottom: '0px',
      fontSize: '16px',
      width: '400px',
      getPropertyValue: () => '',
    }),
    requestAnimationFrame: requestAnimationFrameMock,
    cancelAnimationFrame: cancelAnimationFrameMock,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
  });
  doc.defaultView = win;

  class MiniResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('localStorage', localStore);
  vi.stubGlobal('sessionStorage', sessionStore);
  vi.stubGlobal('Node', MiniNode);
  vi.stubGlobal('Element', MiniElement);
  vi.stubGlobal('HTMLElement', MiniElement);
  vi.stubGlobal('HTMLTextAreaElement', MiniTextAreaElement);
  vi.stubGlobal('HTMLInputElement', MiniInputElement);
  vi.stubGlobal('HTMLIFrameElement', MiniIFrameElement);
  vi.stubGlobal('Text', MiniText);
  vi.stubGlobal('DocumentFragment', MiniDocumentFragment);
  vi.stubGlobal('ResizeObserver', MiniResizeObserver);
  vi.stubGlobal('getComputedStyle', win.getComputedStyle);
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrameMock);
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrameMock);

  const root = createRoot(container as unknown as HTMLElement);
  return {
    doc,
    container,
    root,
    flushFrames,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

function makeDemoCard(i: number, title: string): FileCard {
  return {
    id: `wo146-card-${i}`,
    category: CATEGORY_CHARACTER,
    parent_id: null,
    title,
    content: `【範例】測試卡內容 ${i}`,
    color: 'neutral',
    is_collapsed: 0,
    sort_order: i,
  };
}

function makeChaptersState(chapterList: ChapterNode[], cards?: FileCard[]) {
  const base = demoFixtureState();
  return {
    ...base,
    projects: base.projects.map((p) =>
      p.id === 'fog'
        ? {
            ...p,
            nodes: chapterList,
            ...(cards ? { cards } : {}),
          }
        : p,
    ),
  };
}

const activeCleanups: Array<() => void> = [];

afterEach(() => {
  while (activeCleanups.length > 0) {
    activeCleanups.pop()!();
  }
  resetSymbolBarSession();
  resetSharedTermIndexCacheForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/* ---------- 原有靜態結構與用字測試 ---------- */

describe('WO-146 用字守衛與介面無障礙規範', () => {
  it('常數與輔助函式用字相符，且嚴格禁止簡體字', () => {
    expect(copy.TERM_AUTOCOMPLETE_BAR_ARIA).toBe('專有名詞提示');
    expect(copy.TERM_DUPLICATE_SEP).toBe('・');
    expect(copy.termDuplicateLabel('沈雨晴', '角色')).toBe('沈雨晴・角色');
    expect(copy.termViewLabel('沈雨晴')).toBe('看這張卡：沈雨晴');
    expect(copy.termCompleteAria('沈雨晴')).toBe('補上「沈雨晴」');
    expect(copy.termViewAria('沈雨晴')).toBe('打開「沈雨晴」這張卡');

    const samples = [
      copy.TERM_AUTOCOMPLETE_BAR_ARIA,
      copy.TERM_DUPLICATE_SEP,
      copy.termDuplicateLabel('沈雨晴', '角色'),
      copy.termViewLabel('沈雨晴'),
      copy.termCompleteAria('沈雨晴'),
      copy.termViewAria('沈雨晴'),
    ];
    for (const s of samples) expect(s).not.toMatch(SIMPLIFIED_CHARS);
  });

  it('平常與停用時不佔任何版面；補全與「看這張卡」各具正確 aria-label 與 button 型別', () => {
    expect(renderBar({ initialMatch: { kind: 'none' } })).toBe('');
    expect(
      renderBar({
        disabled: true,
        initialMatch: {
          kind: 'complete',
          matchedLength: 2,
          matchedPrefix: '沈雨',
          candidates: [
            {
              cardId: 'c1',
              categoryId: CATEGORY_CHARACTER,
              categoryName: '角色',
              title: '沈雨晴',
              titleLower: '沈雨晴',
              displayLabel: '沈雨晴',
              hasDuplicateTitle: false,
            },
          ],
        },
      }),
    ).toBe('');

    const completeHtml = renderBar({
      initialMatch: {
        kind: 'complete',
        matchedLength: 2,
        matchedPrefix: '沈雨',
        candidates: [
          {
            cardId: 'c1',
            categoryId: CATEGORY_CHARACTER,
            categoryName: '角色',
            title: '沈雨晴',
            titleLower: '沈雨晴',
            displayLabel: '沈雨晴・角色',
            hasDuplicateTitle: true,
          },
        ],
      },
    });
    expect(completeHtml).toContain('data-testid="term-autocomplete-bar"');
    expect(completeHtml).toContain('role="toolbar"');
    expect(completeHtml).toContain(`aria-label="${copy.TERM_AUTOCOMPLETE_BAR_ARIA}"`);
    expect(completeHtml).toContain('type="button"');
    expect(completeHtml).toContain('aria-label="補上「沈雨晴・角色」"');
    expect(completeHtml).toContain('>沈雨晴・角色</button>');

    const viewHtml = renderBar({
      initialMatch: {
        kind: 'view',
        matchedText: '沈雨晴',
        cards: [
          {
            cardId: 'c1',
            categoryId: CATEGORY_CHARACTER,
            categoryName: '角色',
            title: '沈雨晴',
            titleLower: '沈雨晴',
            displayLabel: '沈雨晴',
            hasDuplicateTitle: false,
          },
        ],
      },
    });
    expect(viewHtml).toContain('data-testid="term-view-chip"');
    expect(viewHtml).toContain('aria-label="打開「沈雨晴」這張卡"');
    expect(viewHtml).toContain('>看這張卡：沈雨晴</button>');
  });

  it('按鈕點擊不搶正文焦點（pointerdown／mousedown preventDefault + keepBodyFocusOnPointerDown）', () => {
    const src = read('./TermAutocompleteBar.tsx');
    expect(src).toContain("import { keepBodyFocusOnPointerDown } from '../editor/bodyFocusGuard'");
    expect(src).toContain('keepBodyFocusOnPointerDown(textareaRef.current, event)');
    expect(src).toContain('event.preventDefault()');
    expect(src).toContain('onMouseDown');
  });
});

describe('WO-146 提示列位置、專注模式、雙抽屜跳卡與樣式守衛', () => {
  const editorSrc = read('../screens/EditorPane.tsx');
  const writeScreenSrc = read('../screens/WriteScreen.tsx');
  const drawerSrc = read('./WritingCardsDrawer.tsx');
  const css = read('./termAutocompleteBar.css');

  it('放在全形標點列同一排容器內（textarea 與 status-bar 之間），專注模式不藏起，編輯卡片／搜尋標示時停用', () => {
    const textareaPos = editorSrc.indexOf('<textarea');
    const assistRowPos = editorSrc.indexOf('data-testid="editor-assist-row"');
    const acBarPos = editorSrc.indexOf('<TermAutocompleteBar');
    const symbolBarPos = editorSrc.indexOf('<SymbolBar');
    const footerPos = editorSrc.indexOf('<footer className="editor-status"');
    expect(textareaPos).toBeGreaterThan(0);
    expect(assistRowPos).toBeGreaterThan(textareaPos);
    expect(acBarPos).toBeGreaterThan(assistRowPos);
    expect(symbolBarPos).toBeGreaterThan(acBarPos);
    expect(footerPos).toBeGreaterThan(symbolBarPos);

    const barBlock = editorSrc.slice(acBarPos, symbolBarPos);
    expect(barBlock).not.toContain('focusMode');
    expect(barBlock).not.toContain('symbolBarEnabled');
    expect(barBlock).toContain('disabled={cardEdit.editing || searchHooks.marking}');
  });

  it('WritingCardsDrawer 支援 jumpTarget 同時傳分類與卡片，且兩處掛載點皆已接線', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        SampleProvider,
        { initialState: demoFixtureState() },
        React.createElement(WritingCardsDrawer, {
          projectId: 'fog',
          jumpTarget: {
            categoryId: CATEGORY_CHARACTER,
            cardId: '20000000-0000-4000-8000-000000000001',
            seq: 1,
          },
          onClose: () => undefined,
        }),
      ),
    );
    expect(html).toContain('沈雨晴');
    expect(html).toContain('data-testid="card-preview-content"');

    expect(drawerSrc).toContain('jumpTarget');
    expect(editorSrc).toContain('jumpTarget={cardJumpTarget ?? localCardJump}');
    expect(writeScreenSrc).toContain('jumpTarget={cardJumpTarget}');
  });

  it('CSS 同排規則、只用主題變數、保留橫拿 72px 內縮與專注模式底部讓位，且 schema 維持第 14 版', () => {
    const hexes = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexes).toEqual([]);
    expect(css).toContain('.editor-assist-row');
    expect(css).toContain('flex-direction: row');
    expect(css).toContain('flex-wrap: nowrap');
    expect(css).toContain('align-items: stretch');
    expect(css).toContain('.editor-assist-row:empty');
    expect(css).toContain('display: none');
    expect(css).toContain('.editor-assist-row.has-symbols > .term-autocomplete-bar');
    expect(css).toContain('max-width: min(58%, 360px)');
    expect(css).toContain('.editor-assist-row > .symbol-bar');
    expect(css).toContain('flex: 1 1 0');
    expect(css).toContain('var(--panel)');
    expect(css).toContain('var(--border)');
    expect(css).toContain('var(--accent)');
    expect(css).toContain('padding: 2px calc(72px');
    expect(css).toContain('.editor-assist-row > .term-autocomplete-bar + .symbol-bar');
    expect(css).toContain('.editor:not(.has-symbol-bar) .term-autocomplete-bar');
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
  });
});

/* ---------- 實裝掛載 EditorPane 驗證（對應審查 4 項必修）---------- */

describe('WO-146 實裝掛載 EditorPane 驗證（必修 1～4）', () => {
  const settleAsync = async () => {
    await act(async () => {
      for (let i = 0; i < 12; i += 1) {
        await Promise.resolve();
      }
    });
  };

  it('必修 1：提示列與全形標點列在 DOM 內位於同一橫排容器；關閉標點列時仍於同排顯示', async () => {
    const harness = installMiniDom({ pointerFine: true, symbolBarEnabled: true });
    activeCleanups.push(harness.cleanup);

    const chapter: ChapterNode = {
      id: 'ch-row-test',
      type: 'file',
      title: '【範例】同排測試章',
      content: '【範例】',
      progress: 'Draft',
      expanded: true,
    };

    await act(async () => {
      harness.root.render(
        React.createElement(
          SampleProvider,
          { initialState: makeChaptersState([chapter]) },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/p/fog/write/ch-row-test'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/p/:projectId/write/:chapterId',
                element: React.createElement(EditorPane, { projectId: 'fog', chapter }),
              }),
            ),
          ),
        ),
      );
    });
    await settleAsync();

    const textarea = harness.doc.querySelector('[data-testid="writing-input"]') as MiniTextAreaElement;
    expect(textarea).toBeTruthy();

    await act(async () => {
      textarea.focus();
      textarea.value = '【範例】沈雨';
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      harness.flushFrames();
    });

    const assistRow = harness.doc.querySelector('[data-testid="editor-assist-row"]');
    const acBar = harness.doc.querySelector('[data-testid="term-autocomplete-bar"]');
    const symbolBar = harness.doc.querySelector('[data-testid="symbol-bar"]');
    expect(assistRow).toBeTruthy();
    expect(acBar).toBeTruthy();
    expect(symbolBar).toBeTruthy();
    expect(assistRow?.classList.contains('has-symbols')).toBe(true);
    expect(acBar?.parentElement).toBe(assistRow);
    expect(symbolBar?.parentElement).toBe(assistRow);

    // 收起全形標點列後，提示列仍在同一排容器顯示
    const collapseBtn = harness.doc.querySelector('[data-testid="symbol-bar-collapse"]');
    expect(collapseBtn).toBeTruthy();
    await act(async () => {
      collapseBtn!.click();
      harness.flushFrames();
    });

    expect(harness.doc.querySelector('[data-testid="symbol-bar"]')).toBeNull();
    const acBarAfterCollapse = harness.doc.querySelector('[data-testid="term-autocomplete-bar"]');
    expect(acBarAfterCollapse).toBeTruthy();
    expect(acBarAfterCollapse?.parentElement).toBe(
      harness.doc.querySelector('[data-testid="editor-assist-row"]'),
    );
  });

  it('必修 2：切章造成 EditorPane 重新掛載時不重建卡片索引；僅卡片陣列身分改變時才重建', async () => {
    const harness = installMiniDom({ pointerFine: true });
    activeCleanups.push(harness.cleanup);
    resetSharedTermIndexCacheForTest();

    const ch1: ChapterNode = {
      id: 'ch-1',
      type: 'file',
      title: '【範例】第一章',
      content: '【範例】第一段。',
      progress: 'Draft',
      expanded: true,
    };
    const ch2: ChapterNode = {
      id: 'ch-2',
      type: 'file',
      title: '【範例】第二章',
      content: '【範例】第二段。',
      progress: 'Draft',
      expanded: true,
    };
    const cards300 = Array.from({ length: 300 }, (_, i) => makeDemoCard(i + 1, `【範例】人物${i + 1}`));
    let actionsRef: ReturnType<typeof useSample>['actions'] | null = null;
    function CaptureActions() {
      actionsRef = useSample().actions;
      return null;
    }

    const renderChapter = (ch: ChapterNode) =>
      React.createElement(
        MemoryRouter,
        { initialEntries: [`/p/fog/write/${ch.id}`] },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, {
            path: '/p/:projectId/write/:chapterId',
            element: React.createElement(
              React.Fragment,
              null,
              React.createElement(CaptureActions),
              React.createElement(EditorPane, { key: ch.id, projectId: 'fog', chapter: ch }),
            ),
          }),
        ),
      );

    const initialState = makeChaptersState([ch1, ch2], cards300);
    await act(async () => {
      harness.root.render(
        React.createElement(SampleProvider, { initialState }, renderChapter(ch1)),
      );
    });
    await settleAsync();
    expect(getSharedTermIndexBuildCount()).toBe(1);

    // 切到第二章再切回第一章（key 改變導致 EditorPane 與 TermAutocompleteBar 重新掛載）
    await act(async () => {
      harness.root.render(
        React.createElement(SampleProvider, { initialState }, renderChapter(ch2)),
      );
    });
    expect(getSharedTermIndexBuildCount()).toBe(1);

    await act(async () => {
      harness.root.render(
        React.createElement(SampleProvider, { initialState }, renderChapter(ch1)),
      );
    });
    expect(getSharedTermIndexBuildCount()).toBe(1);

    // 真的更新卡片標題（cards 陣列身分變更）時才重建一次
    await act(async () => {
      actionsRef!.updateCard('fog', cards300[0]!.id, { title: '【範例】改名角色' });
    });
    expect(getSharedTermIndexBuildCount()).toBe(2);
  });

  it('必修 3：實際掛載的 EditorPane 於 10 萬字章打字時，補全／看卡／消失皆不增加 EditorPane 重畫次數，且不新增 measureCaret 呼叫', async () => {
    vi.useFakeTimers();
    const editorSrc = read('../screens/EditorPane.tsx');
    expect(editorSrc).not.toContain('createTermAutocompleteStore');
    expect(editorSrc).not.toContain('bindTermAutocompleteTextarea');
    expect(editorSrc).not.toContain('matchTermAtSelection');
    // 維持既有的 2 處 measureCaret（刪稿放回跳轉定位），沒有新增任何呼叫
    expect(editorSrc.match(/measureCaret\(/g) ?? []).toHaveLength(2);

    const editorRenderSpy = vi.spyOn(autoSaveDomain, 'resolveHeaderSaveDisplay');
    const harness = installMiniDom({ pointerFine: true, symbolBarEnabled: false });
    activeCleanups.push(harness.cleanup);

    const prefix100k = '【範例】長章段落。'.repeat(11_200);
    expect(prefix100k.length).toBeGreaterThan(100_000);
    const chapter100k: ChapterNode = {
      id: 'ch-100k',
      type: 'file',
      title: '【範例】十萬字章',
      content: prefix100k,
      progress: 'Draft',
      expanded: true,
    };

    let subtreeCommits = 0;
    await act(async () => {
      harness.root.render(
        React.createElement(
          SampleProvider,
          { initialState: makeChaptersState([chapter100k]) },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/p/fog/write/ch-100k'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/p/:projectId/write/:chapterId',
                element: React.createElement(
                  Profiler,
                  {
                    id: 'editor-pane',
                    onRender: () => {
                      subtreeCommits += 1;
                    },
                  },
                  React.createElement(EditorPane, { projectId: 'fog', chapter: chapter100k }),
                ),
              }),
            ),
          ),
        ),
      );
    });
    await settleAsync();
    expect(editorRenderSpy.mock.calls.length).toBeGreaterThan(0);

    const textarea = harness.doc.querySelector('[data-testid="writing-input"]') as MiniTextAreaElement;
    expect(textarea).toBeTruthy();

    const typeAppend = (ch: string) => {
      act(() => {
        textarea.value += ch;
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        harness.flushFrames();
      });
    };

    // 先聚焦並輸入熱身字「啊」與第 1 個目標字「沈」（讓 dirty／typing 初始狀態切換完成）
    act(() => {
      textarea.focus();
      harness.flushFrames();
    });
    typeAppend('啊');
    typeAppend('沈');
    expect(harness.doc.querySelector('[data-testid="term-autocomplete-bar"]')).toBeNull();
    const editorRendersBaseline = editorRenderSpy.mock.calls.length;
    const subtreeCommitsBaseline = subtreeCommits;

    // 打「雨」→ 命中「沈雨晴」，只有 TermAutocompleteBar 提交，EditorPane 重畫次數 +0
    typeAppend('雨');
    const barComplete = harness.doc.querySelector('[data-testid="term-autocomplete-bar"]');
    expect(barComplete?.getAttribute('data-mode')).toBe('complete');
    expect(harness.doc.querySelector('[data-testid="term-complete-chip"]')?.textContent).toBe('沈雨晴');
    expect(editorRenderSpy.mock.calls.length).toBe(editorRendersBaseline);
    expect(subtreeCommits).toBe(subtreeCommitsBaseline + 1);

    // 打「晴」→ 切換為「看這張卡：沈雨晴」，只有 TermAutocompleteBar 提交，EditorPane 重畫次數 +0
    typeAppend('晴');
    const barView = harness.doc.querySelector('[data-testid="term-autocomplete-bar"]');
    expect(barView?.getAttribute('data-mode')).toBe('view');
    expect(harness.doc.querySelector('[data-testid="term-view-chip"]')?.textContent).toBe('看這張卡：沈雨晴');
    expect(editorRenderSpy.mock.calls.length).toBe(editorRendersBaseline);
    expect(subtreeCommits).toBe(subtreeCommitsBaseline + 2);

    // 連續打 50 個一般文字 → 僅第 1 個「的」隱藏提示列，後 49 字連 TermAutocompleteBar 也零重畫，EditorPane 始終 +0
    for (let i = 0; i < 50; i += 1) typeAppend('的');
    expect(harness.doc.querySelector('[data-testid="term-autocomplete-bar"]')).toBeNull();
    expect(editorRenderSpy.mock.calls.length).toBe(editorRendersBaseline);
    expect(subtreeCommits).toBe(subtreeCommitsBaseline + 3);
  });

  it('必修 4：點「看這張卡」打開抽屜跳到該卡，全程不呼叫 measureCaret', async () => {
    vi.useFakeTimers();
    const editorSrc = read('../screens/EditorPane.tsx');
    const handlerStart = editorSrc.indexOf('const handleOpenAutocompleteCard');
    const handlerEnd = editorSrc.indexOf('// WO-88', handlerStart);
    const handlerBody = editorSrc.slice(handlerStart, handlerEnd);
    expect(handlerBody).not.toContain('revealCaretWhenPanelReady');
    expect(handlerBody).not.toContain('revealCaretAbovePanel');
    expect(handlerBody).not.toContain('revealCaret(');
    expect(handlerBody).not.toContain('measureCaret');

    const measureSpy = vi.spyOn(caretLayout, 'measureCaret');
    const harness = installMiniDom({
      pointerFine: true,
      innerWidth: 390,
      innerHeight: 844,
    });
    activeCleanups.push(harness.cleanup);

    const chapter: ChapterNode = {
      id: 'ch-view-card',
      type: 'file',
      title: '【範例】看卡測試章',
      content: '【範例】沈雨晴',
      progress: 'Draft',
      expanded: true,
    };

    await act(async () => {
      harness.root.render(
        React.createElement(
          SampleProvider,
          { initialState: makeChaptersState([chapter]) },
          React.createElement(
            LayoutProvider,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/p/fog/write/ch-view-card'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/p/:projectId/write/:chapterId',
                  element: React.createElement(EditorPane, { projectId: 'fog', chapter }),
                }),
              ),
            ),
          ),
        ),
      );
    });
    await settleAsync();

    const textarea = harness.doc.querySelector('[data-testid="writing-input"]') as MiniTextAreaElement;
    await act(async () => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      textarea.dispatchEvent(new Event('click', { bubbles: true }));
      harness.flushFrames();
    });

    const viewChip = harness.doc.querySelector('[data-testid="term-view-chip"]');
    expect(viewChip).toBeTruthy();
    expect(viewChip?.textContent).toBe('看這張卡：沈雨晴');

    measureSpy.mockClear();
    await act(async () => {
      viewChip!.click();
      harness.flushFrames();
      vi.advanceTimersByTime(500);
      harness.flushFrames();
    });

    const drawer = harness.doc.querySelector('[data-testid="writing-cards-drawer"]');
    expect(drawer).toBeTruthy();
    expect(drawer?.textContent).toContain('沈雨晴');
    expect(measureSpy).not.toHaveBeenCalled();
  });
});
