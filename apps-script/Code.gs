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
    LOGS: 'Treenilokit'
  },
  GMAIL: {
    SOURCE_LABEL: 'TAK/Ohjelmat',
    DEFAULT_GROUP: 'Masters',
    PROCESSED_IDS_KEY: 'PROCESSED_GMAIL_MESSAGE_IDS',
    MAX_STORED_IDS: 500
  },
  PUBLISHED_STATUS: 'Julkaistu',
  TIMEZONE: 'Europe/Helsinki',
  MAX_FIELDS: [
    'tempaus_1rm',
    'kyykkytempaus_1rm',
    'tyonto_1rm',
    'etukyykky_1rm',
    'takakyykky_1rm',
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
        version: '1.1.0-poc',
        timestamp: new Date().toISOString()
      });
    }

    return routeRequest_(action, params);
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
        version: '1.1.0-poc',
        timestamp: new Date().toISOString()
      });
    }

    return routeRequest_(action, payload);
  } catch (err) {
    return jsonResponse_({ ok: false, error: formatError_(err) });
  }
}

function routeRequest_(action, payload) {
  const athleteId = String(payload.athlete_id || '').trim();
  const pinCode = String(payload.pin_koodi || '').trim();

  if (!athleteId || !pinCode) {
    return jsonResponse_({
      ok: false,
      code: 'AUTH_REQUIRED',
      error: 'Syötä urheilijatunnus (athlete_id) ja PIN-koodi.'
    });
  }

  const user = authenticateUser_(athleteId, pinCode);
  if (!user) {
    return jsonResponse_({
      ok: false,
      code: 'AUTH_FAILED',
      error: 'Virheellinen tunnus tai PIN-koodi.'
    });
  }

  switch (action) {
    case 'login':
    case 'getAthleteDashboard':
      return jsonResponse_(handleGetAthleteDashboard_(user));

    case 'saveWorkoutLog':
      return jsonResponse_(handleSaveWorkoutLog_(user, payload));

    case 'updateMaxes':
      return jsonResponse_(handleUpdateMaxes_(user, payload));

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
 * 2. AUTENTIKOINTI JA KÄYTTÖOIKEUDET
 * ============================================================================ */

function authenticateUser_(athleteId, pinCode) {
  const rows = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES);
  const targetId = athleteId.toLowerCase();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowId = String(row.athlete_id || '').trim().toLowerCase();
    const rowPin = String(row.pin_koodi || '').trim();

    if (rowId === targetId && rowPin === pinCode) {
      return row;
    }
  }
  return null;
}

/**
 * Skaalautuva ryhmäoikeuksien tarkistus valmentajille:
 * - Yksittäinen ryhmä: "Masters"
 * - Useita ryhmiä myöhemmin: "Masters, Juniorit"
 * - Koko seura (päävalmentaja/admin): "*" tai "Kaikki"
 */
function getCoachAllowedGroups_(user) {
  const raw = String(user.ryhma || '').trim();
  if (!raw) return [];
  if (raw === '*' || raw.toLowerCase() === 'kaikki') {
    return ['*'];
  }
  return raw
    .split(',')
    .map(function (g) { return g.trim().toLowerCase(); })
    .filter(Boolean);
}

function isGroupAllowedForCoach_(coachUser, groupName) {
  const allowed = getCoachAllowedGroups_(coachUser);
  if (allowed.indexOf('*') !== -1) return true;
  return allowed.indexOf(String(groupName || '').trim().toLowerCase()) !== -1;
}

function isCoach_(user) {
  return String(user.rooli || '').trim().toLowerCase() === 'coach';
}

function sanitizeAthlete_(row) {
  return {
    athlete_id: String(row.athlete_id || '').trim(),
    nimi: String(row.nimi || '').trim(),
    ryhma: String(row.ryhma || '').trim(),
    rooli: String(row.rooli || 'athlete').trim().toLowerCase(),
    ikaluokka: String(row.ikaluokka || '').trim(),
    tempaus_1rm: toNumberOrEmpty_(row.tempaus_1rm),
    kyykkytempaus_1rm: toNumberOrEmpty_(row.kyykkytempaus_1rm),
    tyonto_1rm: toNumberOrEmpty_(row.tyonto_1rm),
    etukyykky_1rm: toNumberOrEmpty_(row.etukyykky_1rm),
    takakyykky_1rm: toNumberOrEmpty_(row.takakyykky_1rm),
    penkki_1rm: toNumberOrEmpty_(row.penkki_1rm),
    vahvuudet: String(row.vahvuudet || '').trim(),
    heikkoudet: String(row.heikkoudet || '').trim(),
    vammat_rajoitteet: String(row.vammat_rajoitteet || '').trim(),
    palautumisprofiili: String(row.palautumisprofiili || '').trim()
  };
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

  return {
    ok: true,
    user: sanitizeAthlete_(user),
    workouts: myWorkouts,
    logs: myLogs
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

    const successes = String(payload.onnistumiset_huomiot || '').trim();
    const challenges = String(payload.haasteet_kivut || '').trim();

    let actualJsonStr = '';
    if (typeof payload.toteutunut_json === 'string') {
      actualJsonStr = payload.toteutunut_json;
    } else if (payload.toteutunut_json && typeof payload.toteutunut_json === 'object') {
      actualJsonStr = JSON.stringify(payload.toteutunut_json);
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

    return {
      ok: true,
      log_id: logId,
      log: formatLogRow_(rowData)
    };
  } finally {
    lock.releaseLock();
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

    CONFIG.MAX_FIELDS.forEach(function (field) {
      if (!Object.prototype.hasOwnProperty.call(updates, field)) return;
      const colIdx = headers.indexOf(field);
      if (colIdx === -1) return;

      const rawVal = updates[field];
      if (rawVal === '' || rawVal === null || rawVal === undefined) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue('');
      } else {
        const num = Number(String(rawVal).replace(',', '.'));
        if (isNaN(num) || num < 0 || num > 500) {
          throw new Error('Virheellinen maksimiarvo kentässä ' + field);
        }
        sheet.getRange(targetRowNum, colIdx + 1).setValue(num);
      }
    });

    // Luetaan päivitetty profiili takaisin
    const refreshedRow = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES).filter(function (a) {
      return String(a.athlete_id || '').trim().toLowerCase() === myId;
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

  // Valmentaja näkee oman ryhmänsä (tai ryhmiensä) urheilijat
  const groupAthletes = allAthletes
    .filter(function (a) {
      return (
        String(a.rooli || '').trim().toLowerCase() === 'athlete' &&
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

  return {
    ok: true,
    coach: sanitizeAthlete_(user),
    group: String(user.ryhma || '').trim(),
    athletes: groupAthletes,
    workouts: groupWorkouts,
    logs: groupLogs
  };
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
    const plainBody = extractGmailPlainBody_(msg).trim();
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
