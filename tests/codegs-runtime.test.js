'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const CODE_GS_PATH = path.resolve(__dirname, '..', 'apps-script', 'Code.gs');
const CODE_GS_SRC = fs.readFileSync(CODE_GS_PATH, 'utf8');

/**
 * Kevyt muistipohjainen Google Apps Script -simulaattori Code.gs:n ajamiseen
 * Node.js:n vm-hiekkalaatikossa ilman ulkoisia kirjastoja.
 */
function createMockSheet(name, initialRows) {
  let rows = (initialRows || []).map((r) => r.slice());

  function ensureSize(minRows, minCols) {
    while (rows.length < minRows) rows.push([]);
    for (let r = 0; r < rows.length; r++) {
      while (rows[r].length < minCols) rows[r].push('');
    }
  }

  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => {
      const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
      return {
        getValues: () => rows.map((r) => {
          const copy = r.slice();
          while (copy.length < maxCols) copy.push('');
          return copy;
        })
      };
    },
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = rows[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numCols; c++) {
            line.push(src[col - 1 + c] !== undefined ? src[col - 1 + c] : '');
          }
          out.push(line);
        }
        return out;
      },
      getValue: () => {
        const src = rows[row - 1] || [];
        return src[col - 1] !== undefined ? src[col - 1] : '';
      },
      setValue: (val) => {
        ensureSize(row, col);
        rows[row - 1][col - 1] = val;
      },
      setValues: (matrix) => {
        ensureSize(row - 1 + matrix.length, col - 1 + (matrix[0] ? matrix[0].length : 0));
        for (let r = 0; r < matrix.length; r++) {
          for (let c = 0; c < matrix[r].length; c++) {
            rows[row - 1 + r][col - 1 + c] = matrix[r][c];
          }
        }
      }
    }),
    appendRow: (arr) => {
      rows.push(arr.slice());
    },
    deleteRow: (rowIdx1Based) => {
      rows.splice(rowIdx1Based - 1, 1);
    },
    _rows: () => rows
  };
}

function createSandbox(seedSheets = {}) {
  const sheets = new Map();
  for (const [name, rows] of Object.entries(seedSheets)) {
    sheets.set(name, createMockSheet(name, rows));
  }

  const cacheStore = new Map();
  const scriptProps = new Map();

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    isNaN,
    parseFloat,
    parseInt,
    encodeURIComponent,
    decodeURIComponent,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (name) => sheets.get(name) || null,
        insertSheet: (name) => {
          const s = createMockSheet(name, []);
          sheets.set(name, s);
          return s;
        }
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => true,
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cacheStore.has(k) ? cacheStore.get(k) : null),
        put: (k, v) => cacheStore.set(k, String(v)),
        remove: (k) => cacheStore.delete(k),
        removeAll: (keys) => (keys || []).forEach((k) => cacheStore.delete(k))
      })
    },
    Logger: {
      log: () => {}
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => scriptProps.set(k, String(v))
      })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str), 'utf8').digest()),
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, _tz, fmt) => {
        const dt = d instanceof Date ? d : new Date(d);
        const yyyy = String(dt.getUTCFullYear());
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        const HH = String(dt.getUTCHours()).padStart(2, '0');
        const mi = String(dt.getUTCMinutes()).padStart(2, '0');
        const ss = String(dt.getUTCSeconds()).padStart(2, '0');
        return fmt
          .replace('yyyy', yyyy)
          .replace('MM', mm)
          .replace('dd', dd)
          .replace('HH', HH)
          .replace('mm', mi)
          .replace('ss', ss);
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _text: txt,
        setMimeType: function () { return this; },
        getContent: function () { return this._text; }
      })
    },
    UrlFetchApp: {
      fetch: () => {
        throw new Error('UrlFetchApp ei ole sallittu yksikkötesteissä ilman mockia');
      }
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(CODE_GS_SRC, sandbox, { filename: 'apps-script/Code.gs' });

  function post(payload) {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify(payload) } });
    return JSON.parse(out.getContent());
  }

  return { sandbox, sheets, post };
}

