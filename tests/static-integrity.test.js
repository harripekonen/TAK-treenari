'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function readFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('JS-tiedostot (app.js, config.js, apps-script/Code.gs) ovat syntaktisesti kelvollisia', () => {
  for (const rel of ['app.js', 'config.js', 'apps-script/Code.gs']) {
    const src = readFile(rel);
    assert.doesNotThrow(
      () => new vm.Script(src, { filename: rel }),
      `Syntaksivirhe tiedostossa ${rel}`
    );
  }
});

test('JSON-konfiguraatiot (appsscript.json, manifest.webmanifest) ovat kelvollista JSONia', () => {
  for (const rel of ['apps-script/appsscript.json', 'manifest.webmanifest']) {
    const src = readFile(rel);
    assert.doesNotThrow(() => JSON.parse(src), `Virheellinen JSON tiedostossa ${rel}`);
  }
});

test('Code.gs ei sisällä yhtään määrittelemätöntä _()-apufunktiokutsua', () => {
  const code = readFile('apps-script/Code.gs');
  // Poistetaan kommentit ja merkkijonot karkeasti, jotta pelkät funktiokutsut tarkistetaan
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*/g, '');

  const defined = new Set();
  for (const m of stripped.matchAll(/\bfunction\s+([A-Za-z0-9_]+)\s*\(/g)) {
    defined.add(m[1]);
  }

  const called = new Set();
  for (const m of stripped.matchAll(/\b([A-Za-z0-9_]+_)\s*\(/g)) {
    called.add(m[1]);
  }

  const missing = [...called].filter((fn) => !defined.has(fn)).sort();
  assert.deepEqual(
    missing,
    [],
    `Määrittelemättömiä apufunktioita Code.gs:ssä: ${missing.join(', ')}`
  );
});

test('API-sopimus: jokainen app.js apiCall()-toiminto löytyy Code.gs doPost-haaroista', () => {
  const appSrc = readFile('app.js');
  const codeGsSrc = readFile('apps-script/Code.gs');

  const frontendActions = new Set();
  for (const m of appSrc.matchAll(/\bapiCall\(\s*'([A-Za-z0-9_]+)'/g)) {
    frontendActions.add(m[1]);
  }

  const backendActions = new Set();
  for (const m of codeGsSrc.matchAll(/\bcase\s+'([A-Za-z0-9_]+)'\s*:/g)) {
    backendActions.add(m[1]);
  }
  // logout käsitellään ennen switch-lausetta
  if (/action\s*===\s*'logout'/.test(codeGsSrc)) {
    backendActions.add('logout');
  }

  assert.ok(frontendActions.size >= 15, `Liian vähän tunnistettuja apiCall-kutsuja (${frontendActions.size})`);

  const missingInBackend = [...frontendActions].filter((act) => !backendActions.has(act)).sort();
  assert.deepEqual(
    missingInBackend,
    [],
    `Frontend kutsuu toimintoja, joita ei löydy Code.gs:stä: ${missingInBackend.join(', ')}`
  );
});

test('index.html välimuistiversiot (?v=N) ovat yhtenäiset styles.css-, config.js- ja app.js-viittauksissa', () => {
  const html = readFile('index.html');
  const cssM = html.match(/href="\.\/styles\.css\?v=(\d+)"/);
  const cfgM = html.match(/src="\.\/config\.js\?v=(\d+)"/);
  const appM = html.match(/src="\.\/app\.js\?v=(\d+)"/);

  assert.ok(cssM, 'styles.css?v=N puuttuu index.html:stä');
  assert.ok(cfgM, 'config.js?v=N puuttuu index.html:stä');
  assert.ok(appM, 'app.js?v=N puuttuu index.html:stä');

  assert.equal(cssM[1], appM[1], `styles.css (?v=${cssM[1]}) ja app.js (?v=${appM[1]}) eri versiossa`);
  assert.equal(cfgM[1], appM[1], `config.js (?v=${cfgM[1]}) ja app.js (?v=${appM[1]}) eri versiossa`);
});
