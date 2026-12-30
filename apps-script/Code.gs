/**
 * @OnlyCurrentDoc
 *
 * Turun Atleettiklubi (TAK) — Valmennussovellus (PoC)
 * Google Apps Script -taustapalvelu (sidottu TAK_Valmennus_PoC Google Sheetsiin)
 *
 * Minimoidut käyttöoikeudet (määritelty appsscript.json-manifestissa):
 * - https://www.googleapis.com/auth/spreadsheets.currentonly (VAIN tämä yksi Sheets-tiedosto)
 * - https://www.googleapis.com/auth/gmail.readonly (VAIN lukuoikeus Gmailiin, ei lähetys-/muokkaus-/poisto-oikeutta)
 *
 * Ominaisuudet:
 * - JSON-rajapinta (doGet / doPost) GitHub Pages -käyttöliittymälle (CORS-yhteensopiva)
 * - Autentikointi athlete_id + pin_koodi -parilla Urheilijat-välilehdeltä
 * - Rooli- ja ryhmäpohjainen pääsynhallinta (skaalautuu useille ryhmille ja valmentajille)
 * - Gmail-tarkkailija fetchCoachEmails(): lukee TAK/Ohjelmat-viestit pelkällä lukuoikeudella
 *   (Gmail API v1) ja pitää kirjaa tuoduista viesteistä skriptin omassa muistissa (PropertiesService).
 */

const CONFIG = {
  SHEETS: {
    ATHLETES: 'Urheilijat',
    PROGRAMS: 'Runko_Ohjelmat',
    WORKOUTS: 'Yksiloidyt_Treenit',
    LOGS: 'Treenilokit',
    PR_HISTORY: 'Ennatyshistoria',
    BLOCKS: 'Liikeohjelmat',
    GROUPS: 'Ryhmat'
  },
  GMAIL: {
    SOURCE_LABEL: 'TAK/Ohjelmat',
    DEFAULT_GROUP: 'Masters',
    PROCESSED_IDS_KEY: 'PROCESSED_GMAIL_MESSAGE_IDS',
    MAX_STORED_IDS: 500
  },
  GEMINI: {
    API_KEY_PROP: 'GEMINI_API_KEY',
    MODELS: ['gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'],
    ENDPOINT_BASE: 'https://generativelanguage.googleapis.com/v1beta/models/'
  },
  PUBLISHED_STATUS: 'Julkaistu',
  TIMEZONE: 'Europe/Helsinki',
  SECURITY: {
    MAX_LOGIN_FAILURES: 5,
    LOCKOUT_SECONDS: 900,       // 15 min lukitus 5 väärän yrityksen jälkeen
    SESSION_TTL_SECONDS: 21600, // 6 h istuntotoken (CacheServicen maksimi)
    MAX_WRITES_PER_WINDOW: 30,  // maks. 30 kirjoitusta / 5 min / käyttäjä
    WRITE_WINDOW_SECONDS: 300,
    MAX_TEXT_LEN: 1000,
    MAX_JSON_LEN: 25000,
    MAX_REQUEST_BODY_LEN: 35000
  },
  MAX_FIELDS: [
    'tempaus_1rm',
    'raaka_tempaus_1rm',
    'kyykkytempaus_1rm',
    'tyonto_1rm',
    'raaka_tyonto_1rm',
    'rive_1rm',
    'raaka_rive_1rm',
    'takakyykky_1rm',
    'etukyykky_1rm',
    'mave_1rm',
    'vauhtipunnerrus_1rm',
    'pystypunnerrus_1rm',
    'penkki_1rm'
  ]
};

/* ============================================================================
 * 1. WEB APP -RAJAPINTA (CORS-YHTEENSOPIVA)
 * ============================================================================
 * Huom: Google Apps Script ei tue OPTIONS preflight -pyyntöjä.
 * Frontend lähettää POST-pyynnöt Content-Type: text/plain;charset=utf-8 -muodossa
 * (ns. CORS simple request), jolloin selain ei lähetä OPTIONS-esitarkistusta ja
 * Apps Script palauttaa JSON-vastauksen oikeilla CORS-otsikoilla.
 */

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = String(params.action || 'ping').trim();

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        service: 'TAK-treenari API',
        version: '1.2.0-poc',
        timestamp: new Date().toISOString()
      });
    }

    // Estetään kirjautumis- ja kirjoitustoiminnot GET-pyynnöillä, jotta tunnukset
    // tai istuntotokenit eivät koskaan päädy URL-osoitteisiin tai selainhistoriaan.
    return jsonResponse_({
      ok: false,
      code: 'METHOD_NOT_ALLOWED',
      error: 'Käytä POST-pyyntöä rajapintakutsuihin.'
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: formatError_(err) });
  }
}

function doPost(e) {
  try {
    const payload = parseRequestBody_(e);
    const action = String(payload.action || '').trim();

    if (!action) {
      return jsonResponse_({ ok: false, error: 'Puuttuva action-parametri.' });
    }

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        service: 'TAK-treenari API',
        version: '1.2.0-poc',
        timestamp: new Date().toISOString()
      });
    }

    return routeRequest_(action, payload);
  } catch (err) {
    return jsonResponse_({ ok: false, error: formatError_(err) });
  }
}

function routeRequest_(action, payload) {
  const sessionToken = String(payload.session_token || '').trim();

  if (action === 'logout') {
    if (sessionToken) {
      revokeSessionToken_(sessionToken);
    }
    return jsonResponse_({ ok: true });
  }

  let user = null;
  let issuedToken = '';

  if (sessionToken) {
    const sessionAthleteId = resolveSessionToken_(sessionToken);
    if (!sessionAthleteId) {
      return jsonResponse_({
        ok: false,
        code: 'SESSION_EXPIRED',
        error: 'Istunto on vanhentunut. Kirjaudu uudelleen sisään.'
      });
    }
    user = findAthleteRowById_(sessionAthleteId);
    if (!user) {
      revokeSessionToken_(sessionToken);
      return jsonResponse_({
        ok: false,
        code: 'SESSION_EXPIRED',
        error: 'Käyttäjätiliä ei löytynyt. Kirjaudu uudelleen sisään.'
      });
    }
  } else {
    const athleteId = String(payload.athlete_id || '').trim();
    const pinCode = String(payload.pin_koodi || '').trim();

    if (!athleteId || !pinCode) {
      return jsonResponse_({
        ok: false,
        code: 'AUTH_REQUIRED',
        error: 'Syötä urheilijatunnus (athlete_id) ja PIN-koodi.'
      });
    }

    if (isLoginLocked_(athleteId)) {
      return jsonResponse_({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Liian monta väärää kirjautumisyritystä. Yritä uudelleen 15 minuutin kuluttua.'
      });
    }

    user = authenticateUser_(athleteId, pinCode);
    if (!user) {
      const lockedNow = recordLoginFailure_(athleteId);
      return jsonResponse_({
        ok: false,
        code: lockedNow ? 'RATE_LIMITED' : 'AUTH_FAILED',
        error: lockedNow
          ? 'Liian monta väärää kirjautumisyritystä. Tunnus on lukittu 15 minuutiksi.'
          : 'Virheellinen tunnus tai PIN-koodi.'
      });
    }

    clearLoginFailures_(athleteId);
    if (action === 'login') {
      issuedToken = createSessionToken_(String(user.athlete_id || '').trim());
    }
  }

  const writeActions = [
    'saveWorkoutLog',
    'skipWorkout',
    'createCustomWorkout',
    'aiAdjustWorkout',
    'revertAiAdjustWorkout',
    'updateMaxes',
    'updateProfile',
    'addPrRecord',
    'updatePrRecord',
    'deletePrRecord',
    'createAthlete',
    'resetAthletePin',
    'completeOnboarding',
    'syncGmailPrograms',
    'dismissProgram',
    'importDraftWorkouts',
    'updateDraftStatus',
    'saveMovementBlock',
    'deleteMovementBlock',
    'saveComposedProgram'
  ];
  if (writeActions.indexOf(action) !== -1) {
    if (!checkWriteRateLimit_(String(user.athlete_id || '').trim())) {
      return jsonResponse_({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Liian monta tallennusta lyhyessä ajassa. Odota hetki ja yritä uudelleen.'
      });
    }
  }

  switch (action) {
    case 'login': {
      const res = handleGetAthleteDashboard_(user);
      if (issuedToken) {
        res.session_token = issuedToken;
        res.session_expires_in = CONFIG.SECURITY.SESSION_TTL_SECONDS;
      }
      return jsonResponse_(res);
    }

    case 'getAthleteDashboard':
      return jsonResponse_(handleGetAthleteDashboard_(user));

    case 'saveWorkoutLog':
      return jsonResponse_(handleSaveWorkoutLog_(user, payload));

    case 'skipWorkout':
      return jsonResponse_(handleSkipWorkout_(user, payload));

    case 'createCustomWorkout':
      return jsonResponse_(handleCreateCustomWorkout_(user, payload));

    case 'aiAdjustWorkout':
      return jsonResponse_(handleAiAdjustWorkout_(user, payload));

    case 'revertAiAdjustWorkout':
      return jsonResponse_(handleRevertAiAdjustWorkout_(user, payload));

    case 'updateMaxes':
      return jsonResponse_(handleUpdateMaxes_(user, payload));

    case 'updateProfile':
      return jsonResponse_(handleUpdateProfile_(user, payload));

    case 'addPrRecord':
      return jsonResponse_(handleAddPrRecord_(user, payload));

    case 'updatePrRecord':
      return jsonResponse_(handleUpdatePrRecord_(user, payload));

    case 'deletePrRecord':
      return jsonResponse_(handleDeletePrRecord_(user, payload));

    case 'completeOnboarding':
      return jsonResponse_(handleCompleteOnboarding_(user, payload));

    case 'createAthlete':
      return jsonResponse_(handleCreateAthlete_(user, payload));

    case 'resetAthletePin':
      return jsonResponse_(handleResetAthletePin_(user, payload));

    case 'generateWorkoutsForAthlete':
      return jsonResponse_(handleGenerateWorkoutsForAthlete_(user, payload));

    case 'saveGroup':
      return jsonResponse_(handleSaveGroup_(user, payload));

    case 'archiveGroup':
      return jsonResponse_(handleArchiveGroup_(user, payload));

    case 'transferAthlete':
      return jsonResponse_(handleTransferAthlete_(user, payload));

    case 'setAthleteStatus':
      return jsonResponse_(handleSetAthleteStatus_(user, payload));

    case 'copyProgramToGroup':
      return jsonResponse_(handleCopyProgramToGroup_(user, payload));

    case 'toggleProgramVisibility':
      return jsonResponse_(handleToggleProgramVisibility_(user, payload));

    case 'getProgramsAndDrafts':
      return jsonResponse_(handleGetProgramsAndDrafts_(user));

    case 'syncGmailPrograms':
      return jsonResponse_(handleSyncGmailPrograms_(user));

    case 'dismissProgram':
      return jsonResponse_(handleDismissProgram_(user, payload));

    case 'importDraftWorkouts':
      return jsonResponse_(handleImportDraftWorkouts_(user, payload));

    case 'updateDraftStatus':
      return jsonResponse_(handleUpdateDraftStatus_(user, payload));

    case 'getMovementBlocks':
      return jsonResponse_(handleGetMovementBlocks_(user));

    case 'saveMovementBlock':
      return jsonResponse_(handleSaveMovementBlock_(user, payload));

    case 'deleteMovementBlock':
      return jsonResponse_(handleDeleteMovementBlock_(user, payload));

    case 'saveComposedProgram':
      return jsonResponse_(handleSaveComposedProgram_(user, payload));

    case 'getCoachDashboard':
      return jsonResponse_(handleGetCoachDashboard_(user));

    default:
      return jsonResponse_({
        ok: false,
        code: 'UNKNOWN_ACTION',
        error: 'Tuntematon toiminto: ' + action
      });
  }
}

/* ============================================================================
 * 2. AUTENTIKOINTI, ISTUNNOT, RATE LIMITING JA KÄYTTÖOIKEUDET
 * ============================================================================ */

function findAthleteRowById_(athleteId) {
  const rows = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES);
  const targetId = String(athleteId || '').trim().toLowerCase();
  for (let i = 0; i < rows.length; i++) {
    const rowId = String(rows[i].athlete_id || '').trim().toLowerCase();
    if (rowId === targetId) {
      return rows[i];
    }
  }
  return null;
}

function authenticateUser_(athleteId, pinCode) {
  const row = findAthleteRowById_(athleteId);
  if (!row) return null;
  const storedPin = String(row.pin_koodi || '').trim();
  if (!storedPin) return null;
  return verifyPin_(pinCode, storedPin) ? row : null;
}

function verifyPin_(inputPin, storedPin) {
  const cleanInput = String(inputPin || '').trim();
  const cleanStored = String(storedPin || '').trim();
  if (!cleanInput || !cleanStored) return false;

  if (cleanStored.indexOf('sha256:') === 0) {
    const expectedHex = cleanStored.slice(7).toLowerCase();
    const actualHex = sha256Hex_(cleanInput);
    return constantTimeEqual_(actualHex, expectedHex);
  }
  return constantTimeEqual_(cleanInput, cleanStored);
}

function sha256Hex_(text) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(text),
    Utilities.Charset.UTF_8
  );
  return digest.map(function (b) {
    const unsigned = b < 0 ? b + 256 : b;
    return (unsigned < 16 ? '0' : '') + unsigned.toString(16);
  }).join('');
}

function constantTimeEqual_(a, b) {
  const strA = String(a);
  const strB = String(b);
  const maxLen = Math.max(strA.length, strB.length);
  let diff = strA.length ^ strB.length;
  for (let i = 0; i < maxLen; i++) {
    const codeA = i < strA.length ? strA.charCodeAt(i) : 0;
    const codeB = i < strB.length ? strB.charCodeAt(i) : 0;
    diff |= (codeA ^ codeB);
  }
  return diff === 0;
}

function isLoginLocked_(athleteId) {
  const cache = CacheService.getScriptCache();
  const key = 'AUTH_LOCK_' + String(athleteId || '').trim().toLowerCase();
  return Boolean(cache.get(key));
}

function recordLoginFailure_(athleteId) {
  const cache = CacheService.getScriptCache();
  const id = String(athleteId || '').trim().toLowerCase();
  const failKey = 'AUTH_FAIL_' + id;
  const lockKey = 'AUTH_LOCK_' + id;
  const count = Number(cache.get(failKey) || 0) + 1;
  cache.put(failKey, String(count), CONFIG.SECURITY.LOCKOUT_SECONDS);
  if (count >= CONFIG.SECURITY.MAX_LOGIN_FAILURES) {
    cache.put(lockKey, '1', CONFIG.SECURITY.LOCKOUT_SECONDS);
    return true;
  }
  return false;
}

function clearLoginFailures_(athleteId) {
  const cache = CacheService.getScriptCache();
  const id = String(athleteId || '').trim().toLowerCase();
  cache.removeAll(['AUTH_FAIL_' + id, 'AUTH_LOCK_' + id]);
}

function createSessionToken_(athleteId) {
  const raw = Utilities.getUuid() + ':' + Utilities.getUuid() + ':' + Date.now() + ':' + Math.random();
  const token = sha256Hex_(raw);
  const cache = CacheService.getScriptCache();
  cache.put(
    'SESSION_' + token,
    JSON.stringify({ athlete_id: athleteId, created_at: Date.now() }),
    CONFIG.SECURITY.SESSION_TTL_SECONDS
  );
  return token;
}

function resolveSessionToken_(token) {
  if (!token || token.length < 32) return '';
  const cache = CacheService.getScriptCache();
  const raw = cache.get('SESSION_' + token);
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    return String(parsed.athlete_id || '').trim();
  } catch (e) {
    return '';
  }
}

function revokeSessionToken_(token) {
  if (!token) return;
  CacheService.getScriptCache().remove('SESSION_' + token);
}

function checkWriteRateLimit_(athleteId) {
  const cache = CacheService.getScriptCache();
  const key = 'WRITE_RATE_' + String(athleteId || '').trim().toLowerCase();
  const count = Number(cache.get(key) || 0) + 1;
  if (count > CONFIG.SECURITY.MAX_WRITES_PER_WINDOW) {
    return false;
  }
  cache.put(key, String(count), CONFIG.SECURITY.WRITE_WINDOW_SECONDS);
  return true;
}

/**
 * Estää Google Sheets -kaavainjektion (Formula Injection) ja rajoittaa tekstikenttien pituuden.
 * Jos teksti alkaa merkillä =, +, -, @, sarkaimella tai rivinvaihdolla, lisätään etuliite ',
 * jolloin Sheets tallentaa arvon aina turvallisena tekstinä eikä suorita sitä kaavana.
 */
function sanitizeSheetText_(value, maxLen) {
  const limit = maxLen || CONFIG.SECURITY.MAX_TEXT_LEN;
  let s = String(value === null || value === undefined ? '' : value).trim();
  if (s.length > limit) {
    s = s.slice(0, limit);
  }
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return s;
}

/**
 * Valinnainen apufunktio: aja kerran Apps Script -editorista, jos haluat muuntaa
 * kaikki Urheilijat-välilehden selväkieliset PIN-koodit SHA-256-tiivisteiksi (sha256:...).
 */
function hashAllPlainPinsInSheet() {
  const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return { hashed: 0 };
  const headers = data[0].map(function (h) { return String(h || '').trim(); });
  const pinCol = headers.indexOf('pin_koodi');
  if (pinCol === -1) throw new Error('Sarake pin_koodi puuttuu.');

  let count = 0;
  for (let r = 1; r < data.length; r++) {
    const val = String(data[r][pinCol] || '').trim();
    if (val && val.indexOf('sha256:') !== 0) {
      sheet.getRange(r + 1, pinCol + 1).setValue('sha256:' + sha256Hex_(val));
      count++;
    }
  }
  Logger.log('Tiivistetty ' + count + ' PIN-koodia SHA-256-muotoon.');
  return { hashed: count };
}

/**
 * Skaalautuva ryhmäoikeuksien tarkistus valmentajille (N:M):
 * - Admin: kaikki ryhmät ('*')
 * - Valmentaja: kaikki Ryhmat-välilehden ryhmät, joiden valmentajat-listassa hän on,
 *   SEKÄ taaksepäin yhteensopivasti Urheilijat.ryhma-kenttä (pilkulla erotetut).
 */
function getCoachAllowedGroups_(user) {
  if (isAdmin_(user)) return ['*'];
  const myId = String(user.athlete_id || '').trim().toLowerCase();
  const raw = String(user.ryhma || '').trim();
  if (raw === '*' || raw.toLowerCase() === 'kaikki') {
    return ['*'];
  }
  const set = {};
  if (raw) {
    raw.split(',').forEach(function (g) {
      const clean = g.trim().toLowerCase();
      if (clean) set[clean] = true;
    });
  }
  const groups = readAllGroups_();
  groups.forEach(function (grp) {
    if (grp.valmentajat.indexOf(myId) !== -1) {
      set[String(grp.ryhma_id || '').trim().toLowerCase()] = true;
      if (grp.nimi) set[String(grp.nimi || '').trim().toLowerCase()] = true;
    }
  });
  return Object.keys(set);
}

function getOrCreateGroupsSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.GROUPS);
  const defaultHeaders = [
    'ryhma_id', 'nimi', 'valmentajat', 'tila',
    'oma_harjoitus_tila', 'oma_harjoitus_ohje',
    'kyykkyohjelma_kaytossa', 'seuraava_kisa', 'ai_ohjeistus', 'luotu_pvm'
  ];
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.GROUPS);
    sheet.appendRow(defaultHeaders);
    sheet.appendRow([
      CONFIG.GMAIL.DEFAULT_GROUP,
      CONFIG.GMAIL.DEFAULT_GROUP,
      'toma, harri',
      'Aktiivinen',
      'rytmi_3_4',
      '1 oma harjoitus joka 3.–4. kerralle (Toman malli).',
      'Kyllä',
      '',
      '',
      Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    ]);
  }
  return sheet;
}

function formatDateCell_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function getOrCreatePrSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.PR_HISTORY);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.PR_HISTORY);
    sheet.appendRow(['pr_id', 'athlete_id', 'liike', 'toistot', 'tulos_kg', 'pvm', 'huomio']);
  }
  return sheet;
}

function readAllGroups_() {
  const rows = readOptionalSheetAsObjects_(CONFIG.SHEETS.GROUPS);
  if (!rows.length) {
    return [{
      ryhma_id: CONFIG.GMAIL.DEFAULT_GROUP,
      nimi: CONFIG.GMAIL.DEFAULT_GROUP,
      valmentajat: ['toma', 'harri'],
      tila: 'Aktiivinen',
      oma_harjoitus_tila: 'rytmi_3_4',
      oma_harjoitus_ohje: '1 oma harjoitus joka 3.–4. kerralle (Toman malli).',
      kyykkyohjelma_kaytossa: true,
      seuraava_kisa: '',
      ai_ohjeistus: '',
      luotu_pvm: ''
    }];
  }
  return rows
    .filter(function (r) { return String(r.ryhma_id || r.nimi || '').trim() !== ''; })
    .map(function (r) {
      const id = String(r.ryhma_id || r.nimi || '').trim();
      const coaches = String(r.valmentajat || '')
        .split(',')
        .map(function (c) { return c.trim().toLowerCase(); })
        .filter(Boolean);
      const squatRaw = String(r.kyykkyohjelma_kaytossa || 'Kyllä').trim().toLowerCase();
      return {
        ryhma_id: id,
        nimi: String(r.nimi || id).trim(),
        valmentajat: coaches,
        tila: String(r.tila || 'Aktiivinen').trim() || 'Aktiivinen',
        oma_harjoitus_tila: String(r.oma_harjoitus_tila || 'rytmi_3_4').trim().toLowerCase() || 'rytmi_3_4',
        oma_harjoitus_ohje: String(r.oma_harjoitus_ohje || '').trim(),
        kyykkyohjelma_kaytossa: squatRaw !== 'ei' && squatRaw !== 'false' && squatRaw !== '0',
        seuraava_kisa: String(r.seuraava_kisa || '').trim(),
        ai_ohjeistus: String(r.ai_ohjeistus || '').trim(),
        luotu_pvm: formatDateCell_(r.luotu_pvm)
      };
    });
}

function getGroupSettings_(groupName, cachedGroups) {
  const needle = String(groupName || '').trim().toLowerCase();
  const list = Array.isArray(cachedGroups) ? cachedGroups : readAllGroups_();
  for (let i = 0; i < list.length; i++) {
    const g = list[i];
    if (g.ryhma_id.toLowerCase() === needle || g.nimi.toLowerCase() === needle) {
      return g;
    }
  }
  return {
    ryhma_id: String(groupName || CONFIG.GMAIL.DEFAULT_GROUP).trim(),
    nimi: String(groupName || CONFIG.GMAIL.DEFAULT_GROUP).trim(),
    valmentajat: [],
    tila: 'Aktiivinen',
    oma_harjoitus_tila: 'rytmi_3_4',
    oma_harjoitus_ohje: '',
    kyykkyohjelma_kaytossa: true,
    seuraava_kisa: '',
    ai_ohjeistus: '',
    luotu_pvm: ''
  };
}

function getPublicLibrary_() {
  const blockRows = readOptionalSheetAsObjects_(CONFIG.SHEETS.BLOCKS);
  const publicBlocks = blockRows
    .filter(function (r) {
      const v = String(r.nakyvyys_urheilijoille || '').trim().toLowerCase();
      return v === 'kyllä' || v === 'kylla' || v === 'true' || v === '1';
    })
    .map(function (r) {
      let sets = [];
      try {
        const parsed = JSON.parse(String(r.sarjat_json || '[]'));
        if (Array.isArray(parsed)) sets = parsed;
      } catch (e) {
        sets = [];
      }
      return {
        block_id: String(r.block_id || '').trim(),
        kategoria: String(r.kategoria || 'Muut').trim(),
        nimi: String(r.nimi || '').trim(),
        ref_max: String(r.ref_max || '').trim(),
        kuormitus: String(r.kuormitus || 'Normaali').trim(),
        valmentajan_ohje: String(r.valmentajan_ohje || '').trim(),
        sets: sets,
        luoja: String(r.luoja || '').trim()
      };
    });

  const progRows = readOptionalSheetAsObjects_(CONFIG.SHEETS.PROGRAMS);
  const publicPrograms = progRows
    .filter(function (p) {
      const v = String(p.nakyvyys_urheilijoille || '').trim().toLowerCase();
      return v === 'kyllä' || v === 'kylla' || v === 'true' || v === '1';
    })
    .map(function (p) {
      return {
        program_id: String(p.program_id || '').trim(),
        ryhma: String(p.ryhma || '').trim(),
        harjoitus_nimi: String(p.harjoitus_nimi || p.program_id || '').trim(),
        raakateksti: String(p.raakateksti || '').trim()
      };
    });

  return { blocks: publicBlocks, programs: publicPrograms };
}

function isGroupAllowedForCoach_(coachUser, groupName) {
  const allowed = getCoachAllowedGroups_(coachUser);
  if (allowed.indexOf('*') !== -1) return true;
  return allowed.indexOf(String(groupName || '').trim().toLowerCase()) !== -1;
}

function isAdmin_(user) {
  return String(user.rooli || '').trim().toLowerCase() === 'admin';
}

function isCoach_(user) {
  const role = String(user.rooli || '').trim().toLowerCase();
  return role === 'coach' || role === 'admin';
}

function deriveAgeClass_(birthYear, gender, fallback) {
  const y = Number(birthYear);
  if (!y || isNaN(y) || y < 1920 || y > 2025) {
    return String(fallback || '').trim();
  }
  const currentYear = Number(Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy'));
  const age = currentYear - y;
  const g = String(gender || '').trim().toUpperCase();
  const prefix = g === 'N' ? 'N' : (g === 'M' ? 'M' : 'Masters ');

  if (age >= 35) {
    const bracket = Math.floor(age / 5) * 5;
    return prefix + bracket;
  }
  if (age <= 15) return 'U15';
  if (age <= 17) return 'U17';
  if (age <= 20) return 'U20';
  if (age <= 23) return 'U23';
  return 'Yleinen';
}

function sanitizeAthlete_(row) {
  const birthYear = toNumberOrEmpty_(row.syntymavuosi);
  const gender = String(row.sukupuoli || '').trim().toUpperCase();
  const derivedClass = birthYear
    ? deriveAgeClass_(birthYear, gender, row.ikaluokka)
    : String(row.ikaluokka || '').trim();

  return {
    athlete_id: String(row.athlete_id || '').trim(),
    nimi: String(row.nimi || '').trim(),
    ryhma: String(row.ryhma || '').trim(),
    rooli: String(row.rooli || 'athlete').trim().toLowerCase(),
    tila: String(row.tila || 'Aktiivinen').trim() || 'Aktiivinen',
    ikaluokka: derivedClass,
    syntymavuosi: birthYear,
    sukupuoli: gender,
    paino_kg: toNumberOrEmpty_(row.paino_kg),
    tempaus_1rm: toNumberOrEmpty_(row.tempaus_1rm),
    raaka_tempaus_1rm: toNumberOrEmpty_(row.raaka_tempaus_1rm),
    kyykkytempaus_1rm: toNumberOrEmpty_(row.kyykkytempaus_1rm),
    tyonto_1rm: toNumberOrEmpty_(row.tyonto_1rm),
    raaka_tyonto_1rm: toNumberOrEmpty_(row.raaka_tyonto_1rm),
    rive_1rm: toNumberOrEmpty_(row.rive_1rm),
    raaka_rive_1rm: toNumberOrEmpty_(row.raaka_rive_1rm),
    takakyykky_1rm: toNumberOrEmpty_(row.takakyykky_1rm),
    etukyykky_1rm: toNumberOrEmpty_(row.etukyykky_1rm),
    mave_1rm: toNumberOrEmpty_(row.mave_1rm),
    vauhtipunnerrus_1rm: toNumberOrEmpty_(row.vauhtipunnerrus_1rm),
    pystypunnerrus_1rm: toNumberOrEmpty_(row.pystypunnerrus_1rm),
    penkki_1rm: toNumberOrEmpty_(row.penkki_1rm),
    vahvuudet: String(row.vahvuudet || '').trim(),
    heikkoudet: String(row.heikkoudet || '').trim(),
    vammat_rajoitteet: String(row.vammat_rajoitteet || '').trim(),
    palautumisprofiili: String(row.palautumisprofiili || '').trim(),
    alkukysely_tila: String(row.alkukysely_tila || '').trim(),
    nykyinen_harjoitus: String(row.nykyinen_harjoitus || '').trim(),
    aloitusharjoitus: String(row.aloitusharjoitus || '').trim()
  };
}

function handleUpdateProfile_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
    const myId = String(user.athlete_id || '').trim();
    const targetId = String(payload.target_athlete_id || myId).trim();

    // Urheilija saa muokata vain omaa profiiliaan; valmentaja myös oman ryhmänsä urheilijoita
    if (targetId.toLowerCase() !== myId.toLowerCase() && !isCoach_(user)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Voit muokata vain omaa profiiliasi.' };
    }

    let data = sheet.getDataRange().getValues();
    if (data.length < 2) {
      return { ok: false, error: 'Urheilijat-välilehti on tyhjä.' };
    }

    let headers = data[0].map(function (h) { return String(h || '').trim(); });
    const ensureCols = ['syntymavuosi', 'sukupuoli', 'paino_kg', 'alkukysely_tila', 'nykyinen_harjoitus', 'aloitusharjoitus'];
    let addedCol = false;
    ensureCols.forEach(function (colName) {
      if (headers.indexOf(colName) === -1) {
        sheet.getRange(1, headers.length + 1).setValue(colName);
        headers.push(colName);
        addedCol = true;
      }
    });
    if (addedCol) {
      data = sheet.getDataRange().getValues();
    }

    const idColIndex = headers.indexOf('athlete_id');
    const groupColIndex = headers.indexOf('ryhma');
    if (idColIndex === -1) {
      return { ok: false, error: 'Urheilijat-välilehdeltä puuttuu athlete_id-sarake.' };
    }

    let targetRowNum = -1;
    let targetGroup = '';
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idColIndex] || '').trim().toLowerCase() === targetId.toLowerCase()) {
        targetRowNum = r + 1;
        targetGroup = groupColIndex !== -1 ? String(data[r][groupColIndex] || '').trim() : '';
        break;
      }
    }

    if (targetRowNum === -1) {
      return { ok: false, error: 'Urheilijaprofiilia ei löytynyt.' };
    }

    if (
      targetId.toLowerCase() !== myId.toLowerCase() &&
      !isGroupAllowedForCoach_(user, targetGroup)
    ) {
      return { ok: false, code: 'FORBIDDEN', error: 'Sinulla ei ole oikeutta muokata tämän ryhmän urheilijaa.' };
    }

    const p = payload.profile && typeof payload.profile === 'object' ? payload.profile : payload;
    const textFields = ['vahvuudet', 'heikkoudet', 'vammat_rajoitteet', 'palautumisprofiili', 'nykyinen_harjoitus'];
    if (isCoach_(user)) {
      textFields.push('aloitusharjoitus');
    }
    textFields.forEach(function (field) {
      if (!Object.prototype.hasOwnProperty.call(p, field)) return;
      const colIdx = headers.indexOf(field);
      if (colIdx !== -1) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue(sanitizeSheetText_(p[field]));
      }
    });

    let updatedBirthYear = null;
    if (Object.prototype.hasOwnProperty.call(p, 'syntymavuosi')) {
      const colIdx = headers.indexOf('syntymavuosi');
      const rawY = p.syntymavuosi;
      if (rawY === '' || rawY === null || rawY === undefined) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue('');
      } else {
        const y = Number(rawY);
        if (isNaN(y) || y < 1920 || y > 2025) {
          throw new Error('Syntymävuoden tulee olla välillä 1920–2025.');
        }
        sheet.getRange(targetRowNum, colIdx + 1).setValue(y);
        updatedBirthYear = y;
      }
    }

    let updatedGender = null;
    if (Object.prototype.hasOwnProperty.call(p, 'sukupuoli')) {
      const colIdx = headers.indexOf('sukupuoli');
      const g = String(p.sukupuoli || '').trim().toUpperCase();
      sheet.getRange(targetRowNum, colIdx + 1).setValue(g);
      updatedGender = g;
    }

    if (Object.prototype.hasOwnProperty.call(p, 'paino_kg')) {
      const colIdx = headers.indexOf('paino_kg');
      const rawW = p.paino_kg;
      if (rawW === '' || rawW === null || rawW === undefined) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue('');
      } else {
        const w = Number(String(rawW).replace(',', '.'));
        if (isNaN(w) || w < 20 || w > 250) {
          throw new Error('Painon tulee olla välillä 20–250 kg.');
        }
        sheet.getRange(targetRowNum, colIdx + 1).setValue(w);
      }
    }

    // Päivitetään ikäluokka automaattisesti syntymävuodesta ja sukupuolesta
    const classColIdx = headers.indexOf('ikaluokka');
    if (classColIdx !== -1) {
      const yColIdx = headers.indexOf('syntymavuosi');
      const gColIdx = headers.indexOf('sukupuoli');
      const effYear = updatedBirthYear !== null ? updatedBirthYear : (yColIdx !== -1 ? data[targetRowNum - 1][yColIdx] : '');
      const effGender = updatedGender !== null ? updatedGender : (gColIdx !== -1 ? data[targetRowNum - 1][gColIdx] : '');
      if (effYear) {
        const derived = deriveAgeClass_(effYear, effGender, data[targetRowNum - 1][classColIdx]);
        sheet.getRange(targetRowNum, classColIdx + 1).setValue(derived);
      }
    }

    const refreshedRow = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES).filter(function (a) {
      return String(a.athlete_id || '').trim().toLowerCase() === targetId.toLowerCase();
    })[0];

    return {
      ok: true,
      user: sanitizeAthlete_(refreshedRow)
    };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * 3. URHEILIJAN TOIMINNOT
 * ============================================================================ */

function handleGetAthleteDashboard_(user) {
  const myId = String(user.athlete_id || '').trim();
  const allWorkouts = readSheetAsObjects_(CONFIG.SHEETS.WORKOUTS);
  const allLogs = readSheetAsObjects_(CONFIG.SHEETS.LOGS);

  // Urheilija saa nähdä VAIN omat "Julkaistu"-tilassa olevat treeninsä
  const myWorkouts = allWorkouts
    .filter(function (w) {
      return (
        String(w.athlete_id || '').trim() === myId &&
        String(w.tila || '').trim().toLowerCase() === CONFIG.PUBLISHED_STATUS.toLowerCase()
      );
    })
    .map(formatWorkoutRow_)
    .sort(function (a, b) {
      return String(a.suunniteltu_pvm || '').localeCompare(String(b.suunniteltu_pvm || ''));
    });

  // Urheilija saa nähdä VAIN oman treenihistoriansa
  const myLogs = allLogs
    .filter(function (l) {
      return String(l.athlete_id || '').trim() === myId;
    })
    .map(formatLogRow_)
    .sort(function (a, b) {
      return String(b.suoritettu_pvm || '').localeCompare(String(a.suoritettu_pvm || ''));
    });

  const myPrHistory = getAthletePrHistory_(myId);
  const myGroup = String(user.ryhma || '').trim().toLowerCase();
  const groupPrograms = readOptionalSheetAsObjects_(CONFIG.SHEETS.PROGRAMS)
    .filter(function (p) {
      const g = String(p.ryhma || '').trim().toLowerCase();
      return !myGroup || !g || g === myGroup;
    })
    .map(function (p) {
      return {
        program_id: String(p.program_id || '').trim(),
        harjoitus_nimi: String(p.harjoitus_nimi || p.program_id || '').trim()
      };
    });

  const groupSettings = getGroupSettings_(user.ryhma);
  const publicLibrary = getPublicLibrary_();

  return {
    ok: true,
    user: sanitizeAthlete_(user),
    workouts: myWorkouts,
    logs: myLogs,
    pr_history: myPrHistory,
    group_programs: groupPrograms,
    group_settings: groupSettings,
    public_library: publicLibrary
  };
}

function handleSaveWorkoutLog_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const myId = String(user.athlete_id || '').trim();
    const workoutId = String(payload.workout_id || '').trim();
    const plannedDate = String(payload.suunniteltu_pvm || '').trim();
    const completedDate = String(
      payload.suoritettu_pvm || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    ).trim();

    const readiness = Number(payload.vireystila_1_5);
    const rpe = Number(payload.rpe_1_10);
    const misses = Number(payload.pummit_kpl || 0);

    if (isNaN(readiness) || readiness < 1 || readiness > 5) {
      return { ok: false, error: 'Vireystilan tulee olla välillä 1–5.' };
    }
    if (isNaN(rpe) || rpe < 1 || rpe > 10) {
      return { ok: false, error: 'RPE-arvon tulee olla välillä 1–10.' };
    }
    if (isNaN(misses) || misses < 0) {
      return { ok: false, error: 'Pummien määrän tulee olla 0 tai suurempi.' };
    }

    const successes = sanitizeSheetText_(payload.onnistumiset_huomiot);
    const challenges = sanitizeSheetText_(payload.haasteet_kivut);

    let actualJsonStr = '';
    if (typeof payload.toteutunut_json === 'string') {
      actualJsonStr = payload.toteutunut_json;
    } else if (payload.toteutunut_json && typeof payload.toteutunut_json === 'object') {
      actualJsonStr = JSON.stringify(payload.toteutunut_json);
    }
    if (actualJsonStr.length > CONFIG.SECURITY.MAX_JSON_LEN) {
      return { ok: false, error: 'Treenilokin tieto on liian suuri.' };
    }

    const logId = 'LOG-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' + myId.toUpperCase();
    const sheet = getSheetOrThrow_(CONFIG.SHEETS.LOGS);
    const headers = getHeaders_(sheet);

    const rowData = {
      log_id: logId,
      workout_id: workoutId,
      athlete_id: myId,
      suunniteltu_pvm: plannedDate,
      suoritettu_pvm: completedDate,
      vireystila_1_5: readiness,
      rpe_1_10: rpe,
      pummit_kpl: misses,
      onnistumiset_huomiot: successes,
      haasteet_kivut: challenges,
      toteutunut_json: actualJsonStr
    };

    const orderedRow = headers.map(function (h) {
      return rowData.hasOwnProperty(h) ? rowData[h] : '';
    });

    sheet.appendRow(orderedRow);

    if (workoutId) {
      updateWorkoutStatus_(myId, workoutId, 'Suoritettu');
    }

    return {
      ok: true,
      log_id: logId,
      log: formatLogRow_(rowData)
    };
  } finally {
    lock.releaseLock();
  }
}