function defaultSeed() {
  return {
    Urheilijat: [
      ['athlete_id', 'nimi', 'ryhma', 'rooli', 'pin_koodi', 'ikaluokka', 'tempaus_1rm', 'tyonto_1rm', 'takakyykky_1rm', 'etukyykky_1rm', 'alkukysely_tila', 'tila'],
      ['toma', 'Toma Valmentaja', 'Masters', 'coach', '195300', 'M40', 95, 120, 160, 135, 'Valmis', 'Aktiivinen'],
      ['mikko', 'Mikko Apuvalmentaja', 'Nuoret', 'coach', '222333', 'Yleinen', 90, 115, 150, 130, 'Valmis', 'Aktiivinen'],
      ['harri', 'Harri Admin', 'Masters', 'admin', '020408', 'M50', 77, 100, 158, 137, 'Valmis', 'Aktiivinen'],
      ['saara', 'Saara', 'Masters', 'athlete', '111222', 'Yleinen', 67, 82, 120, 105, 'Valmis', 'Aktiivinen'],
      ['veeti', 'Veeti', 'Masters', 'athlete', '333444', 'Yleinen', 75, 100, 130, 100, 'Valmis', 'Aktiivinen']
    ],
    Ryhmat: [
      ['ryhma_id', 'nimi', 'valmentajat', 'tila', 'oma_harjoitus_tila', 'oma_harjoitus_ohje', 'kyykkyohjelma_kaytossa', 'seuraava_kisa', 'ai_ohjeistus', 'luotu_pvm'],
      ['Masters', 'Masters', 'toma, harri', 'Aktiivinen', 'rytmi_3_4', '1 oma harjoitus 3–4 treenin välein', 'Kyllä', '9.1.2027 Seurakisat', 'Tekniikka edellä', '2026-12-25'],
      ['Nuoret', 'Nuoret', 'mikko', 'Aktiivinen', 'pois', '', 'Ei', '', 'Volyymi & nopeus', '2026-12-29']
    ],
    Runko_Ohjelmat: [
      ['program_id', 'ryhma', 'harjoitus_nimi', 'raakateksti', 'kasitelty', 'nakyvyys_urheilijoille'],
      ['PRG-027', 'Masters', 'Harjoitus 27', 'Tempaus 80%x2', 'Kyllä', 'Ei'],
      ['PRG-030', 'Masters', 'Harjoitus 30', 'Raaka tempaus 85%x2', 'Kyllä', 'Kyllä']
    ],
    Yksiloidyt_Treenit: [
      ['workout_id', 'program_id', 'athlete_id', 'suunniteltu_pvm', 'tila', 'ai_muutokset', 'treeni_json'],
      [
        'WKT-027-SAARA', 'PRG-027', 'saara', '', 'Julkaistu', 'Alkuperäinen',
        JSON.stringify({
          title: 'Harjoitus 27',
          exercises: [{ order: 1, name: 'Tempaus', ref_max: 'tempaus_1rm', sets: [{ reps: '2', pct: '80%', weight_kg: '54' }] }]
        })
      ]
    ],
    Treenilokit: [
      ['log_id', 'workout_id', 'athlete_id', 'suunniteltu_pvm', 'suoritettu_pvm', 'vireystila_1_5', 'rpe_1_10', 'pummit_kpl', 'onnistumiset_huomiot', 'haasteet_kivut', 'toteutunut_json'],
      ['LOG-1', 'WKT-026-SAARA', 'saara', '', '2026-12-20', 4, 7, 0, 'Hyvä treeni', '', '{}']
    ],
    Ennatyshistoria: [
      ['pr_id', 'athlete_id', 'liike', 'toistot', 'tulos_kg', 'pvm', 'huomio'],
      ['PR-1', 'saara', 'tempaus_1rm', '1RM', 72, '2024-06-01', 'Vanha all-time ennätys'],
      ['PR-2', 'saara', 'tempaus_1rm', '1RM', 67, '2026-11-15', 'Tuoreempi tulos']
    ],
    Liikeohjelmat: [
      ['block_id', 'kategoria', 'jarjestys', 'nimi', 'ref_max', 'kuormitus', 'valmentajan_ohje', 'sarjat_json', 'kaytetty_harjoituksessa', 'nakyvyys_urheilijoille', 'luoja'],
      ['BLK-1', 'Tempaus', 1, 'Tempaus julkinen', 'tempaus_1rm', 'Normaali', 'Ohje', '[{"reps":"2","pct":"80%"}]', '', 'Kyllä', 'toma'],
      ['BLK-2', 'Tempaus', 2, 'Tempaus salainen', 'tempaus_1rm', 'Kova', '', '[{"reps":"1","pct":"95%"}]', '', 'Ei', 'toma']
    ]
  };
}

