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
    PR_HISTORY: 'Ennatyshistoria'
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

    case 'skipWorkout':
      return jsonResponse_(handleSkipWorkout_(user, payload));

    case 'createCustomWorkout':
      return jsonResponse_(handleCreateCustomWorkout_(user, payload));

    case 'updateMaxes':
      return jsonResponse_(handleUpdateMaxes_(user, payload));

    case 'updateProfile':
      return jsonResponse_(handleUpdateProfile_(user, payload));

    case 'addPrRecord':
      return jsonResponse_(handleAddPrRecord_(user, payload));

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
    palautumisprofiili: String(row.palautumisprofiili || '').trim()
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
    const ensureCols = ['syntymavuosi', 'sukupuoli', 'paino_kg'];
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
    const textFields = ['vahvuudet', 'heikkoudet', 'vammat_rajoitteet', 'palautumisprofiili'];
    textFields.forEach(function (field) {
      if (!Object.prototype.hasOwnProperty.call(p, field)) return;
      const colIdx = headers.indexOf(field);
      if (colIdx !== -1) {
        sheet.getRange(targetRowNum, colIdx + 1).setValue(String(p[field] || '').trim());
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

  return {
    ok: true,
    user: sanitizeAthlete_(user),
    workouts: myWorkouts,
    logs: myLogs,
    pr_history: myPrHistory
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
    const title = String(payload.title || workoutId || 'Harjoitus').trim();
    const reason = String(payload.syy || payload.skip_reason || 'Harjoitus ohitettu').trim();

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
      onnistumiset_huomiot: 'Harjoitus ohitettu: ' + reason,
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
      treeniObj = JSON.parse(payload.treeni_json);
    } else if (payload.treeni && typeof payload.treeni === 'object') {
      treeniObj = payload.treeni;
    }

    if (!treeniObj || !Array.isArray(treeniObj.exercises) || !treeniObj.exercises.length) {
      return { ok: false, error: 'Lisää harjoitukseen vähintään yksi liike.' };
    }

    const stamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmm');
    const workoutId = 'OMA-' + stamp + '-' + targetId.toUpperCase();
    const aiNotes = String(payload.ai_muutokset || '').trim();

    const sheet = getSheetOrThrow_(CONFIG.SHEETS.WORKOUTS);
    const headers = getHeaders_(sheet);

    const rowData = {
      workout_id: workoutId,
      program_id: 'OMA',
      athlete_id: targetId,
      suunniteltu_pvm: '',
      tila: CONFIG.PUBLISHED_STATUS,
      ai_muutokset: aiNotes,
      treeni_json: JSON.stringify(treeniObj)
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
    const recordNote = String(payload.huomio || 'Päivitetty profiilista').trim();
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
    changedMaxes.forEach(function (item, idx) {
      appendPrHistoryRow_({
        athlete_id: String(user.athlete_id || '').trim(),
        liike: item.liike,
        toistot: '1RM',
        tulos_kg: item.tulos_kg,
        pvm: recordDate,
        huomio: recordNote
      }, idx + 1);
    });

    // Luetaan päivitetty profiili ja ennätyshistoria takaisin
    const refreshedRow = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES).filter(function (a) {
      return String(a.athlete_id || '').trim().toLowerCase() === myId;
    })[0];

    return {
      ok: true,
      user: sanitizeAthlete_(refreshedRow),
      pr_history: getAthletePrHistory_(String(user.athlete_id || '').trim())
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
    const liike = String(payload.liike || '').trim();
    const toistot = String(payload.toistot || '1RM').trim().toUpperCase();
    const tulosKg = Number(String(payload.tulos_kg || '').replace(',', '.'));
    const pvm = String(
      payload.pvm || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd')
    ).trim();
    const huomio = String(payload.huomio || '').trim();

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
    if (toistot === '1RM' && CONFIG.MAX_FIELDS.indexOf(liike) !== -1) {
      const sheet = getSheetOrThrow_(CONFIG.SHEETS.ATHLETES);
      const data = sheet.getDataRange().getValues();
      const headers = data[0].map(function (h) { return String(h || '').trim(); });
      const idColIdx = headers.indexOf('athlete_id');
      const liftColIdx = headers.indexOf(liike);

      if (idColIdx !== -1 && liftColIdx !== -1) {
        for (let r = 1; r < data.length; r++) {
          if (String(data[r][idColIdx] || '').trim().toLowerCase() === myId.toLowerCase()) {
            const currentVal = Number(data[r][liftColIdx]) || 0;
            if (payload.sync_max !== false && tulosKg >= currentVal) {
              sheet.getRange(r + 1, liftColIdx + 1).setValue(tulosKg);
            }
            break;
          }
        }
        const refreshedRow = readSheetAsObjects_(CONFIG.SHEETS.ATHLETES).filter(function (a) {
          return String(a.athlete_id || '').trim().toLowerCase() === myId.toLowerCase();
        })[0];
        if (refreshedRow) {
          updatedUser = sanitizeAthlete_(refreshedRow);
        }
      }
    }

    return {
      ok: true,
      record: record,
      user: updatedUser,
      pr_history: getAthletePrHistory_(myId)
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

  const groupPrHistory = allPrs
    .filter(function (r) {
      return Boolean(allowedIds[String(r.athlete_id || '').trim()]);
    })
    .map(formatPrRow_)
    .sort(function (a, b) {
      return String(b.pvm || '').localeCompare(String(a.pvm || ''));
    });

  return {
    ok: true,
    coach: sanitizeAthlete_(user),
    group: String(user.ryhma || '').trim(),
    athletes: groupAthletes,
    workouts: groupWorkouts,
    logs: groupLogs,
    pr_history: groupPrHistory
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