function handleSkipWorkout_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const myId = String(user.athlete_id || '').trim();
    const workoutId = String(payload.workout_id || '').trim();
    const plannedDate = String(payload.suunniteltu_pvm || '').trim();
    const skipDate = String(
      payload.suoritettu_pvm || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    ).trim();
    const title = sanitizeSheetText_(payload.title || workoutId || 'Harjoitus', 200);
    const reason = sanitizeSheetText_(payload.syy || payload.skip_reason || 'Harjoitus ohitettu', 500);

    if (!workoutId) {
      return { ok: false, error: 'Puuttuva workout_id.' };
    }

    updateWorkoutStatus_(myId, workoutId, 'Ohitettu');

    const logId = 'LOG-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss') + '-' + myId.toUpperCase();
    const sheet = getSheetOrThrow_(CONFIG.SHEETS.LOGS);
    const headers = getHeaders_(sheet);

    const actualObj = {
      title: title,
      skipped: true,
      skip_reason: reason,
      completed_sets: 0,
      total_sets: 0,
      exercises: []
    };

    const rowData = {
      log_id: logId,
      workout_id: workoutId,
      athlete_id: myId,
      suunniteltu_pvm: plannedDate,
      suoritettu_pvm: skipDate,
      vireystila_1_5: '',
      rpe_1_10: '',
      pummit_kpl: 0,
      onnistumiset_huomiot: sanitizeSheetText_('Harjoitus ohitettu: ' + reason, 600),
      haasteet_kivut: '',
      toteutunut_json: JSON.stringify(actualObj)
    };

    const orderedRow = headers.map(function (h) {
      return rowData.hasOwnProperty(h) ? rowData[h] : '';
    });
    sheet.appendRow(orderedRow);

    return {
      ok: true,
      log_id: logId,
      workout_id: workoutId,
      log: formatLogRow_(rowData)
    };
  } finally {
    lock.releaseLock();
  }
}

function handleCreateCustomWorkout_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const myId = String(user.athlete_id || '').trim();
    const targetId = String(payload.target_athlete_id || myId).trim();

    if (targetId.toLowerCase() !== myId.toLowerCase()) {
      if (!isCoach_(user)) {
        return { ok: false, code: 'FORBIDDEN', error: 'Voit luoda oman harjoituksen vain itsellesi.' };
      }
      const allAthletes = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES);
      const targetAth = allAthletes.filter(function (a) {
        return String(a.athlete_id || '').trim().toLowerCase() === targetId.toLowerCase();
      })[0];
      if (!targetAth || !isGroupAllowedForCoach_(user, targetAth.ryhma)) {
        return { ok: false, code: 'FORBIDDEN', error: 'Sinulla ei ole oikeutta luoda treeniä tälle urheilijalle.' };
      }
    }

    let treeniObj = null;
    if (typeof payload.treeni_json === 'string') {
      if (payload.treeni_json.length > CONFIG.SECURITY.MAX_JSON_LEN) {
        return { ok: false, error: 'Harjoituksen sisältö on liian suuri.' };
      }
      treeniObj = JSON.parse(payload.treeni_json);
    } else if (payload.treeni && typeof payload.treeni === 'object') {
      treeniObj = payload.treeni;
    }

    if (!treeniObj || !Array.isArray(treeniObj.exercises) || !treeniObj.exercises.length) {
      return { ok: false, error: 'Lisää harjoitukseen vähintään yksi liike.' };
    }
    if (treeniObj.exercises.length > 20) {
      return { ok: false, error: 'Harjoituksessa voi olla enintään 20 liikettä.' };
    }

    const serializedWorkout = JSON.stringify(treeniObj);
    if (serializedWorkout.length > CONFIG.SECURITY.MAX_JSON_LEN) {
      return { ok: false, error: 'Harjoituksen sisältö on liian suuri.' };
    }

    const stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmm');
    const workoutId = 'OMA-' + stamp + '-' + targetId.toUpperCase();
    const aiNotes = sanitizeSheetText_(payload.ai_muutokset);

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
    const headers = getHeaders_(sheet);

    const rowData = {
      workout_id: workoutId,
      program_id: 'OMA',
      athlete_id: targetId,
      suunniteltu_pvm: '',
      tila: CONFIG.PUBLISHED_STATUS,
      ai_muutokset: aiNotes,
      treeni_json: serializedWorkout
    };

    const orderedRow = headers.map(function (h) {
      return rowData.hasOwnProperty(h) ? rowData[h] : '';
    });

    sheet.appendRow(orderedRow);

    return {
      ok: true,
      workout_id: workoutId,
      workout: formatWorkoutRow_(rowData)
    };
  } finally {
    lock.releaseLock();
  }
}

function updateWorkoutStatus_(athleteId, workoutId, newStatus) {
  const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return;

  const headers = data[0].map(function (h) { return String(h || '').trim(); });
  const wCol = headers.indexOf('workout_id');
  const aCol = headers.indexOf('athlete_id');
  const tCol = headers.indexOf('tila');
  if (wCol === -1 || aCol === -1 || tCol === -1) return;

  for (let r = 1; r < data.length; r++) {
    if (
      String(data[r][wCol] || '').trim() === workoutId &&
      String(data[r][aCol] || '').trim().toLowerCase() === athleteId.toLowerCase()
    ) {
      sheet.getRange(r + 1, tCol + 1).setValue(newStatus);
      break;
    }
  }
}

function handleUpdateMaxes_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) {
      return { ok: false, error: 'Urheilijat-välilehti on tyhjä.' };
    }

    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idColIndex = headers.indexOf('athlete_id');
    if (idColIndex === -1) {
      return { ok: false, error: 'Urheilijat-välilehdeltä puuttuu athlete_id-sarake.' };
    }

    const myId = String(user.athlete_id || '').trim().toLowerCase();
    let targetRowNum = -1;
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idColIndex] || '').trim().toLowerCase() === myId) {
        targetRowNum = r + 1; // 1-indeksoitu rivi Sheetsissä
        break;
      }
    }

    if (targetRowNum === -1) {
      return { ok: false, error: 'Urheilijaprofiilia ei löytynyt.' };
    }

    const updates = payload.maxes && typeof payload.maxes === 'object' ? payload.maxes : payload;
    const recordDate = String(
      payload.pvm || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    ).trim();
    const recordNote = sanitizeSheetText_(payload.huomio || 'Päivitetty profiilista', 300);
    const changedMaxes = [];

    CONFIG.MAX_FIELDS.forEach(function (field) {
      if (!Object.prototype.hasOwnProperty.call(updates, field)) return;
      const colIdx = headers.indexOf(field);
      if (colIdx === -1) return;

      const prevNum = toNumberOrEmpty_(data[targetRowNum - 1][colIdx]);
      const rawVal = updates[field];
      if (rawVal === '' || rawVal === null || rawVal === undefined) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue('');
      } else {
        const num = Number(String(rawVal).replace(',', '.'));
        if (isNaN(num) || num < 0 || num > 500) {
          throw new Error('Virheellinen maksimiarvo kentässä ' + field);
        }
        sheet.getRange(targetRowNum, colIdx + 1).setValue(num);
        if (num > 0 && num !== prevNum) {
          changedMaxes.push({ liike: field, tulos_kg: num });
        }
      }
    });

    // Tallennetaan muuttuneet 1RM-tulokset automaattisesti Ennatyshistoria-välilehdelle
    const changedMap = {};
    changedMaxes.forEach(function (item, idx) {
      changedMap[item.liike] = item.tulos_kg;
      appendPrHistoryRow_({
        athlete_id: String(user.athlete_id || '').trim(),
        liike: item.liike,
        toistot: '1RM',
        tulos_kg: item.tulos_kg,
        pvm: recordDate,
        huomio: recordNote
      }, idx + 1);
    });

    // Lasketaan tulevien (Julkaistu / Luonnos) harjoitusten kilot uudelleen muuttuneille 1RM-liikkeille
    const recalcCount = changedMaxes.length
      ? recalculateUpcomingWorkoutsForAthlete_(String(user.athlete_id || '').trim(), changedMap)
      : 0;

    // Luetaan päivitetty profiili, ennätyshistoria ja harjoitukset takaisin
    const refreshedRow = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES).filter(function (a) {
      return String(a.athlete_id || '').trim().toLowerCase() === myId;
    })[0];

    return {
      ok: true,
      user: sanitizeAthlete_(refreshedRow),
      pr_history: getAthletePrHistory_(String(user.athlete_id || '').trim()),
      workouts: getAthletePublishedWorkouts_(String(user.athlete_id || '').trim()),
      recalculated_workouts: recalcCount
    };
  } finally {
    lock.releaseLock();
  }
}

function handleAddPrRecord_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const myId = String(user.athlete_id || '').trim();
    const liike = sanitizeSheetText_(payload.liike, 100);
    const toistot = sanitizeSheetText_(payload.toistot || '1RM', 20).toUpperCase();
    const tulosKg = Number(String(payload.tulos_kg || '').replace(',', '.'));
    const pvm = String(
      payload.pvm || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    ).trim();
    const huomio = sanitizeSheetText_(payload.huomio, 300);

    if (!liike) {
      return { ok: false, error: 'Valitse tai syötä liike.' };
    }
    if (isNaN(tulosKg) || tulosKg <= 0 || tulosKg > 500) {
      return { ok: false, error: 'Syötä kelvollinen tulos kilogrammoina.' };
    }

    const record = appendPrHistoryRow_({
      athlete_id: myId,
      liike: liike,
      toistot: toistot,
      tulos_kg: tulosKg,
      pvm: pvm,
      huomio: huomio
    }, 1);

    let updatedUser = sanitizeAthlete_(user);
    let recalcCount = 0;
    let prHistory = null;
    if (toistot === '1RM' && payload.sync_max !== false && CONFIG.MAX_FIELDS.indexOf(liike) !== -1) {
      const synced = syncAthleteMaxesFromPrHistory_(myId, [liike]);
      if (synced.user) updatedUser = synced.user;
      prHistory = synced.pr_history;
      recalcCount = synced.recalculated_workouts;
    }

    return {
      ok: true,
      record: record,
      user: updatedUser,
      pr_history: prHistory || getAthletePrHistory_(myId),
      workouts: getAthletePublishedWorkouts_(myId),
      recalculated_workouts: recalcCount
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Synkronoi urheilijan Urheilijat-rivin 1RM-maksimit vastaamaan Ennatyshistoria-välilehden
 * VIIMEISINTÄ 1RM-tulosta päivämäärän (pvm) mukaan (ei vanhaa kaikkien aikojen ennätystä).
 * Saman päivän merkinnöistä valitaan suurempi tulos. Jos jokin 1RM-maksimi muuttui,
 * laskee tulevien harjoitusten sarjakilot automaattisesti uudelleen.
 */
function syncAthleteMaxesFromPrHistory_(athleteId, affectedLifts) {
  const aid = String(athleteId || '').trim();
  const uniqueLifts = [];
  (affectedLifts || []).forEach(function (l) {
    const clean = String(l || '').trim();
    if (clean && CONFIG.MAX_FIELDS.indexOf(clean) !== -1 && uniqueLifts.indexOf(clean) === -1) {
      uniqueLifts.push(clean);
    }
  });

  const history = getAthletePrHistory_(aid);
  const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(function (h) { return String(h || '').trim(); });
  const idColIdx = headers.indexOf('athlete_id');
  const changedMap = {};

  if (idColIdx !== -1 && uniqueLifts.length > 0) {
    let rowIndex = -1;
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idColIdx] || '').trim().toLowerCase() === aid.toLowerCase()) {
        rowIndex = r;
        break;
      }
    }

    if (rowIndex !== -1) {
      uniqueLifts.forEach(function (lift) {
        const colIdx = headers.indexOf(lift);
        if (colIdx === -1) return;

        let latestDate = '';
        let latest1rm = 0;
        history.forEach(function (rec) {
          if (
            String(rec.liike || '').trim() === lift &&
            String(rec.toistot || '').trim().toUpperCase() === '1RM'
          ) {
            const val = Number(rec.tulos_kg) || 0;
            const recDate = String(rec.pvm || '').trim().slice(0, 10);
            if (val <= 0) return;
            if (!latestDate || recDate > latestDate || (recDate === latestDate && val > latest1rm)) {
              latestDate = recDate;
              latest1rm = val;
            }
          }
        });

        const currentVal = Number(data[rowIndex][colIdx]) || 0;
        if (latest1rm > 0 && latest1rm !== currentVal) {
          sheet.getRange(rowIndex + 1, colIdx + 1).setValue(latest1rm);
          changedMap[lift] = latest1rm;
        }
      });
    }
  }

  let recalcCount = 0;
  if (Object.keys(changedMap).length > 0) {
    recalcCount = recalculateUpcomingWorkoutsForAthlete_(aid, changedMap);
  }

  const refreshedRow = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES).filter(function (a) {
    return String(a.athlete_id || '').trim().toLowerCase() === aid.toLowerCase();
  })[0];

  return {
    user: refreshedRow ? sanitizeAthlete_(refreshedRow) : null,
    pr_history: history,
    recalculated_workouts: recalcCount
  };
}

function handleUpdatePrRecord_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const prId = String(payload.pr_id || '').trim();
    const newLiike = sanitizeSheetText_(payload.liike, 100);
    const newToistot = sanitizeSheetText_(payload.toistot || '1RM', 20).toUpperCase();
    const newKg = Number(String(payload.tulos_kg || '').replace(',', '.'));
    const newPvm = String(payload.pvm || '').trim();
    const newHuomio = sanitizeSheetText_(payload.huomio, 300);

    if (!prId) {
      return { ok: false, error: 'Muokattavan ennätyksen tunnus (pr_id) puuttuu.' };
    }
    if (!newLiike) {
      return { ok: false, error: 'Valitse tai syötä liike.' };
    }
    if (isNaN(newKg) || newKg <= 0 || newKg > 500) {
      return { ok: false, error: 'Syötä kelvollinen tulos kilogrammoina.' };
    }

    const sheet = getOrCreatePrSheet_();
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) {
      return { ok: false, error: 'Ennätysmerkintää ei löytynyt.' };
    }
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idCol = headers.indexOf('pr_id');
    const athCol = headers.indexOf('athlete_id');
    const liftCol = headers.indexOf('liike');
    const repCol = headers.indexOf('toistot');
    const kgCol = headers.indexOf('tulos_kg');
    const pvmCol = headers.indexOf('pvm');
    const noteCol = headers.indexOf('huomio');

    const myId = String(user.athlete_id || '').trim().toLowerCase();
    const myRole = String(user.rooli || 'athlete').trim().toLowerCase();

    let foundRow = -1;
    let ownerId = '';
    let oldLiike = '';
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim() === prId) {
        foundRow = r;
        ownerId = String(data[r][athCol] || '').trim();
        oldLiike = String(data[r][liftCol] || '').trim();
        break;
      }
    }

    if (foundRow === -1) {
      return { ok: false, error: 'Ennätysmerkintää ei löytynyt.' };
    }
    if (ownerId.toLowerCase() !== myId && myRole !== 'coach' && myRole !== 'admin') {
      return { ok: false, error: 'Voit muokata vain omia ennätysmerkintöjäsi.' };
    }

    const rowNum = foundRow + 1;
    if (liftCol !== -1) sheet.getRange(rowNum, liftCol + 1).setValue(newLiike);
    if (repCol !== -1) sheet.getRange(rowNum, repCol + 1).setValue(newToistot);
    if (kgCol !== -1) sheet.getRange(rowNum, kgCol + 1).setValue(newKg);
    if (pvmCol !== -1 && newPvm) sheet.getRange(rowNum, pvmCol + 1).setValue(newPvm);
    if (noteCol !== -1) sheet.getRange(rowNum, noteCol + 1).setValue(newHuomio);

    const synced = syncAthleteMaxesFromPrHistory_(ownerId, [oldLiike, newLiike]);

    return {
      ok: true,
      user: synced.user || sanitizeAthlete_(user),
      pr_history: synced.pr_history,
      workouts: getAthletePublishedWorkouts_(ownerId),
      recalculated_workouts: synced.recalculated_workouts
    };
  } finally {
    lock.releaseLock();
  }
}