test('Kirjautuminen, istuntotoken, väärän PIN:n esto ja lukitus 5 yrityksen jälkeen', () => {
  const { post } = createSandbox(defaultSeed());

  // Onnistunut kirjautuminen
  const okRes = post({ action: 'login', athlete_id: 'saara', pin_koodi: '111222' });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.user.athlete_id, 'saara');
  assert.ok(okRes.session_token, 'Istuntotoken pitää luoda kirjautumisessa');
  assert.equal(okRes.group_settings.oma_harjoitus_tila, 'rytmi_3_4');

  // 5 väärää yritystä lukitsee tilin
  for (let i = 0; i < 5; i++) {
    const bad = post({ action: 'login', athlete_id: 'veeti', pin_koodi: '999999' });
    assert.equal(bad.ok, false);
  }
  const locked = post({ action: 'login', athlete_id: 'veeti', pin_koodi: '333444' });
  assert.equal(locked.ok, false);
  assert.equal(locked.code, 'RATE_LIMITED');
});

test('Roolirajat: urheilija ei pääse valmentajan toimintoihin (FORBIDDEN)', () => {
  const { post } = createSandbox(defaultSeed());

  const dashRes = post({ action: 'getCoachDashboard', athlete_id: 'saara', pin_koodi: '111222' });
  assert.equal(dashRes.ok, false);
  assert.equal(dashRes.code, 'FORBIDDEN');

  const grpRes = post({ action: 'saveGroup', athlete_id: 'saara', pin_koodi: '111222', group: { nimi: 'Hakkerit' } });
  assert.equal(grpRes.ok, false);
  assert.equal(grpRes.code, 'FORBIDDEN');

  const trRes = post({ action: 'transferAthlete', athlete_id: 'saara', pin_koodi: '111222', target_athlete_id: 'veeti', target_group_id: 'Nuoret' });
  assert.equal(trRes.ok, false);
  assert.equal(trRes.code, 'FORBIDDEN');
});

test('N:M ryhmät: valmentaja voi luoda ryhmän usealla valmentajalla ja poisto estyy jos ryhmässä on urheilijoita', () => {
  const { post } = createSandbox(defaultSeed());

  // Toma luo uuden ryhmän, jossa myös Mikko on valmentajana
  const created = post({
    action: 'saveGroup',
    athlete_id: 'toma',
    pin_koodi: '195300',
    group: {
      nimi: 'Kilparyhmä',
      valmentajat: ['toma', 'mikko'],
      oma_harjoitus_tila: 'vapaa',
      kyykkyohjelma_kaytossa: 'Kyllä',
      seuraava_kisa: 'SM 2027'
    }
  });
  assert.equal(created.ok, true);

  // Mikko näkee nyt sekä Nuoret että Kilparyhmän
  const mikkoDash = post({ action: 'getCoachDashboard', athlete_id: 'mikko', pin_koodi: '222333' });
  assert.equal(mikkoDash.ok, true);
  const mikkoGroupIds = mikkoDash.groups.map((g) => g.ryhma_id);
  assert.ok(mikkoGroupIds.includes('Nuoret'));
  assert.ok(mikkoGroupIds.includes('Kilparyhmä'));

  // Masters-ryhmää ei voi poistaa, koska siellä on urheilijoita
  const delNonEmpty = post({
    action: 'archiveGroup',
    athlete_id: 'toma',
    pin_koodi: '195300',
    ryhma_id: 'Masters',
    delete_group: true
  });
  assert.equal(delNonEmpty.ok, false);
  assert.match(delNonEmpty.error, /urheilijaa/i);

  // Tyhjän Kilparyhmän voi poistaa
  const delEmpty = post({
    action: 'archiveGroup',
    athlete_id: 'toma',
    pin_koodi: '195300',
    ryhma_id: 'Kilparyhmä',
    delete_group: true
  });
  assert.equal(delEmpty.ok, true);
  assert.equal(delEmpty.deleted, true);
});

