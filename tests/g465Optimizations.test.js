import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCatalogLoader } from '../src/context/catalogLoader.js';
import { loadFacebookSdk, resetFacebookSdkStateForTests } from '../src/utils/facebookSdk.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function createMockDom() {
  const elementsById = new Map();
  const appendedScripts = [];
  const prependedNodes = [];

  const createNode = (tag) => {
    const listeners = new Map();
    return {
      tagName: tag.toUpperCase(),
      id: '',
      async: false,
      defer: false,
      crossOrigin: '',
      src: '',
      onload: null,
      onerror: null,
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      trigger(type) {
        if (type === 'load' && typeof this.onload === 'function') this.onload();
        if (type === 'error' && typeof this.onerror === 'function') this.onerror();
        const fn = listeners.get(type);
        if (typeof fn === 'function') fn();
      },
    };
  };

  const doc = {
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    createElement(tag) {
      return createNode(tag);
    },
    body: {
      prepend(node) {
        prependedNodes.push(node);
        if (node.id) elementsById.set(node.id, node);
      },
      appendChild(node) {
        appendedScripts.push(node);
        if (node.id) elementsById.set(node.id, node);
      },
    },
  };

  return { doc, elementsById, appendedScripts, prependedNodes };
}

test('F-04: loadFacebookSdk inyecta #fb-root y script una sola vez y reutiliza promesa en vuelo', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  resetFacebookSdkStateForTests();

  const { doc, appendedScripts, prependedNodes } = createMockDom();
  const mockFb = { XFBML: { parse: () => {} } };
  globalThis.window = {};
  globalThis.document = doc;

  try {
    const p1 = loadFacebookSdk();
    const p2 = loadFacebookSdk();
    assert.equal(p1, p2);
    assert.equal(prependedNodes.length, 1);
    assert.equal(prependedNodes[0].id, 'fb-root');
    assert.equal(appendedScripts.length, 1);
    assert.equal(appendedScripts[0].id, 'facebook-jssdk');
    assert.match(appendedScripts[0].src, /^https:\/\/connect\.facebook\.net\//);

    globalThis.window.FB = mockFb;
    appendedScripts[0].trigger('load');

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1, mockFb);
    assert.equal(r2, mockFb);

    // Llamada posterior devuelve window.FB sin reinyectar script
    const r3 = await loadFacebookSdk();
    assert.equal(r3, mockFb);
    assert.equal(appendedScripts.length, 1);
  } finally {
    resetFacebookSdkStateForTests();
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});

test('F-04: loadFacebookSdk limpia promesa tras error para permitir reintento posterior', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  resetFacebookSdkStateForTests();

  const { doc, elementsById, appendedScripts } = createMockDom();
  globalThis.window = {};
  globalThis.document = doc;

  try {
    const failingPromise = loadFacebookSdk();
    assert.equal(appendedScripts.length, 1);
    appendedScripts[0].trigger('error');

    await assert.rejects(failingPromise, /No se pudo cargar Facebook SDK/);

    // Si el script se elimina o falla, otro intento crea una nueva promesa (no queda colgada)
    elementsById.delete('facebook-jssdk');
    const retryPromise = loadFacebookSdk();
    assert.equal(appendedScripts.length, 2);
    const mockFb = { XFBML: { parse: () => {} } };
    globalThis.window.FB = mockFb;
    appendedScripts[1].trigger('load');
    assert.equal(await retryPromise, mockFb);
  } finally {
    resetFacebookSdkStateForTests();
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});

test('F-03: createCatalogLoader deduplica cargas concurrentes y solo carga al invocarse', async () => {
  let categoryCalls = 0;
  let specialtyCalls = 0;
  let lastState = null;

  const loader = createCatalogLoader({
    getAdapter: () => ({ isLocalMemory: true }),
    onStateChange: (patch) => {
      lastState = { ...(lastState || {}), ...patch };
    },
    fetchCategories: async () => {
      categoryCalls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return [{ id: 'cat-1', name: 'Cat 1', order: 1 }];
    },
    fetchSpecialties: async () => {
      specialtyCalls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return [{ id: 'spec-1', name: 'Spec 1', categoryId: 'cat-1', order: 1 }];
    },
  });

  // Antes de invocar load(), 0 consultas
  assert.equal(categoryCalls, 0);
  assert.equal(specialtyCalls, 0);

  const [resA, resB] = await Promise.all([loader.load(), loader.load()]);
  assert.equal(categoryCalls, 1);
  assert.equal(specialtyCalls, 1);
  assert.equal(resA.categories.length, 1);
  assert.equal(resB.specialties.length, 1);
  assert.equal(lastState.loading, false);
});

test('Invariantes estáticos F-02, F-03 y F-04 en index.html, App.jsx, Home.jsx y CatalogContext.jsx', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(indexHtml.includes('connect.facebook.net'), false);
  assert.equal(indexHtml.includes('fb-root'), false);

  const appJsx = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
  assert.match(appJsx, /<CatalogProvider\s+autoLoad=\{false\}>/);

  const catalogCtx = fs.readFileSync(path.join(ROOT, 'src/context/CatalogContext.jsx'), 'utf8');
  assert.match(catalogCtx, /autoLoad\s*=\s*true/);
  assert.match(catalogCtx, /ensureLoaded/);

  const homeJsx = fs.readFileSync(path.join(ROOT, 'src/pages/Home.jsx'), 'utf8');
  assert.match(homeJsx, /lazy\(\(\)\s*=>\s*[\s\S]*?import\(['"]\.\.\/components\/home\/FeaturedCourses['"]\)/);
  assert.match(homeJsx, /lazy\(\(\)\s*=>\s*[\s\S]*?import\(['"]\.\.\/components\/home\/TestimonialsSection['"]\)/);
  assert.match(homeJsx, /import\s+\{\s*HeroSection\s*\}\s+from\s+['"]\.\.\/components\/home\/HeroSection['"]/);
});