function handleDeletePrRecord_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const prId = String(payload.pr_id || '').trim();
    if (!prId) {
      return { ok: false, error: 'Poistettavan ennätyksen tunnus (pr_id) puuttuu.' };
    }

    const sheet = getOrCreatePrSheet_();
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) {
      return { ok: false, error: 'Ennätysmerkintää ei löytynyt.' };
    }
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idCol = headers.indexOf('pr_id');
    const athCol = headers.indexOf('athlete_id');
    const liftCol = headers.indexOf('liike');

    const myId = String(user.athlete_id || '').trim().toLowerCase();
    const myRole = String(user.rooli || 'athlete').trim().toLowerCase();

    let foundRow = -1;
    let ownerId = '';
    let oldLiike = '';
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim() === prId) {
        foundRow = r;
        ownerId = String(data[r][athCol] || '').trim();
        oldLiike = String(data[r][liftCol] || '').trim();
        break;
      }
    }

    if (foundRow === -1) {
      return { ok: false, error: 'Ennätysmerkintää ei löytynyt.' };
    }
    if (ownerId.toLowerCase() !== myId && myRole !== 'coach' && myRole !== 'admin') {
      return { ok: false, error: 'Voit poistaa vain omia ennätysmerkintöjäsi.' };
    }

    sheet.deleteRow(foundRow + 1);

    const synced = syncAthleteMaxesFromPrHistory_(ownerId, [oldLiike]);

    return {
      ok: true,
      user: synced.user || sanitizeAthlete_(user),
      pr_history: synced.pr_history,
      workouts: getAthletePublishedWorkouts_(ownerId),
      recalculated_workouts: synced.recalculated_workouts
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Laskee automaattisesti urheilijan tulevien (Julkaistu / Luonnos) harjoitusten
 * sarjapainot (weight_kg) uudelleen, kun jokin 1RM-maksimi päivittyy.
 */
function recalculateUpcomingWorkoutsForAthlete_(athleteId, updatedMaxesMap) {
  if (!athleteId || !updatedMaxesMap || !Object.keys(updatedMaxesMap).length) return 0;
  const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return 0;

  const headers = data[0].map(function (h) { return String(h || '').trim(); });
  const aCol = headers.indexOf('athlete_id');
  const tCol = headers.indexOf('tila');
  const jCol = headers.indexOf('treeni_json');
  if (aCol === -1 || tCol === -1 || jCol === -1) return 0;

  const targetId = String(athleteId).trim().toLowerCase();
  let updatedWorkouts = 0;

  for (let r = 1; r < data.length; r++) {
    const rowAth = String(data[r][aCol] || '').trim().toLowerCase();
    const rowStatus = String(data[r][tCol] || '').trim().toLowerCase();
    if (rowAth !== targetId) continue;
    if (rowStatus !== CONFIG.PUBLISHED_STATUS.toLowerCase() && rowStatus !== 'luonnos') continue;

    const rawJson = String(data[r][jCol] || '').trim();
    if (!rawJson) continue;

    let treeni = null;
    try {
      treeni = JSON.parse(rawJson);
    } catch (e) {
      continue;
    }
    if (!treeni || !Array.isArray(treeni.exercises)) continue;

    let modified = false;
    treeni.exercises.forEach(function (ex) {
      const refMax = String(ex.ref_max || '').trim();
      const newMax = Number(updatedMaxesMap[refMax]);
      if (!refMax || isNaN(newMax) || newMax <= 0) return;
      if (!Array.isArray(ex.sets)) return;

      ex.sets.forEach(function (s) {
        const pctStr = String(s.pct || '').trim();
        if (!pctStr) return;
        const nums = pctStr.match(/\d+(?:[.,]\d+)?/g);
        if (!nums || !nums.length) return;
        let sum = 0;
        nums.forEach(function (n) { sum += Number(String(n).replace(',', '.')); });
        const avgPct = sum / nums.length;
        if (isNaN(avgPct) || avgPct <= 0) return;

        const newKg = String(Math.round((newMax * avgPct) / 100));
        if (String(s.weight_kg || '') !== newKg) {
          s.weight_kg = newKg;
          modified = true;
        }
      });
    });

    if (modified) {
      sheet.getRange(r + 1, jCol + 1).setValue(JSON.stringify(treeni));
      updatedWorkouts++;
    }
  }

  return updatedWorkouts;
}

function getAthletePublishedWorkouts_(athleteId) {
  const myId = String(athleteId || '').trim().toLowerCase();
  return readSheetAsObjects_(CONFIG.SHEETS.WORKOUTS)
    .filter(function (w) {
      return (
        String(w.athlete_id || '').trim().toLowerCase() === myId &&
        String(w.tila || '').trim().toLowerCase() === CONFIG.PUBLISHED_STATUS.toLowerCase()
      );
    })
    .map(formatWorkoutRow_)
    .sort(function (a, b) {
      return String(a.suunniteltu_pvm || '').localeCompare(String(b.suunniteltu_pvm || ''));
    });
}

/**
 * Kutsuu Gemini API:a turvallisesti palvelinpuolelta (x-goog-api-key-otsikolla)
 * ja palauttaa jäsennetyn JSON-vastauksen. Kokeilee varamallia, jos ensisijainen
 * malli ei ole käytettävissä tai kiintiö on hetkellisesti täynnä.
 */
function callGeminiJson_(promptText) {
  const apiKey = String(
    PropertiesService.getScriptProperties().getProperty(CONFIG.GEMINI.API_KEY_PROP) || ''
  ).trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY puuttuu Apps Scriptin asetuksista (Projektin asetukset → Skriptien ominaisuudet).'
    );
  }

  const models = CONFIG.GEMINI.MODELS || ['gemini-2.5-flash-lite'];
  let lastErr = '';

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const url = CONFIG.GEMINI.ENDPOINT_BASE + encodeURIComponent(model) + ':generateContent';
    const body = {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json'
      }
    };

    const resp = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });

    const code = resp.getResponseCode();
    const raw = resp.getContentText();

    if (code >= 200 && code < 300) {
      const parsedResp = JSON.parse(raw);
      const parts =
        parsedResp &&
        parsedResp.candidates &&
        parsedResp.candidates[0] &&
        parsedResp.candidates[0].content &&
        parsedResp.candidates[0].content.parts;
      const text = parts && parts[0] && parts[0].text ? String(parts[0].text).trim() : '';
      if (!text) {
        lastErr = 'Tyhjä vastaus mallilta ' + model;
        continue;
      }
      const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      return { data: JSON.parse(cleaned), model: model };
    }

    if (code === 429) {
      lastErr = 'Gemini API -kiintiö hetkellisesti täynnä (429). Yritä hetken päästä uudelleen.';
      continue;
    }
    if (code === 404 || code === 503) {
      lastErr = 'Malli ' + model + ' ei vastannut (' + code + ').';
      continue;
    }
    throw new Error('Gemini API -virhe (HTTP ' + code + '). Tarkista GEMINI_API_KEY ja oikeudet.');
  }

  throw new Error(lastErr || 'Gemini API -kutsu epäonnistui.');
}

/**
 * Varmistaa, että kaikkien sarjojen weight_kg vastaa tarkasti urheilijan 1RM × pct.
 */
function recalculateWorkoutJsonWeights_(treeniObj, athleteObj) {
  if (!treeniObj || !Array.isArray(treeniObj.exercises)) return treeniObj;
  treeniObj.exercises.forEach(function (ex) {
    const refMax = String(ex.ref_max || '').trim();
    const maxVal = refMax ? Number(athleteObj[refMax]) || 0 : 0;
    if (maxVal <= 0 || !Array.isArray(ex.sets)) return;
    ex.sets.forEach(function (s) {
      const rawPct = String(s.pct || '').trim();
      if (!rawPct) return;
      const nums = rawPct.match(/\d+(?:[.,]\d+)?/g);
      if (!nums || !nums.length) return;
      let sum = 0;
      nums.forEach(function (n) { sum += parseFloat(n.replace(',', '.')); });
      const avgPct = sum / nums.length;
      if (avgPct > 0 && avgPct <= 130) {
        s.weight_kg = String(Math.round((maxVal * avgPct) / 100));
      }
    });
  });
  return treeniObj;
}

function handleAiAdjustWorkout_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);

  try {
    const myId = String(user.athlete_id || '').trim();
    const workoutId = String(payload.workout_id || '').trim();
    const reason = sanitizeSheetText_(payload.reason || 'tired', 40).toLowerCase();
    const painArea = sanitizeSheetText_(payload.pain_area || '', 80);
    const note = sanitizeSheetText_(payload.note || '', 300);
    const daysSinceLast = Number(payload.days_since_last) || 0;

    if (!workoutId) {
      return { ok: false, error: 'Valitse mukautettava harjoitus (workout_id puuttuu).' };
    }

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) {
      return { ok: false, error: 'Harjoitusta ei löytynyt.' };
    }

    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const wIdCol = headers.indexOf('workout_id');
    const athCol = headers.indexOf('athlete_id');
    const statusCol = headers.indexOf('tila');
    const aiCol = headers.indexOf('ai_muutokset');
    const jsonCol = headers.indexOf('treeni_json');

    let foundRow = -1;
    let currentJsonStr = '';
    for (let r = 1; r < data.length; r++) {
      if (
        String(data[r][wIdCol] || '').trim() === workoutId &&
        String(data[r][athCol] || '').trim().toLowerCase() === myId.toLowerCase()
      ) {
        foundRow = r;
        currentJsonStr = String(data[r][jsonCol] || '').trim();
        break;
      }
    }

    if (foundRow === -1) {
      return { ok: false, error: 'Harjoitusta ei löytynyt omalta listaltasi.' };
    }
    const status = String(data[foundRow][statusCol] || '').trim().toLowerCase();
    if (status !== CONFIG.PUBLISHED_STATUS.toLowerCase()) {
      return { ok: false, error: 'Vain Julkaistu-tilassa olevaa harjoitusta voi mukauttaa.' };
    }

    let workoutObj;
    try {
      workoutObj = JSON.parse(currentJsonStr);
    } catch (e) {
      return { ok: false, error: 'Harjoituksen JSON-rakenne on virheellinen.' };
    }

    const currentAiSummary = aiCol !== -1 ? String(data[foundRow][aiCol] || '').trim() : '';

    // Säilytetään alkuperäinen, koskematon harjoitus ennen ensimmäistä mukautusta,
    // jotta (1) käyttäjä näkee tarkat ennen -> jälkeen -muutokset, (2) voi perua mukautuksen
    // yhdellä klikkauksella ja (3) uudelleenmukautus ei koskaan tuplakevennä treeniä.
    const backup = workoutObj.ai_backup && Array.isArray(workoutObj.ai_backup.exercises)
      ? workoutObj.ai_backup
      : {
          title: workoutObj.title || 'Harjoitus',
          exercises: JSON.parse(JSON.stringify(workoutObj.exercises || [])),
          ai_muutokset: currentAiSummary
        };

    // Käytetään Geminin pohjana aina alkuperäistä harjoitusta (ei aiemmin kevennettyä versiota)
    const baseWorkoutForAi = {
      title: backup.title || workoutObj.title || 'Harjoitus',
      exercises: JSON.parse(JSON.stringify(backup.exercises || []))
    };

    // Haetaan viimeiset 5 treenilokia kontekstiksi (ilman henkilötietoja)
    const recentLogs = readSheetAsObjects_(CONFIG.SHEETS.LOGS)
      .filter(function (l) {
        return String(l.athlete_id || '').trim().toLowerCase() === myId.toLowerCase();
      })
      .sort(function (a, b) {
        return String(b.suoritettu_pvm || '').localeCompare(String(a.suoritettu_pvm || ''));
      })
      .slice(0, 5)
      .map(function (l) {
        return {
          pvm: l.suoritettu_pvm,
          harjoitus: l.treeni_otsikko || l.workout_id || '',
          vireys_1_5: l.vireystila_1_5,
          rpe_1_10: l.rpe_1_10,
          pummit: l.pummit_kpl,
          haasteet_kivut: l.haasteet_kivut
        };
      });

    // Anonymisoitu profiili (ei nimeä, ei PIN-koodia)
    const maxes = {};
    CONFIG.MAX_FIELDS.forEach(function (f) {
      if (user[f] !== '' && user[f] !== undefined && user[f] !== null) {
        maxes[f] = Number(user[f]);
      }
    });
    const grpSettings = getGroupSettings_(user.ryhma);
    const anonProfile = {
      ikaluokka: user.ikaluokka || '',
      syntymavuosi: user.syntymavuosi || '',
      paino_kg: user.paino_kg || '',
      vahvuudet: user.vahvuudet || '',
      heikkoudet: user.heikkoudet || '',
      vammat_rajoitteet: user.vammat_rajoitteet || '',
      palautumisprofiili: user.palautumisprofiili || '',
      ryhman_ai_ohjeistus: grpSettings.ai_ohjeistus || '',
      seuraava_kisa: grpSettings.seuraava_kisa || '',
      maksimit_1rm: maxes
    };

    const reasonDescriptions = {
      sick: 'Urheilija on ollut äskettäin kipeänä ja palaa nyt harjoitteluun. Kevennä selvästi mutta hallitusti (-8…-12 % kuormasta ja tarvittaessa 1–2 kovinta työsarjaa pois pääliikkeistä). Pidä liikkeet mukana kevyenä ja herättelevänä.',
      long_break: 'Edellisestä harjoituksesta on kulunut yli viikko (' + (daysSinceLast || '7+') + ' pv). Kevennä hallitusti: pudota JOKO -5…-8 % kuormasta TAI 1–2 kovinta työsarjaa pois — älä leikkaa molempia rajusti samaan aikaan.',
      tired: 'Urheilija on tänään väsynyt / heikko vireystila. Kevennä maltillisesti: pudota JOKO -5…-8 % kuormasta TAI viimeinen kova työsarja pois pääliikkeistä. Pidä perusrakenne ja apuliikkeet pääosin ennallaan.',
      high_rpe: 'Viimeisimmät treenit ovat olleet kuormittavia (korkea RPE / rasitus). Kevennä maltillisesti (-5…-7 % tai 1 työsarja pois kovimmista liikkeistä) ylikuormituksen estämiseksi.',
      pain: 'Urheilijalla on tänään kolotusta/kipua alueella: ' + (painArea || 'tarkentamaton') + '. Kevennä tai suojaa VAIN kyseistä aluetta kuormittavia liikkeitä, pidä muut liikkeet mahdollisimman ennallaan.',
      custom: 'Mukauta harjoitus maltillisesti ja perustellusti urheilijan päivän tilanteen ja huomion perusteella.'
    };

    const prompt =
      'Olet Turun Atleettiklubin (TAK) kokenut painonnostovalmentaja. ' +
      'Tehtäväsi on mukauttaa alla oleva YKSI harjoitus urheilijan tämän päivän kunnon mukaan.\n\n' +
      'TÄRKEÄÄ LÄHTÖTILANTEESTA: Alla oleva harjoitus on puhdas valmentajan runko-ohjelma (ei aiemmin kevennetty). ' +
      'Tee realistinen, maltillinen valmentajamainen mukautus — älä leikkaa samanaikaisesti sekä prosentteja että puolta sarjoista (paitsi varovaisessa paluussa sairaudesta).\n\n' +
      'TILANNE TÄNÄÄN: ' + (reasonDescriptions[reason] || reasonDescriptions.custom) + '\n' +
      (note ? 'URHEILIJAN OMA HUOMIO: ' + note + '\n' : '') +
      '\nURHEILIJAN PROFIILI:\n' + JSON.stringify(anonProfile) +
      '\n\nVIIMEISIMMÄT TREENILOKIT:\n' + JSON.stringify(recentLogs) +
      '\n\nALKUPERÄINEN HARJOITUS (JSON):\n' + JSON.stringify(baseWorkoutForAi) +
      '\n\nOHJEET:\n' +
      '1. Säilytä harjoituksen perusrakenne ja `title`, `order`, `name`, `ref_max`, `coach_note` -kentät (älä lisää "(Kevennetty)"-tekstiä otsikkoon, käyttöliittymä näyttää tilan selkeästi).\n' +
      '2. Muokkaa vain tarvittavien liikkeiden `sets`-sarjojen prosentteja (`pct`, esim. "72%"), toistoja (`reps`) tai sarjamäärää, ja päivitä liikekohtainen `ai_note` suomeksi.\n' +
      '3. Kirjoita tiivis, konkreettinen suomenkielinen yhteenveto muutoksista kenttään `ai_muutokset` (2–3 virkettä).\n' +
      '4. Arvioi vastauksesi varmuus realistisesti kenttiin:\n' +
      '   - `varmuus`: "korkea" (selkeä tilanne ja hyvä data), "keskitaso" (riittävä data, pieniä oletuksia) tai "matala" (vähän lokeja tai epäselvä tilanne)\n' +
      '   - `varmuus_perustelu`: 1 tiivis lause suomeksi siitä, mihin dataan päätös perustuu\n' +
      '   - `puuttuvat_tiedot`: lyhyt lause suomeksi siitä, mikä tieto jäi puuttumaan tai oletettiin (tai tyhjä merkkijono jos olennainen tieto oli saatavilla)\n' +
      '5. Palauta VAIN kelvollinen JSON täsmälleen muodossa:\n' +
      '{ "ai_muutokset": "...", "varmuus": "keskitaso", "varmuus_perustelu": "...", "puuttuvat_tiedot": "...", "treeni_json": { "title": "...", "exercises": [ { "order": 1, "name": "...", "ref_max": "...", "coach_note": "...", "ai_note": "...", "sets": [ { "reps": "3", "pct": "70%", "weight_kg": "50" } ] } ] } }';

    const aiRes = callGeminiJson_(prompt);
    const out = aiRes.data || {};
    const newTreeni = out.treeni_json || out;
    if (!newTreeni || !Array.isArray(newTreeni.exercises) || newTreeni.exercises.length === 0) {
      return { ok: false, error: 'AI palautti puutteellisen harjoitusrakenteen. Yritä uudelleen.' };
    }

    // Varmista title & lasketaan kaikki weight_kg tarkasti 1RM × pct perusteella
    newTreeni.title = backup.title || newTreeni.title || workoutObj.title || 'Harjoitus';
    recalculateWorkoutJsonWeights_(newTreeni, user);

    // Tallennetaan varmuuskopio ja varmuusmetatiedot treeni_json-objektiin
    const rawConf = String(out.varmuus || 'keskitaso').trim().toLowerCase();
    const confidence = (rawConf === 'korkea' || rawConf === 'matala') ? rawConf : 'keskitaso';
    newTreeni.ai_backup = backup;
    newTreeni.ai_meta = {
      reason: reason,
      pain_area: painArea,
      note: note,
      confidence: confidence,
      confidence_reason: sanitizeSheetText_(out.varmuus_perustelu || '', 300),
      data_gaps: sanitizeSheetText_(out.puuttuvat_tiedot || '', 300),
      logs_used: recentLogs.length,
      model: aiRes.model || '',
      adjusted_at: new Date().toISOString()
    };

    const newAiSummary = sanitizeSheetText_(
      out.ai_muutokset || 'Harjoitusta mukautettu päivän kunnon mukaan (AI).',
      800
    );

    const rowNum = foundRow + 1;
    if (aiCol !== -1) sheet.getRange(rowNum, aiCol + 1).setValue(newAiSummary);
    sheet.getRange(rowNum, jsonCol + 1).setValue(JSON.stringify(newTreeni));

    const refreshedWorkouts = getAthletePublishedWorkouts_(myId);
    const updatedWorkout = refreshedWorkouts.filter(function (w) {
      return w.workout_id === workoutId;
    })[0];

    return {
      ok: true,
      workout: updatedWorkout,
      workouts: refreshedWorkouts,
      model_used: aiRes.model
    };
  } finally {
    lock.releaseLock();
  }
}

function handleRevertAiAdjustWorkout_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const myId = String(user.athlete_id || '').trim();
    const workoutId = String(payload.workout_id || '').trim();
    if (!workoutId) {
      return { ok: false, error: 'Valitse palautettava harjoitus (workout_id puuttuu).' };
    }

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) {
      return { ok: false, error: 'Harjoitusta ei löytynyt.' };
    }

    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const wIdCol = headers.indexOf('workout_id');
    const athCol = headers.indexOf('athlete_id');
    const statusCol = headers.indexOf('tila');
    const aiCol = headers.indexOf('ai_muutokset');
    const jsonCol = headers.indexOf('treeni_json');

    let foundRow = -1;
    let currentJsonStr = '';
    for (let r = 1; r < data.length; r++) {
      if (
        String(data[r][wIdCol] || '').trim() === workoutId &&
        String(data[r][athCol] || '').trim().toLowerCase() === myId.toLowerCase()
      ) {
        foundRow = r;
        currentJsonStr = String(data[r][jsonCol] || '').trim();
        break;
      }
    }

    if (foundRow === -1) {
      return { ok: false, error: 'Harjoitusta ei löytynyt omalta listaltasi.' };
    }
    const status = String(data[foundRow][statusCol] || '').trim().toLowerCase();
    if (status !== CONFIG.PUBLISHED_STATUS.toLowerCase()) {
      return { ok: false, error: 'Vain Julkaistu-tilassa olevan harjoituksen voi palauttaa.' };
    }

    let workoutObj;
    try {
      workoutObj = JSON.parse(currentJsonStr);
    } catch (e) {
      return { ok: false, error: 'Harjoituksen JSON-rakenne on virheellinen.' };
    }

    const backup = workoutObj.ai_backup;
    if (!backup || !Array.isArray(backup.exercises)) {
      return { ok: false, error: 'Harjoituksella ei ole tallennettua alkuperäistä versiota palautettavaksi.' };
    }

    const restored = {
      title: backup.title || workoutObj.title || 'Harjoitus',
      exercises: backup.exercises
    };
    recalculateWorkoutJsonWeights_(restored, user);

    const rowNum = foundRow + 1;
    if (aiCol !== -1) {
      sheet.getRange(rowNum, aiCol + 1).setValue(sanitizeSheetText_(backup.ai_muutokset || '', 800));
    }
    sheet.getRange(rowNum, jsonCol + 1).setValue(JSON.stringify(restored));

    const refreshedWorkouts = getAthletePublishedWorkouts_(myId);
    const updatedWorkout = refreshedWorkouts.filter(function (w) {
      return w.workout_id === workoutId;
    })[0];

    return {
      ok: true,
      workout: updatedWorkout,
      workouts: refreshedWorkouts
    };
  } finally {
    lock.releaseLock();
  }
}

function getAthletePrHistory_(athleteId) {
  const allPrs = readOptionalSheetAsObjects_(CONFIG.SHEETS.PR_HISTORY);
  return allPrs
    .filter(function (r) {
      return String(r.athlete_id || '').trim() === athleteId;
    })
    .map(formatPrRow_)
    .sort(function (a, b) {
      return String(b.pvm || '').localeCompare(String(a.pvm || ''));
    });
}