test('Urheilijan taukotila & ryhmäsiirto säilyttää historian ja 1RM:t sekä arkistoi vanhan ryhmän tekemättömät treenit', () => {
  const { post, sheets } = createSandbox(defaultSeed());

  // Asetetaan Veeti tilaan Tauolla
  const stRes = post({
    action: 'setAthleteStatus',
    athlete_id: 'toma',
    pin_koodi: '195300',
    target_athlete_id: 'veeti',
    tila: 'Tauolla'
  });
  assert.equal(stRes.ok, true);
  assert.equal(stRes.tila, 'Tauolla');

  // Siirretään Saara Masters -> Nuoret (arkistoi vanhan ryhmän tekemättömät)
  const trRes = post({
    action: 'transferAthlete',
    athlete_id: 'toma',
    pin_koodi: '195300',
    target_athlete_id: 'saara',
    target_group_id: 'Nuoret',
    archive_old_workouts: true,
    generate_new_workouts: false
  });
  assert.equal(trRes.ok, true);
  assert.equal(trRes.new_group, 'Nuoret');
  assert.equal(trRes.archived_workouts, 1);

  // Saaran omat lokit ja PR-historia säilyivät koskemattomina, ja ryhmän säännöt päivittyivät Nuoriin
  const saaraDash = post({ action: 'getAthleteDashboard', athlete_id: 'saara', pin_koodi: '111222' });
  assert.equal(saaraDash.ok, true);
  assert.equal(saaraDash.user.ryhma, 'Nuoret');
  assert.equal(saaraDash.logs.length, 1);
  assert.equal(saaraDash.pr_history.length, 2);
  assert.equal(saaraDash.group_settings.oma_harjoitus_tila, 'pois');
  assert.equal(saaraDash.group_settings.kyykkyohjelma_kaytossa, false);
  // Vanha Masters-treeni on arkistoitu eikä näy enää julkaistuissa
  assert.equal(saaraDash.workouts.length, 0);
  assert.equal(sheets.get('Yksiloidyt_Treenit')._rows()[1][4], 'Arkistoitu');
});

test('1RM-laskenta käyttää viimeisintä ennätystä päivämäärän mukaan eikä kaikkien aikojen maksimia', () => {
  const { post } = createSandbox(defaultSeed());

  // Lisätään Saaralle uusi tuore 1RM (70 kg, 2026-12-28) — vaikka v. 2024 on 72 kg, uudempi 70 kg on aktiivinen 1RM!
  const prRes = post({
    action: 'addPrRecord',
    athlete_id: 'saara',
    pin_koodi: '111222',
    liike: 'tempaus_1rm',
    toistot: '1RM',
    tulos_kg: 70,
    pvm: '2026-12-28',
    huomio: 'Tuore kunto'
  });
  assert.equal(prRes.ok, true);

  const dash = post({ action: 'getAthleteDashboard', athlete_id: 'saara', pin_koodi: '111222' });
  assert.equal(dash.user.tempaus_1rm, 70);
  // Harjoitus 27:n 80% sarja laskettu 70 kg:sta -> 56 kg (ei 72 kg:sta -> 58 kg)
  assert.equal(dash.workouts[0].treeni.exercises[0].sets[0].weight_kg, '56');
});

