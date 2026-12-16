// The ONNX runtime loads from a second copy when the first is refused
// (build-web.mjs loadOrt): a filter that blocks jsDelivr must not stop listening.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loader(file) {
  const src = readFileSync(new URL(`../docs/${file}`, import.meta.url), 'utf8');
  const i = src.indexOf('async function loadOrt(');
  assert.ok(i > 0, `loadOrt not in docs/${file}: rebuild with npm run build:web`);
  const j = src.indexOf('\n}', i) + 2;
  const tried = [];
  const box = { tried, __imp: async url => {
    tried.push(url);
    if (url.includes('cdn.jsdelivr.net')) throw new TypeError('Failed to fetch dynamically imported module');
    return { env: { wasm: {} }, from: url };
  } };
  vm.createContext(box);
  vm.runInContext(src.slice(i, j).replace('await import(', 'await __imp('), box);
  return { loadOrt: box.loadOrt, tried };
}

for (const file of ['audio-worker.js', 'maest-worker.js']) {
  test(`${file}: jsDelivr refused, the runtime comes from unpkg, set up the same way`, async () => {
    const { loadOrt, tried } = loader(file);
    const ort = await loadOrt('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/');
    assert.equal(tried.length, 2);
    assert.match(ort.from, /^https:\/\/unpkg\.com\/onnxruntime-web@1\.31\.1\/dist\/ort\.wasm\.bundle\.min\.mjs$/);
    assert.equal(ort.env.wasm.wasmPaths, 'https://unpkg.com/onnxruntime-web@1.31.1/dist/');
    assert.equal(ort.env.wasm.numThreads, 1);
    assert.equal(ort.env.wasm.proxy, false);
  });

  test(`${file}: a base that loads is the only one asked`, async () => {
    const { loadOrt, tried } = loader(file);
    await loadOrt('/ort/');
    assert.deepEqual([...tried], ['/ort/ort.wasm.bundle.min.mjs']);
  });
}