function appendPrHistoryRow_(entry, seq) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.PR_HISTORY);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.PR_HISTORY);
    sheet.appendRow(['pr_id', 'athlete_id', 'liike', 'toistot', 'tulos_kg', 'pvm', 'huomio']);
  }

  const headers = getHeaders_(sheet);
  const stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss');
  const prId = 'PR-' + stamp + '-' + String(entry.athlete_id || '').toUpperCase() + '-' + (seq || 1);

  const rowData = {
    pr_id: prId,
    athlete_id: entry.athlete_id,
    liike: entry.liike,
    toistot: entry.toistot || '1RM',
    tulos_kg: entry.tulos_kg,
    pvm: entry.pvm,
    huomio: entry.huomio || ''
  };

  const orderedRow = headers.map(function (h) {
    return rowData.hasOwnProperty(h) ? rowData[h] : '';
  });
  sheet.appendRow(orderedRow);
  return formatPrRow_(rowData);
}

function readOptionalSheetAsObjects_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(sheetName)) return [];
  return readSheetAsObjects_(sheetName);
}

function formatPrRow_(row) {
  return {
    pr_id: String(row.pr_id || '').trim(),
    athlete_id: String(row.athlete_id || '').trim(),
    liike: String(row.liike || '').trim(),
    toistot: String(row.toistot || '1RM').trim(),
    tulos_kg: toNumberOrEmpty_(row.tulos_kg),
    pvm: String(row.pvm || '').trim(),
    huomio: String(row.huomio || '').trim()
  };
}

/* ============================================================================
 * 4. VALMENTAJAN TOIMINNOT (rooli === "coach")
 * ============================================================================ */

function handleGetCoachDashboard_(user) {
  if (!isCoach_(user)) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      error: 'Valmentajanäkymä edellyttää coach-roolia.'
    };
  }

  const allAthletes = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES);
  const allWorkouts = readSheetAsObjects_(CONFIG.SHEETS.WORKOUTS);
  const allLogs = readSheetAsObjects_(CONFIG.SHEETS.LOGS);
  const allPrs = readOptionalSheetAsObjects_(CONFIG.SHEETS.PR_HISTORY);

  // Valmentaja / ylläpitäjä näkee oman ryhmänsä (tai ryhmiensä) urheilijat (ml. treenaavat ylläpitäjät)
  const groupAthletes = allAthletes
    .filter(function (a) {
      const r = String(a.rooli || '').trim().toLowerCase();
      return (
        (r === 'athlete' || r === 'admin') &&
        isGroupAllowedForCoach_(user, a.ryhma)
      );
    })
    .map(sanitizeAthlete_);

  const allowedIds = {};
  groupAthletes.forEach(function (a) {
    allowedIds[a.athlete_id] = true;
  });

  const groupWorkouts = allWorkouts
    .filter(function (w) {
      return Boolean(allowedIds[String(w.athlete_id || '').trim()]);
    })
    .map(formatWorkoutRow_)
    .sort(function (a, b) {
      return String(b.suunniteltu_pvm || '').localeCompare(String(a.suunniteltu_pvm || ''));
    });

  const groupLogs = allLogs
    .filter(function (l) {
      return Boolean(allowedIds[String(l.athlete_id || '').trim()]);
    })
    .map(formatLogRow_)
    .sort(function (a, b) {
      return String(b.suoritettu_pvm || '').localeCompare(String(a.suoritettu_pvm || ''));
    });

  const groupPrHistory = allPrs
    .filter(function (r) {
      return Boolean(allowedIds[String(r.athlete_id || '').trim()]);
    })
    .map(formatPrRow_)
    .sort(function (a, b) {
      return String(b.pvm || '').localeCompare(String(a.pvm || ''));
    });

  const groupPrograms = readOptionalSheetAsObjects_(CONFIG.SHEETS.PROGRAMS)
    .filter(function (p) {
      return isGroupAllowedForCoach_(user, p.ryhma);
    })
    .map(function (p) {
      return {
        program_id: String(p.program_id || '').trim(),
        ryhma: String(p.ryhma || '').trim(),
        harjoitus_nimi: String(p.harjoitus_nimi || p.program_id || '').trim()
      };
    });

  const allGroups = readAllGroups_();
  const coachGroups = allGroups.filter(function (g) {
    return isGroupAllowedForCoach_(user, g.ryhma_id);
  });
  const allActiveGroups = allGroups.filter(function (g) {
    return String(g.tila || 'Aktiivinen').toLowerCase() !== 'arkistoitu';
  });
  const coaches = allAthletes
    .filter(function (a) {
      const r = String(a.rooli || '').trim().toLowerCase();
      return r === 'coach' || r === 'admin';
    })
    .map(function (a) {
      return {
        athlete_id: String(a.athlete_id || '').trim(),
        nimi: String(a.nimi || a.athlete_id || '').trim(),
        rooli: String(a.rooli || '').trim().toLowerCase()
      };
    });

  return {
    ok: true,
    coach: sanitizeAthlete_(user),
    group: String(user.ryhma || '').trim(),
    groups: coachGroups,
    all_active_groups: allActiveGroups,
    coaches: coaches,
    athletes: groupAthletes,
    workouts: groupWorkouts,
    logs: groupLogs,
    pr_history: groupPrHistory,
    programs: groupPrograms
  };
}

function handleCreateAthlete_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja voi luoda uusia urheilijoita.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const nimi = sanitizeSheetText_(payload.nimi, 100);
    const rawId = String(payload.new_athlete_id || payload.target_athlete_id || '').trim().toLowerCase();
    const ryhma = sanitizeSheetText_(payload.ryhma || user.ryhma || CONFIG.GMAIL.DEFAULT_GROUP, 60);
    const tempPin = String(payload.temp_pin || '').trim();
    const startWorkout = sanitizeSheetText_(payload.aloitusharjoitus || '', 120);

    if (!nimi) {
      return { ok: false, error: 'Syötä urheilijan nimi.' };
    }
    if (!rawId || !/^[a-z0-9_-]{2,32}$/.test(rawId)) {
      return { ok: false, error: 'Tunnuksen tulee olla 2–32 merkkiä (a–z, 0–9, _ tai -).' };
    }
    if (!isGroupAllowedForCoach_(user, ryhma)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Sinulla ei ole oikeutta lisätä urheilijaa ryhmään "' + ryhma + '".' };
    }
    if (tempPin.length < 6) {
      return { ok: false, error: 'Alustavan koodin tulee olla vähintään 6 merkkiä.' };
    }

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
    let data = sheet.getDataRange().getValues();
    let headers = data.length ? data[0].map(function (h) { return String(h || '').trim(); }) : [];
    const ensureCols = ['syntymavuosi', 'sukupuoli', 'paino_kg', 'alkukysely_tila', 'nykyinen_harjoitus', 'aloitusharjoitus', 'tila'];
    let addedCol = false;
    ensureCols.forEach(function (colName) {
      if (headers.indexOf(colName) === -1) {
        sheet.getRange(1, headers.length + 1).setValue(colName);
        headers.push(colName);
        addedCol = true;
      }
    });
    if (addedCol) {
      data = sheet.getDataRange().getValues();
    }

    const idColIndex = headers.indexOf('athlete_id');
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idColIndex] || '').trim().toLowerCase() === rawId) {
        return { ok: false, error: 'Tunnus "' + rawId + '" on jo käytössä. Valitse toinen tunnus.' };
      }
    }

    const rowData = {
      athlete_id: rawId,
      nimi: nimi,
      ryhma: ryhma,
      rooli: 'athlete',
      tila: 'Aktiivinen',
      pin_koodi: 'sha256:' + sha256Hex_(tempPin),
      alkukysely_tila: 'Odottaa',
      nykyinen_harjoitus: '',
      aloitusharjoitus: startWorkout
    };

    const orderedRow = headers.map(function (h) {
      return rowData.hasOwnProperty(h) ? rowData[h] : '';
    });
    sheet.appendRow(orderedRow);

    return {
      ok: true,
      athlete: sanitizeAthlete_(rowData)
    };
  } finally {
    lock.releaseLock();
  }
}

function handleResetAthletePin_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja voi nollata koodin.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const targetId = String(payload.target_athlete_id || '').trim().toLowerCase();
    const newPin = String(payload.new_pin || '').trim();
    if (!targetId) {
      return { ok: false, error: 'Puuttuva urheilijatunnus.' };
    }
    if (newPin.length < 6) {
      return { ok: false, error: 'Uuden koodin tulee olla vähintään 6 merkkiä.' };
    }

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idCol = headers.indexOf('athlete_id');
    const pinCol = headers.indexOf('pin_koodi');
    const groupCol = headers.indexOf('ryhma');
    if (idCol === -1 || pinCol === -1) {
      return { ok: false, error: 'Urheilijat-välilehden rakenne on virheellinen.' };
    }

    let targetRow = -1;
    let targetGroup = '';
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim().toLowerCase() === targetId) {
        targetRow = r + 1;
        targetGroup = groupCol !== -1 ? String(data[r][groupCol] || '').trim() : '';
        break;
      }
    }

    if (targetRow === -1) {
      return { ok: false, error: 'Urheilijaa ei löytynyt.' };
    }
    if (!isGroupAllowedForCoach_(user, targetGroup)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Sinulla ei ole oikeutta tämän ryhmän urheilijaan.' };
    }

    sheet.getRange(targetRow, pinCol + 1).setValue('sha256:' + sha256Hex_(newPin));
    clearLoginFailures_(targetId);

    return { ok: true, athlete_id: targetId };
  } finally {
    lock.releaseLock();
  }
}

function handleCompleteOnboarding_(user, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const myId = String(user.athlete_id || '').trim();
    const newPin = String(payload.new_pin || '').trim();
    const currentWorkout = sanitizeSheetText_(payload.nykyinen_harjoitus || '', 150);

    if (newPin.length < 6) {
      return { ok: false, error: 'Uuden oman koodin tulee olla vähintään 6 merkkiä pitkä.' };
    }
    if (!currentWorkout) {
      return { ok: false, error: 'Valitse missä harjoituksessa menet nyt (tai ettet ole vielä tehnyt harjoituksia).' };
    }

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
    let data = sheet.getDataRange().getValues();
    let headers = data[0].map(function (h) { return String(h || '').trim(); });
    const ensureCols = ['syntymavuosi', 'sukupuoli', 'paino_kg', 'alkukysely_tila', 'nykyinen_harjoitus', 'aloitusharjoitus'];
    let addedCol = false;
    ensureCols.forEach(function (colName) {
      if (headers.indexOf(colName) === -1) {
        sheet.getRange(1, headers.length + 1).setValue(colName);
        headers.push(colName);
        addedCol = true;
      }
    });
    if (addedCol) {
      data = sheet.getDataRange().getValues();
    }

    const idColIndex = headers.indexOf('athlete_id');
    let targetRowNum = -1;
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idColIndex] || '').trim().toLowerCase() === myId.toLowerCase()) {
        targetRowNum = r + 1;
        break;
      }
    }
    if (targetRowNum === -1) {
      return { ok: false, error: 'Urheilijaprofiilia ei löytynyt.' };
    }

    // 1. Päivitetään oma uusi PIN-koodi SHA-256-tiivisteenä
    const pinColIdx = headers.indexOf('pin_koodi');
    if (pinColIdx !== -1) {
      sheet.getRange(targetRowNum, pinColIdx + 1).setValue('sha256:' + sha256Hex_(newPin));
    }

    // 2. Perustiedot (syntymävuosi, sukupuoli, paino, ikäluokka)
    let effYear = '';
    let effGender = '';
    if (payload.syntymavuosi !== undefined && payload.syntymavuosi !== '') {
      const y = Number(payload.syntymavuosi);
      if (isNaN(y) || y < 1920 || y > 2025) {
        return { ok: false, error: 'Syntymävuoden tulee olla välillä 1920–2025.' };
      }
      effYear = y;
      const col = headers.indexOf('syntymavuosi');
      if (col !== -1) sheet.getRange(targetRowNum, col + 1).setValue(y);
    }
    if (payload.sukupuoli !== undefined) {
      effGender = String(payload.sukupuoli || '').trim().toUpperCase();
      const col = headers.indexOf('sukupuoli');
      if (col !== -1) sheet.getRange(targetRowNum, col + 1).setValue(effGender);
    }
    if (payload.paino_kg !== undefined && payload.paino_kg !== '') {
      const w = Number(String(payload.paino_kg).replace(',', '.'));
      if (isNaN(w) || w < 20 || w > 250) {
        return { ok: false, error: 'Painon tulee olla välillä 20–250 kg.' };
      }
      const col = headers.indexOf('paino_kg');
      if (col !== -1) sheet.getRange(targetRowNum, col + 1).setValue(w);
    }
    if (effYear) {
      const classCol = headers.indexOf('ikaluokka');
      if (classCol !== -1) {
        sheet.getRange(targetRowNum, classCol + 1).setValue(deriveAgeClass_(effYear, effGender, ''));
      }
    }

    // 3. Profiilitekstit & nykyinen harjoitus + alkukysely valmis
    const textMap = {
      vahvuudet: payload.vahvuudet,
      heikkoudet: payload.heikkoudet,
      vammat_rajoitteet: payload.vammat_rajoitteet,
      palautumisprofiili: payload.palautumisprofiili,
      nykyinen_harjoitus: currentWorkout,
      alkukysely_tila: 'Valmis'
    };
    Object.keys(textMap).forEach(function (field) {
      const colIdx = headers.indexOf(field);
      if (colIdx !== -1 && textMap[field] !== undefined) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue(sanitizeSheetText_(textMap[field]));
      }
    });

    // 4. Valinnaiset 1RM-ennätykset -> Urheilijat + Ennatyshistoria
    const maxes = payload.maxes && typeof payload.maxes === 'object' ? payload.maxes : {};
    const prDate = String(
      payload.pr_pvm || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    ).trim();
    const prEntries = [];
    CONFIG.MAX_FIELDS.forEach(function (field) {
      if (!Object.prototype.hasOwnProperty.call(maxes, field)) return;
      const rawVal = maxes[field];
      if (rawVal === '' || rawVal === null || rawVal === undefined) return;
      const num = Number(String(rawVal).replace(',', '.'));
      if (isNaN(num) || num <= 0 || num > 500) {
        throw new Error('Virheellinen maksimiarvo kentässä ' + field);
      }
      const colIdx = headers.indexOf(field);
      if (colIdx !== -1) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue(num);
      }
      prEntries.push({ liike: field, tulos_kg: num });
    });

    prEntries.forEach(function (item, idx) {
      appendPrHistoryRow_({
        athlete_id: myId,
        liike: item.liike,
        toistot: '1RM',
        tulos_kg: item.tulos_kg,
        pvm: prDate,
        huomio: 'Alkukysely (lähtötaso)'
      }, idx + 1);
    });

    const refreshedRow = findAthleteRowById_(myId);
    const activeAthlete = refreshedRow || user;

    // 5. Luodaan heti urheilijan yksilöidyt tulevat harjoitukset (1RM-laskenta + 1 nopea Gemini API -kutsu)
    let genResult = { created: 0, ai_used: false, model: '' };
    try {
      genResult = generateInitialWorkoutsForAthlete_(activeAthlete);
    } catch (genErr) {
      // Älä estä alkukyselyn valmistumista vaikka AI-generointi epäonnistuisi
      genResult = { created: 0, ai_used: false, error: formatError_(genErr) };
    }

    const dash = handleGetAthleteDashboard_(activeAthlete);
    dash.generated_workouts = genResult.created || 0;
    dash.generated_with_ai = Boolean(genResult.ai_used);
    return dash;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Luo uudelle urheilijalle heti yksilöidyt tulevat harjoitukset (Julkaistu)
 * ryhmän Runko_Ohjelmat-listan ja olemassa olevien harjoituspohjien pohjalta.
 * Laskee kilot tarkasti 1RM × % -kaavalla ja pyytää yhdellä nopealla Gemini API -kutsulla
 * urheilijakohtaiset ai_muutokset, liikekohtaiset ai_note-ohjeet sekä mahdolliset
 * kevennykset (pct_delta / drop_last_set).
 */