test('Seuran kirjasto palauttaa urheilijalle vain Näkyy urheilijoille -merkityt liikkeet ja ohjelmat', () => {
  const { post } = createSandbox(defaultSeed());

  const saaraDash = post({ action: 'getAthleteDashboard', athlete_id: 'saara', pin_koodi: '111222' });
  assert.equal(saaraDash.ok, true);
  assert.equal(saaraDash.public_library.blocks.length, 1);
  assert.equal(saaraDash.public_library.blocks[0].block_id, 'BLK-1');
  assert.equal(saaraDash.public_library.programs.length, 1);
  assert.equal(saaraDash.public_library.programs[0].program_id, 'PRG-030');

  // Valmentaja piilottaa PRG-030:n urheilijoilta
  const toggleRes = post({
    action: 'toggleProgramVisibility',
    athlete_id: 'toma',
    pin_koodi: '195300',
    program_id: 'PRG-030',
    visible: false
  });
  assert.equal(toggleRes.ok, true);

  const afterDash = post({ action: 'getAthleteDashboard', athlete_id: 'saara', pin_koodi: '111222' });
  assert.equal(afterDash.public_library.programs.length, 0);
});

test('aiAdjustWorkout tallentaa varmuuskopion + varmuusarvion ja revertAiAdjustWorkout palauttaa alkuperäisen', () => {
  const { sandbox, post } = createSandbox(defaultSeed());
  let capturedPrompt = '';
  sandbox.callGeminiJson_ = (prompt) => {
    capturedPrompt = prompt;
    return {
      model: 'gemini-2.5-flash-lite',
      data: {
        ai_muutokset: 'Kevennetty 5 % väsymyksen vuoksi.',
        varmuus: 'korkea',
        varmuus_perustelu: 'Tuore treeniloki ja selkeä 1RM-profiili saatavilla.',
        puuttuvat_tiedot: 'Ei tietoa yöunen laadusta.',
        treeni_json: {
          title: 'Harjoitus 27 (Kevennetty)',
          exercises: [
            {
              order: 1,
              name: 'Tempaus',
              ref_max: 'tempaus_1rm',
              coach_note: '',
              ai_note: 'Pidä nostot terävinä kevennetyllä kuormalla.',
              sets: [{ reps: '3', pct: '75%', weight_kg: '1' }]
            }
          ]
        }
      }
    };
  };

  const adjRes = post({
    action: 'aiAdjustWorkout',
    athlete_id: 'saara',
    pin_koodi: '111222',
    workout_id: 'WKT-027-SAARA',
    reason: 'tired',
    note: 'Jalassa pientä väsymystä'
  });
  assert.equal(adjRes.ok, true);
  assert.ok(capturedPrompt.includes('puhdas valmentajan runko-ohjelma'));
  const w = adjRes.workout;
  // Otsikko pysyy puhtaana alkuperäisenä ja kilot lasketaan tarkasti 67 * 75% = 50 kg
  assert.equal(w.treeni.title, 'Harjoitus 27');
  assert.equal(w.treeni.exercises[0].sets[0].pct, '75%');
  assert.equal(w.treeni.exercises[0].sets[0].weight_kg, '50');
  // Varmuuskopio ja varmuusmetatiedot tallennettu
  assert.ok(w.treeni.ai_backup);
  assert.equal(w.treeni.ai_backup.exercises[0].sets[0].pct, '80%');
  assert.equal(w.treeni.ai_meta.confidence, 'korkea');
  assert.equal(w.treeni.ai_meta.data_gaps, 'Ei tietoa yöunen laadusta.');
  assert.equal(w.treeni.ai_meta.logs_used, 1);

  // Palautus alkuperäiseen tilaan
  const revRes = post({
    action: 'revertAiAdjustWorkout',
    athlete_id: 'saara',
    pin_koodi: '111222',
    workout_id: 'WKT-027-SAARA'
  });
  assert.equal(revRes.ok, true);
  const restored = revRes.workout;
  assert.equal(restored.treeni.title, 'Harjoitus 27');
  assert.equal(restored.treeni.exercises[0].sets[0].pct, '80%');
  assert.equal(restored.treeni.exercises[0].sets[0].weight_kg, '54');
  assert.equal(restored.treeni.ai_backup, undefined);
  assert.equal(restored.treeni.ai_meta, undefined);
});