function generateInitialWorkoutsForAthlete_(athlete) {
  const myId = String(athlete.athlete_id || '').trim();
  const myGroup = String(athlete.ryhma || CONFIG.GMAIL.DEFAULT_GROUP).trim().toLowerCase();

  // Jos urheilijalla on jo julkaistuja tai luonnosharjoituksia, ei luoda duplikaatteja
  const allWorkouts = readSheetAsObjects_(CONFIG.SHEETS.WORKOUTS);
  const existingForAthlete = allWorkouts.filter(function (w) {
    const st = String(w.tila || '').trim().toLowerCase();
    return (
      String(w.athlete_id || '').trim().toLowerCase() === myId.toLowerCase() &&
      (st === 'julkaistu' || st === 'luonnos')
    );
  });
  if (existingForAthlete.length > 0) {
    return { created: 0, ai_used: false, reason: 'Urheilijalla on jo ' + existingForAthlete.length + ' tulevaa harjoitusta.' };
  }

  // Etsitään valmiit rakenteelliset pohjat (treeni_json) Yksiloidyt_Treenit-välilehdeltä ensin
  const templateByProgramId = {};
  allWorkouts.forEach(function (w) {
    const pid = String(w.program_id || '').trim();
    if (!pid || templateByProgramId[pid]) return;
    const rawJson = String(w.treeni_json || '').trim();
    if (!rawJson) return;
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && Array.isArray(parsed.exercises) && parsed.exercises.length > 0) {
        templateByProgramId[pid] = parsed;
      }
    } catch (e) {
      // ohitetaan rikkinäinen JSON
    }
  });

  // Haetaan ryhmän aktiiviset runko-ohjelmat, joille löytyy valmis harjoituspohja
  const allGroupPrograms = readOptionalSheetAsObjects_(CONFIG.SHEETS.PROGRAMS)
    .filter(function (p) {
      const grp = String(p.ryhma || '').trim().toLowerCase();
      const status = String(p.kasitelty || '').trim().toLowerCase();
      return grp === myGroup && status !== 'ohitettu';
    });
  const groupPrograms = allGroupPrograms.filter(function (p) {
    return Boolean(templateByProgramId[String(p.program_id || '').trim()]);
  });
  if (!groupPrograms.length) {
    return {
      created: 0,
      ai_used: false,
      reason: 'Ryhmälle "' + (athlete.ryhma || '') + '" ei löytynyt valmiita harjoituspohjia Runko_Ohjelmat / Yksiloidyt_Treenit -välilehdiltä.'
    };
  }

  // Määritetään aloituskohta nykyinen_harjoitus- tai aloitusharjoitus-kentän perusteella
  const curText = String(athlete.nykyinen_harjoitus || '').trim();
  const startText = String(athlete.aloitusharjoitus || '').trim();
  let startIdx = 0;

  function findProgramIndexByText_(needle) {
    const clean = String(needle || '')
      .replace(/^viimeksi\s+tehty\s*:\s*/i, '')
      .trim()
      .toLowerCase();
    if (!clean) return -1;
    for (let i = 0; i < groupPrograms.length; i++) {
      const pid = String(groupPrograms[i].program_id || '').trim().toLowerCase();
      const pname = String(groupPrograms[i].harjoitus_nimi || '').trim().toLowerCase();
      if (pid === clean || pname === clean || pname.indexOf(clean) !== -1 || clean.indexOf(pname) !== -1) {
        return i;
      }
    }
    return -1;
  }

  if (startText) {
    const idx = findProgramIndexByText_(startText);
    if (idx !== -1) {
      startIdx = idx;
    }
  } else if (/^viimeksi\s+tehty\s*:/i.test(curText)) {
    const idx = findProgramIndexByText_(curText);
    if (idx !== -1) {
      startIdx = idx + 1;
    }
  } else if (groupPrograms.length > 8) {
    startIdx = groupPrograms.length - 8;
  }

  const upcomingPrograms = groupPrograms.slice(startIdx, startIdx + 8);
  if (!upcomingPrograms.length) {
    return {
      created: 0,
      ai_used: false,
      reason: 'Urheilijan ilmoittaman harjoituksen ("' + curText + '") jälkeen ei löytynyt uudempia pohjia ryhmässä "' + (athlete.ryhma || '') + '". Voit valita aloitusharjoituksen urheilijan profiilista.'
    };
  }

  const prepared = [];
  upcomingPrograms.forEach(function (prog) {
    const pid = String(prog.program_id || '').trim();
    const tpl = templateByProgramId[pid];
    if (!tpl) return;
    const cloned = JSON.parse(JSON.stringify(tpl));
    if (!cloned.title) cloned.title = String(prog.harjoitus_nimi || pid).trim();
    // Puhdistetaan mallirivin mahdolliset toisen urheilijan yksilölliset AI-huomiot
    (cloned.exercises || []).forEach(function (ex) {
      ex.ai_note = '';
    });
    recalculateWorkoutJsonWeights_(cloned, athlete);
    prepared.push({
      program_id: pid,
      title: cloned.title,
      treeni: cloned,
      ai_muutokset: 'Laskettu automaattisesti 1RM-maksimeistasi profiilin pohjalta.'
    });
  });

  if (!prepared.length) {
    return { created: 0, ai_used: false, reason: 'Ei luotavia harjoituksia.' };
  }

  // Yksi nopea Gemini API -kutsu kaikille tuleville treeneille (kompakti JSON-diff)
  let aiUsed = false;
  let modelUsed = '';
  try {
    const maxes = {};
    CONFIG.MAX_FIELDS.forEach(function (f) {
      if (athlete[f] !== '' && athlete[f] !== undefined && athlete[f] !== null) {
        maxes[f] = Number(athlete[f]);
      }
    });
    const grpSettings = getGroupSettings_(athlete.ryhma);
    const anonProfile = {
      ikaluokka: athlete.ikaluokka || '',
      syntymavuosi: athlete.syntymavuosi || '',
      paino_kg: athlete.paino_kg || '',
      vahvuudet: athlete.vahvuudet || '',
      heikkoudet: athlete.heikkoudet || '',
      vammat_rajoitteet: athlete.vammat_rajoitteet || '',
      palautumisprofiili: athlete.palautumisprofiili || '',
      ryhman_ai_ohjeistus: grpSettings.ai_ohjeistus || '',
      seuraava_kisa: grpSettings.seuraava_kisa || '',
      maksimit_1rm: maxes
    };

    const compactWorkouts = prepared.map(function (item) {
      return {
        program_id: item.program_id,
        title: item.title,
        exercises: (item.treeni.exercises || []).map(function (ex, idx) {
          return {
            order: ex.order || (idx + 1),
            name: ex.name,
            sets_count: Array.isArray(ex.sets) ? ex.sets.length : 0,
            pcts: (ex.sets || []).map(function (s) { return s.pct || ''; }).filter(Boolean).join(', ')
          };
        })
      };
    });

    const prompt =
      'Olet Turun Atleettiklubin (TAK) painonnostovalmentaja. ' +
      'Kirjoita urheilijalle sanalliset, profiiliin ja 1RM-suhteisiin perustuvat valmennusvinkit alla oleviin tuleviin harjoituksiin. ' +
      'ÄLÄ muuta sarjamääriä tai prosentteja — perusohjelma säilyy aina puhtaana valmentajan runko-ohjelmana, ja kuorman mukautus tehdään vasta urheilijan pyynnöstä päivän kunnon mukaan.\n\n' +
      'URHEILIJAN PROFIILI:\n' + JSON.stringify(anonProfile) +
      '\n\nTULEVAT HARJOITUKSET:\n' + JSON.stringify(compactWorkouts) +
      '\n\nOHJEET:\n' +
      '1. Kirjoita jokaiseen harjoitukseen tiivis suomenkielinen `ai_muutokset` (1–2 virkettä) siitä, mitä urheilijan kannattaa huomioida oman profiilinsa (vahvuudet, heikkoudet, vammat, ikä/palautuminen, 1RM-suhteet) perusteella.\n' +
      '2. Lisää JOKAISEEN harjoitukseen 2–3 keskeisimmälle liikkeelle lyhyt, konkreettinen suomenkielinen `ai_note`-vinkki (1 lause, esim. tekniikkapainotus, nostolinja, palautuminen tai vinkki kuormanhallintaan — esim. "Jos viimeinen kova sarja on tiukka, voit tehdä sen kakkosena tai käyttää Mukauta AI:lla").\n' +
      '3. Säilytä jokaisen harjoituksen tarkka `program_id` samana kuin syötteessä.\n' +
      '4. Palauta VAIN kelvollinen JSON muodossa:\n' +
      '{ "workouts": [ { "program_id": "PRG-027", "ai_muutokset": "...", "exercise_notes": [ { "order": 1, "ai_note": "..." } ] } ] }';

    const aiRes = callGeminiJson_(prompt);
    const list = aiRes && aiRes.data && Array.isArray(aiRes.data.workouts) ? aiRes.data.workouts : [];
    const byPid = {};
    list.forEach(function (w) {
      if (w && w.program_id) byPid[String(w.program_id).trim().toLowerCase()] = w;
    });

    prepared.forEach(function (item, idx) {
      const aiItem = byPid[String(item.program_id || '').trim().toLowerCase()] || list[idx];
      if (!aiItem) return;
      if (aiItem.ai_muutokset) {
        item.ai_muutokset = sanitizeSheetText_(aiItem.ai_muutokset, 800);
      }
      const notes = Array.isArray(aiItem.exercise_notes) ? aiItem.exercise_notes : [];
      notes.forEach(function (n) {
        const ord = Number(n.order);
        const ex = (item.treeni.exercises || []).filter(function (e, eIdx) {
          return (Number(e.order) || (eIdx + 1)) === ord;
        })[0];
        if (!ex) return;
        if (n.ai_note) {
          ex.ai_note = sanitizeSheetText_(n.ai_note, 300);
        }
      });
      // Lasketaan kilot tarkasti 1RM × pct perusteella (puhtaasta rungosta)
      recalculateWorkoutJsonWeights_(item.treeni, athlete);
    });

    aiUsed = list.length > 0;
    modelUsed = aiRes.model || '';
  } catch (e) {
    // Fallback: tallennetaan 1RM-lasketut harjoitukset ilman AI-muutoksia, mutta välitetään virhesyy
    aiUsed = false;
    var aiError = formatError_(e);
  }

  // Tallennetaan uudet harjoitukset Yksiloidyt_Treenit-välilehdelle tilassa Julkaistu
  const wSheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
  const wHeaders = getHeaders_(wSheet);
  const aidTag = myId.toUpperCase().replace(/[^A-Z0-9_]/g, '');

  const rowsToAppend = prepared.map(function (item) {
    const pidClean = item.program_id.replace(/^PRG-/i, '').replace(/[^A-Z0-9_-]/gi, '');
    const wId = 'WKT-' + pidClean + '-' + aidTag;
    const rowObj = {
      workout_id: wId,
      program_id: item.program_id,
      athlete_id: myId,
      suunniteltu_pvm: '',
      tila: CONFIG.PUBLISHED_STATUS,
      ai_muutokset: item.ai_muutokset,
      treeni_json: JSON.stringify(item.treeni)
    };
    return wHeaders.map(function (h) {
      return rowObj[h] !== undefined ? rowObj[h] : '';
    });
  });

  if (rowsToAppend.length > 0) {
    wSheet.getRange(wSheet.getLastRow() + 1, 1, rowsToAppend.length, wHeaders.length).setValues(rowsToAppend);
  }

  return {
    created: rowsToAppend.length,
    ai_used: aiUsed,
    model: modelUsed,
    ai_error: typeof aiError === 'string' ? aiError : ''
  };
}

/**
 * Päivittää urheilijan olemassa oleviin Julkaistu-tilaisiin harjoituksiin
 * Gemini AI:n yksilöidyt ai_muutokset ja liikekohtaiset ai_note-vinkit.
 */
function enrichExistingWorkoutsWithAi_(athlete) {
  const myId = String(athlete.athlete_id || '').trim().toLowerCase();
  const wSheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
  const data = wSheet.getDataRange().getValues();
  if (data.length < 2) {
    return { updated: 0, ai_used: false, reason: 'Ei julkaistuja harjoituksia.' };
  }

  const headers = data[0].map(function (h) { return String(h).trim(); });
  const aidCol = headers.indexOf('athlete_id');
  const statusCol = headers.indexOf('tila');
  const widCol = headers.indexOf('workout_id');
  const pidCol = headers.indexOf('program_id');
  const aiCol = headers.indexOf('ai_muutokset');
  const jsonCol = headers.indexOf('treeni_json');

  const targets = [];
  for (let r = 1; r < data.length; r++) {
    const rowAid = String(data[r][aidCol] || '').trim().toLowerCase();
    const rowSt = String(data[r][statusCol] || '').trim().toLowerCase();
    if (rowAid !== myId || rowSt !== 'julkaistu') continue;
    try {
      const parsed = JSON.parse(String(data[r][jsonCol] || ''));
      if (!parsed || !Array.isArray(parsed.exercises) || !parsed.exercises.length) continue;
      targets.push({
        rowNum: r + 1,
        workout_id: String(data[r][widCol] || '').trim(),
        program_id: String(data[r][pidCol] || '').trim() || String(data[r][widCol] || '').trim(),
        treeni: parsed
      });
    } catch (e) {
      // ohitetaan
    }
  }

  if (!targets.length) {
    return { updated: 0, ai_used: false, reason: 'Urheilijalla ei ole julkaistuja harjoituksia päivitettäväksi.' };
  }

  const maxes = {};
  CONFIG.MAX_FIELDS.forEach(function (f) {
    if (athlete[f] !== '' && athlete[f] !== undefined && athlete[f] !== null) {
      maxes[f] = Number(athlete[f]);
    }
  });
  const grpSettings = getGroupSettings_(athlete.ryhma);
  const anonProfile = {
    ikaluokka: athlete.ikaluokka || '',
    syntymavuosi: athlete.syntymavuosi || '',
    paino_kg: athlete.paino_kg || '',
    vahvuudet: athlete.vahvuudet || '',
    heikkoudet: athlete.heikkoudet || '',
    vammat_rajoitteet: athlete.vammat_rajoitteet || '',
    palautumisprofiili: athlete.palautumisprofiili || '',
    ryhman_ai_ohjeistus: grpSettings.ai_ohjeistus || '',
    seuraava_kisa: grpSettings.seuraava_kisa || '',
    maksimit_1rm: maxes
  };

  const compactWorkouts = targets.map(function (t) {
    return {
      program_id: t.program_id,
      title: t.treeni.title || t.workout_id,
      exercises: (t.treeni.exercises || []).map(function (ex, idx) {
        return {
          order: ex.order || (idx + 1),
          name: ex.name,
          sets_count: Array.isArray(ex.sets) ? ex.sets.length : 0,
          pcts: (ex.sets || []).map(function (s) { return s.pct || ''; }).filter(Boolean).join(', ')
        };
      })
    };
  });

  const prompt =
    'Olet Turun Atleettiklubin (TAK) painonnostovalmentaja. ' +
    'Lisää urheilijan tuleviin harjoituksiin yksilölliset valmennusvinkit hänen profiilinsa ja 1RM-suhteidensa perusteella.\n\n' +
    'URHEILIJAN PROFIILI:\n' + JSON.stringify(anonProfile) +
    '\n\nTULEVAT HARJOITUKSET:\n' + JSON.stringify(compactWorkouts) +
    '\n\nOHJEET:\n' +
    '1. Kirjoita jokaiseen harjoitukseen tiivis suomenkielinen `ai_muutokset` (1–2 virkettä) profiilin ja 1RM-suhteiden pohjalta.\n' +
    '2. Lisää JOKAISEEN harjoitukseen 2–3 keskeisimmälle liikkeelle lyhyt, konkreettinen suomenkielinen `ai_note`-vinkki (1 lause).\n' +
    '3. Säilytä jokaisen harjoituksen tarkka `program_id` samana kuin syötteessä.\n' +
    '4. Palauta VAIN kelvollinen JSON muodossa:\n' +
    '{ "workouts": [ { "program_id": "PRG-027", "ai_muutokset": "...", "exercise_notes": [ { "order": 1, "ai_note": "..." } ] } ] }';

  const aiRes = callGeminiJson_(prompt);
  const list = aiRes && aiRes.data && Array.isArray(aiRes.data.workouts) ? aiRes.data.workouts : [];
  const byPid = {};
  list.forEach(function (w) {
    if (w && w.program_id) byPid[String(w.program_id).trim().toLowerCase()] = w;
  });

  let updated = 0;
  targets.forEach(function (t, idx) {
    const aiItem = byPid[String(t.program_id || '').trim().toLowerCase()] || list[idx];
    if (!aiItem) return;
    const notes = Array.isArray(aiItem.exercise_notes) ? aiItem.exercise_notes : [];
    notes.forEach(function (n) {
      const ord = Number(n.order);
      const ex = (t.treeni.exercises || []).filter(function (e, eIdx) {
        return (Number(e.order) || (eIdx + 1)) === ord;
      })[0];
      if (ex && n.ai_note) {
        ex.ai_note = sanitizeSheetText_(n.ai_note, 300);
      }
    });
    if (aiCol !== -1 && aiItem.ai_muutokset) {
      wSheet.getRange(t.rowNum, aiCol + 1).setValue(sanitizeSheetText_(aiItem.ai_muutokset, 800));
    }
    if (jsonCol !== -1) {
      wSheet.getRange(t.rowNum, jsonCol + 1).setValue(JSON.stringify(t.treeni));
    }
    updated++;
  });

  return { updated: updated, ai_used: updated > 0, model: aiRes.model || '' };
}

/**
 * Valmentajan / ylläpitäjän yhden klikkauksen toiminto:
 * Luo urheilijalle tulevat yksilöidyt harjoitukset (1RM + Gemini AI)
 * tai rikastaa olemassa olevat harjoitukset AI-huomioilla (mode: 'enrich_ai').
 */
function handleGenerateWorkoutsForAthlete_(user, payload) {
  if (!isCoach_(user)) {
    throw new Error('Vain valmentaja tai ylläpitäjä voi luoda harjoituksia urheilijalle.');
  }
  const targetId = String(payload.target_athlete_id || '').trim();
  if (!targetId) {
    throw new Error('target_athlete_id puuttuu.');
  }

  const targetAthlete = findAthleteRowById_(targetId);
  if (!targetAthlete) {
    throw new Error('Urheilijaa "' + targetId + '" ei löytynyt.');
  }

  if (!isAdmin_(user)) {
    const myGroup = String(user.ryhma || '').trim().toLowerCase();
    const athGroup = String(targetAthlete.ryhma || '').trim().toLowerCase();
    if (myGroup !== athGroup) {
      throw new Error('Voit luoda harjoituksia vain oman ryhmäsi urheilijoille.');
    }
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    throw new Error('Palvelin on tilapäisesti varattu, yritä hetken kuluttua uudelleen.');
  }
  try {
    const mode = String(payload.mode || 'create').trim().toLowerCase();
    if (mode === 'enrich_ai') {
      const enrichRes = enrichExistingWorkoutsWithAi_(targetAthlete);
      return {
        ok: true,
        mode: 'enrich_ai',
        target_athlete_id: targetId,
        athlete_name: targetAthlete.nimi || targetId,
        updated: enrichRes.updated || 0,
        ai_used: Boolean(enrichRes.ai_used),
        model: enrichRes.model || '',
        reason: enrichRes.reason || ''
      };
    }

    const res = generateInitialWorkoutsForAthlete_(targetAthlete);
    return {
      ok: true,
      mode: 'create',
      target_athlete_id: targetId,
      athlete_name: targetAthlete.nimi || targetId,
      created: res.created || 0,
      ai_used: Boolean(res.ai_used),
      model: res.model || '',
      ai_error: res.ai_error || '',
      reason: res.reason || ''
    };
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * 4B. RYHMIEN HALLINTA, URHEILIJAN SIIRTO/TILA & YHTEINEN OHJELMAKIRJASTO
 * ============================================================================ */

function handleSaveGroup_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi hallinnoida ryhmiä.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const g = payload.group && typeof payload.group === 'object' ? payload.group : payload;
    const nimi = sanitizeSheetText_(g.nimi || g.ryhma_id || '', 60);
    if (!nimi) return { ok: false, error: 'Syötä ryhmän nimi.' };

    const rawId = sanitizeSheetText_(g.ryhma_id || nimi, 60);
    const isEdit = Boolean(payload.is_edit || g.is_edit);
    const myId = String(user.athlete_id || '').trim().toLowerCase();

    let coachesArr = Array.isArray(g.valmentajat)
      ? g.valmentajat
      : String(g.valmentajat || '').split(',');
    coachesArr = coachesArr
      .map(function (c) { return String(c || '').trim().toLowerCase(); })
      .filter(Boolean);
    if (!isAdmin_(user) && coachesArr.indexOf(myId) === -1) {
      coachesArr.push(myId);
    }
    if (!coachesArr.length) coachesArr.push(myId);
    // Poistetaan duplikaatit
    const uniqueCoaches = [];
    coachesArr.forEach(function (c) {
      if (uniqueCoaches.indexOf(c) === -1) uniqueCoaches.push(c);
    });

    const omaTila = String(g.oma_harjoitus_tila || 'rytmi_3_4').trim().toLowerCase();
    const validOma = ['rytmi_3_4', 'vapaa', 'pois'].indexOf(omaTila) !== -1 ? omaTila : 'rytmi_3_4';
    const omaOhje = sanitizeSheetText_(g.oma_harjoitus_ohje || '', 300);
    const squatOn = g.kyykkyohjelma_kaytossa === false || String(g.kyykkyohjelma_kaytossa).toLowerCase() === 'ei' ? 'Ei' : 'Kyllä';
    const nextComp = sanitizeSheetText_(g.seuraava_kisa || '', 120);
    const aiGuide = sanitizeSheetText_(g.ai_ohjeistus || '', 600);
    const tila = sanitizeSheetText_(g.tila || 'Aktiivinen', 30) || 'Aktiivinen';

    const sheet = getOrCreateGroupsSheet_();
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idCol = headers.indexOf('ryhma_id');

    let existingRow = -1;
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim().toLowerCase() === rawId.toLowerCase()) {
        existingRow = r + 1;
        break;
      }
    }

    if (existingRow !== -1) {
      if (!isGroupAllowedForCoach_(user, rawId)) {
        return { ok: false, code: 'FORBIDDEN', error: 'Sinulla ei ole oikeutta muokata ryhmää "' + rawId + '".' };
      }
    } else if (isEdit) {
      return { ok: false, error: 'Ryhmää "' + rawId + '" ei löytynyt.' };
    }

    const rowObj = {
      ryhma_id: rawId,
      nimi: nimi,
      valmentajat: uniqueCoaches.join(', '),
      tila: tila,
      oma_harjoitus_tila: validOma,
      oma_harjoitus_ohje: omaOhje,
      kyykkyohjelma_kaytossa: squatOn,
      seuraava_kisa: nextComp,
      ai_ohjeistus: aiGuide,
      luotu_pvm: existingRow !== -1
        ? (data[existingRow - 1][headers.indexOf('luotu_pvm')] || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd'))
        : Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    };

    const ordered = headers.map(function (h) {
      return rowObj.hasOwnProperty(h) ? rowObj[h] : '';
    });

    if (existingRow !== -1) {
      sheet.getRange(existingRow, 1, 1, ordered.length).setValues([ordered]);
    } else {
      sheet.appendRow(ordered);
    }

    return { ok: true, ryhma_id: rawId, groups: readAllGroups_() };
  } finally {
    lock.releaseLock();
  }
}

function handleArchiveGroup_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi arkistoida tai poistaa ryhmän.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const groupId = String(payload.ryhma_id || '').trim();
    const shouldDelete = Boolean(payload.delete_group);
    const nextStatus = sanitizeSheetText_(payload.tila || 'Arkistoitu', 30);
    if (!groupId) return { ok: false, error: 'Puuttuva ryhma_id.' };
    if (!isGroupAllowedForCoach_(user, groupId)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Sinulla ei ole oikeutta hallinnoida ryhmää "' + groupId + '".' };
    }

    const sheet = getOrCreateGroupsSheet_();
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idCol = headers.indexOf('ryhma_id');
    const statusCol = headers.indexOf('tila');

    let targetRow = -1;
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim().toLowerCase() === groupId.toLowerCase()) {
        targetRow = r + 1;
        break;
      }
    }
    if (targetRow === -1) return { ok: false, error: 'Ryhmää "' + groupId + '" ei löytynyt.' };

    if (shouldDelete) {
      const athletes = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES).filter(function (a) {
        const r = String(a.rooli || '').trim().toLowerCase();
        return (r === 'athlete' || r === 'admin') &&
          String(a.ryhma || '').trim().toLowerCase() === groupId.toLowerCase();
      });
      if (athletes.length > 0) {
        return {
          ok: false,
          error: 'Ryhmässä on vielä ' + athletes.length + ' urheilijaa. Siirrä urheilijat ensin toiseen ryhmään tai arkistoi ryhmä.'
        };
      }
      sheet.deleteRow(targetRow);
      return { ok: true, deleted: true, ryhma_id: groupId };
    }

    if (statusCol !== -1) {
      sheet.getRange(targetRow, statusCol + 1).setValue(nextStatus);
    }
    return { ok: true, ryhma_id: groupId, tila: nextStatus };
  } finally {
    lock.releaseLock();
  }
}

function handleTransferAthlete_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi siirtää urheilijan ryhmästä toiseen.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const targetId = String(payload.target_athlete_id || '').trim();
    const targetGroup = sanitizeSheetText_(payload.target_group_id || '', 60);
    const archiveOld = payload.archive_old_workouts !== false;
    const generateNew = Boolean(payload.generate_new_workouts);

    if (!targetId || !targetGroup) {
      return { ok: false, error: 'Valitse urheilija ja kohderyhmä.' };
    }

    // Tarkistetaan että kohderyhmä on olemassa ja aktiivinen
    const allGroups = readAllGroups_();
    const destGrp = allGroups.filter(function (g) {
      return (g.ryhma_id.toLowerCase() === targetGroup.toLowerCase() || g.nimi.toLowerCase() === targetGroup.toLowerCase()) &&
        String(g.tila || 'Aktiivinen').toLowerCase() !== 'arkistoitu';
    })[0];
    if (!destGrp) {
      return { ok: false, error: 'Kohderyhmää "' + targetGroup + '" ei löytynyt tai se on arkistoitu.' };
    }

    const aSheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
    const aData = aSheet.getDataRange().getValues();
    const aHeaders = aData[0].map(function (h) { return String(h || '').trim(); });
    const idCol = aHeaders.indexOf('athlete_id');
    const grpCol = aHeaders.indexOf('ryhma');

    let athRow = -1;
    let oldGroup = '';
    for (let r = 1; r < aData.length; r++) {
      if (String(aData[r][idCol] || '').trim().toLowerCase() === targetId.toLowerCase()) {
        athRow = r + 1;
        oldGroup = String(aData[r][grpCol] || '').trim();
        break;
      }
    }
    if (athRow === -1) return { ok: false, error: 'Urheilijaa "' + targetId + '" ei löytynyt.' };

    // Päivitetään vain urheilijan ryhmä (historia, lokit ja 1RM-ennätykset pysyvät urheilijalla koskemattomina)
    aSheet.getRange(athRow, grpCol + 1).setValue(destGrp.ryhma_id);

    // Haluttaessa arkistoidaan edellisen ryhmän tekemättömät Julkaistu-treenit
    let archivedCount = 0;
    if (archiveOld && oldGroup.toLowerCase() !== destGrp.ryhma_id.toLowerCase()) {
      const wSheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
      const wData = wSheet.getDataRange().getValues();
      if (wData.length >= 2) {
        const wHeaders = wData[0].map(function (h) { return String(h || '').trim(); });
        const wAidCol = wHeaders.indexOf('athlete_id');
        const wStatusCol = wHeaders.indexOf('tila');
        for (let r = 1; r < wData.length; r++) {
          const rAid = String(wData[r][wAidCol] || '').trim().toLowerCase();
          const rSt = String(wData[r][wStatusCol] || '').trim().toLowerCase();
          if (rAid === targetId.toLowerCase() && (rSt === 'julkaistu' || rSt === 'luonnos')) {
            wSheet.getRange(r + 1, wStatusCol + 1).setValue('Arkistoitu');
            archivedCount++;
          }
        }
      }
    }

    let genCreated = 0;
    let genAiUsed = false;
    if (generateNew) {
      const refreshedAth = findAthleteRowById_(targetId);
      if (refreshedAth) {
        const genRes = generateInitialWorkoutsForAthlete_(refreshedAth);
        genCreated = genRes.created || 0;
        genAiUsed = Boolean(genRes.ai_used);
      }
    }

    return {
      ok: true,
      target_athlete_id: targetId,
      old_group: oldGroup,
      new_group: destGrp.ryhma_id,
      archived_workouts: archivedCount,
      created_workouts: genCreated,
      ai_used: genAiUsed
    };
  } finally {
    lock.releaseLock();
  }
}

function handleSetAthleteStatus_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi vaihtaa urheilijan tilaa.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const targetId = String(payload.target_athlete_id || '').trim();
    const rawStatus = String(payload.tila || 'Aktiivinen').trim();
    const valid = ['Aktiivinen', 'Tauolla', 'Arkistoitu'].indexOf(rawStatus) !== -1 ? rawStatus : 'Aktiivinen';
    if (!targetId) return { ok: false, error: 'Puuttuva target_athlete_id.' };

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
    let data = sheet.getDataRange().getValues();
    let headers = data[0].map(function (h) { return String(h || '').trim(); });
    let statusCol = headers.indexOf('tila');
    if (statusCol === -1) {
      sheet.getRange(1, headers.length + 1).setValue('tila');
      headers.push('tila');
      statusCol = headers.length - 1;
      data = sheet.getDataRange().getValues();
    }
    const idCol = headers.indexOf('athlete_id');
    const grpCol = headers.indexOf('ryhma');

    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim().toLowerCase() === targetId.toLowerCase()) {
        const athGrp = String(data[r][grpCol] || '').trim();
        if (!isGroupAllowedForCoach_(user, athGrp)) {
          return { ok: false, code: 'FORBIDDEN', error: 'Ei oikeutta muokata tämän ryhmän urheilijaa.' };
        }
        sheet.getRange(r + 1, statusCol + 1).setValue(valid);
        return { ok: true, target_athlete_id: targetId, tila: valid };
      }
    }
    return { ok: false, error: 'Urheilijaa ei löytynyt.' };
  } finally {
    lock.releaseLock();
  }
}

function handleCopyProgramToGroup_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi kopioida ohjelmia.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sourcePid = String(payload.program_id || '').trim();
    const targetGroup = sanitizeSheetText_(payload.target_group_id || '', 60);
    if (!sourcePid || !targetGroup) {
      return { ok: false, error: 'Valitse kopioitava ohjelma ja kohderyhmä.' };
    }
    if (!isGroupAllowedForCoach_(user, targetGroup)) {
      return { ok: false, code: 'FORBIDDEN', error: 'Sinulla ei ole oikeutta kopioida ohjelmaa ryhmään "' + targetGroup + '".' };
    }

    const pSheet = getSheetOrThrow_(CONFIG.SHEETS.PROGRAMS);
    const pRows = readSheetAsObjects_(CONFIG.SHEETS.PROGRAMS);
    const src = pRows.filter(function (p) {
      return String(p.program_id || '').trim() === sourcePid;
    })[0];
    if (!src) return { ok: false, error: 'Lähdeohjelmaa "' + sourcePid + '" ei löytynyt.' };

    const headers = getHeaders_(pSheet);
    const newPid = 'PRG-KOPIO-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss');
    const rowObj = {
      program_id: newPid,
      ryhma: targetGroup,
      harjoitus_nimi: sanitizeSheetText_(payload.new_title || src.harjoitus_nimi || sourcePid, 120),
      raakateksti: String(src.raakateksti || ''),
      kasitelty: 'Ei',
      nakyvyys_urheilijoille: String(src.nakyvyys_urheilijoille || 'Ei')
    };
    const ordered = headers.map(function (h) {
      return rowObj.hasOwnProperty(h) ? rowObj[h] : '';
    });
    pSheet.appendRow(ordered);

    return { ok: true, program_id: newPid, ryhma: targetGroup };
  } finally {
    lock.releaseLock();
  }
}

function handleToggleProgramVisibility_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi muuttaa ohjelman näkyvyyttä.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const pid = String(payload.program_id || '').trim();
    const visible = payload.visible === true || String(payload.visible).toLowerCase() === 'kyllä';
    if (!pid) return { ok: false, error: 'Puuttuva program_id.' };

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.PROGRAMS);
    let data = sheet.getDataRange().getValues();
    let headers = data[0].map(function (h) { return String(h || '').trim(); });
    let visCol = headers.indexOf('nakyvyys_urheilijoille');
    if (visCol === -1) {
      sheet.getRange(1, headers.length + 1).setValue('nakyvyys_urheilijoille');
      headers.push('nakyvyys_urheilijoille');
      visCol = headers.length - 1;
      data = sheet.getDataRange().getValues();
    }
    const idCol = headers.indexOf('program_id');
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim() === pid) {
        sheet.getRange(r + 1, visCol + 1).setValue(visible ? 'Kyllä' : 'Ei');
        return { ok: true, program_id: pid, nakyvyys_urheilijoille: visible ? 'Kyllä' : 'Ei' };
      }
    }
    return { ok: false, error: 'Ohjelmaa ei löytynyt.' };
  } finally {
    lock.releaseLock();
  }
}

function handleGetProgramsAndDrafts_(user) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Ohjelmien hallinta edellyttää valmentaja- tai ylläpitäjäroolia.' };
  }

  const rawPrograms = readOptionalSheetAsObjects_(CONFIG.SHEETS.PROGRAMS).map(function (p) {
    const v = String(p.nakyvyys_urheilijoille || '').trim().toLowerCase();
    return {
      program_id: String(p.program_id || '').trim(),
      ryhma: String(p.ryhma || '').trim(),
      harjoitus_nimi: String(p.harjoitus_nimi || p.program_id || '').trim(),
      raakateksti: String(p.raakateksti || '').trim(),
      kasitelty: String(p.kasitelty || 'Ei').trim(),
      nakyvyys_urheilijoille: v === 'kyllä' || v === 'kylla' || v === 'true' || v === '1'
    };
  });

  const allPrograms = rawPrograms.filter(function (p) {
    return isGroupAllowedForCoach_(user, p.ryhma);
  });

  const allAthletes = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES)
    .filter(function (a) {
      const r = String(a.rooli || '').trim().toLowerCase();
      return (r === 'athlete' || r === 'admin') && isGroupAllowedForCoach_(user, a.ryhma);
    })
    .map(sanitizeAthlete_);

  const allowedIds = {};
  allAthletes.forEach(function (a) { allowedIds[a.athlete_id] = true; });

  const drafts = readSheetAsObjects_(CONFIG.SHEETS.WORKOUTS)
    .filter(function (w) {
      return (
        Boolean(allowedIds[String(w.athlete_id || '').trim()]) &&
        String(w.tila || '').trim().toLowerCase() === 'luonnos'
      );
    })
    .map(formatWorkoutRow_);

  return {
    ok: true,
    programs: allPrograms.reverse(),
    club_programs: rawPrograms.slice().reverse(),
    drafts: drafts,
    athletes: allAthletes
  };
}

function handleSyncGmailPrograms_(user) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi hakea ohjelmaposteja.' };
  }
  const result = fetchCoachEmails();
  const stateData = handleGetProgramsAndDrafts_(user);
  stateData.imported = result && result.imported ? result.imported : 0;
  return stateData;
}

function handleDismissProgram_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi päivittää ohjelmia.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const programId = String(payload.program_id || '').trim();
    const newStatus = sanitizeSheetText_(payload.status || 'Ohitettu', 40);
    if (!programId) return { ok: false, error: 'Puuttuva program_id.' };

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.PROGRAMS);
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) return { ok: false, error: 'Runko_Ohjelmat on tyhjä.' };
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idCol = headers.indexOf('program_id');
    const statusCol = headers.indexOf('kasitelty');
    if (idCol === -1 || statusCol === -1) return { ok: false, error: 'Sarakkeet puuttuvat.' };

    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim() === programId) {
        sheet.getRange(r + 1, statusCol + 1).setValue(newStatus);
        break;
      }
    }
    return handleGetProgramsAndDrafts_(user);
  } finally {
    lock.releaseLock();
  }
}

function handleImportDraftWorkouts_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi tuoda luonnoksia.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const items = Array.isArray(payload.workouts) ? payload.workouts : [];
    if (!items.length) {
      return { ok: false, error: 'Ei tuotavia harjoituksia.' };
    }
    if (items.length > 40) {
      return { ok: false, error: 'Voit tuoda kerralla enintään 40 harjoitusta.' };
    }

    const allAthletes = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES);
    const athleteById = {};
    allAthletes.forEach(function (a) {
      athleteById[String(a.athlete_id || '').trim().toLowerCase()] = a;
    });

    const targetStatus = String(payload.tila || 'Luonnos').trim() === CONFIG.PUBLISHED_STATUS
      ? CONFIG.PUBLISHED_STATUS
      : 'Luonnos';
    const sourceProgramId = sanitizeSheetText_(payload.source_program_id || '', 60);

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
    const headers = getHeaders_(sheet);
    const stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmm');
    let createdCount = 0;

    items.forEach(function (item, idx) {
      const targetAthId = String(item.athlete_id || '').trim();
      const athRow = athleteById[targetAthId.toLowerCase()];
      if (!athRow || !isGroupAllowedForCoach_(user, athRow.ryhma)) {
        return;
      }
      const treeniObj = item.treeni && typeof item.treeni === 'object'
        ? item.treeni
        : (typeof item.treeni_json === 'string' ? JSON.parse(item.treeni_json) : null);
      if (!treeniObj || !Array.isArray(treeniObj.exercises) || !treeniObj.exercises.length) {
        return;
      }
      const serialized = JSON.stringify(treeniObj);
      if (serialized.length > CONFIG.SECURITY.MAX_JSON_LEN) {
        return;
      }

      const workoutId = sanitizeSheetText_(
        item.workout_id || ('WKT-' + stamp + '-' + (idx + 1) + '-' + targetAthId.toUpperCase()),
        80
      );
      const programId = sanitizeSheetText_(item.program_id || sourceProgramId || 'AI', 60);
      const aiNotes = sanitizeSheetText_(item.ai_muutokset || '');

      const rowData = {
        workout_id: workoutId,
        program_id: programId,
        athlete_id: String(athRow.athlete_id || '').trim(),
        suunniteltu_pvm: '',
        tila: targetStatus,
        ai_muutokset: aiNotes,
        treeni_json: serialized
      };

      const orderedRow = headers.map(function (h) {
        return rowData.hasOwnProperty(h) ? rowData[h] : '';
      });
      sheet.appendRow(orderedRow);
      createdCount++;
    });

    if (createdCount === 0) {
      return { ok: false, error: 'Yhtään kelvollista harjoitusta ei voitu tuoda. Tarkista athlete_id ja exercises-rakenne.' };
    }

    // Merkitään lähdeohjelma käsitellyksi Runko_Ohjelmat-välilehdellä
    if (sourceProgramId) {
      const prgSheet = getSheetOrThrow_(CONFIG.SHEETS.PROGRAMS);
      const prgData = prgSheet.getDataRange().getValues();
      if (prgData.length >= 2) {
        const prgHeaders = prgData[0].map(function (h) { return String(h || '').trim(); });
        const pIdCol = prgHeaders.indexOf('program_id');
        const pStatusCol = prgHeaders.indexOf('kasitelty');
        if (pIdCol !== -1 && pStatusCol !== -1) {
          for (let r = 1; r < prgData.length; r++) {
            if (String(prgData[r][pIdCol] || '').trim() === sourceProgramId) {
              prgSheet.getRange(r + 1, pStatusCol + 1).setValue('Kyllä');
              break;
            }
          }
        }
      }
    }

    if (Array.isArray(payload.used_block_ids) && payload.used_block_ids.length) {
      markBlocksAsUsed_(payload.used_block_ids, sanitizeSheetText_(payload.used_workout_title || 'Koostettu harjoitus', 80));
    }

    const res = handleGetProgramsAndDrafts_(user);
    res.created = createdCount;
    return res;
  } finally {
    lock.releaseLock();
  }
}

function handleUpdateDraftStatus_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi julkaista luonnoksia.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const newStatus = String(payload.new_status || '').trim();
    if (newStatus !== CONFIG.PUBLISHED_STATUS && newStatus !== 'Hylätty') {
      return { ok: false, error: 'Virheellinen tila.' };
    }

    const publishAll = Boolean(payload.publish_all);
    const targetWorkoutId = String(payload.workout_id || '').trim();

    const allAthletes = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES);
    const allowedAthIds = {};
    allAthletes.forEach(function (a) {
      if (isGroupAllowedForCoach_(user, a.ryhma)) {
        allowedAthIds[String(a.athlete_id || '').trim().toLowerCase()] = true;
      }
    });

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) return { ok: false, error: 'Yksiloidyt_Treenit on tyhjä.' };
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const wCol = headers.indexOf('workout_id');
    const aCol = headers.indexOf('athlete_id');
    const tCol = headers.indexOf('tila');
    if (wCol === -1 || aCol === -1 || tCol === -1) return { ok: false, error: 'Sarakkeet puuttuvat.' };

    let updatedCount = 0;
    for (let r = 1; r < data.length; r++) {
      const rowStatus = String(data[r][tCol] || '').trim().toLowerCase();
      const rowAth = String(data[r][aCol] || '').trim().toLowerCase();
      const rowWkt = String(data[r][wCol] || '').trim();
      if (rowStatus !== 'luonnos' || !allowedAthIds[rowAth]) continue;
      if (publishAll || rowWkt === targetWorkoutId) {
        sheet.getRange(r + 1, tCol + 1).setValue(newStatus);
        updatedCount++;
      }
    }

    const res = handleGetProgramsAndDrafts_(user);
    res.updated = updatedCount;
    return res;
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * 4B. LIIKEOHJELMAT & HARJOITUSTEN KOOSTAJA (KOKEILUNÄKYMÄ)
 * ============================================================================ */

function getOrCreateBlocksSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG.SHEETS.BLOCKS);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEETS.BLOCKS);
    sheet.appendRow([
      'block_id', 'kategoria', 'jarjestys', 'nimi', 'ref_max',
      'kuormitus', 'valmentajan_ohje', 'sarjat_json', 'kaytetty_harjoituksessa'
    ]);
  }
  return sheet;
}

function handleGetMovementBlocks_(user) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Liikeohjelmat edellyttävät valmentaja- tai ylläpitäjäroolia.' };
  }
  const rows = readOptionalSheetAsObjects_(CONFIG.SHEETS.BLOCKS);
  const blocks = rows.map(function (r) {
    let sets = [];
    try {
      const parsed = JSON.parse(String(r.sarjat_json || '[]'));
      if (Array.isArray(parsed)) sets = parsed;
    } catch (e) {
      sets = [];
    }
    const visRaw = String(r.nakyvyys_urheilijoille || '').trim().toLowerCase();
    return {
      block_id: String(r.block_id || '').trim(),
      kategoria: String(r.kategoria || 'Muut').trim(),
      jarjestys: Number(r.jarjestys) || 0,
      nimi: String(r.nimi || '').trim(),
      ref_max: String(r.ref_max || '').trim(),
      kuormitus: String(r.kuormitus || 'Normaali').trim(),
      valmentajan_ohje: String(r.valmentajan_ohje || '').trim(),
      sets: sets,
      kaytetty_harjoituksessa: String(r.kaytetty_harjoituksessa || '').trim(),
      nakyvyys_urheilijoille: visRaw === 'kyllä' || visRaw === 'kylla' || visRaw === 'true' || visRaw === '1',
      luoja: String(r.luoja || '').trim()
    };
  });
  return { ok: true, blocks: blocks };
}

function handleSaveMovementBlock_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi tallentaa liikeohjelmia.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const b = payload.block && typeof payload.block === 'object' ? payload.block : payload;
    const kategoria = sanitizeSheetText_(b.kategoria || 'Tempaus', 60);
    const nimi = sanitizeSheetText_(b.nimi || '', 120);
    if (!nimi) return { ok: false, error: 'Syötä liikkeen nimi.' };

    const sets = Array.isArray(b.sets) ? b.sets : [];
    const setsJson = JSON.stringify(sets);
    if (setsJson.length > CONFIG.SECURITY.MAX_JSON_LEN) {
      return { ok: false, error: 'Sarjojen tieto on liian suuri.' };
    }

    const sheet = getOrCreateBlocksSheet_();
    let data = sheet.getDataRange().getValues();
    let headers = data[0].map(function (h) { return String(h || '').trim(); });
    ['nakyvyys_urheilijoille', 'luoja'].forEach(function (col) {
      if (headers.indexOf(col) === -1) {
        sheet.getRange(1, headers.length + 1).setValue(col);
        headers.push(col);
      }
    });
    data = sheet.getDataRange().getValues();
    const idCol = headers.indexOf('block_id');
    const blockId = String(b.block_id || '').trim() ||
      ('BLK-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss'));

    const visOn = b.nakyvyys_urheilijoille === true ||
      String(b.nakyvyys_urheilijoille || '').trim().toLowerCase() === 'kyllä';

    const rowData = {
      block_id: blockId,
      kategoria: kategoria,
      jarjestys: Number(b.jarjestys) || 1,
      nimi: nimi,
      ref_max: sanitizeSheetText_(b.ref_max || '', 40),
      kuormitus: sanitizeSheetText_(b.kuormitus || 'Normaali', 30),
      valmentajan_ohje: sanitizeSheetText_(b.valmentajan_ohje || '', 300),
      sarjat_json: setsJson,
      kaytetty_harjoituksessa: sanitizeSheetText_(b.kaytetty_harjoituksessa || '', 120),
      nakyvyys_urheilijoille: visOn ? 'Kyllä' : 'Ei',
      luoja: sanitizeSheetText_(b.luoja || user.athlete_id || '', 40)
    };

    let existingRow = -1;
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim() === blockId) {
        existingRow = r + 1;
        break;
      }
    }

    const orderedRow = headers.map(function (h) {
      return rowData.hasOwnProperty(h) ? rowData[h] : '';
    });

    if (existingRow !== -1) {
      sheet.getRange(existingRow, 1, 1, orderedRow.length).setValues([orderedRow]);
    } else {
      sheet.appendRow(orderedRow);
    }

    const res = handleGetMovementBlocks_(user);
    res.block_id = blockId;
    return res;
  } finally {
    lock.releaseLock();
  }
}

function handleDeleteMovementBlock_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi poistaa liikeohjelmia.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const blockId = String(payload.block_id || '').trim();
    if (!blockId) return { ok: false, error: 'Puuttuva block_id.' };

    const sheet = getOrCreateBlocksSheet_();
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) return handleGetMovementBlocks_(user);
    const headers = data[0].map(function (h) { return String(h || '').trim(); });
    const idCol = headers.indexOf('block_id');
    for (let r = 1; r < data.length; r++) {
      if (String(data[r][idCol] || '').trim() === blockId) {
        sheet.deleteRow(r + 1);
        break;
      }
    }
    return handleGetMovementBlocks_(user);
  } finally {
    lock.releaseLock();
  }
}

function markBlocksAsUsed_(blockIds, workoutTitle) {
  if (!Array.isArray(blockIds) || !blockIds.length) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEETS.BLOCKS);
  if (!sheet) return;
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return;
  const headers = data[0].map(function (h) { return String(h || '').trim(); });
  const idCol = headers.indexOf('block_id');
  const usedCol = headers.indexOf('kaytetty_harjoituksessa');
  if (idCol === -1 || usedCol === -1) return;

  const targetSet = {};
  blockIds.forEach(function (id) { targetSet[String(id || '').trim()] = true; });
  const safeTitle = sanitizeSheetText_(workoutTitle || 'Käytetty', 100);

  for (let r = 1; r < data.length; r++) {
    const bid = String(data[r][idCol] || '').trim();
    if (targetSet[bid]) {
      const prev = String(data[r][usedCol] || '').trim();
      const nextVal = prev && prev.indexOf(safeTitle) === -1 ? (prev + ', ' + safeTitle) : safeTitle;
      sheet.getRange(r + 1, usedCol + 1).setValue(sanitizeSheetText_(nextVal, 150));
    }
  }
}

function handleSaveComposedProgram_(user, payload) {
  if (!isCoach_(user)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Vain valmentaja tai ylläpitäjä voi tallentaa runko-ohjelmia.' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const title = sanitizeSheetText_(payload.harjoitus_nimi || 'Koostettu harjoitus', 120);
    const ryhma = sanitizeSheetText_(payload.ryhma || user.ryhma || CONFIG.GMAIL.DEFAULT_GROUP, 60);
    const rawText = sanitizeSheetText_(payload.raakateksti || '', CONFIG.SECURITY.MAX_JSON_LEN);
    if (!rawText) return { ok: false, error: 'Harjoituksessa ei ole liikkeitä.' };

    const stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmm');
    const programId = 'PRG-KOOSTE-' + stamp;

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.PROGRAMS);
    const headers = getHeaders_(sheet);
    const rowData = {
      program_id: programId,
      ryhma: ryhma,
      harjoitus_nimi: title,
      raakateksti: rawText,
      kasitelty: 'Ei'
    };
    const orderedRow = headers.map(function (h) {
      return rowData.hasOwnProperty(h) ? rowData[h] : '';
    });
    sheet.appendRow(orderedRow);

    if (Array.isArray(payload.used_block_ids) && payload.used_block_ids.length) {
      markBlocksAsUsed_(payload.used_block_ids, title);
    }

    const res = handleGetProgramsAndDrafts_(user);
    const blkRes = handleGetMovementBlocks_(user);
    res.program_id = programId;
    res.blocks = blkRes.blocks || [];
    return res;
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * 5. GMAIL-TARKKAILIJA (PELKKÄ LUKUOIKEUS: gmail.readonly + Gmail API v1)
 * ============================================================================
 * Käyttää Gmail Advanced Serviceä (Gmail.Users.Messages) GmailAppin sijaan,
 * jotta Google ei pyydä täysiä Gmail-oikeuksia (lähetys/muokkaus/poisto).
 *
 * Käsitellyt Gmail-viestitunnisteet tallennetaan PropertiesService-muistiin,
 * jolloin Gmailiin ei tarvitse kirjoittaa tunnisteita ja sama viesti ei
 * koskaan tuo duplikaattiriviä Runko_Ohjelmat-välilehdelle.
 */

function fetchCoachEmails() {
  if (typeof Gmail === 'undefined' || !Gmail.Users || !Gmail.Users.Messages) {
    throw new Error(
      'Gmail API -laajennus ei ole päällä. Kopioi apps-script/appsscript.json manifestiin tai lisää Palvelut -> Gmail API.'
    );
  }

  const query = 'label:"' + CONFIG.GMAIL.SOURCE_LABEL + '"';
  const listRes = Gmail.Users.Messages.list('me', { q: query, maxResults: 50 });
  const messageRefs = (listRes && listRes.messages) ? listRes.messages : [];

  if (!messageRefs.length) {
    Logger.log('Ei ohjelmaviestejä haulla: ' + query);
    return { imported: 0 };
  }

  const processedIds = getProcessedGmailIds_();
  const processedSet = {};
  processedIds.forEach(function (id) { processedSet[id] = true; });

  const sheet = getSheetOrThrow_(CONFIG.SHEETS.PROGRAMS);
  const headers = getHeaders_(sheet);
  let importedCount = 0;

  // Käsitellään vanhimmasta uusimpaan
  messageRefs.reverse().forEach(function (ref) {
    if (!ref || !ref.id || processedSet[ref.id]) {
      return;
    }

    const msg = Gmail.Users.Messages.get('me', ref.id, { format: 'full' });
    const subject = getGmailHeader_(msg, 'Subject') || 'Nimetön harjoitus';
    let plainBody = extractGmailPlainBody_(msg).trim();
    const attachmentNames = listGmailAttachmentNames_(msg);
    if (attachmentNames.length > 0) {
      plainBody =
        '[LIITEHUOMIO: Viestissä on ' + attachmentNames.length + ' kuvaa/liitettä (' +
        attachmentNames.join(', ') + ') – tarkista sähköposti!]\n\n' + plainBody;
    }

    const internalMs = Number(msg.internalDate || Date.now());
    const msgDate = new Date(internalMs);

    const detectedGroup = detectGroupFromEmail_(subject, plainBody);
    const cleanName = cleanProgramName_(subject);
    const shortMsgId = String(ref.id).slice(-6).toUpperCase();
    const programId = 'PRG-' + Utilities.formatDate(msgDate, CONFIG.TIMEZONE, 'yyyyMMdd') + '-' + shortMsgId;

    const rowData = {
      program_id: programId,
      ryhma: detectedGroup,
      harjoitus_nimi: cleanName,
      raakateksti: plainBody,
      kasitelty: 'Ei'
    };

    const orderedRow = headers.map(function (h) {
      return rowData.hasOwnProperty(h) ? rowData[h] : '';
    });

    sheet.appendRow(orderedRow);
    processedIds.push(ref.id);
    processedSet[ref.id] = true;
    importedCount++;
  });

  if (importedCount > 0) {
    saveProcessedGmailIds_(processedIds);
  }

  Logger.log('Tuotu ' + importedCount + ' uutta runko-ohjelmaa Runko_Ohjelmat-välilehdelle.');
  return { imported: importedCount };
}

function listGmailAttachmentNames_(message) {
  const names = [];
  function walk(part) {
    if (!part) return;
    const filename = String(part.filename || '').trim();
    const mime = String(part.mimeType || '').toLowerCase();
    if (filename && (mime.indexOf('image/') === 0 || (part.body && part.body.attachmentId))) {
      names.push(filename);
    }
    if (Array.isArray(part.parts)) {
      part.parts.forEach(walk);
    }
  }
  if (message && message.payload) {
    walk(message.payload);
  }
  return names;
}

function getProcessedGmailIds_() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(CONFIG.GMAIL.PROCESSED_IDS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveProcessedGmailIds_(ids) {
  const trimmed = ids.slice(-CONFIG.GMAIL.MAX_STORED_IDS);
  PropertiesService.getScriptProperties().setProperty(
    CONFIG.GMAIL.PROCESSED_IDS_KEY,
    JSON.stringify(trimmed)
  );
}

function getGmailHeader_(message, headerName) {
  const headers = (message && message.payload && message.payload.headers) ? message.payload.headers : [];
  const target = headerName.toLowerCase();
  for (let i = 0; i < headers.length; i++) {
    if (String(headers[i].name || '').toLowerCase() === target) {
      return String(headers[i].value || '').trim();
    }
  }
  return '';
}

function extractGmailPlainBody_(message) {
  if (!message || !message.payload) return '';
  const plain = findMimePartBody_(message.payload, 'text/plain');
  if (plain) return plain;

  const html = findMimePartBody_(message.payload, 'text/html');
  if (html) {
    return html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .trim();
  }
  return String(message.snippet || '');
}

function findMimePartBody_(part, targetMimeType) {
  if (!part) return '';
  if (part.mimeType === targetMimeType && part.body && part.body.data) {
    return decodeGmailBodyData_(part.body.data);
  }
  if (Array.isArray(part.parts)) {
    for (let i = 0; i < part.parts.length; i++) {
      const found = findMimePartBody_(part.parts[i], targetMimeType);
      if (found) return found;
    }
  }
  return '';
}

/**
 * Apps Scriptin Gmail Advanced Service voi palauttaa body.data-kentän
 * joko tavutaulukkona (byte[]) tai base64url-merkkijonona.
 */
function decodeGmailBodyData_(data) {
  if (!data) return '';
  if (Array.isArray(data)) {
    return Utilities.newBlob(data).getDataAsString('UTF-8');
  }
  if (typeof data === 'string') {
    const bytes = Utilities.base64DecodeWebSafe(data);
    return Utilities.newBlob(bytes).getDataAsString('UTF-8');
  }
  return '';
}

/**
 * Tunnistaa ryhmän otsikon hakasulkeista esim. "[Masters] Harjoitus 28"
 * tai "Ryhmä: Juniorit" -riviltä, muuten käyttää oletusryhmää.
 */
function detectGroupFromEmail_(subject, body) {
  const bracketMatch = subject.match(/\[([^\]]+)\]/);
  if (bracketMatch && bracketMatch[1]) {
    return bracketMatch[1].trim();
  }
  const bodyMatch = body.match(/ryhm[aä]\s*:\s*([^\n\r]+)/i);
  if (bodyMatch && bodyMatch[1]) {
    return bodyMatch[1].trim();
  }
  return CONFIG.GMAIL.DEFAULT_GROUP;
}

function cleanProgramName_(subject) {
  return subject
    .replace(/^(re|fwd|vs|vl)\s*:\s*/i, '')
    .replace(/\[[^\]]+\]\s*/g, '')
    .trim() || 'Harjoitusohjelma';
}

/**
 * Lisää kätevän valikon Google Sheetsin yläpalkkiin (ei vaadi ylimääräisiä OAuth-oikeuksia).
 * Huom: Aseta 15 min automaattinen ajastus Apps Scriptin Triggerit-näkymästä (kellokuvake).
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('TAK Valmennus')
    .addItem('Hae sähköpostiohjelmat nyt (Gmail)', 'runFetchCoachEmailsFromMenu_')
    .addToUi();
}

function runFetchCoachEmailsFromMenu_() {
  const res = fetchCoachEmails();
  SpreadsheetApp.getActiveSpreadsheet().toast(
    'Tuotu uusia ohjelmia: ' + res.imported,
    'TAK Valmennus – Gmail-haku',
    5
  );
}

/* ============================================================================
 * 6. APUFUNKTIOT
 * ============================================================================ */

function getSheetOrThrow_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(name);
  if (!sheet) {
    throw new Error('Välilehteä "' + name + '" ei löytynyt taulukosta.');
  }
  return sheet;
}

function getHeaders_(sheet) {
  const lastCol = sheet.getLastColumn();
  if (lastCol === 0) return [];
  return sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
}

function readSheetAsObjects_(sheetName) {
  const sheet = getSheetOrThrow_(sheetName);
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  const headers = values[0].map(function (h) { return String(h || '').trim(); });
  const objects = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const hasAnyValue = row.some(function (cell) {
      return cell !== '' && cell !== null && cell !== undefined;
    });
    if (!hasAnyValue) continue;

    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      if (!headers[c]) continue;
      obj[headers[c]] = normalizeCellValue_(row[c]);
    }
    objects.push(obj);
  }
  return objects;
}

function normalizeCellValue_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  return val;
}

function formatWorkoutRow_(row) {
  let parsed = null;
  const rawJson = String(row.treeni_json || '').trim();
  if (rawJson) {
    try {
      parsed = JSON.parse(rawJson);
    } catch (e) {
      parsed = { title: row.workout_id || 'Harjoitus', parse_error: true, exercises: [] };
    }
  }

  return {
    workout_id: String(row.workout_id || '').trim(),
    program_id: String(row.program_id || '').trim(),
    athlete_id: String(row.athlete_id || '').trim(),
    suunniteltu_pvm: String(row.suunniteltu_pvm || '').trim(),
    tila: String(row.tila || '').trim(),
    ai_muutokset: String(row.ai_muutokset || '').trim(),
    treeni_json: rawJson,
    treeni: parsed
  };
}

function formatLogRow_(row) {
  let parsed = null;
  const rawJson = String(row.toteutunut_json || '').trim();
  if (rawJson) {
    try {
      parsed = JSON.parse(rawJson);
    } catch (e) {
      parsed = null;
    }
  }

  return {
    log_id: String(row.log_id || '').trim(),
    workout_id: String(row.workout_id || '').trim(),
    athlete_id: String(row.athlete_id || '').trim(),
    suunniteltu_pvm: String(row.suunniteltu_pvm || '').trim(),
    suoritettu_pvm: String(row.suoritettu_pvm || '').trim(),
    vireystila_1_5: toNumberOrEmpty_(row.vireystila_1_5),
    rpe_1_10: toNumberOrEmpty_(row.rpe_1_10),
    pummit_kpl: toNumberOrEmpty_(row.pummit_kpl),
    onnistumiset_huomiot: String(row.onnistumiset_huomiot || '').trim(),
    haasteet_kivut: String(row.haasteet_kivut || '').trim(),
    toteutunut_json: rawJson,
    toteutunut: parsed
  };
}

function toNumberOrEmpty_(val) {
  if (val === '' || val === null || val === undefined) return '';
  const n = Number(val);
  return isNaN(n) ? '' : n;
}

function parseRequestBody_(e) {
  if (!e || !e.postData || !e.postData.contents) {
    return (e && e.parameter) ? e.parameter : {};
  }
  const raw = String(e.postData.contents || '').trim();
  if (!raw) return {};
  if (raw.length > CONFIG.SECURITY.MAX_REQUEST_BODY_LEN) {
    throw new Error('Pyyntö on liian suuri.');
  }
  return JSON.parse(raw);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function formatError_(err) {
  if (!err) return 'Tuntematon palvelinvirhe.';
  return err.message ? String(err.message) : String(err);
}
