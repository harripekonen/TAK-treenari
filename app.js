/**
 * TAK-treenari – Turun Atleettiklubi (Est. 1953)
 * Staattinen GitHub Pages -sovellus (Vanilla JS)
 * Kommunikoi Google Apps Script Web Appin (Code.gs) kanssa tai toimii demotilassa.
 */
(function () {
  'use strict';

  const CONFIG = window.TAK_CONFIG || {
    API_URL: '',
    CLUB_NAME: 'Turun Atleettiklubi',
    CLUB_SHORT: 'TAK',
    CLUB_FOUNDED: '1953',
    CLUB_GYM: 'Telekatu 10, Turku',
    ALLOW_DEMO_MODE: true,
    ALERT_THRESHOLDS: { HIGH_MISSES: 2, HIGH_RPE: 9, LOW_READINESS: 2 }
  };

  const STORAGE_KEYS = {
    CREDS: 'tak_treenari_creds_v1',
    CUSTOM_API: 'tak_treenari_custom_api_v1',
    BAR_WEIGHT: 'tak_treenari_bar_weight_v1',
    SET_PROGRESS: 'tak_treenari_set_progress_v1',
    DEMO_DB: 'tak_treenari_demo_db_v1',
    SHOW_NOTES: 'tak_treenari_show_notes_v1',
    SQUAT_DONE_UPTO: 'tak_treenari_squat_done_upto_v1'
  };

  const MAX_LABELS = {
    tempaus_1rm: 'Tempaus',
    raaka_tempaus_1rm: 'Raaka tempaus',
    tyonto_1rm: 'Työntö',
    raaka_tyonto_1rm: 'Raaka työntö',
    rive_1rm: 'Rive (rinnalleveto)',
    raaka_rive_1rm: 'Raaka rive (rinnalleveto)',
    takakyykky_1rm: 'Takakyykky',
    etukyykky_1rm: 'Etukyykky',
    mave_1rm: 'Maastaveto (mave)',
    vauhtipunnerrus_1rm: 'Vauhtipunnerrus',
    pystypunnerrus_1rm: 'Pystypunnerrus',
    penkki_1rm: 'Penkkipunnerrus'
  };

  const EXTRA_LIFT_LABELS = {
    kyykkytempaus_1rm: 'Kyykkytempaus'
  };

  const READINESS_LABELS = {
    1: 'Väsynyt',
    2: 'Heikko',
    3: 'OK',
    4: 'Hyvä',
    5: 'Huippu'
  };

  const state = {
    creds: null, // { athlete_id, pin_koodi, remember }
    user: null,
    workouts: [],
    logs: [],
    prHistory: [],
    groupPrograms: [],
    prFilter: 'all',
    coachData: null, // { group, athletes, workouts, logs, pr_history, programs }
    programsData: null, // { programs, drafts, athletes }
    programsSubTab: 'inbox', // 'inbox' | 'composer'
    movementBlocks: null, // array from Liikeohjelmat
    composerCategory: 'Tempaus',
    composerItems: [],
    composerTitle: 'Harjoitus 29',
    composerGroup: 'Masters',
    composerPreviewAthleteId: '',
    composerAddBlockOpen: false,
    composerEditingBlockId: null,
    programImportText: '',
    programImportPreview: null,
    programImportSourceId: '',
    activeTab: 'workouts',
    selectedWorkoutId: null,
    barWeight: Number(localStorage.getItem(STORAGE_KEYS.BAR_WEIGHT) || 20),
    setProgress: loadJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, {}),
    exerciseCollapsed: {},
    editingSetKey: null,
    openSetMenuKey: null,
    logModalOpen: false,
    showExerciseNotes: localStorage.getItem(STORAGE_KEYS.SHOW_NOTES) !== '0',
    squatPickerExIdx: null,
    squatShowCompleted: false,
    logDraft: {
      suoritettu_pvm: todayIso(),
      vireystila_1_5: 4,
      rpe_1_10: 7,
      pummit_kpl: 0,
      onnistumiset_huomiot: '',
      haasteet_kivut: ''
    },
    calendarCursor: new Date(),
    coachSearch: '',
    coachGroupFilter: 'all',
    coachGroupsOpen: false,
    editingGroupId: null,
    coachAddOpen: false,
    groupSettings: null,
    publicLibrary: { blocks: [], programs: [] },
    lastCreatedInvite: null,
    coachPrFilterByAthlete: {},
    coachOpenPrDrawers: {},
    highlightedAthleteId: null,
    omaBuilderOpen: false,
    omaDraft: null,
    onboardingStep: 1,
    onboardingDraft: null,
    isLoading: false
  };

  /* ==========================================================================
   * 1. DEMOTILAN DATA (vastaa TAK_Valmennus_PoC Sheetsiä)
   * ========================================================================== */

  function createInitialDemoDb() {
    return {
      athletes: [
        {
          athlete_id: 'coach_mikko',
          nimi: 'Mikko Valmentaja',
          ryhma: 'Masters',
          rooli: 'coach',
          pin_koodi: '1953',
          ikaluokka: 'M40',
          tempaus_1rm: 95,
          kyykkytempaus_1rm: 95,
          tyonto_1rm: 120,
          etukyykky_1rm: 135,
          takakyykky_1rm: 160,
          penkki_1rm: 105,
          vahvuudet: 'Tekniikan tuntemus, vakaa vastaanotto',
          heikkoudet: 'Oma treeniaika rajallinen',
          vammat_rajoitteet: 'Ei rajoitteita',
          palautumisprofiili: 'Normaali, 3 treeniä/vko'
        },
        {
          athlete_id: 'ath_kaisa',
          nimi: 'Kaisa Korhonen',
          ryhma: 'Masters',
          rooli: 'athlete',
          pin_koodi: '1234',
          ikaluokka: 'N40',
          tempaus_1rm: 74,
          kyykkytempaus_1rm: 72,
          tyonto_1rm: 92,
          etukyykky_1rm: 105,
          takakyykky_1rm: 122,
          penkki_1rm: 65,
          vahvuudet: 'Vahva jalkavoima, hyvä liikkuvuus ala-asennossa',
          heikkoudet: 'Tanko karkaa ajoittain edestä polven ohituksessa',
          vammat_rajoitteet: 'Oikea ranne herkkä suurille etukyykkyvolyymeille',
          palautumisprofiili: 'Hyvä uni, kuormittava päivätyö (3–4 treeniä/vko)'
        },
        {
          athlete_id: 'ath_tero',
          nimi: 'Tero Turunen',
          ryhma: 'Masters',
          rooli: 'athlete',
          pin_koodi: '5678',
          ikaluokka: 'M45',
          tempaus_1rm: 86,
          kyykkytempaus_1rm: 82,
          tyonto_1rm: 108,
          etukyykky_1rm: 125,
          takakyykky_1rm: 148,
          penkki_1rm: 95,
          vahvuudet: 'Räjähtävä lähtö maasta, vahva työntöveto',
          heikkoudet: 'Rintarangan liikkuvuus vastaanotossa',
          vammat_rajoitteet: 'Vasen polvi oireilee kylmänä, vaatii huolellisen lämmittelyn',
          palautumisprofiili: 'Tarvitsee kevyen viikon 4 vkon välein, 3 treeniä/vko'
        }
      ],
      workouts: [
        {
          workout_id: 'WKT-027-KAISA',
          program_id: 'PRG-027',
          athlete_id: 'ath_kaisa',
          suunniteltu_pvm: '2026-12-28',
          tila: 'Julkaistu',
          ai_muutokset: 'Kyykkytempauksen prosentit laskettu 72 kg:n mukaan. Tekniikkavihje polven ohitukseen lisätty. Etukyykky pidetty 3 työsarjassa oikean ranteen kuormituksen hallitsemiseksi.',
          treeni: {
            title: 'Harjoitus 27',
            exercises: [
              {
                order: 1,
                name: 'Tempaus kyykkyyn riipusta PA',
                ref_max: 'kyykkytempaus_1rm',
                coach_note: 'Prosentit kyykkytempauksesta.',
                ai_note: 'Pidä tanko lähellä polven ohituksessa.',
                sets: [
                  { reps: '3', pct: '72%', weight_kg: '52' },
                  { reps: '2', pct: '78%', weight_kg: '56' }
                ]
              },
              {
                order: 2,
                name: 'Rinnalleveto + ylöstyöntö',
                ref_max: 'tyonto_1rm',
                coach_note: 'Terävä kakkosveto ja vakaa saksiasento.',
                ai_note: 'Pieni volyyminkevennys edellisen kovan viikon jälkeen.',
                sets: [
                  { reps: '2+1', pct: '75%', weight_kg: '69' },
                  { reps: '2+1', pct: '80%', weight_kg: '74' },
                  { reps: '1+1', pct: '84%', weight_kg: '77' }
                ]
              },
              {
                order: 3,
                name: 'Etukyykky',
                ref_max: 'etukyykky_1rm',
                coach_note: 'Rauhallinen lasku, napakka nousu.',
                ai_note: 'Rajoitettu 3 työsarjaan oikean ranteen suojaamiseksi.',
                sets: [
                  { reps: '4', pct: '74%', weight_kg: '78' },
                  { reps: '4', pct: '78%', weight_kg: '82' },
                  { reps: '3', pct: '82%', weight_kg: '86' }
                ]
              }
            ]
          }
        },
        {
          workout_id: 'WKT-027-TERO',
          program_id: 'PRG-027',
          athlete_id: 'ath_tero',
          suunniteltu_pvm: '2026-12-28',
          tila: 'Julkaistu',
          ai_muutokset: 'Lämmittelysarjoihin korostettu polven herättely. Kyykkytempauksen kilot laskettu 82 kg:n maksimista. Ylöstyönnön huippusarja pidetty maltillisena (82%) edellisen treenin pummien jälkeen.',
          treeni: {
            title: 'Harjoitus 27',
            exercises: [
              {
                order: 1,
                name: 'Tempaus kyykkyyn riipusta PA',
                ref_max: 'kyykkytempaus_1rm',
                coach_note: 'Prosentit kyykkytempauksesta.',
                ai_note: 'Tee 2 ylimääräistä kevyttä lämmittelysarjaa vasemman polven lämmittämiseksi.',
                sets: [
                  { reps: '3', pct: '72%', weight_kg: '59' },
                  { reps: '2', pct: '78%', weight_kg: '64' }
                ]
              },
              {
                order: 2,
                name: 'Rinnalleveto + ylöstyöntö',
                ref_max: 'tyonto_1rm',
                coach_note: 'Terävä kakkosveto ja vakaa saksiasento.',
                ai_note: 'Kärkisarja laskettu 84% -> 82% rintarangan hallinnan varmistamiseksi.',
                sets: [
                  { reps: '2+1', pct: '75%', weight_kg: '81' },
                  { reps: '2+1', pct: '80%', weight_kg: '86' },
                  { reps: '1+1', pct: '82%', weight_kg: '89' }
                ]
              },
              {
                order: 3,
                name: 'Etukyykky',
                ref_max: 'etukyykky_1rm',
                coach_note: 'Rauhallinen lasku, napakka nousu.',
                ai_note: 'Keskity kyynärpäiden korkeuteen rintarangan avaamiseksi.',
                sets: [
                  { reps: '4', pct: '74%', weight_kg: '93' },
                  { reps: '4', pct: '78%', weight_kg: '98' },
                  { reps: '3', pct: '82%', weight_kg: '103' }
                ]
              }
            ]
          }
        }
      ],
      logs: [
        {
          log_id: 'LOG-20261221-KAISA',
          workout_id: 'WKT-026-KAISA',
          athlete_id: 'ath_kaisa',
          suunniteltu_pvm: '2026-12-21',
          suoritettu_pvm: '2026-12-21',
          vireystila_1_5: 4,
          rpe_1_10: 7,
          pummit_kpl: 0,
          onnistumiset_huomiot: 'Tempaus tuntui terävältä ja kaikki sarjat tulivat puhtaasti ylös.',
          haasteet_kivut: '',
          toteutunut: {
            title: 'Harjoitus 26',
            completed_sets: 8,
            total_sets: 8,
            exercises: [
              { order: 1, name: 'Tempaus maasta', sets: [{ reps: '2', weight_kg: '54', done: true }, { reps: '2', weight_kg: '58', done: true }] },
              { order: 2, name: 'Takakyykky', sets: [{ reps: '5', weight_kg: '95', done: true }, { reps: '5', weight_kg: '100', done: true }] }
            ]
          }
        },
        {
          log_id: 'LOG-20261223-TERO',
          workout_id: 'WKT-026-TERO',
          athlete_id: 'ath_tero',
          suunniteltu_pvm: '2026-12-23',
          suoritettu_pvm: '2026-12-23',
          vireystila_1_5: 3,
          rpe_1_10: 9,
          pummit_kpl: 3,
          onnistumiset_huomiot: 'Rinnallevedot tulivat vahvasti ylös.',
          haasteet_kivut: 'Vasen polvi kiristi alussa ja ylöstyönnössä 3 pummia eteenpäin väsyneenä.',
          toteutunut: {
            title: 'Harjoitus 26',
            completed_sets: 6,
            total_sets: 8,
            exercises: [
              { order: 1, name: 'Rinnalleveto + ylöstyöntö', sets: [{ reps: '2+1', weight_kg: '84', done: true }, { reps: '1+1', weight_kg: '92', done: false }] },
              { order: 2, name: 'Takakyykky', sets: [{ reps: '4', weight_kg: '118', done: true }] }
            ]
          }
        }
      ]
    };
  }

  function getDemoDb() {
    const existing = loadJsonStorage(localStorage, STORAGE_KEYS.DEMO_DB, null);
    if (existing && Array.isArray(existing.athletes)) {
      return existing;
    }
    const fresh = createInitialDemoDb();
    saveJsonStorage(localStorage, STORAGE_KEYS.DEMO_DB, fresh);
    return fresh;
  }

  function saveDemoDb(db) {
    saveJsonStorage(localStorage, STORAGE_KEYS.DEMO_DB, db);
  }

  /* ==========================================================================
   * 2. API-YHTEYS (GOOGLE APPS SCRIPT + DEMOTILA)
   * ========================================================================== */

  function getEffectiveApiUrl() {
    const custom = (localStorage.getItem(STORAGE_KEYS.CUSTOM_API) || '').trim();
    if (custom) return custom;
    return String(CONFIG.API_URL || '').trim();
  }

  function isDemoMode() {
    return !getEffectiveApiUrl();
  }

  async function apiCall(action, payload) {
    const apiUrl = getEffectiveApiUrl();
    const baseAuth = { action: action };
    if (action !== 'login' && state.creds && state.creds.session_token) {
      baseAuth.session_token = state.creds.session_token;
    } else if (state.creds && state.creds.athlete_id && state.creds.pin_koodi) {
      baseAuth.athlete_id = state.creds.athlete_id;
      baseAuth.pin_koodi = state.creds.pin_koodi;
    } else if (payload) {
      if (payload.session_token) baseAuth.session_token = payload.session_token;
      if (payload.athlete_id) baseAuth.athlete_id = payload.athlete_id;
      if (payload.pin_koodi) baseAuth.pin_koodi = payload.pin_koodi;
    }

    const requestBody = Object.assign(baseAuth, payload || {});

    if (!apiUrl) {
      if (!CONFIG.ALLOW_DEMO_MODE) {
        throw new Error('Apps Script Web App URL puuttuu config.js-tiedostosta.');
      }
      return handleDemoApi(requestBody);
    }

    // Käytetään text/plain-tyyppiä, jotta selain ei tee CORS OPTIONS preflight -pyyntöä Apps Scriptiin.
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
      throw new Error('Palvelinvirhe (' + response.status + '). Tarkista Apps Script Web App -julkaisu.');
    }

    const data = await response.json();
    if (!data || data.ok === false) {
      if (data && data.code === 'SESSION_EXPIRED' && action !== 'logout') {
        clearSavedCreds();
        state.creds = null;
        state.user = null;
        showLoginView();
      }
      const err = new Error((data && data.error) || 'Tuntematon virhe rajapinnassa.');
      err.code = data && data.code ? data.code : '';
      throw err;
    }
    return data;
  }

  async function handleDemoApi(req) {
    if (req.action === 'logout') {
      return { ok: true };
    }

    const db = getDemoDb();
    let user = null;

    if (req.session_token && String(req.session_token).indexOf('demo-token-') === 0) {
      const tokenId = String(req.session_token).slice('demo-token-'.length).toLowerCase();
      user = db.athletes.find((a) => a.athlete_id.toLowerCase() === tokenId) || null;
      if (!user) {
        const err = new Error('Istunto on vanhentunut. Kirjaudu uudelleen sisään.');
        err.code = 'SESSION_EXPIRED';
        throw err;
      }
    } else {
      const idLower = String(req.athlete_id || '').trim().toLowerCase();
      const pin = String(req.pin_koodi || '').trim();
      user = db.athletes.find(
        (a) => a.athlete_id.toLowerCase() === idLower && String(a.pin_koodi) === pin
      );
      if (!user) {
        throw new Error('Virheellinen tunnus tai PIN-koodi.');
      }
    }

    const stripPin = (a) => {
      const copy = Object.assign({}, a);
      delete copy.pin_koodi;
      return copy;
    };

    if (!Array.isArray(db.pr_history)) {
      db.pr_history = [];
    }

    if (req.action === 'login' || req.action === 'getAthleteDashboard') {
      const workouts = db.workouts
        .filter((w) => w.athlete_id === user.athlete_id && w.tila === 'Julkaistu')
        .sort((a, b) => String(a.suunniteltu_pvm).localeCompare(String(b.suunniteltu_pvm)));
      const logs = db.logs
        .filter((l) => l.athlete_id === user.athlete_id)
        .sort((a, b) => String(b.suoritettu_pvm).localeCompare(String(a.suoritettu_pvm)));
      const prHistory = db.pr_history
        .filter((r) => r.athlete_id === user.athlete_id)
        .sort((a, b) => String(b.pvm).localeCompare(String(a.pvm)));
      const res = { ok: true, user: stripPin(user), workouts: workouts, logs: logs, pr_history: prHistory };
      if (req.action === 'login') {
        res.session_token = 'demo-token-' + user.athlete_id;
        res.session_expires_in = 21600;
      }
      return res;
    }

    if (req.action === 'saveWorkoutLog') {
      const newLog = {
        log_id: 'LOG-' + Date.now() + '-' + user.athlete_id.toUpperCase(),
        workout_id: req.workout_id || '',
        athlete_id: user.athlete_id,
        suunniteltu_pvm: req.suunniteltu_pvm || '',
        suoritettu_pvm: req.suoritettu_pvm || todayIso(),
        vireystila_1_5: Number(req.vireystila_1_5),
        rpe_1_10: Number(req.rpe_1_10),
        pummit_kpl: Number(req.pummit_kpl || 0),
        onnistumiset_huomiot: String(req.onnistumiset_huomiot || '').trim(),
        haasteet_kivut: String(req.haasteet_kivut || '').trim(),
        toteutunut: typeof req.toteutunut_json === 'string'
          ? JSON.parse(req.toteutunut_json)
          : (req.toteutunut_json || null)
      };
      db.logs.unshift(newLog);
      const doneWk = db.workouts.find((w) => w.workout_id === req.workout_id && w.athlete_id === user.athlete_id);
      if (doneWk) doneWk.tila = 'Suoritettu';
      saveDemoDb(db);
      return { ok: true, log_id: newLog.log_id, log: newLog };
    }

    if (req.action === 'skipWorkout') {
      const reason = String(req.syy || req.skip_reason || 'Harjoitus ohitettu').trim();
      const targetWk = db.workouts.find((w) => w.workout_id === req.workout_id && w.athlete_id === user.athlete_id);
      if (targetWk) targetWk.tila = 'Ohitettu';
      const skipLog = {
        log_id: 'LOG-' + Date.now() + '-' + user.athlete_id.toUpperCase(),
        workout_id: req.workout_id || '',
        athlete_id: user.athlete_id,
        suunniteltu_pvm: req.suunniteltu_pvm || '',
        suoritettu_pvm: req.suoritettu_pvm || todayIso(),
        vireystila_1_5: '',
        rpe_1_10: '',
        pummit_kpl: 0,
        onnistumiset_huomiot: 'Harjoitus ohitettu: ' + reason,
        haasteet_kivut: '',
        toteutunut: {
          title: req.title || req.workout_id || 'Harjoitus',
          skipped: true,
          skip_reason: reason,
          completed_sets: 0,
          total_sets: 0,
          exercises: []
        }
      };
      db.logs.unshift(skipLog);
      saveDemoDb(db);
      return { ok: true, log_id: skipLog.log_id, log: skipLog };
    }

    if (req.action === 'createCustomWorkout') {
      const targetId = String(req.target_athlete_id || user.athlete_id).trim();
      const treeni = typeof req.treeni_json === 'string' ? JSON.parse(req.treeni_json) : req.treeni;
      const newWk = {
        workout_id: 'OMA-' + Date.now() + '-' + targetId.toUpperCase(),
        program_id: 'OMA',
        athlete_id: targetId,
        suunniteltu_pvm: '',
        tila: 'Julkaistu',
        ai_muutokset: String(req.ai_muutokset || '').trim(),
        treeni: treeni,
        treeni_json: JSON.stringify(treeni)
      };
      db.workouts.push(newWk);
      saveDemoDb(db);
      return { ok: true, workout_id: newWk.workout_id, workout: newWk };
    }

    if (req.action === 'aiAdjustWorkout') {
      const wId = String(req.workout_id || '').trim();
      const target = (db.workouts || []).find(
        (w) => w.workout_id === wId && String(w.athlete_id || '').toLowerCase() === user.athlete_id.toLowerCase()
      );
      if (!target) throw new Error('Harjoitusta ei löytynyt.');
      const reason = String(req.reason || 'tired');
      const factor = reason === 'sick' ? 0.90 : 0.94;
      const pctDrop = reason === 'sick' ? 8 : 5;
      const treeni = target.treeni || safeParseJson(target.treeni_json) || {};
      const backup = treeni.ai_backup && Array.isArray(treeni.ai_backup.exercises)
        ? treeni.ai_backup
        : {
            title: treeni.title || 'Harjoitus',
            exercises: JSON.parse(JSON.stringify(treeni.exercises || [])),
            ai_muutokset: target.ai_muutokset || ''
          };
      const baseExercises = JSON.parse(JSON.stringify(backup.exercises || []));
      baseExercises.forEach((ex) => {
        (ex.sets || []).forEach((s) => {
          const m = String(s.pct || '').match(/(\d+(?:[.,]\d+)?)/);
          if (m) {
            const nextPct = Math.max(40, Math.round(parseFloat(m[1].replace(',', '.')) - pctDrop));
            s.pct = nextPct + '%';
          }
          const kg = Number(s.weight_kg);
          if (!isNaN(kg) && kg > 0) s.weight_kg = String(Math.round(kg * factor));
        });
        ex.ai_note = 'Mukautettu maltillisesti päivän kunnon mukaan (demo-AI).';
      });
      const reasonLabelMap = {
        sick: 'Sairastelun jälkeinen paluu (-8 % kuormasta)',
        long_break: 'Yli viikon tauon jälkeinen pehmeä aloitus (-5 %)',
        tired: 'Väsynyt päivä (-5 % kuormasta)',
        high_rpe: 'Korkean rasituksen (RPE) jälkeinen hallittu kevennys (-5 %)',
        pain: 'Kivun/kolotuksen huomiointi (' + (req.pain_area || 'yleinen') + ', -5 %)'
      };
      const nextTreeni = {
        title: backup.title,
        exercises: baseExercises,
        ai_backup: backup,
        ai_meta: {
          reason: reason,
          pain_area: req.pain_area || '',
          note: req.note || '',
          confidence: 'keskitaso',
          confidence_reason: 'Perustuu viimeisimpiin treenilokeihin, profiiliin ja valittuun päivän kuntoon (demo).',
          data_gaps: req.note ? '' : 'Ei tarkempaa sanallista kuvausta päivän tuntemuksista.',
          logs_used: (db.logs || []).filter((l) => l.athlete_id === user.athlete_id).length,
          model: 'demo-flash-lite',
          adjusted_at: new Date().toISOString()
        }
      };
      target.ai_muutokset = (reasonLabelMap[reason] || 'Mukautettu päivän kunnon mukaan') + '. Keskity puhtaaseen tekniikkaan.';
      target.treeni = nextTreeni;
      target.treeni_json = JSON.stringify(nextTreeni);
      saveDemoDb(db);
      const workouts = db.workouts.filter(
        (w) => w.athlete_id === user.athlete_id && String(w.tila).toLowerCase() === 'julkaistu'
      );
      return { ok: true, workout: target, workouts: workouts, model_used: 'demo-flash-lite' };
    }

    if (req.action === 'revertAiAdjustWorkout') {
      const wId = String(req.workout_id || '').trim();
      const target = (db.workouts || []).find(
        (w) => w.workout_id === wId && String(w.athlete_id || '').toLowerCase() === user.athlete_id.toLowerCase()
      );
      if (!target) throw new Error('Harjoitusta ei löytynyt.');
      const treeni = target.treeni || safeParseJson(target.treeni_json) || {};
      if (!treeni.ai_backup || !Array.isArray(treeni.ai_backup.exercises)) {
        throw new Error('Alkuperäistä versiota ei ole tallennettuna.');
      }
      const restored = {
        title: treeni.ai_backup.title || treeni.title || 'Harjoitus',
        exercises: treeni.ai_backup.exercises
      };
      target.ai_muutokset = treeni.ai_backup.ai_muutokset || '';
      target.treeni = restored;
      target.treeni_json = JSON.stringify(restored);
      saveDemoDb(db);
      const workouts = db.workouts.filter(
        (w) => w.athlete_id === user.athlete_id && String(w.tila).toLowerCase() === 'julkaistu'
      );
      return { ok: true, workout: target, workouts: workouts };
    }

    function recalculateDemoWorkouts(athleteId, changedMap) {
      const changedKeys = Object.keys(changedMap || {});
      if (!changedKeys.length) return 0;
      let updatedCount = 0;
      const aid = String(athleteId || '').toLowerCase();
      (db.workouts || []).forEach((w) => {
        if (String(w.athlete_id || '').toLowerCase() !== aid) return;
        const status = String(w.tila || '').trim().toLowerCase();
        if (status !== 'julkaistu' && status !== 'luonnos') return;
        if (!w.treeni_json || !Array.isArray(w.treeni_json.exercises)) return;
        let workoutChanged = false;
        w.treeni_json.exercises.forEach((ex) => {
          const ref = String(ex.ref_max || '').trim();
          if (!ref || !Object.prototype.hasOwnProperty.call(changedMap, ref)) return;
          const newMax = Number(changedMap[ref]);
          if (isNaN(newMax) || newMax <= 0) return;
          (ex.sets || []).forEach((s) => {
            const rawPct = String(s.pct || '').trim();
            if (!rawPct) return;
            const matches = rawPct.match(/\d+(?:[.,]\d+)?/g);
            if (!matches || !matches.length) return;
            let sum = 0;
            matches.forEach((m) => { sum += parseFloat(m.replace(',', '.')); });
            const avgPct = sum / matches.length;
            if (avgPct > 0 && avgPct <= 130) {
              const newWeight = String(Math.round((newMax * avgPct) / 100));
              if (String(s.weight_kg || '') !== newWeight) {
                s.weight_kg = newWeight;
                workoutChanged = true;
              }
            }
          });
        });
        if (workoutChanged) updatedCount++;
      });
      return updatedCount;
    }

    if (req.action === 'updateMaxes') {
      const updates = req.maxes || {};
      const recordDate = req.pvm || todayIso();
      const recordNote = req.huomio || 'Päivitetty profiilista';
      const changedMap = {};
      Object.keys(MAX_LABELS).forEach((field) => {
        if (Object.prototype.hasOwnProperty.call(updates, field)) {
          const prevVal = Number(user[field]) || 0;
          const nextVal = updates[field] === '' ? '' : Number(updates[field]);
          user[field] = nextVal;
          if (nextVal !== '' && nextVal > 0 && nextVal !== prevVal) {
            changedMap[field] = nextVal;
            db.pr_history.unshift({
              pr_id: 'PR-' + Date.now() + '-' + field,
              athlete_id: user.athlete_id,
              liike: field,
              toistot: '1RM',
              tulos_kg: nextVal,
              pvm: recordDate,
              huomio: recordNote
            });
          }
        }
      });
      const recalcCount = recalculateDemoWorkouts(user.athlete_id, changedMap);
      saveDemoDb(db);
      const prHistory = db.pr_history
        .filter((r) => r.athlete_id === user.athlete_id)
        .sort((a, b) => String(b.pvm).localeCompare(String(a.pvm)));
      const workouts = db.workouts.filter(
        (w) => w.athlete_id === user.athlete_id && String(w.tila).toLowerCase() === 'julkaistu'
      );
      return {
        ok: true,
        user: stripPin(user),
        pr_history: prHistory,
        workouts: workouts,
        recalculated_workouts: recalcCount
      };
    }

    if (req.action === 'updateProfile') {
      const targetId = String(req.target_athlete_id || user.athlete_id).trim().toLowerCase();
      if (targetId !== user.athlete_id.toLowerCase() && user.rooli !== 'coach') {
        throw new Error('Voit muokata vain omaa profiiliasi.');
      }
      const target = db.athletes.find((a) => a.athlete_id.toLowerCase() === targetId);
      if (!target) throw new Error('Urheilijaprofiilia ei löytynyt.');
      const p = req.profile || req;
      ['vahvuudet', 'heikkoudet', 'vammat_rajoitteet', 'palautumisprofiili'].forEach((f) => {
        if (Object.prototype.hasOwnProperty.call(p, f)) target[f] = String(p[f] || '').trim();
      });
      if (Object.prototype.hasOwnProperty.call(p, 'syntymavuosi')) {
        target.syntymavuosi = p.syntymavuosi === '' ? '' : Number(p.syntymavuosi);
      }
      if (Object.prototype.hasOwnProperty.call(p, 'sukupuoli')) {
        target.sukupuoli = String(p.sukupuoli || '').trim().toUpperCase();
      }
      if (Object.prototype.hasOwnProperty.call(p, 'paino_kg')) {
        target.paino_kg = p.paino_kg === '' ? '' : Number(p.paino_kg);
      }
      if (target.syntymavuosi) {
        target.ikaluokka = deriveAgeInfo(target.syntymavuosi, target.sukupuoli, target.ikaluokka).ageClass;
      }
      saveDemoDb(db);
      return { ok: true, user: stripPin(target) };
    }

    if (req.action === 'addPrRecord') {
      const liike = String(req.liike || '').trim();
      const toistot = String(req.toistot || '1RM').trim().toUpperCase();
      const tulosKg = Number(req.tulos_kg);
      const pvm = String(req.pvm || todayIso()).trim();
      const huomio = String(req.huomio || '').trim();
      if (!liike || isNaN(tulosKg) || tulosKg <= 0) {
        throw new Error('Syötä liike ja kelvollinen tulos (kg).');
      }
      const rec = {
        pr_id: 'PR-' + Date.now() + '-' + user.athlete_id.toUpperCase(),
        athlete_id: user.athlete_id,
        liike: liike,
        toistot: toistot,
        tulos_kg: tulosKg,
        pvm: pvm,
        huomio: huomio
      };
      db.pr_history.unshift(rec);
      const syncDemoLatest1rm = (lifts) => {
        const changedMap = {};
        (lifts || []).forEach((lift) => {
          if (!Object.prototype.hasOwnProperty.call(MAX_LABELS, lift)) return;
          let latestDate = '';
          let latest1rm = 0;
          db.pr_history.forEach((r) => {
            if (r.athlete_id === user.athlete_id && r.liike === lift && String(r.toistot || '').toUpperCase() === '1RM') {
              const val = Number(r.tulos_kg) || 0;
              const d = String(r.pvm || '').trim().slice(0, 10);
              if (val > 0 && (!latestDate || d > latestDate || (d === latestDate && val > latest1rm))) {
                latestDate = d;
                latest1rm = val;
              }
            }
          });
          if (latest1rm > 0 && latest1rm !== (Number(user[lift]) || 0)) {
            user[lift] = latest1rm;
            changedMap[lift] = latest1rm;
          }
        });
        return recalculateDemoWorkouts(user.athlete_id, changedMap);
      };

      const recalcCount = toistot === '1RM' ? syncDemoLatest1rm([liike]) : 0;
      saveDemoDb(db);
      const prHistory = db.pr_history
        .filter((r) => r.athlete_id === user.athlete_id)
        .sort((a, b) => String(b.pvm).localeCompare(String(a.pvm)));
      const workouts = db.workouts.filter(
        (w) => w.athlete_id === user.athlete_id && String(w.tila).toLowerCase() === 'julkaistu'
      );
      return {
        ok: true,
        record: rec,
        user: stripPin(user),
        pr_history: prHistory,
        workouts: workouts,
        recalculated_workouts: recalcCount
      };
    }

    if (req.action === 'updatePrRecord' || req.action === 'deletePrRecord') {
      const prId = String(req.pr_id || '').trim();
      const idx = (db.pr_history || []).findIndex((r) => r.pr_id === prId);
      if (idx === -1) throw new Error('Ennätysmerkintää ei löytynyt.');
      const existing = db.pr_history[idx];
      if (
        String(existing.athlete_id || '').toLowerCase() !== user.athlete_id.toLowerCase() &&
        user.rooli !== 'coach' &&
        user.rooli !== 'admin'
      ) {
        throw new Error('Voit muokata vain omia ennätysmerkintöjäsi.');
      }
      const affected = [existing.liike];
      if (req.action === 'deletePrRecord') {
        db.pr_history.splice(idx, 1);
      } else {
        const newLiike = String(req.liike || '').trim();
        const newToistot = String(req.toistot || '1RM').trim().toUpperCase();
        const newKg = Number(req.tulos_kg);
        if (!newLiike || isNaN(newKg) || newKg <= 0) {
          throw new Error('Syötä liike ja kelvollinen tulos (kg).');
        }
        existing.liike = newLiike;
        existing.toistot = newToistot;
        existing.tulos_kg = newKg;
        if (req.pvm) existing.pvm = String(req.pvm).trim();
        existing.huomio = String(req.huomio || '').trim();
        if (affected.indexOf(newLiike) === -1) affected.push(newLiike);
      }

      const changedMap = {};
      affected.forEach((lift) => {
        if (!Object.prototype.hasOwnProperty.call(MAX_LABELS, lift)) return;
        let latestDate = '';
        let latest1rm = 0;
        db.pr_history.forEach((r) => {
          if (r.athlete_id === user.athlete_id && r.liike === lift && String(r.toistot || '').toUpperCase() === '1RM') {
            const val = Number(r.tulos_kg) || 0;
            const d = String(r.pvm || '').trim().slice(0, 10);
            if (val > 0 && (!latestDate || d > latestDate || (d === latestDate && val > latest1rm))) {
              latestDate = d;
              latest1rm = val;
            }
          }
        });
        if (latest1rm > 0 && latest1rm !== (Number(user[lift]) || 0)) {
          user[lift] = latest1rm;
          changedMap[lift] = latest1rm;
        }
      });
      const recalcCount = recalculateDemoWorkouts(user.athlete_id, changedMap);
      saveDemoDb(db);
      const prHistory = db.pr_history
        .filter((r) => r.athlete_id === user.athlete_id)
        .sort((a, b) => String(b.pvm).localeCompare(String(a.pvm)));
      const workouts = db.workouts.filter(
        (w) => w.athlete_id === user.athlete_id && String(w.tila).toLowerCase() === 'julkaistu'
      );
      return {
        ok: true,
        user: stripPin(user),
        pr_history: prHistory,
        workouts: workouts,
        recalculated_workouts: recalcCount
      };
    }

    if (req.action === 'createAthlete') {
      if (user.rooli !== 'coach') throw new Error('Vain valmentaja voi luoda uusia urheilijoita.');
      const newId = String(req.new_athlete_id || '').trim().toLowerCase();
      if (!newId || db.athletes.some((a) => a.athlete_id.toLowerCase() === newId)) {
        throw new Error('Tunnus "' + newId + '" on jo käytössä tai virheellinen.');
      }
      const newAth = {
        athlete_id: newId,
        nimi: String(req.nimi || '').trim(),
        ryhma: String(req.ryhma || user.ryhma || 'Masters').trim(),
        rooli: 'athlete',
        pin_koodi: String(req.temp_pin || '').trim(),
        alkukysely_tila: 'Odottaa',
        nykyinen_harjoitus: '',
        aloitusharjoitus: String(req.aloitusharjoitus || '').trim()
      };
      db.athletes.push(newAth);
      saveDemoDb(db);
      return { ok: true, athlete: stripPin(newAth) };
    }

    if (req.action === 'resetAthletePin') {
      if (user.rooli !== 'coach') throw new Error('Vain valmentaja voi nollata koodin.');
      const tid = String(req.target_athlete_id || '').trim().toLowerCase();
      const target = db.athletes.find((a) => a.athlete_id.toLowerCase() === tid);
      if (!target) throw new Error('Urheilijaa ei löytynyt.');
      target.pin_koodi = String(req.new_pin || '').trim();
      saveDemoDb(db);
      return { ok: true, athlete_id: tid };
    }

    if (req.action === 'completeOnboarding') {
      if (String(req.new_pin || '').trim().length < 6) {
        throw new Error('Uuden oman koodin tulee olla vähintään 6 merkkiä pitkä.');
      }
      user.pin_koodi = String(req.new_pin).trim();
      if (req.syntymavuosi) user.syntymavuosi = Number(req.syntymavuosi);
      if (req.sukupuoli) user.sukupuoli = String(req.sukupuoli).toUpperCase();
      if (req.paino_kg) user.paino_kg = Number(String(req.paino_kg).replace(',', '.'));
      if (user.syntymavuosi) user.ikaluokka = deriveAgeInfo(user.syntymavuosi, user.sukupuoli, '').ageClass;
      user.nykyinen_harjoitus = String(req.nykyinen_harjoitus || '').trim();
      user.vahvuudet = String(req.vahvuudet || '').trim();
      user.heikkoudet = String(req.heikkoudet || '').trim();
      user.vammat_rajoitteet = String(req.vammat_rajoitteet || '').trim();
      user.palautumisprofiili = String(req.palautumisprofiili || '').trim();
      user.alkukysely_tila = 'Valmis';
      const maxes = req.maxes || {};
      const prDate = String(req.pr_pvm || todayIso()).trim();
      Object.keys(MAX_LABELS).forEach((k) => {
        if (maxes[k] !== undefined && maxes[k] !== '') {
          const n = Number(String(maxes[k]).replace(',', '.'));
          if (!isNaN(n) && n > 0) {
            user[k] = n;
            db.pr_history.unshift({
              pr_id: 'PR-' + Date.now() + '-' + k,
              athlete_id: user.athlete_id,
              liike: k,
              toistot: '1RM',
              tulos_kg: n,
              pvm: prDate,
              huomio: 'Alkukysely (lähtötaso)'
            });
          }
        }
      });
      saveDemoDb(db);
      return {
        ok: true,
        user: stripPin(user),
        workouts: db.workouts.filter((w) => w.athlete_id === user.athlete_id && w.tila === 'Julkaistu'),
        logs: db.logs.filter((l) => l.athlete_id === user.athlete_id),
        pr_history: db.pr_history.filter((r) => r.athlete_id === user.athlete_id),
        group_programs: [
          { program_id: 'PRG-025', harjoitus_nimi: 'Harjoitus 25' },
          { program_id: 'PRG-026', harjoitus_nimi: 'Harjoitus 26' },
          { program_id: 'PRG-027', harjoitus_nimi: 'Harjoitus 27' },
          { program_id: 'PRG-028', harjoitus_nimi: 'Harjoitus 28' }
        ]
      };
    }

    if (req.action === 'getCoachDashboard') {
      if (user.rooli !== 'coach') {
        throw new Error('Valmentajanäkymä edellyttää coach-roolia.');
      }
      const allowedGroups = user.ryhma.split(',').map((g) => g.trim().toLowerCase());
      const isAll = allowedGroups.includes('*') || allowedGroups.includes('kaikki');

      const athletes = db.athletes
        .filter((a) => a.rooli === 'athlete' && (isAll || allowedGroups.includes(a.ryhma.toLowerCase())))
        .map(stripPin);
      const ids = new Set(athletes.map((a) => a.athlete_id));
      const workouts = db.workouts.filter((w) => ids.has(w.athlete_id));
      const logs = db.logs
        .filter((l) => ids.has(l.athlete_id))
        .sort((a, b) => String(b.suoritettu_pvm).localeCompare(String(a.suoritettu_pvm)));
      const prHistory = db.pr_history
        .filter((r) => ids.has(r.athlete_id))
        .sort((a, b) => String(b.pvm).localeCompare(String(a.pvm)));

      return {
        ok: true,
        coach: stripPin(user),
        group: user.ryhma,
        athletes: athletes,
        workouts: workouts,
        logs: logs,
        pr_history: prHistory,
        programs: [
          { program_id: 'PRG-025', ryhma: 'Masters', harjoitus_nimi: 'Harjoitus 25' },
          { program_id: 'PRG-026', ryhma: 'Masters', harjoitus_nimi: 'Harjoitus 26' },
          { program_id: 'PRG-027', ryhma: 'Masters', harjoitus_nimi: 'Harjoitus 27' },
          { program_id: 'PRG-028', ryhma: 'Masters', harjoitus_nimi: 'Harjoitus 28' }
        ]
      };
    }

    throw new Error('Tuntematon toiminto: ' + req.action);
  }

  /* ==========================================================================
   * 3. ALUSTUS JA KIRJAUTUMINEN
   * ========================================================================== */

  function init() {
    bindStaticEvents();
    updateApiStatusBanner();

    const saved = loadSavedCreds();
    if (saved && saved.session_token) {
      resumeSession(saved);
    } else {
      // Siivotaan vanhat selväkieliset PIN-tallennukset automaattisesti pois selaimesta
      if (saved && saved.pin_koodi) {
        clearSavedCreds();
      }
      showLoginView();
    }
  }

  function bindStaticEvents() {
    const loginForm = document.getElementById('login-form');
    loginForm.addEventListener('submit', function (e) {
      e.preventDefault();
      const athleteId = document.getElementById('login-athlete-id').value.trim();
      const pinCode = document.getElementById('login-pin').value.trim();
      const remember = document.getElementById('login-remember').checked;

      if (!athleteId || !pinCode) {
        showLoginError('Syötä sekä tunnus että PIN-koodi.');
        return;
      }
      performLogin(athleteId, pinCode, remember, false);
    });

    // Pikakirjautuminen demotilassa
    document.querySelectorAll('.demo-chip').forEach((btn) => {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-demo-id');
        const pin = btn.getAttribute('data-demo-pin');
        document.getElementById('login-athlete-id').value = id;
        document.getElementById('login-pin').value = pin;
        performLogin(id, pin, document.getElementById('login-remember').checked, false);
      });
    });

    // Yhteysasetukset
    const customInput = document.getElementById('custom-api-url');
    customInput.value = localStorage.getItem(STORAGE_KEYS.CUSTOM_API) || CONFIG.API_URL || '';

    document.getElementById('save-api-url-btn').addEventListener('click', function () {
      const url = customInput.value.trim();
      if (url && !/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/.test(url)) {
        showToast('Osoitteen tulee olla muodossa https://script.google.com/macros/s/.../exec', 'error');
        return;
      }
      if (url) {
        localStorage.setItem(STORAGE_KEYS.CUSTOM_API, url);
        showToast('Apps Script -osoite tallennettu selaimeen.', 'success');
      } else {
        localStorage.removeItem(STORAGE_KEYS.CUSTOM_API);
        showToast('Palautettu oletusasetukseen.', 'success');
      }
      updateApiStatusBanner();
    });

    document.getElementById('clear-api-url-btn').addEventListener('click', function () {
      localStorage.removeItem(STORAGE_KEYS.CUSTOM_API);
      customInput.value = CONFIG.API_URL || '';
      updateApiStatusBanner();
      showToast('Palautettu config.js-oletusasetukseen.', 'success');
    });

    // Yläpalkin toiminnot
    document.getElementById('refresh-btn').addEventListener('click', refreshDashboard);
    document.getElementById('logout-btn').addEventListener('click', logout);
  }

  function updateApiStatusBanner() {
    const banner = document.getElementById('api-status-banner');
    const demoBox = document.getElementById('demo-quick-login');
    const modePill = document.getElementById('mode-pill');
    const apiUrl = getEffectiveApiUrl();

    if (apiUrl) {
      banner.className = 'status-banner is-live';
      banner.innerHTML = '<strong>Yhteys aktiivinen:</strong> Tiedot synkronoituvat suoraan TAK Google Sheets -tietokantaan.';
      demoBox.classList.add('hidden');
      modePill.classList.add('hidden');
    } else {
      banner.className = 'status-banner is-demo';
      banner.innerHTML = '<strong>Paikallinen demotila:</strong> <code>API_URL</code> ei ole vielä asetettu (<code>config.js</code>). Voit kokeilla sovellusta heti alla olevilla PoC-testitunnuksilla.';
      demoBox.classList.remove('hidden');
      modePill.classList.remove('hidden');
    }
  }

  function showLoginError(msg) {
    const el = document.getElementById('login-error');
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function showLoginView() {
    document.getElementById('login-view').classList.remove('hidden');
    document.getElementById('app-shell').classList.add('hidden');
    updateApiStatusBanner();
  }

  function showAppShell() {
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');
    updateApiStatusBanner();
  }

  async function resumeSession(saved) {
    state.creds = {
      athlete_id: saved.athlete_id || '',
      session_token: saved.session_token,
      remember: Boolean(saved.remember)
    };

    try {
      const athleteRes = await apiCall('getAthleteDashboard');
      state.user = athleteRes.user;
      state.workouts = athleteRes.workouts || [];
      state.logs = athleteRes.logs || [];
      state.prHistory = athleteRes.pr_history || [];
      state.groupPrograms = athleteRes.group_programs || [];
      state.groupSettings = athleteRes.group_settings || null;
      state.publicLibrary = athleteRes.public_library || { blocks: [], programs: [] };

      if (isCoachOrAdmin(state.user)) {
        const coachRes = await apiCall('getCoachDashboard');
        state.coachData = coachRes;
        state.activeTab = state.user.rooli === 'coach' ? 'coach-overview' : 'workouts';
      } else {
        state.coachData = null;
        state.activeTab = 'workouts';
      }

      state.selectedWorkoutId = state.workouts.length ? state.workouts[0].workout_id : null;
      showAppShell();
      renderApp();
    } catch (err) {
      state.creds = null;
      clearSavedCreds();
      showLoginView();
    }
  }

  async function performLogin(athleteId, pinCode, remember, isAuto) {
    const submitBtn = document.getElementById('login-submit-btn');
    showLoginError('');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Kirjaudutaan…';

    try {
      const athleteRes = await apiCall('login', {
        athlete_id: athleteId,
        pin_koodi: pinCode
      });

      if (athleteRes.session_token) {
        // Tallennetaan vain määräaikainen istuntotoken — PIN-koodia ei koskaan tallenneta selaimeen
        state.creds = {
          athlete_id: athleteRes.user.athlete_id,
          session_token: athleteRes.session_token,
          remember: Boolean(remember)
        };
        saveCreds(state.creds);
      } else {
        // Yhteensopivuus vanhemman Apps Script -version kanssa: pidetään vain muistissa, ei tallenneta selaimeen
        state.creds = {
          athlete_id: athleteId,
          pin_koodi: pinCode,
          remember: false
        };
        clearSavedCreds();
      }

      state.user = athleteRes.user;
      state.workouts = athleteRes.workouts || [];
      state.logs = athleteRes.logs || [];
      state.prHistory = athleteRes.pr_history || [];
      state.groupPrograms = athleteRes.group_programs || [];
      state.groupSettings = athleteRes.group_settings || null;
      state.publicLibrary = athleteRes.public_library || { blocks: [], programs: [] };
      state.onboardingStep = 1;
      state.onboardingDraft = null;
      state.programsData = null;

      if (isCoachOrAdmin(state.user)) {
        const coachRes = await apiCall('getCoachDashboard');
        state.coachData = coachRes;
        state.activeTab = state.user.rooli === 'coach' ? 'coach-overview' : 'workouts';
      } else {
        state.coachData = null;
        state.activeTab = 'workouts';
      }

      // Valitaan ensimmäinen julkaistu treeni oletukseksi
      state.selectedWorkoutId = state.workouts.length ? state.workouts[0].workout_id : null;

      document.getElementById('login-pin').value = '';
      showAppShell();
      renderApp();

      if (!isAuto) {
        showToast('Tervetuloa, ' + state.user.nimi + '!', 'success');
      }
    } catch (err) {
      state.creds = null;
      if (isAuto) {
        clearSavedCreds();
        showLoginView();
      } else {
        showLoginError(err.message || 'Kirjautuminen epäonnistui.');
      }
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Kirjaudu sisään';
    }
  }

  async function refreshDashboard() {
    if (!state.creds || state.isLoading) return;
    const btn = document.getElementById('refresh-btn');
    state.isLoading = true;
    btn.classList.add('is-spinning');

    try {
      const athleteRes = await apiCall('getAthleteDashboard');
      state.user = athleteRes.user;
      state.workouts = athleteRes.workouts || [];
      state.logs = athleteRes.logs || [];
      state.prHistory = athleteRes.pr_history || [];
      state.groupPrograms = athleteRes.group_programs || [];
      state.groupSettings = athleteRes.group_settings || null;
      state.publicLibrary = athleteRes.public_library || { blocks: [], programs: [] };

      if (isCoachOrAdmin(state.user)) {
        state.coachData = await apiCall('getCoachDashboard');
        if (state.activeTab === 'coach-programs') {
          state.programsData = await apiCall('getProgramsAndDrafts');
        }
      }

      if (
        !state.selectedWorkoutId ||
        !state.workouts.some((w) => w.workout_id === state.selectedWorkoutId)
      ) {
        state.selectedWorkoutId = state.workouts.length ? state.workouts[0].workout_id : null;
      }

      renderApp();
      showToast('Tiedot päivitetty.', 'success');
    } catch (err) {
      showToast(err.message || 'Päivitys epäonnistui.', 'error');
    } finally {
      state.isLoading = false;
      btn.classList.remove('is-spinning');
    }
  }

  function logout() {
    const token = state.creds && state.creds.session_token;
    if (token) {
      apiCall('logout', { session_token: token }).catch(function () {});
    }
    clearSavedCreds();
    state.creds = null;
    state.user = null;
    state.workouts = [];
    state.logs = [];
    state.prHistory = [];
    state.groupPrograms = [];
    state.groupSettings = null;
    state.publicLibrary = { blocks: [], programs: [] };
    state.coachData = null;
    state.coachGroupFilter = 'all';
    state.programsData = null;
    state.onboardingStep = 1;
    state.onboardingDraft = null;
    document.getElementById('login-pin').value = '';
    showLoginView();
    showToast('Olet kirjautunut ulos.');
  }

  /* ==========================================================================
   * 4. NAVIGAATIO JA PÄÄRENDERÖINTI
   * ========================================================================== */

  function isCoachOrAdmin(user) {
    if (!user) return false;
    const r = String(user.rooli || '').trim().toLowerCase();
    return r === 'coach' || r === 'admin';
  }

  function needsOnboarding() {
    return Boolean(
      state.user &&
      !isCoachOrAdmin(state.user) &&
      String(state.user.alkukysely_tila || '').trim().toLowerCase() === 'odottaa'
    );
  }

  function getTabsForCurrentUser() {
    if (state.user && state.user.rooli === 'coach') {
      return [
        { id: 'coach-overview', label: 'Tilannekuva', icon: iconPulse() },
        { id: 'coach-athletes', label: 'Urheilijat', icon: iconUsers() },
        { id: 'coach-programs', label: 'Ohjelmat', icon: iconSpark() },
        { id: 'workouts', label: 'Oma treeni', icon: iconBarbell() },
        { id: 'profile', label: 'Profiili', icon: iconUser() }
      ];
    }
    if (state.user && state.user.rooli === 'admin') {
      return [
        { id: 'workouts', label: 'Treenit', icon: iconBarbell() },
        { id: 'history', label: 'Historia', icon: iconCalendar() },
        { id: 'coach-programs', label: 'Ohjelmat', icon: iconSpark() },
        { id: 'coach-athletes', label: 'Urheilijat', icon: iconUsers() },
        { id: 'profile', label: 'Profiili', icon: iconUser() }
      ];
    }
    return [
      { id: 'workouts', label: 'Treenit', icon: iconBarbell() },
      { id: 'history', label: 'Historia', icon: iconCalendar() },
      { id: 'profile', label: 'Profiili', icon: iconUser() }
    ];
  }

  function renderApp() {
    if (!state.user) return;

    const roleLabel =
      state.user.rooli === 'coach' ? 'Valmentaja' :
      (state.user.rooli === 'admin' ? 'Ylläpitäjä' : 'Urheilija');
    document.getElementById('topbar-user-meta').textContent =
      state.user.nimi + ' · ' + state.user.ryhma + ' (' + roleLabel + ')';

    const desktopNav = document.getElementById('desktop-nav');
    const mobileNav = document.getElementById('mobile-nav');

    if (needsOnboarding()) {
      desktopNav.classList.add('hidden');
      mobileNav.classList.add('hidden');
      ['workouts', 'history', 'profile', 'coach-overview', 'coach-athletes', 'coach-programs'].forEach((id) => {
        const el = document.getElementById('panel-' + id);
        if (el) el.classList.toggle('hidden', id !== 'workouts');
      });
      renderOnboardingPanel();
      return;
    }

    desktopNav.classList.remove('hidden');
    mobileNav.classList.remove('hidden');
    renderNavigation();
    renderActivePanel();
  }

  function renderNavigation() {
    const tabs = getTabsForCurrentUser();
    const desktopNav = document.getElementById('desktop-nav');
    const mobileNav = document.getElementById('mobile-nav');

    desktopNav.innerHTML = tabs
      .map((t) => {
        const cls = t.id === state.activeTab ? 'desktop-nav-btn is-active' : 'desktop-nav-btn';
        return '<button type="button" class="' + cls + '" data-tab="' + t.id + '">' + t.icon + '<span>' + escapeHtml(t.label) + '</span></button>';
      })
      .join('');

    mobileNav.innerHTML = tabs
      .map((t) => {
        const cls = t.id === state.activeTab ? 'mobile-nav-btn is-active' : 'mobile-nav-btn';
        return '<button type="button" class="' + cls + '" data-tab="' + t.id + '">' + t.icon + '<span>' + escapeHtml(t.label) + '</span></button>';
      })
      .join('');

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', function () {
        state.activeTab = btn.getAttribute('data-tab');
        renderNavigation();
        renderActivePanel();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  function renderActivePanel() {
    const panels = ['workouts', 'history', 'profile', 'coach-overview', 'coach-athletes', 'coach-programs'];
    panels.forEach((id) => {
      const el = document.getElementById('panel-' + id);
      if (!el) return;
      if (id === state.activeTab) {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });

    if (state.activeTab === 'workouts') renderWorkoutsPanel();
    if (state.activeTab === 'history') renderHistoryPanel();
    if (state.activeTab === 'profile') renderProfilePanel();
    if (state.activeTab === 'coach-overview') renderCoachOverviewPanel();
    if (state.activeTab === 'coach-athletes') renderCoachAthletesPanel();
    if (state.activeTab === 'coach-programs') renderCoachProgramsPanel();
  }

  /* ==========================================================================
   * 5. URHEILIJA: AKTIIVISET TREENIT & KIRJAUSLOMAKE
   * ========================================================================== */

  const SQUAT_PROGRAM_LIST = [
    { id: '10', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '15 kyykkyä', sets: [{ reps: '6', pct: '80%', pctNum: 80 }, { reps: '5', pct: '82%', pctNum: 82 }, { reps: '4', pct: '84%', pctNum: 84 }] },
    { id: '11', lift: 'Etukyykky', ref_max: 'etukyykky_1rm', note: '11 kyykkyä', sets: [{ reps: '4', pct: '84%', pctNum: 84 }, { reps: '3', pct: '86%', pctNum: 86 }, { reps: '2', pct: '88%', pctNum: 88 }, { reps: '2', pct: '88%', pctNum: 88 }] },
    { id: '12', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: 'KEVENNETTY', sets: [{ reps: '2', pct: '80%', pctNum: 80 }, { reps: '1', pct: '85%', pctNum: 85 }, { reps: '1', pct: '89%', pctNum: 89 }, { reps: '1', pct: '92%', pctNum: 92 }] },
    { id: '13', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '13 kyykkyä', sets: [{ reps: '5', pct: '83%', pctNum: 83 }, { reps: '4', pct: '83%', pctNum: 83 }, { reps: '4', pct: '85%', pctNum: 85 }] },
    { id: '14', lift: 'Etukyykky', ref_max: 'etukyykky_1rm', note: '10 kyykkyä', sets: [{ reps: '3', pct: '86%', pctNum: 86 }, { reps: '3', pct: '87%', pctNum: 87 }, { reps: '2', pct: '88%', pctNum: 88 }, { reps: '2', pct: '89%', pctNum: 89 }] },
    { id: '15', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '12 kyykkyä (84%×5 noin vitosenkka)', sets: [{ reps: '5', pct: '84%', pctNum: 84 }, { reps: '4', pct: '83%', pctNum: 83 }, { reps: '3', pct: '85%', pctNum: 85 }] },
    { id: '16', lift: 'Etukyykky IK', ref_max: 'etukyykky_1rm', note: '% IK maksimista (etukyykky)', sets: [{ reps: '4', pct: '81%', pctNum: 81 }, { reps: '4', pct: '82%', pctNum: 82 }, { reps: '3', pct: '84%', pctNum: 84 }, { reps: '2', pct: '86%', pctNum: 86 }] },
    { id: '17', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '11 kyykkyä', sets: [{ reps: '4', pct: '86%', pctNum: 86 }, { reps: '3', pct: '87%', pctNum: 87 }, { reps: '4', pct: '85%', pctNum: 85 }] },
    { id: '18', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: 'KEVENNETTY', sets: [{ reps: '2', pct: '81%', pctNum: 81 }, { reps: '1', pct: '86%', pctNum: 86 }, { reps: '1', pct: '90%', pctNum: 90 }, { reps: '1', pct: '93%', pctNum: 93 }] },
    { id: '19', lift: 'Etukyykky', ref_max: 'etukyykky_1rm', note: '9 kyykkyä', sets: [{ reps: '3', pct: '87%', pctNum: 87 }, { reps: '3', pct: '88%', pctNum: 88 }, { reps: '2', pct: '89%', pctNum: 89 }, { reps: '1', pct: '91%', pctNum: 91 }] },
    { id: '20', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '10 kyykkyä', sets: [{ reps: '4', pct: '86–87%', pctNum: 86.5 }, { reps: '3', pct: '87%', pctNum: 87 }, { reps: '3', pct: '87%', pctNum: 87 }] },
    { id: '21', lift: 'Etukyykky', ref_max: 'etukyykky_1rm', note: '8 kyykkyä', sets: [{ reps: '3', pct: '87%', pctNum: 87 }, { reps: '2', pct: '90–91%', pctNum: 90.5 }, { reps: '1', pct: '92%', pctNum: 92 }, { reps: '2', pct: '88–89%', pctNum: 88.5 }] },
    { id: '22', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '9 kyykkyä', sets: [{ reps: '3', pct: '86%', pctNum: 86 }, { reps: '3', pct: '88%', pctNum: 88 }, { reps: '3', pct: '87–88%', pctNum: 87.5 }] },
    { id: '23', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: 'KEVENNETTY', sets: [{ reps: '2', pct: '80%', pctNum: 80 }, { reps: '1', pct: '84%', pctNum: 84 }, { reps: '1', pct: '87%', pctNum: 87 }, { reps: '1', pct: '90%', pctNum: 90 }] },
    { id: '24', lift: 'Etukyykky', ref_max: 'etukyykky_1rm', note: '7 kyykkyä', sets: [{ reps: '2', pct: '88%', pctNum: 88 }, { reps: '2', pct: '91%', pctNum: 91 }, { reps: '1', pct: '93%', pctNum: 93 }, { reps: '2', pct: '89%', pctNum: 89 }] },
    { id: '25', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '8 kyykkyä', sets: [{ reps: '3', pct: '86%', pctNum: 86 }, { reps: '3', pct: '88%', pctNum: 88 }, { reps: '2', pct: '90%', pctNum: 90 }] },
    { id: '26', lift: 'Etukyykky', ref_max: 'etukyykky_1rm', note: '6 kyykkyä', sets: [{ reps: '2', pct: '88%', pctNum: 88 }, { reps: '2', pct: '92%', pctNum: 92 }, { reps: '1', pct: '93%', pctNum: 93 }, { reps: '1', pct: '94%', pctNum: 94 }] },
    { id: '27', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: 'KEVENNETTY, jos maistuu nouse 100%', sets: [{ reps: '2', pct: '80%', pctNum: 80 }, { reps: '1', pct: '85%', pctNum: 85 }, { reps: '1', pct: '88%', pctNum: 88 }, { reps: '1', pct: '90–91%', pctNum: 90.5 }] },
    { id: '28', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '7 kyykkyä', sets: [{ reps: '2', pct: '87%', pctNum: 87 }, { reps: '2', pct: '91%', pctNum: 91 }, { reps: '1', pct: '93%', pctNum: 93 }, { reps: '2', pct: '89%', pctNum: 89 }] },
    { id: '29', lift: 'Etukyykky', ref_max: 'etukyykky_1rm', note: '6 kyykkyä', sets: [{ reps: '2', pct: '76–79%', pctNum: 78 }, { reps: '1', pct: '83–85%', pctNum: 84 }, { reps: '1', pct: '90–92%', pctNum: 91 }, { reps: '1', pct: '94–96%', pctNum: 95 }, { reps: '1', pct: '101%', pctNum: 101 }] },
    { id: '30', lift: 'Takakyykky', ref_max: 'takakyykky_1rm', note: '6 kyykkyä', sets: [{ reps: '2', pct: '83–84%', pctNum: 83.5 }, { reps: '1', pct: '90–91%', pctNum: 90.5 }, { reps: '1', pct: '94–96%', pctNum: 95 }, { reps: '1', pct: '101%', pctNum: 101 }] }
  ];

  function getSquatProgramItem(id) {
    return SQUAT_PROGRAM_LIST.find((x) => x.id === String(id)) || null;
  }

  function isSquatPickerExercise(ex) {
    return Boolean(ex && (ex.squat_program_picker || /erillisen ohjelman/i.test(String(ex.name || ''))));
  }

  function getSquatDoneUpToMap() {
    return loadJsonStorage(localStorage, STORAGE_KEYS.SQUAT_DONE_UPTO, {});
  }

  function saveSquatDoneUpTo(athleteId, upToNum) {
    const key = String(athleteId || 'default');
    const map = getSquatDoneUpToMap();
    if (upToNum && Number(upToNum) >= 10) {
      map[key] = Number(upToNum);
    } else {
      delete map[key];
    }
    saveJsonStorage(localStorage, STORAGE_KEYS.SQUAT_DONE_UPTO, map);
  }

  function getSquatProgramStatus(logs, athleteId) {
    const loggedDates = {};
    let highestLogged = 0;

    (logs || []).forEach((l) => {
      const tot = l.toteutunut || safeParseJson(l.toteutunut_json);
      if (!tot || tot.skipped) return;
      const exList = Array.isArray(tot.exercises) ? tot.exercises : [];
      exList.forEach((ex) => {
        const name = String(ex.name || '');
        const m = name.match(/(?:kyykky|takakyykky|etukyykky|tk|ek)\s*#?\s*(1[0-9]|2[0-9]|30)\b/i);
        if (m) {
          const id = m[1];
          const num = Number(id);
          if (!loggedDates[id] && l.suoritettu_pvm) {
            loggedDates[id] = l.suoritettu_pvm;
          } else if (!loggedDates[id]) {
            loggedDates[id] = 'tehty';
          }
          if (num > highestLogged) highestLogged = num;
        }
      });
    });

    const manualMap = getSquatDoneUpToMap();
    const manualUpTo = Number(manualMap[String(athleteId || 'default')] || 0);
    const effectiveUpTo = Math.max(manualUpTo, highestLogged);

    let doneCount = 0;
    let nextItem = null;
    const items = SQUAT_PROGRAM_LIST.map((item) => {
      const num = Number(item.id);
      const loggedDate = loggedDates[item.id] || '';
      const isDone = Boolean(loggedDate) || (effectiveUpTo > 0 && num <= effectiveUpTo);
      if (isDone) doneCount++;
      if (!isDone && !nextItem) nextItem = item;
      return {
        item: item,
        isDone: isDone,
        loggedDate: loggedDate,
        isNext: false
      };
    });

    if (nextItem) {
      const found = items.find((x) => x.item.id === nextItem.id);
      if (found) found.isNext = true;
    }

    return {
      items: items,
      doneCount: doneCount,
      effectiveUpTo: effectiveUpTo,
      manualUpTo: manualUpTo,
      nextItem: nextItem
    };
  }

  function renderSquatPickerModalHtml(exIdx, selectedSquatId, squatStatus, user) {
    const showDone = Boolean(state.squatShowCompleted);
    const doneCount = squatStatus.doneCount;
    const visibleItems = showDone
      ? squatStatus.items
      : squatStatus.items.filter((x) => !x.isDone || x.item.id === selectedSquatId);

    const listToRender = visibleItems.length ? visibleItems : squatStatus.items;

    const cardsHtml = listToRender.map((entry) => {
      const item = entry.item;
      const isSelected = String(selectedSquatId || '') === item.id;
      const baseMax = Number((user && user[item.ref_max]) || 0);
      const setsSummary = item.sets.map((st) => {
        const kg = baseMax > 0 ? Math.round((baseMax * st.pctNum) / 100) : 0;
        return st.pct + '×' + st.reps + (kg > 0 ? ' (' + kg + ' kg)' : '');
      }).join(' · ');

      const cardCls =
        'squat-opt-card' +
        (isSelected ? ' is-selected' : '') +
        (entry.isNext ? ' is-next' : '') +
        (entry.isDone ? ' is-done' : '');

      return (
        '<div class="' + cardCls + '">' +
          '<button type="button" class="squat-opt-main" data-select-squat-id="' + item.id + '" data-squat-ex-idx="' + exIdx + '">' +
            '<span class="squat-opt-num ' + (entry.isDone ? 'is-done' : (entry.isNext ? 'is-next' : '')) + '">' +
              (entry.isDone ? iconCheck() : '#' + item.id) +
            '</span>' +
            '<div class="squat-opt-info">' +
              '<div class="squat-opt-title-row">' +
                '<strong>' + (entry.isDone ? '#' + item.id + ' ' : '') + escapeHtml(item.lift) + '</strong>' +
                (isSelected ? '<span class="badge badge-blue">Valittu</span>' : '') +
                (entry.isNext && !isSelected ? '<span class="badge badge-green">Seuraava</span>' : '') +
                (entry.isDone ? '<span class="badge badge-neutral">Tehty' + (entry.loggedDate && entry.loggedDate !== 'tehty' ? ' ' + escapeHtml(formatDateFi(entry.loggedDate)) : '') + '</span>' : '') +
              '</div>' +
              '<div class="squat-opt-sets tabular">' + escapeHtml(setsSummary) + '</div>' +
              (item.note ? '<div class="squat-opt-note">' + escapeHtml(item.note) + '</div>' : '') +
            '</div>' +
          '</button>' +
          '<div class="squat-opt-foot">' +
            '<button type="button" class="squat-mark-btn" data-squat-mark-upto="' + item.id + '">' +
              (Number(item.id) === squatStatus.effectiveUpTo ? 'Merkitty tehdyksi tähän asti ✓' : 'Merkitse tehdyksi #' + item.id + ' asti') +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    return (
      '<div class="workout-modal-backdrop" id="squat-picker-modal" role="dialog" aria-modal="true" aria-label="Valitse kyykkyohjelman harjoitus">' +
        '<div class="workout-modal-sheet">' +
          '<div class="workout-modal-top">' +
            '<h3>Kyykkyohjelma (10–30)</h3>' +
            '<button type="button" class="workout-modal-close" id="close-squat-picker-btn" aria-label="Sulje">✕</button>' +
          '</div>' +
          '<div class="squat-modal-bar">' +
            '<div class="squat-modal-status">' +
              (squatStatus.effectiveUpTo > 0
                ? 'Tehty <strong>#' + squatStatus.effectiveUpTo + '</strong> asti' + (squatStatus.nextItem ? ' · Seuraava: <strong>#' + squatStatus.nextItem.id + ' ' + escapeHtml(squatStatus.nextItem.lift) + '</strong>' : ' · Ohjelma valmis!')
                : 'Napauta harjoitusta valitaksesi sen, tai merkitse missä kohtaa olet menossa.') +
            '</div>' +
            '<div class="squat-modal-controls">' +
              (doneCount > 0
                ? '<button type="button" class="btn btn-secondary btn-sm" id="toggle-squat-completed-btn">' +
                    (showDone ? 'Piilota tehdyt (' + doneCount + ')' : 'Näytä tehdyt (' + doneCount + ')') +
                  '</button>'
                : '') +
              (squatStatus.manualUpTo > 0
                ? '<button type="button" class="btn btn-ghost btn-sm" id="reset-squat-upto-btn">Nollaa merkintä</button>'
                : '') +
            '</div>' +
          '</div>' +
          '<div class="squat-opt-list">' + cardsHtml + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function evaluateReadinessAndCadence(logs, orderedWorkouts) {
    const dayMs = 86400000;
    const nowMs = Date.now();
    const completed = (logs || [])
      .filter((l) => {
        const tot = l.toteutunut || safeParseJson(l.toteutunut_json);
        if (tot && tot.skipped) return false;
        return Boolean(l.suoritettu_pvm);
      })
      .map((l) => ({
        log: l,
        ts: parsePrDateMs(l.suoritettu_pvm)
      }))
      .filter((x) => !isNaN(x.ts))
      .sort((a, b) => b.ts - a.ts);

    const latest = completed.length ? completed[0] : null;
    const daysSinceLast = latest ? Math.max(0, Math.floor((nowMs - latest.ts) / dayMs)) : 0;

    // Viimeisimmän treenin kova kuormitus (RPE >= 9 tai kipu/haaste)
    const lastRpe = latest ? Number(latest.log.rpe_1_10) || 0 : 0;
    const lastChallenge = latest ? String(latest.log.haasteet_kivut || '').trim() : '';
    const hasHighRpeOrPain = Boolean(latest && daysSinceLast <= 7 && (lastRpe >= 9 || lastChallenge.length > 0));

    // Liukuva 14 pv harjoitustahti (2 krt/vko tai vähemmän)
    const logsIn14d = completed.filter((x) => nowMs - x.ts <= 14 * dayMs).length;
    const logsIn30d = completed.filter((x) => nowMs - x.ts <= 30 * dayMs).length;
    const avgPerWeek = Math.round((logsIn14d / 2) * 10) / 10;
    const lowCadence = logsIn30d >= 2 && logsIn14d <= 4 && (orderedWorkouts || []).length >= 2;

    const upcomingOma = (orderedWorkouts || []).find((w) => {
      const t = w.treeni || safeParseJson(w.treeni_json) || {};
      return w.program_id === 'OMA' || t.custom_type === 'oma';
    });

    return {
      hasHistory: completed.length > 0,
      daysSinceLast: daysSinceLast,
      longBreak: Boolean(latest && daysSinceLast >= 8),
      hasHighRpeOrPain: hasHighRpeOrPain,
      lastRpe: lastRpe,
      lastChallenge: lastChallenge,
      lowCadence: lowCadence,
      avgPerWeek: avgPerWeek,
      upcomingOma: upcomingOma || null
    };
  }

  function parseSetPctNum(pctStr) {
    const m = String(pctStr || '').match(/(\d+(?:[.,]\d+)?)/);
    if (!m) return null;
    const v = parseFloat(m[1].replace(',', '.'));
    return isNaN(v) ? null : v;
  }

  function parseSetKgNum(kgStr) {
    const m = String(kgStr || '').match(/(\d+(?:[.,]\d+)?)/);
    if (!m) return null;
    const v = parseFloat(m[1].replace(',', '.'));
    return isNaN(v) ? null : v;
  }

  function computeAiAdjustmentDiff(origExercises, currExercises) {
    const origList = Array.isArray(origExercises) ? origExercises : [];
    const currList = Array.isArray(currExercises) ? currExercises : [];
    let origSetsTotal = 0;
    let currSetsTotal = 0;
    let origPctSum = 0;
    let origPctCount = 0;
    let currPctSum = 0;
    let currPctCount = 0;
    const rows = [];

    const maxLen = Math.max(origList.length, currList.length);
    for (let i = 0; i < maxLen; i++) {
      const oEx = origList[i] || null;
      const cEx = currList[i] || null;
      const oSets = oEx && Array.isArray(oEx.sets) ? oEx.sets : [];
      const cSets = cEx && Array.isArray(cEx.sets) ? cEx.sets : [];
      origSetsTotal += oSets.length;
      currSetsTotal += cSets.length;

      let oPeakPct = null;
      let oPeakKg = null;
      oSets.forEach((s) => {
        const p = parseSetPctNum(s.pct);
        if (p !== null) {
          origPctSum += p;
          origPctCount++;
          if (oPeakPct === null || p > oPeakPct) oPeakPct = p;
        }
        const k = parseSetKgNum(s.weight_kg);
        if (k !== null && (oPeakKg === null || k > oPeakKg)) oPeakKg = k;
      });

      let cPeakPct = null;
      let cPeakKg = null;
      cSets.forEach((s) => {
        const p = parseSetPctNum(s.pct);
        if (p !== null) {
          currPctSum += p;
          currPctCount++;
          if (cPeakPct === null || p > cPeakPct) cPeakPct = p;
        }
        const k = parseSetKgNum(s.weight_kg);
        if (k !== null && (cPeakKg === null || k > cPeakKg)) cPeakKg = k;
      });

      const setsChanged = oSets.length !== cSets.length;
      const pctChanged = oPeakPct !== cPeakPct;
      const kgChanged = oPeakKg !== cPeakKg;
      const repsChanged = JSON.stringify(oSets.map((s) => s.reps)) !== JSON.stringify(cSets.map((s) => s.reps));

      if (setsChanged || pctChanged || kgChanged || repsChanged) {
        rows.push({
          name: (cEx && cEx.name) || (oEx && oEx.name) || ('Liike ' + (i + 1)),
          origSets: oSets.length,
          currSets: cSets.length,
          origPeakPct: oPeakPct !== null ? Math.round(oPeakPct) : null,
          currPeakPct: cPeakPct !== null ? Math.round(cPeakPct) : null,
          origPeakKg: oPeakKg !== null ? Math.round(oPeakKg) : null,
          currPeakKg: cPeakKg !== null ? Math.round(cPeakKg) : null
        });
      }
    }

    const avgPctDelta = (origPctCount > 0 && currPctCount > 0)
      ? Math.round((currPctSum / currPctCount) - (origPctSum / origPctCount))
      : null;

    return {
      origSetsTotal: origSetsTotal,
      currSetsTotal: currSetsTotal,
      setsDelta: currSetsTotal - origSetsTotal,
      avgPctDelta: avgPctDelta,
      rows: rows
    };
  }

  function renderReadinessAndCadenceHtml(logs, orderedWorkouts, activeWorkout) {
    const sig = evaluateReadinessAndCadence(logs, orderedWorkouts);
    let alertsHtml = '';

    // 1. Tauko > 7 päivää
    if (sig.longBreak) {
      alertsHtml +=
        '<div class="smart-signal-card is-warn">' +
          '<div class="smart-signal-body">' +
            '<strong>Tauko edellisestä treenistä (' + sig.daysSinceLast + ' pv)</strong>' +
            '<p class="small">Yli viikon tauon jälkeen suositellaan hallittua paluuta (−5…−8 % tai viimeinen kova sarja pois), jotta tekniikka pysyy puhtaana.</p>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-primary" data-quick-ai-reason="long_break" data-quick-ai-days="' + sig.daysSinceLast + '">Mukauta AI:lla</button>' +
        '</div>';
    }

    // 2. Korkea RPE tai kipu viime treenissä
    if (sig.hasHighRpeOrPain) {
      const detail = (sig.lastRpe >= 9 ? 'RPE ' + sig.lastRpe : '') +
        (sig.lastRpe >= 9 && sig.lastChallenge ? ' · ' : '') +
        (sig.lastChallenge ? sig.lastChallenge : '');
      alertsHtml +=
        '<div class="smart-signal-card is-warn">' +
          '<div class="smart-signal-body">' +
            '<strong>Kova rasitus / huomio viime treenissä</strong>' +
            '<p class="small">Viime lokissa: ' + escapeHtml(detail) + '. Haluatko mukauttaa tätä harjoitusta tilanteen mukaan?</p>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-primary" data-quick-ai-reason="high_rpe" data-quick-ai-note="' + escapeHtml(detail) + '">Mukauta AI:lla</button>' +
        '</div>';
    }

    // 3. Päivän kunto -pikatarkistus & reaaliaikainen AI-mukautus (aina saatavilla)
    const drawerHtml =
      '<details class="athlete-details-drawer ai-readiness-drawer">' +
        '<summary>' + iconSpark() + ' Päivän kunto – Mukauta tämä treeni AI:lla (kipeänä, väsynyt, kolotus…)</summary>' +
        '<form id="ai-adjust-form" class="ai-adjust-form" data-days-since-last="' + sig.daysSinceLast + '">' +
          '<p class="muted small" style="margin-bottom:8px;">Kerro tämän päivän tilanne — Gemini AI säätää tämän harjoituksen prosentit ja sarjat sopiviksi (laskee kilot automaattisesti 1RM:stäsi).</p>' +
          '<div class="ai-reason-chips">' +
            '<button type="button" class="pr-filter-pill" data-ai-reason-chip="sick">Olin kipeänä</button>' +
            '<button type="button" class="pr-filter-pill is-selected" data-ai-reason-chip="tired">Väsynyt tänään</button>' +
            '<button type="button" class="pr-filter-pill" data-ai-reason-chip="long_break">Tauko &gt; 7 pv</button>' +
            '<button type="button" class="pr-filter-pill" data-ai-reason-chip="high_rpe">Kova rasitus / RPE</button>' +
            '<button type="button" class="pr-filter-pill" data-ai-reason-chip="pain">Kolotus / kipu</button>' +
          '</div>' +
          '<div id="ai-pain-area-wrap" class="field hidden" style="margin-top:8px;margin-bottom:0;">' +
            '<label for="ai-pain-area">Mikä alue oireilee?</label>' +
            '<select id="ai-pain-area">' +
              '<option value="polvi">Polvi</option>' +
              '<option value="alaselkä">Alaselkä</option>' +
              '<option value="ranne / kyynärpää">Ranne / kyynärpää</option>' +
              '<option value="olkapää">Olkapää</option>' +
              '<option value="lonkka / nivunen">Lonkka / nivunen</option>' +
              '<option value="muu alue">Muu (tarkenna alle)</option>' +
            '</select>' +
          '</div>' +
          '<div class="field" style="margin-top:8px;margin-bottom:10px;">' +
            '<label for="ai-adjust-note">Lisätieto AI:lle (valinnainen)</label>' +
            '<input id="ai-adjust-note" type="text" placeholder="esim. 3 päivän flunssa takana, otetaan kevyesti">' +
          '</div>' +
          '<button id="ai-adjust-submit-btn" type="submit" class="btn btn-primary btn-block">Mukauta harjoitus AI:lla</button>' +
        '</form>' +
      '</details>';

    return '<div class="smart-readiness-wrap">' + alertsHtml + drawerHtml + '</div>';
  }

  function renderPublicLibraryDrawerHtml() {
    const lib = state.publicLibrary || { blocks: [], programs: [] };
    const blocks = Array.isArray(lib.blocks) ? lib.blocks : [];
    const programs = Array.isArray(lib.programs) ? lib.programs : [];
    const total = blocks.length + programs.length;
    if (!total) return '';

    const blocksHtml = blocks.map((b) => {
      const baseMax = b.ref_max && state.user ? Number(state.user[b.ref_max] || 0) : 0;
      const setsStr = (b.sets || []).map((s) => {
        const m = String(s.pct || '').match(/(\d+(?:[.,]\d+)?)/);
        const pctNum = m ? parseFloat(m[1].replace(',', '.')) : 0;
        const kg = baseMax > 0 && pctNum > 0 ? Math.round((baseMax * pctNum) / 100) : 0;
        return (s.pct ? s.pct + '×' : '') + s.reps + (kg > 0 ? ' (' + kg + ' kg)' : '');
      }).join(' · ');
      return (
        '<div class="club-lib-item">' +
          '<div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;align-items:center;">' +
            '<strong>' + escapeHtml(b.nimi) + '</strong>' +
            '<span class="badge badge-blue">' + escapeHtml(b.kategoria) + '</span>' +
          '</div>' +
          (setsStr ? '<div class="small tabular" style="margin-top:3px;color:var(--tak-navy);">' + escapeHtml(setsStr) + '</div>' : '') +
          (b.valmentajan_ohje ? '<div class="muted small" style="margin-top:2px;">' + escapeHtml(b.valmentajan_ohje) + '</div>' : '') +
        '</div>'
      );
    }).join('');

    const progsHtml = programs.map((p) =>
      '<div class="club-lib-item">' +
        '<div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;align-items:center;">' +
          '<strong>' + escapeHtml(p.harjoitus_nimi || p.program_id) + '</strong>' +
          '<span class="badge badge-navy">' + escapeHtml(p.ryhma || 'Seura') + '</span>' +
        '</div>' +
        (p.raakateksti ? '<pre class="club-lib-pre">' + escapeHtml(p.raakateksti) + '</pre>' : '') +
      '</div>'
    ).join('');

    return (
      '<details class="skip-workout-drawer club-library-drawer">' +
        '<summary>Seuran liike- ja ohjelmakirjasto (' + total + ')</summary>' +
        '<div style="margin-top:10px;">' +
          '<p class="muted small" style="margin-bottom:8px;">Valmentajien yleisesti urheilijoille jakamat liikeohjelmat (kilot laskettu 1RM-maksimeistasi) ja ohjelmapohjat.</p>' +
          (blocks.length ? '<div class="club-lib-list">' + blocksHtml + '</div>' : '') +
          (programs.length ? '<div class="club-lib-list" style="margin-top:8px;">' + progsHtml + '</div>' : '') +
        '</div>' +
      '</details>'
    );
  }

  function renderWorkoutsPanel() {
    const container = document.getElementById('panel-workouts');
    const orderedWorkouts = orderWorkoutsWithCustomSlots(state.workouts);
    const grpSettings = state.groupSettings || {
      oma_harjoitus_tila: 'rytmi_3_4',
      oma_harjoitus_ohje: '',
      kyykkyohjelma_kaytossa: true,
      seuraava_kisa: ''
    };
    const omaMode = String(grpSettings.oma_harjoitus_tila || 'rytmi_3_4').toLowerCase();

    const cadenceInfo = computeOmaCadence(state.logs);
    const readinessSig = evaluateReadinessAndCadence(state.logs, orderedWorkouts);
    const showOmaDue = omaMode === 'rytmi_3_4' && cadenceInfo.isDue && !readinessSig.lowCadence;

    let omaBannerHtml = '';
    if (omaMode !== 'pois') {
      omaBannerHtml =
        '<div class="oma-banner ' + (showOmaDue ? 'is-due' : '') + '">' +
          '<div>' +
            '<strong style="font-size:0.9rem;color:var(--tak-navy);">' +
              (omaMode === 'vapaa' ? 'Oma harjoitus (vapaavalintainen)' : 'Oma harjoitus (rytmi 3–4 : 1)') +
            '</strong>' +
            '<div class="muted small tabular">' +
              (omaMode === 'vapaa'
                ? escapeHtml(grpSettings.oma_harjoitus_ohje || 'Voit halutessasi lisätä oman harjoituksen treenilistallesi.')
                : (readinessSig.lowCadence
                    ? 'Harjoitustahti ~<strong>' + readinessSig.avgPerWeek + ' krt/vko</strong> (viim. 2 vko) — pidä fokus ryhmän runko-ohjelmassa, Oma harjoitus kannattaa jättää nyt väliin.'
                    : 'Ryhmän treenejä edellisen oman jälkeen: <strong>' + cadenceInfo.tomaSinceOma + '</strong>' +
                      (showOmaDue ? ' · <strong>Nyt hyvä väli omalle harjoitukselle!</strong>' : ''))) +
            '</div>' +
          '</div>' +
          '<button type="button" id="toggle-oma-builder-btn" class="btn ' + (state.omaBuilderOpen ? 'btn-secondary' : (readinessSig.lowCadence ? 'btn-secondary' : 'btn-primary')) + ' btn-sm">' +
            (state.omaBuilderOpen ? 'Sulje apuri' : '+ Suunnittele Oma harjoitus') +
          '</button>' +
        '</div>';
    }

    const omaBuilderHtml = (omaMode !== 'pois' && state.omaBuilderOpen)
      ? renderOmaBuilderHtml(orderedWorkouts, state.logs, state.user)
      : '';

    if (!orderedWorkouts.length) {
      container.innerHTML =
        omaBannerHtml +
        omaBuilderHtml +
        '<div class="card empty-state">' +
          '<h3>Ei julkaistuja treenejä juuri nyt</h3>' +
          '<p>Kun valmentaja julkaisee sinulle uuden harjoituksen' + (omaMode !== 'pois' ? ' tai lisäät yltä <strong>Oman harjoituksen</strong>' : '') + ', se ilmestyy tänne.</p>' +
        '</div>' +
        renderPublicLibraryDrawerHtml();
      bindOmaBuilderEvents(orderedWorkouts);
      return;
    }

    const activeWorkout =
      orderedWorkouts.find((w) => w.workout_id === state.selectedWorkoutId) || orderedWorkouts[0];
    state.selectedWorkoutId = activeWorkout.workout_id;

    const workoutData = activeWorkout.treeni || safeParseJson(activeWorkout.treeni_json) || {
      title: activeWorkout.workout_id,
      exercises: []
    };
    const exercises = Array.isArray(workoutData.exercises) ? workoutData.exercises : [];
    const draft = getOrCreateWorkoutDraft(activeWorkout.workout_id, exercises);
    const hasCompToggle = Boolean(workoutData.competition_toggle);
    const isCompeting = hasCompToggle ? (draft._competing !== false) : false;
    const isExVisible = (ex) => !(hasCompToggle && isCompeting && ex.only_non_competitors);

    let totalSets = 0;
    let doneSets = 0;
    let skippedSets = 0;
    let visibleExCount = 0;
    exercises.forEach((ex, exIdx) => {
      if (!isExVisible(ex)) return;
      visibleExCount++;
      (draft[exIdx] || []).forEach((s) => {
        totalSets++;
        if (s.done) doneSets++;
        if (s.skipped) skippedSets++;
      });
    });
    const handledSets = doneSets + skippedSets;
    const pctDone = totalSets > 0 ? Math.round((handledSets / totalSets) * 100) : 0;

    let html = omaBannerHtml + omaBuilderHtml;

    // Valitsin jos useampia julkaistuja treenejä (ilman päivämääriä — urheilija tekee omassa tahdissaan)
    if (orderedWorkouts.length > 1) {
      html += '<div class="workout-tabs">';
      orderedWorkouts.forEach((w) => {
        const t = w.treeni || safeParseJson(w.treeni_json) || {};
        const isActive = w.workout_id === activeWorkout.workout_id;
        const isOma = w.program_id === 'OMA' || t.custom_type === 'oma';
        html +=
          '<button type="button" class="workout-tab-pill ' + (isActive ? 'is-active' : '') + '" data-select-workout="' + escapeHtml(w.workout_id) + '">' +
            (isOma ? '★ ' : '') + escapeHtml(t.title || w.workout_id) +
          '</button>';
      });
      html += '</div>';
    }

    // Hero-kortti
    const hasAiBackup = Boolean(workoutData.ai_backup && Array.isArray(workoutData.ai_backup.exercises));
    html +=
      '<article class="workout-hero">' +
        '<div class="workout-hero-top">' +
          '<h2>' + escapeHtml(workoutData.title || activeWorkout.workout_id) + '</h2>' +
          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">' +
            (hasAiBackup ? '<span class="badge badge-amber">AI-mukautettu</span>' : '') +
            '<span class="badge badge-green">' + escapeHtml(activeWorkout.tila || 'Julkaistu') + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="workout-hero-meta tabular">' +
          '<span>Tunnus: ' + escapeHtml(activeWorkout.workout_id) + '</span>' +
          '<span>Liikkeitä: ' + visibleExCount + '</span>' +
        '</div>' +
        '<div class="progress-wrap">' +
          '<div class="progress-labels tabular">' +
            '<span>Sarjojen edistyminen</span>' +
            '<span>' + doneSets + ' tehty' + (skippedSets ? ' · ' + skippedSets + ' ohitettu' : '') + ' / ' + totalSets + ' sarjaa (' + pctDone + '%)</span>' +
          '</div>' +
          '<div class="progress-track"><div class="progress-fill" style="width:' + pctDone + '%"></div></div>' +
        '</div>' +
      '</article>';

    // Kisaan / En kisaa -valitsin (esim. Harjoitus 11.1.)
    if (hasCompToggle) {
      html +=
        '<section class="card" style="padding:12px 14px;border-left:4px solid var(--tak-navy);">' +
          '<div style="font-size:0.84rem;font-weight:700;color:var(--tak-navy);margin-bottom:8px;">Osallistutko 9.1. kisaan?</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
            '<button type="button" class="btn btn-sm ' + (isCompeting ? 'btn-primary' : 'btn-secondary') + '" data-competition-toggle="yes">Kyllä – nostan kisassa (vain Sikakyykky)</button>' +
            '<button type="button" class="btn btn-sm ' + (!isCompeting ? 'btn-primary' : 'btn-secondary') + '" data-competition-toggle="no">En kisaa (koko treeni + Sikakyykky)</button>' +
          '</div>' +
        '</section>';
    }

    // Jos treeniä on mukautettu AI:lla: näytä tarkka ennen -> jälkeen -erittely, varmuus ja palautusnappi
    if (hasAiBackup) {
      const diff = computeAiAdjustmentDiff(workoutData.ai_backup.exercises || [], exercises || []);
      const meta = workoutData.ai_meta || {};
      const confKey = String(meta.confidence || 'keskitaso').toLowerCase();
      const confMap = {
        korkea: { label: 'Varmuus: Korkea', cls: 'badge-green' },
        keskitaso: { label: 'Varmuus: Keskitaso', cls: 'badge-amber' },
        matala: { label: 'Varmuus: Matala', cls: 'badge-red' }
      };
      const confInfo = confMap[confKey] || confMap.keskitaso;
      const setsDeltaTxt = diff.setsDelta === 0
        ? diff.currSetsTotal + ' sarjaa (ei muutosta)'
        : diff.origSetsTotal + ' → ' + diff.currSetsTotal + ' sarjaa (' + (diff.setsDelta > 0 ? '+' : '') + diff.setsDelta + ')';
      const pctDeltaTxt = diff.avgPctDelta !== null
        ? 'Keskikuorma: ' + (diff.avgPctDelta > 0 ? '+' : '') + diff.avgPctDelta + ' %-yks.'
        : '';

      html +=
        '<section class="ai-diff-card">' +
          '<div class="ai-diff-head">' +
            '<div class="ai-diff-title-wrap">' +
              iconSpark() +
              '<strong>AI-mukautuksen yhteenveto</strong>' +
              '<span class="badge ' + confInfo.cls + '">' + confInfo.label + '</span>' +
            '</div>' +
            '<button type="button" id="revert-ai-adjust-btn" class="btn btn-sm btn-secondary">Palauta alkuperäinen</button>' +
          '</div>' +
          '<div class="ai-diff-metrics tabular">' +
            '<span>Sarjat: <strong>' + escapeHtml(setsDeltaTxt) + '</strong></span>' +
            (pctDeltaTxt ? '<span>' + escapeHtml(pctDeltaTxt) + '</span>' : '') +
            (meta.logs_used !== undefined ? '<span>Lokeja pohjalla: ' + Number(meta.logs_used) + ' kpl</span>' : '') +
          '</div>' +
          (activeWorkout.ai_muutokset
            ? '<p class="ai-diff-summary">' + escapeHtml(activeWorkout.ai_muutokset) + '</p>'
            : '') +
          (meta.confidence_reason
            ? '<div class="ai-diff-meta-line"><strong>Perustelu:</strong> ' + escapeHtml(meta.confidence_reason) + '</div>'
            : '') +
          (meta.data_gaps
            ? '<div class="ai-diff-meta-line ai-diff-gap"><strong>Puuttuva tieto / oletukset:</strong> ' + escapeHtml(meta.data_gaps) + '</div>'
            : '') +
          (diff.rows.length
            ? '<details class="ai-diff-details">' +
                '<summary>Näytä muutokset liikkeittäin (' + diff.rows.length + ')</summary>' +
                '<ul class="ai-diff-list tabular">' +
                  diff.rows.map((r) => {
                    const parts = [];
                    if (r.origSets !== r.currSets) {
                      parts.push('sarjat ' + r.origSets + ' → ' + r.currSets);
                    }
                    if (r.origPeakPct !== null && r.currPeakPct !== null && (r.origPeakPct !== r.currPeakPct || r.origPeakKg !== r.currPeakKg)) {
                      parts.push(
                        'huippu ' + r.origPeakPct + '%' + (r.origPeakKg ? ' (' + r.origPeakKg + ' kg)' : '') +
                        ' → ' + r.currPeakPct + '%' + (r.currPeakKg ? ' (' + r.currPeakKg + ' kg)' : '')
                      );
                    } else if (r.origPeakKg && r.currPeakKg && r.origPeakKg !== r.currPeakKg) {
                      parts.push('huippu ' + r.origPeakKg + ' kg → ' + r.currPeakKg + ' kg');
                    }
                    return '<li><strong>' + escapeHtml(r.name) + ':</strong> ' + escapeHtml(parts.join(' · ') || 'toistoja/kuormaa säädetty') + '</li>';
                  }).join('') +
                '</ul>' +
              '</details>'
            : '') +
        '</section>';
    } else if (activeWorkout.ai_muutokset) {
      // Koskematon perusohjelma: oletuksena suljettu AI-vinkit -haitari
      html +=
        '<details class="ai-summary-card ai-summary-accordion">' +
          '<summary class="ai-summary-head">' +
            '<span class="ai-summary-head-left">' + iconSpark() + '<span>AI-vinkit tähän harjoitukseen (perusohjelma)</span></span>' +
            '<span class="ai-summary-chevron" aria-hidden="true">' + iconChevron() + '</span>' +
          '</summary>' +
          '<p>' + escapeHtml(activeWorkout.ai_muutokset) + '</p>' +
        '</details>';
    }

    // Päivän kunto -tarkistus & reaaliaikainen AI-kevennys
    html += renderReadinessAndCadenceHtml(state.logs || [], orderedWorkouts, activeWorkout);

    const visibleExercisesCount = exercises.filter((ex) => isExVisible(ex)).length;
    const hasAnyNotes = exercises.some((ex) => isExVisible(ex) && (ex.coach_note || ex.ai_note));
    const squatStatus = getSquatProgramStatus(state.logs || [], state.user && state.user.athlete_id);

    // Kompakti yläpalkki: liikkeiden määrä + Valmentajan & AI-huomioiden kytkin
    html +=
      '<div class="workout-view-toolbar">' +
        '<span class="workout-view-count">Liikkeet (' + visibleExercisesCount + ')</span>' +
        (hasAnyNotes
          ? '<button type="button" id="toggle-exercise-notes-btn" class="notes-toggle-pill ' + (state.showExerciseNotes ? 'is-on' : '') + '" aria-pressed="' + (state.showExerciseNotes ? 'true' : 'false') + '">' +
              '<span class="notes-toggle-dot" aria-hidden="true"></span>' +
              '<span>Ohjeet &amp; AI-huomiot</span>' +
            '</button>'
          : '') +
      '</div>';

    // Suljettavat liikekortit (oletuksena suljettu) + tiiviit sarjarivit
    let displayOrder = 0;
    let totalMisses = 0;
    const missDetails = [];
    exercises.forEach((ex, exIdx) => {
      if (!isExVisible(ex)) return;
      displayOrder++;
      const hasSquatPicker = isSquatPickerExercise(ex);
      const selectedSquatId = draft._squatSelection && draft._squatSelection[exIdx] ? draft._squatSelection[exIdx] : '';
      const selectedSquat = selectedSquatId ? getSquatProgramItem(selectedSquatId) : null;
      const effRefMax = selectedSquat ? selectedSquat.ref_max : ex.ref_max;
      const refLabel = effRefMax ? formatLiftName(effRefMax) : '';
      const refMaxVal = effRefMax && state.user[effRefMax] ? state.user[effRefMax] + ' kg' : '';
      const exSets = draft[exIdx] || [];
      const displayName = selectedSquat
        ? ('Kyykky #' + selectedSquat.id + ': ' + selectedSquat.lift + (selectedSquat.note ? ' (' + selectedSquat.note + ')' : ''))
        : (ex.name || 'Liike');

      const exTotal = exSets.length;
      let exDone = 0;
      let exHandled = 0;
      exSets.forEach((s, sIdx) => {
        if (s.done) exDone++;
        if (s.done || s.skipped) exHandled++;
        const m = Math.max(0, Number(s.misses) || 0);
        if (m > 0) {
          totalMisses += m;
          missDetails.push(displayName + ' (Sarja ' + (sIdx + 1) + ': ' + m + ')');
        }
      });
      const exComplete = exTotal > 0 && exHandled === exTotal;
      const collapseKey = activeWorkout.workout_id + ':' + exIdx;
      const isCollapsed = state.exerciseCollapsed[collapseKey] !== undefined
        ? Boolean(state.exerciseCollapsed[collapseKey])
        : true;

      html +=
        '<section class="exercise-card ' + (isCollapsed ? 'is-collapsed' : '') + (exComplete ? ' is-complete' : '') + '">' +
          '<button type="button" class="exercise-header-btn" data-toggle-exercise="' + exIdx + '" aria-expanded="' + (!isCollapsed ? 'true' : 'false') + '">' +
            '<div class="exercise-title-group">' +
              '<span class="exercise-order ' + (exComplete ? 'is-complete' : '') + '">' +
                (exComplete ? iconCheck() : escapeHtml(String(hasCompToggle ? displayOrder : (ex.order || exIdx + 1)))) +
              '</span>' +
              '<div class="exercise-title-text">' +
                '<h3 class="exercise-name">' + escapeHtml(displayName) + '</h3>' +
                (!isCollapsed && refLabel
                  ? '<p class="exercise-ref tabular">Viitemaksimi: ' + escapeHtml(refLabel) + (refMaxVal ? ' (' + escapeHtml(refMaxVal) + ')' : '') + '</p>'
                  : '') +
              '</div>' +
            '</div>' +
            '<div class="exercise-header-right tabular">' +
              '<span class="exercise-progress-pill ' + (exComplete ? 'is-complete' : '') + '">' + exDone + '/' + exTotal + '</span>' +
              '<span class="exercise-chevron ' + (isCollapsed ? 'is-collapsed' : 'is-open') + '" aria-hidden="true">' + iconChevron() + '</span>' +
            '</div>' +
          '</button>';

      if (!isCollapsed) {
        html += '<div class="exercise-body">';

        if (hasSquatPicker) {
          const nextSq = squatStatus.nextItem;
          html +=
            '<div class="squat-picker-box">' +
              '<div class="squat-picker-box-info">' +
                '<div class="squat-picker-box-label">Kyykkyohjelma (10–30)' +
                  (squatStatus.effectiveUpTo > 0 ? ' · <span class="squat-done-hint">Tehty #' + squatStatus.effectiveUpTo + ' asti</span>' : '') +
                '</div>' +
                '<div class="squat-picker-box-current">' +
                  (selectedSquat
                    ? '<strong>#' + selectedSquat.id + ' ' + escapeHtml(selectedSquat.lift) + '</strong>' + (selectedSquat.note ? ' · ' + escapeHtml(selectedSquat.note) : '')
                    : (nextSq
                        ? 'Seuraava vuorossa: <strong>#' + nextSq.id + ' ' + escapeHtml(nextSq.lift) + '</strong>'
                        : 'Valitse kyykkyharjoitus listalta')) +
                '</div>' +
              '</div>' +
              '<button type="button" class="btn btn-primary btn-sm squat-picker-open-btn" data-open-squat-picker="' + exIdx + '">' +
                (selectedSquat ? 'Vaihda' : 'Valitse kyykky') +
              '</button>' +
            '</div>';
        }

        if (state.showExerciseNotes && (ex.coach_note || ex.ai_note)) {
          html += '<div class="note-stack">';
          if (ex.coach_note) {
            html +=
              '<div class="coach-note-box">' +
                '<span class="note-label">Valmentaja</span>' +
                escapeHtml(ex.coach_note) +
              '</div>';
          }
          if (ex.ai_note) {
            html +=
              '<div class="ai-note-box">' +
                '<span class="note-label">AI-huomio</span>' +
                escapeHtml(ex.ai_note) +
              '</div>';
          }
          html += '</div>';
        }

        html += '<div class="set-list">';
        exSets.forEach((s, sIdx) => {
          const key = exIdx + ':' + sIdx;
          const isDone = Boolean(s.done);
          const isSkipped = Boolean(s.skipped);
          const misses = Math.max(0, Number(s.misses) || 0);
          const isEditing = state.editingSetKey === key;
          const isMenuOpen = state.openSetMenuKey === key;
          const isModified = !s.extra && (
            String(s.reps || '') !== String(s.planned_reps || '') ||
            String(s.weight_kg || '') !== String(s.planned_weight_kg || '')
          );
          const repsStr = String(s.reps || '');
          const weightStr = String(s.weight_kg || '');
          const repsCh = Math.min(13, Math.max(6, repsStr.length + 2));
          const rowCls = 'set-row is-compact' + (isDone ? ' is-done' : '') + (isSkipped ? ' is-skipped' : '') + (isMenuOpen ? ' has-menu-open' : '');

          html +=
            '<div class="' + rowCls + '" data-set-row="' + key + '">' +
              '<div class="set-compact-main">' +
                '<div class="set-left">' +
                  '<button type="button" class="set-check-btn is-compact" data-toggle-set="' + key + '" aria-pressed="' + (isDone ? 'true' : 'false') + '" aria-label="Kuittaa sarja ' + (sIdx + 1) + '">' +
                    iconCheck() +
                  '</button>' +
                  '<div class="set-label-line tabular">' +
                    '<span class="set-num">' + (sIdx + 1) + '.</span>' +
                    (s.pct ? '<span class="set-pct">' + escapeHtml(String(s.pct)) + '</span>' : '') +
                    (s.extra ? '<span class="badge badge-blue">Lisä</span>' : '') +
                    (isSkipped ? '<span class="badge badge-gold">Ohitettu</span>' : '') +
                    (misses > 0 ? '<span class="badge badge-red">' + misses + (misses === 1 ? ' pummi' : ' pummia') + '</span>' : '') +
                    (isModified && !isSkipped ? '<span class="badge badge-neutral">Muokattu</span>' : '') +
                  '</div>' +
                '</div>' +
                '<div class="set-compact-right tabular">' +
                  (isEditing
                    ? '<div class="set-inline-editor">' +
                        '<input type="text" inputmode="text" class="set-inline-input is-reps tabular" style="width:' + repsCh + 'ch" data-edit-reps="' + key + '" value="' + escapeHtml(repsStr) + '" placeholder="toistot" aria-label="Toistot">' +
                        '<input type="number" step="0.5" min="0" max="400" inputmode="decimal" class="set-inline-input is-weight tabular" data-edit-weight="' + key + '" value="' + escapeHtml(weightStr) + '" placeholder="kg" aria-label="Paino kg">' +
                        '<button type="button" class="set-inline-ok" data-finish-edit-set>OK</button>' +
                      '</div>'
                    : '<button type="button" class="set-inline-val is-reps" data-start-edit-set="' + key + '" data-focus-field="reps" title="Napauta muokataksesi toistoja">' +
                        escapeHtml(repsStr || '–') +
                      '</button>' +
                      '<button type="button" class="set-inline-val is-weight" data-start-edit-set="' + key + '" data-focus-field="weight" title="Napauta muokataksesi kiloja">' +
                        (weightStr ? escapeHtml(weightStr) + ' kg' : '– kg') +
                      '</button>') +
                  '<div class="set-menu-wrap">' +
                    '<button type="button" class="set-menu-btn" data-toggle-set-menu="' + key + '" aria-expanded="' + (isMenuOpen ? 'true' : 'false') + '" aria-label="Sarjan toiminnot">⋮</button>' +
                    (isMenuOpen
                      ? '<div class="set-menu-popover" role="menu">' +
                          '<button type="button" class="set-menu-item is-danger" data-miss-inc="' + key + '">Pummi (+1)</button>' +
                          (misses > 0
                            ? '<button type="button" class="set-menu-item" data-miss-dec="' + key + '">Vähennä pummi (−1)</button>'
                            : '') +
                          '<button type="button" class="set-menu-item" data-start-edit-set="' + key + '" data-focus-field="weight">Muokkaa toistot / kg</button>' +
                          '<button type="button" class="set-menu-item" data-skip-set="' + key + '">' + (isSkipped ? 'Palauta sarja' : 'Ohita sarja') + '</button>' +
                          (s.extra
                            ? '<button type="button" class="set-menu-item is-danger" data-remove-set="' + key + '">Poista lisäsarja</button>'
                            : '') +
                        '</div>'
                      : '') +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>';
        });
        html += '</div>';
        html += '<button type="button" class="add-set-btn" data-add-set="' + exIdx + '">+ Lisää sarja</button>';
        html += '</div>';
      }

      html += '</section>';
    });

    // Yksi selkeä lopetusnappi -> avaa kirjausmodaalin
    html +=
      '<div class="finish-workout-bar">' +
        '<button type="button" id="open-log-modal-btn" class="btn btn-accent btn-block finish-workout-cta">' +
          'Viimeistele ja tallenna treeni' + (totalSets > 0 ? ' (' + doneSets + '/' + totalSets + ' sarjaa)' : '') +
        '</button>' +
      '</div>';

    // Kirjausmodaali (avautuu napista)
    if (state.logModalOpen) {
      html +=
        '<div class="workout-modal-backdrop" id="workout-log-modal" role="dialog" aria-modal="true" aria-label="Kirjaa treeni valmiiksi">' +
          '<div class="workout-modal-sheet">' +
            '<div class="workout-modal-top">' +
              '<h3>Kirjaa treeni valmiiksi</h3>' +
              '<button type="button" class="workout-modal-close" id="close-log-modal-btn" aria-label="Sulje">✕</button>' +
            '</div>' +
            renderLogFormHtml(activeWorkout, workoutData, doneSets, totalSets, skippedSets, totalMisses, missDetails) +
          '</div>' +
        '</div>';
    }

    // Kyykkyohjelman (10–30) tyylitelty mobiilivalitsin
    if (state.squatPickerExIdx !== null && state.squatPickerExIdx !== undefined) {
      const sqExIdx = Number(state.squatPickerExIdx);
      const curSqId = draft._squatSelection && draft._squatSelection[sqExIdx] ? draft._squatSelection[sqExIdx] : '';
      html += renderSquatPickerModalHtml(sqExIdx, curSqId, squatStatus, state.user);
    }

    // Koko harjoituksen ohittaminen
    html +=
      '<details class="skip-workout-drawer" id="skip-workout-drawer">' +
        '<summary>Etkö tee tätä harjoitusta? Ohita harjoitus…</summary>' +
        '<form id="skip-workout-form" style="margin-top:10px;">' +
          '<p class="muted small">Ohitettu harjoitus siirtyy pois aktiivisesta listasta ja kirjautuu historiaan valmentajalle näkyvällä syyllä.</p>' +
          '<div class="skip-reason-chips">' +
            '<button type="button" class="skip-reason-chip" data-skip-preset="Kevennys / kevyt viikko">Kevennys / kevyt viikko</button>' +
            '<button type="button" class="skip-reason-chip" data-skip-preset="Sairastuminen / flunssa">Sairastuminen</button>' +
            '<button type="button" class="skip-reason-chip" data-skip-preset="Aikataulu / matka">Aikataulu</button>' +
          '</div>' +
          '<div class="field">' +
            '<label for="skip-workout-reason">Syy ohitukselle</label>' +
            '<input id="skip-workout-reason" type="text" placeholder="esim. Olen jo keventänyt ennen kisoja" required>' +
          '</div>' +
          '<button id="skip-workout-btn" type="submit" class="btn btn-secondary btn-block">Merkitse harjoitus ohitetuksi</button>' +
        '</form>' +
      '</details>' +
      renderPublicLibraryDrawerHtml();

    const prevTabsEl = container.querySelector('.workout-tabs');
    const prevTabsScrollLeft = prevTabsEl ? prevTabsEl.scrollLeft : null;

    container.innerHTML = html;

    const newTabsEl = container.querySelector('.workout-tabs');
    if (newTabsEl) {
      if (prevTabsScrollLeft !== null) {
        newTabsEl.scrollLeft = prevTabsScrollLeft;
      }
      const activePill = newTabsEl.querySelector('.workout-tab-pill.is-active');
      if (activePill) {
        const pillLeft = activePill.offsetLeft;
        const pillRight = pillLeft + activePill.offsetWidth;
        const viewLeft = newTabsEl.scrollLeft;
        const viewRight = viewLeft + newTabsEl.clientWidth;
        if (pillLeft < viewLeft + 12 || pillRight > viewRight - 12) {
          newTabsEl.scrollLeft = Math.max(0, pillLeft - Math.round((newTabsEl.clientWidth - activePill.offsetWidth) / 2));
        }
      }
    }

    bindOmaBuilderEvents(orderedWorkouts);
    bindWorkoutEvents(activeWorkout, workoutData, draft);
  }

  /* ==========================================================================
   * 5B. OMA HARJOITUS -APURI (TOMAN 3-4:1 RYTMI + KAUSIPROGRESSIO + KONTEKSTI)
   * ========================================================================== */

  const TOMA_PHASES = [
    { id: 'loka', name: 'Lokakuu', pctLabel: '65–75 %', mainReps: '4', auxReps: '8–10', pcts: [65, 70, 75] },
    { id: 'marras', name: 'Marraskuu', pctLabel: '75–85 %', mainReps: '3', auxReps: '6–8', pcts: [75, 80, 85] },
    { id: 'joulu', name: 'Joulukuu', pctLabel: '85–93 %', mainReps: '2', auxReps: '5–7', pcts: [85, 89, 92] },
    { id: 'tammi', name: 'Tammikuu', pctLabel: '93–100 %', mainReps: '1', auxReps: '4–6', pcts: [90, 95, 98] }
  ];

  const OMA_TEMPLATES = [
    { id: 'tekniikka', label: 'Lajitekniikka & allemenot' },
    { id: 'kevyt', label: 'Kevyt palauttava & liikkuvuus' },
    { id: 'voima', label: 'Voima (kyykky & veto)' },
    { id: 'toma', label: 'Toman esimerkki' }
  ];

  function getDefaultTomaPhaseId() {
    const m = new Date().getMonth() + 1;
    if (m === 10) return 'loka';
    if (m === 11) return 'marras';
    if (m === 12) return 'joulu';
    return 'tammi';
  }

  function orderWorkoutsWithCustomSlots(workouts) {
    const list = Array.isArray(workouts) ? workouts.slice() : [];
    const regular = [];
    const custom = [];
    list.forEach((w) => {
      const t = w.treeni || safeParseJson(w.treeni_json) || {};
      if (t && t.slot_after_workout_id !== undefined) {
        custom.push({ w: w, after: String(t.slot_after_workout_id || '') });
      } else {
        regular.push(w);
      }
    });
    const result = regular.slice();
    custom.forEach((item) => {
      if (item.after === '__start__') {
        result.unshift(item.w);
      } else {
        const idx = result.findIndex((x) => x.workout_id === item.after);
        if (idx !== -1) {
          result.splice(idx + 1, 0, item.w);
        } else {
          result.push(item.w);
        }
      }
    });
    return result;
  }

  function computeOmaCadence(logs) {
    const list = Array.isArray(logs) ? logs : [];
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      const actual = l.toteutunut || safeParseJson(l.toteutunut_json);
      if (actual && actual.skipped) continue;
      const title = String((actual && actual.title) || l.workout_id || '').toLowerCase();
      if (title.includes('oma') || String(l.workout_id || '').toUpperCase().startsWith('OMA-')) {
        break;
      }
      count++;
    }
    return { tomaSinceOma: count, isDue: count >= 3 };
  }

  function detectWorkoutTags(exercises) {
    const text = (exercises || []).map((e) => String(e.name || '')).join(' ').toLowerCase();
    const tags = [];
    if (/tempau|vala|allemeno/.test(text)) tags.push('Tempaus');
    if (/rive|rinnalle|työntö|ylöstyöntö|saksi/.test(text)) tags.push('Rive / Työntö');
    if (/kyykky/.test(text)) tags.push('Kyykky');
    if (/mave|maastaveto|veto|irrotus/.test(text)) tags.push('Maastaveto / Vedot');
    if (/penkki|punnerrus|vauhtipunnerrus/.test(text)) tags.push('Penkki / Punnerrus');
    if (/liikkuv|gampei|lapa|pull over|venyt/.test(text)) tags.push('Liikkuvuus / Huolto');
    return tags;
  }

  function getAdjacentWorkoutsForSlot(orderedWorkouts, logs, slotAfterId) {
    let prevInfo = null;
    let nextInfo = null;

    const regular = orderedWorkouts.filter((w) => {
      const t = w.treeni || safeParseJson(w.treeni_json) || {};
      return !(t && t.custom_type === 'oma');
    });

    if (slotAfterId === '__start__') {
      // Edellinen = viimeisin tehty treeniloki
      const lastDone = (logs || []).find((l) => {
        const a = l.toteutunut || safeParseJson(l.toteutunut_json);
        return !(a && a.skipped);
      });
      if (lastDone) {
        const a = lastDone.toteutunut || safeParseJson(lastDone.toteutunut_json) || {};
        prevInfo = {
          title: (a.title || lastDone.workout_id) + ' (' + formatDateFi(lastDone.suoritettu_pvm) + ')',
          exercises: a.exercises || [],
          tags: detectWorkoutTags(a.exercises || [])
        };
      }
      if (regular.length) {
        const nt = regular[0].treeni || safeParseJson(regular[0].treeni_json) || {};
        nextInfo = {
          title: nt.title || regular[0].workout_id,
          exercises: nt.exercises || [],
          tags: detectWorkoutTags(nt.exercises || [])
        };
      }
    } else {
      const idx = regular.findIndex((w) => w.workout_id === slotAfterId);
      const prevWk = idx !== -1 ? regular[idx] : regular[regular.length - 1];
      const nextWk = idx !== -1 && idx + 1 < regular.length ? regular[idx + 1] : null;
      if (prevWk) {
        const pt = prevWk.treeni || safeParseJson(prevWk.treeni_json) || {};
        prevInfo = {
          title: pt.title || prevWk.workout_id,
          exercises: pt.exercises || [],
          tags: detectWorkoutTags(pt.exercises || [])
        };
      }
      if (nextWk) {
        const nt = nextWk.treeni || safeParseJson(nextWk.treeni_json) || {};
        nextInfo = {
          title: nt.title || nextWk.workout_id,
          exercises: nt.exercises || [],
          tags: detectWorkoutTags(nt.exercises || [])
        };
      }
    }

    return { prevInfo: prevInfo, nextInfo: nextInfo };
  }

  function buildContextAdvice(prevInfo, nextInfo, user) {
    const advice = [];
    const prevTags = prevInfo ? prevInfo.tags : [];
    const nextTags = nextInfo ? nextInfo.tags : [];
    const ageInfo = deriveAgeInfo(user.syntymavuosi, user.sukupuoli, user.ikaluokka);
    const recText = String(user.palautumisprofiili || '').toLowerCase();
    const weakText = String(user.heikkoudet || '').toLowerCase();
    const injText = String(user.vammat_rajoitteet || '').toLowerCase();

    if (nextTags.includes('Maastaveto / Vedot')) {
      advice.push({
        type: 'warn',
        text: 'Seuraava harjoitus (' + nextInfo.title + ') sisältää raskaita vetoja / maastavetoa — vältä raskasta mavea tässä omassa treenissä, jotta alaselkä on tuore.'
      });
    }
    if (nextTags.includes('Penkki / Punnerrus')) {
      advice.push({
        type: 'warn',
        text: 'Seuraavassa harjoituksessa on punnerruksia (' + nextInfo.title + ') — pidä yläkropan työ kevyenä (esim. lapapito / liikkuvuus) tai vähennä punnerrusvolyymia.'
      });
    }
    if (nextTags.includes('Kyykky')) {
      advice.push({
        type: 'warn',
        text: 'Seuraavassa harjoituksessa on kyykkyä — vältä uuvuttavia kyykkysarjoja tässä välissä.'
      });
    }
    if (prevTags.includes('Tempaus') && nextTags.includes('Rive / Työntö')) {
      advice.push({
        type: 'tip',
        text: 'Edellinen treeni painotti tempausta ja seuraava riveä/työntöä — tämä väli sopii erinomaisesti kevyelle tekniikalle, allemenoille ja liikkuvuudelle.'
      });
    }
    if (weakText.includes('tekniik')) {
      advice.push({
        type: 'tip',
        text: 'Profiilisi mukaan lajitekniikka on keskeinen kehityskohde — suositus: "Lajitekniikka & allemenot" (pukkinostot, vala, pysäytykset).'
      });
    }
    if ((ageInfo.age && ageInfo.age >= 50) || /hidast|palaut|kakko|väliin/.test(recText)) {
      advice.push({
        type: 'tip',
        text: 'Palautumisprofiili huomioitu: pääliikkeissä pidetään viimeinen kova sarja kakkosena/ykkösenä ilman uupumusta.'
      });
    }
    if (injText && !/ei merkittyjä|ei rajoitteita/.test(injText)) {
      advice.push({
        type: 'warn',
        text: 'Vammat / rajoitteet huomioitava: ' + user.vammat_rajoitteet
      });
    }
    if (!advice.length) {
      advice.push({
        type: 'tip',
        text: 'Valitse painopiste kehityskohteesi mukaan — kilot ja toistot skaalautuvat Toman kausiprogression mukaan.'
      });
    }
    return advice;
  }

  function calcRefKg(user, refMax, pct) {
    const base = Number(user && user[refMax]) || 0;
    if (!base) return '';
    return String(Math.round((base * pct) / 100));
  }

  function buildOmaTemplateExercises(templateId, phase, user, nextInfo) {
    const ageInfo = deriveAgeInfo(user.syntymavuosi, user.sukupuoli, user.ikaluokka);
    const slowRecovery = (ageInfo.age && ageInfo.age >= 50) || /hidast|palaut|kakko|väliin/.test(String(user.palautumisprofiili || '').toLowerCase());
    const nextTags = nextInfo ? nextInfo.tags : [];
    const p1 = phase.pcts[0];
    const p2 = phase.pcts[1];
    const p3 = phase.pcts[2];
    const lastMainReps = slowRecovery && Number(phase.mainReps) >= 3 ? String(Number(phase.mainReps) - 1) : phase.mainReps;

    if (templateId === 'tekniikka') {
      return [
        {
          order: 1,
          name: 'Tempaus kyykkyyn pukeilta (polven päältä)',
          ref_max: 'tempaus_1rm',
          coach_note: 'Toman oma treeni (' + phase.name + ' ' + phase.pctLabel + '). Keskity terävään allemenoon.',
          ai_note: slowRecovery ? 'Viimeinen kova sarja pidetty terävänä (' + lastMainReps + ' toistoa) palautumisen varmistamiseksi.' : 'Pysy tangon päällä loppuun saakka.',
          sets: [
            { reps: phase.mainReps, pct: p1 + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', p1) },
            { reps: phase.mainReps, pct: p2 + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', p2) },
            { reps: lastMainReps, pct: p3 + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', p3) }
          ]
        },
        {
          order: 2,
          name: 'Tempausvala (overhead squat)',
          ref_max: 'tempaus_1rm',
          coach_note: 'Vakaa vastaanottoasento ja aktiiviset hartiat.',
          ai_note: 'Tukee tempauksen ala-asennon varmuutta.',
          sets: [
            { reps: phase.mainReps, pct: Math.min(95, p1 + 5) + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', Math.min(95, p1 + 5)) },
            { reps: phase.mainReps, pct: Math.min(100, p2 + 5) + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', Math.min(100, p2 + 5)) },
            { reps: lastMainReps, pct: Math.min(102, p3 + 5) + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', Math.min(102, p3 + 5)) }
          ]
        },
        {
          order: 3,
          name: 'Ylöstyöntö pysäytyksellä dipissä + saksissa (koukkukädet pois)',
          ref_max: 'tyonto_1rm',
          coach_note: 'Lukitse kyynärpäät täysin suoriksi.',
          ai_note: nextTags.includes('Penkki / Punnerrus') ? 'Pidetty maltillisena (70–78 %), koska seuraavassa treenissä on penkkipunnerrus.' : 'Terävä dippi ja vakaa saksi.',
          sets: [
            { reps: '3', pct: '70%', weight_kg: calcRefKg(user, 'tyonto_1rm', 70) },
            { reps: '2', pct: '76%', weight_kg: calcRefKg(user, 'tyonto_1rm', 76) },
            { reps: '2', pct: '80%', weight_kg: calcRefKg(user, 'tyonto_1rm', 80) }
          ]
        },
        {
          order: 4,
          name: 'Olkapäiden ja nilkkojen liikkuvuus + lapapito (Gampei)',
          ref_max: '',
          coach_note: 'Toman suositus loppuun: olkapäät, nilkat ja lapapito.',
          ai_note: 'Huoltava ja palauttava lopetus.',
          sets: [
            { reps: '8', pct: '', weight_kg: '5' },
            { reps: '8', pct: '', weight_kg: '5' },
            { reps: '8', pct: '', weight_kg: '5' }
          ]
        }
      ];
    }

    if (templateId === 'kevyt') {
      return [
        {
          order: 1,
          name: 'Tempaus allemeno (tanko niskaan)',
          ref_max: 'tempaus_1rm',
          coach_note: 'Nopea allemeno kevyillä painoilla, ei rasitusta.',
          ai_note: 'Kevennetty oma treeni: herättelee hermoston ilman kuormitusta.',
          sets: [
            { reps: '4', pct: '45%', weight_kg: calcRefKg(user, 'tempaus_1rm', 45) },
            { reps: '3', pct: '50%', weight_kg: calcRefKg(user, 'tempaus_1rm', 50) },
            { reps: '3', pct: '55%', weight_kg: calcRefKg(user, 'tempaus_1rm', 55) }
          ]
        },
        {
          order: 2,
          name: 'Lapapito / Gampei + rintarangan avaus',
          ref_max: '',
          coach_note: 'Rauhallinen hallittu liike.',
          ai_note: 'Valmistelee yläselkää ja olkapäitä seuraavaan kovaan harjoitukseen.',
          sets: [
            { reps: '8', pct: '', weight_kg: '5' },
            { reps: '8', pct: '', weight_kg: '5' },
            { reps: '8', pct: '', weight_kg: '5' }
          ]
        },
        {
          order: 3,
          name: 'Olkapäiden, lonkkien ja nilkkojen liikkuvuuspiiri',
          ref_max: '',
          coach_note: '15 min aktiivinen liikkuvuus ja keskivartalopito.',
          ai_note: 'Edistää palautumista seuraavaa treeniä varten.',
          sets: [
            { reps: '10', pct: '', weight_kg: '0' },
            { reps: '10', pct: '', weight_kg: '0' }
          ]
        }
      ];
    }

    if (templateId === 'voima') {
      return [
        {
          order: 1,
          name: 'Etukyykky',
          ref_max: 'etukyykky_1rm',
          coach_note: 'Toman kausiprogressio (' + phase.name + ' ' + phase.pctLabel + ').',
          ai_note: nextTags.includes('Kyykky') ? 'HUOM: Seuraavassa treenissä on kyykkyä — kevennä tarvittaessa.' : 'Pidä yläselkä pystyssä.',
          sets: [
            { reps: phase.mainReps, pct: p1 + '%', weight_kg: calcRefKg(user, 'etukyykky_1rm', p1) },
            { reps: phase.mainReps, pct: p2 + '%', weight_kg: calcRefKg(user, 'etukyykky_1rm', p2) },
            { reps: lastMainReps, pct: p3 + '%', weight_kg: calcRefKg(user, 'etukyykky_1rm', p3) }
          ]
        },
        {
          order: 2,
          name: 'Maastaveto suorin jaloin (takareidet)',
          ref_max: 'mave_1rm',
          coach_note: 'Hallittu lasku, takareisien vahvistus.',
          ai_note: nextTags.includes('Maastaveto / Vedot') ? 'HUOM: Seuraavassa treenissä on mave/vetoja — harkitse tämän keventämistä tai ohittamista!' : 'Laskettu maastavetomaksimista maltillisilla prosenteilla.',
          sets: [
            { reps: phase.auxReps.split('–')[0], pct: '55%', weight_kg: calcRefKg(user, 'mave_1rm', 55) },
            { reps: phase.auxReps.split('–')[0], pct: '60%', weight_kg: calcRefKg(user, 'mave_1rm', 60) },
            { reps: phase.auxReps.split('–')[0], pct: '65%', weight_kg: calcRefKg(user, 'mave_1rm', 65) }
          ]
        },
        {
          order: 3,
          name: 'Pystypunnerrus',
          ref_max: 'pystypunnerrus_1rm',
          coach_note: 'Käsien ja hartioiden voima.',
          ai_note: nextTags.includes('Penkki / Punnerrus') ? 'HUOM: Seuraavassa treenissä on penkkipunnerrus — jätä 1–2 toistoa varaan.' : 'Tiukka keskivartalo.',
          sets: [
            { reps: phase.auxReps.split('–')[0], pct: '70%', weight_kg: calcRefKg(user, 'pystypunnerrus_1rm', 70) },
            { reps: phase.auxReps.split('–')[0], pct: '75%', weight_kg: calcRefKg(user, 'pystypunnerrus_1rm', 75) },
            { reps: phase.auxReps.split('–')[0], pct: '78%', weight_kg: calcRefKg(user, 'pystypunnerrus_1rm', 78) }
          ]
        }
      ];
    }

    // 'toma' — Toman oma esimerkki suoraan sähköpostista
    return [
      {
        order: 1,
        name: 'Tempaus kyykkyyn pukeilta',
        ref_max: 'tempaus_1rm',
        coach_note: 'Toman esimerkki: 70–90 % (' + phase.name + ' ' + phase.pctLabel + ').',
        ai_note: slowRecovery ? 'Viimeinen kova sarja kakkosena/ykkösenä palautumisen turvaamiseksi.' : '',
        sets: [
          { reps: phase.mainReps, pct: p1 + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', p1) },
          { reps: phase.mainReps, pct: p2 + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', p2) },
          { reps: lastMainReps, pct: p3 + '%', weight_kg: calcRefKg(user, 'tempaus_1rm', p3) }
        ]
      },
      {
        order: 2,
        name: 'Tempausvala (80–100 %)',
        ref_max: 'tempaus_1rm',
        coach_note: 'Toman esimerkki: Tempausvala 80–100 %.',
        ai_note: '',
        sets: [
          { reps: phase.mainReps, pct: '80%', weight_kg: calcRefKg(user, 'tempaus_1rm', 80) },
          { reps: phase.mainReps, pct: '88%', weight_kg: calcRefKg(user, 'tempaus_1rm', 88) },
          { reps: lastMainReps, pct: '95%', weight_kg: calcRefKg(user, 'tempaus_1rm', 95) }
        ]
      },
      {
        order: 3,
        name: 'Maastaveto suorin jaloin (takareidet)',
        ref_max: 'mave_1rm',
        coach_note: 'Toman esimerkki: heikot takareidet (' + phase.auxReps + ' toistoa).',
        ai_note: nextTags.includes('Maastaveto / Vedot') ? 'HUOM: Seuraavassa treenissä on jo raskas veto/mave — pidä kevyenä tai poista liike!' : '',
        sets: [
          { reps: phase.auxReps.split('–')[0], pct: '55%', weight_kg: calcRefKg(user, 'mave_1rm', 55) },
          { reps: phase.auxReps.split('–')[0], pct: '60%', weight_kg: calcRefKg(user, 'mave_1rm', 60) },
          { reps: phase.auxReps.split('–')[0], pct: '65%', weight_kg: calcRefKg(user, 'mave_1rm', 65) }
        ]
      },
      {
        order: 4,
        name: 'Pystypunnerrus',
        ref_max: 'pystypunnerrus_1rm',
        coach_note: 'Toman esimerkki: Pystypunnerrus tai penkki (' + phase.auxReps + ' toistoa).',
        ai_note: nextTags.includes('Penkki / Punnerrus') ? 'HUOM: Seuraavassa treenissä on penkkipunnerrus — pidä tämä maltillisena.' : '',
        sets: [
          { reps: phase.auxReps.split('–')[0], pct: '70%', weight_kg: calcRefKg(user, 'pystypunnerrus_1rm', 70) },
          { reps: phase.auxReps.split('–')[0], pct: '75%', weight_kg: calcRefKg(user, 'pystypunnerrus_1rm', 75) },
          { reps: phase.auxReps.split('–')[0], pct: '80%', weight_kg: calcRefKg(user, 'pystypunnerrus_1rm', 80) }
        ]
      },
      {
        order: 5,
        name: 'Olkapäiden ja nilkkojen liikkuvuus',
        ref_max: '',
        coach_note: 'Toman esimerkki: loppuun olkapäiden ja nilkkojen liikkuvuutta edistäviä liikkeitä.',
        ai_note: '',
        sets: [
          { reps: '10', pct: '', weight_kg: '0' },
          { reps: '10', pct: '', weight_kg: '0' }
        ]
      }
    ];
  }

  function ensureOmaDraft(orderedWorkouts, logs, user) {
    if (state.omaDraft) return state.omaDraft;
    const regular = orderedWorkouts.filter((w) => {
      const t = w.treeni || safeParseJson(w.treeni_json) || {};
      return !(t && t.custom_type === 'oma');
    });
    const defaultSlot = regular.length ? regular[0].workout_id : '__start__';
    const defaultPhaseId = getDefaultTomaPhaseId();
    const phase = TOMA_PHASES.find((p) => p.id === defaultPhaseId) || TOMA_PHASES[2];
    const adj = getAdjacentWorkoutsForSlot(orderedWorkouts, logs, defaultSlot);
    const defaultTemplate = /tekniik/i.test(String(user.heikkoudet || '')) ? 'tekniikka' : 'toma';

    state.omaDraft = {
      title: 'Oma harjoitus (' + phase.name + ')',
      slotAfterId: defaultSlot,
      phaseId: phase.id,
      templateId: defaultTemplate,
      exercises: buildOmaTemplateExercises(defaultTemplate, phase, user, adj.nextInfo)
    };
    return state.omaDraft;
  }

  function renderOmaBuilderHtml(orderedWorkouts, logs, user) {
    const draft = ensureOmaDraft(orderedWorkouts, logs, user);
    const phase = TOMA_PHASES.find((p) => p.id === draft.phaseId) || TOMA_PHASES[2];
    const adj = getAdjacentWorkoutsForSlot(orderedWorkouts, logs, draft.slotAfterId);
    const advice = buildContextAdvice(adj.prevInfo, adj.nextInfo, user);

    const regular = orderedWorkouts.filter((w) => {
      const t = w.treeni || safeParseJson(w.treeni_json) || {};
      return !(t && t.custom_type === 'oma');
    });

    let slotOptions = '<option value="__start__" ' + (draft.slotAfterId === '__start__' ? 'selected' : '') + '>Ennen ensimmäistä harjoitusta</option>';
    regular.forEach((w, idx) => {
      const t = w.treeni || safeParseJson(w.treeni_json) || {};
      const nextW = regular[idx + 1];
      const nextT = nextW ? (nextW.treeni || safeParseJson(nextW.treeni_json) || {}) : null;
      const label = nextW
        ? (t.title || w.workout_id) + '  ↔  ' + (nextT.title || nextW.workout_id) + ' väliin'
        : (t.title || w.workout_id) + ' jälkeen';
      slotOptions += '<option value="' + escapeHtml(w.workout_id) + '" ' + (draft.slotAfterId === w.workout_id ? 'selected' : '') + '>' + escapeHtml(label) + '</option>';
    });

    const phaseBtns = TOMA_PHASES.map((p) => {
      const act = p.id === draft.phaseId ? 'is-active' : '';
      return (
        '<button type="button" class="oma-phase-btn ' + act + '" data-oma-phase="' + p.id + '">' +
          '<strong>' + escapeHtml(p.name) + '</strong>' +
          '<span>' + escapeHtml(p.pctLabel) + ' · pää ' + escapeHtml(p.mainReps) + ' / apu ' + escapeHtml(p.auxReps) + '</span>' +
        '</button>'
      );
    }).join('');

    const templateBtns = OMA_TEMPLATES.map((tpl) => {
      const act = tpl.id === draft.templateId ? 'is-active' : '';
      return '<button type="button" class="pr-filter-pill ' + act + '" data-oma-template="' + tpl.id + '">' + escapeHtml(tpl.label) + '</button>';
    }).join('');

    const adviceHtml = advice.map((a) =>
      '<div class="oma-advice-item ' + (a.type === 'warn' ? 'is-warn' : 'is-tip') + '">' + escapeHtml(a.text) + '</div>'
    ).join('');

    const exListHtml = draft.exercises.map((ex, idx) => {
      const setsText = (ex.sets || [])
        .map((s) => s.reps + (s.pct ? '×' + s.pct : '') + (s.weight_kg && s.weight_kg !== '0' ? ' (' + s.weight_kg + ' kg)' : ''))
        .join(' · ');
      return (
        '<div class="oma-ex-item">' +
          '<div class="oma-ex-item-head">' +
            '<strong>' + (idx + 1) + '. ' + escapeHtml(ex.name) + '</strong>' +
            '<button type="button" class="set-action-btn is-danger" data-oma-remove-ex="' + idx + '">Poista</button>' +
          '</div>' +
          '<div class="muted small tabular">' + escapeHtml(setsText) + '</div>' +
          (ex.ai_note ? '<div class="small" style="color:#6B4303;margin-top:4px;">Huomio: ' + escapeHtml(ex.ai_note) + '</div>' : '') +
        '</div>'
      );
    }).join('');

    return (
      '<section class="card oma-builder-card" id="oma-builder-card">' +
        '<h3 style="font-size:1.55rem;margin-bottom:4px;">Oma harjoitus -apuri (Toman malli)</h3>' +
        '<p class="muted small" style="margin-bottom:12px;">Suunnittele 1 oma harjoitus joka 3.–4. kerralle. Apuri tarkistaa edellisen ja seuraavan treenin kuormituksen sekä skaalaa kilot kausiprogression ja 1RM-maksimiesi mukaan.</p>' +

        '<div class="field">' +
          '<label for="oma-slot-select">1. Mihin väliin oma harjoitus sijoitetaan?</label>' +
          '<select id="oma-slot-select">' + slotOptions + '</select>' +
        '</div>' +

        '<div class="oma-context-grid">' +
          '<div class="oma-context-box">' +
            '<strong>Edellinen harjoitus</strong>' +
            (adj.prevInfo
              ? '<div><strong>' + escapeHtml(adj.prevInfo.title) + '</strong></div><div class="muted">' + escapeHtml(adj.prevInfo.tags.join(', ') || 'Ei tunnistettuja liikkeitä') + '</div>'
              : '<span class="muted">Ei edeltävää harjoitusta</span>') +
          '</div>' +
          '<div class="oma-context-box">' +
            '<strong>Seuraava harjoitus</strong>' +
            (adj.nextInfo
              ? '<div><strong>' + escapeHtml(adj.nextInfo.title) + '</strong></div><div class="muted">' + escapeHtml(adj.nextInfo.tags.join(', ') || 'Ei tunnistettuja liikkeitä') + '</div>'
              : '<span class="muted">Ei seuraavaa julkaistua harjoitusta</span>') +
          '</div>' +
        '</div>' +

        '<div class="oma-advice-list">' + adviceHtml + '</div>' +

        '<div class="field" style="margin-bottom:8px;">' +
          '<label>2. Kausiprogressio (Toman ohje Loka → Tammi)</label>' +
          '<div class="oma-phase-grid">' + phaseBtns + '</div>' +
        '</div>' +

        '<div class="field" style="margin-bottom:8px;">' +
          '<label>3. Valitse painopiste / pohja</label>' +
          '<div class="pr-filter-row" style="margin-bottom:4px;">' + templateBtns + '</div>' +
        '</div>' +

        '<div class="field">' +
          '<label for="oma-title-input">Harjoituksen nimi</label>' +
          '<input id="oma-title-input" type="text" value="' + escapeHtml(draft.title) + '">' +
        '</div>' +

        '<div class="oma-ex-editor">' + exListHtml + '</div>' +

        '<details class="athlete-details-drawer" style="margin-bottom:14px;">' +
          '<summary>+ Lisää oma liike harjoitukseen</summary>' +
          '<div class="pr-add-grid" style="margin-top:8px;">' +
            '<div class="field" style="margin-bottom:0;"><label for="oma-new-ex-name">Liikkeen nimi</label><input id="oma-new-ex-name" type="text" placeholder="esim. Raaka tempaus pukeilta"></div>' +
            '<div class="field" style="margin-bottom:0;"><label for="oma-new-ex-sets">Sarjat × toistot</label><input id="oma-new-ex-sets" type="text" placeholder="esim. 3x3" value="3x3"></div>' +
          '</div>' +
          '<div class="pr-add-grid">' +
            '<div class="field" style="margin-bottom:0;"><label for="oma-new-ex-kg">Paino (kg)</label><input id="oma-new-ex-kg" type="number" step="0.5" placeholder="esim. 60"></div>' +
            '<div class="field" style="margin-bottom:0;justify-content:flex-end;"><button type="button" id="oma-add-ex-btn" class="btn btn-secondary btn-sm">Lisää liike</button></div>' +
          '</div>' +
        '</details>' +

        '<div class="btn-row">' +
          '<button type="button" id="oma-save-btn" class="btn btn-accent" style="flex:1;">Tallenna Oma harjoitus treenilistalle</button>' +
          '<button type="button" id="oma-copy-gemini-btn" class="btn btn-secondary">Kopioi Gemini-kehote</button>' +
        '</div>' +
      '</section>'
    );
  }

  function buildGeminiOmaPrompt(user, phase, prevInfo, nextInfo, draft) {
    const ageInfo = deriveAgeInfo(user.syntymavuosi, user.sukupuoli, user.ikaluokka);
    const maxSummary = Object.keys(MAX_LABELS)
      .filter((k) => user[k])
      .map((k) => MAX_LABELS[k] + ': ' + user[k] + ' kg')
      .join(', ');
    const prevText = prevInfo ? prevInfo.title + ' (' + (prevInfo.exercises || []).map((e) => e.name).join(', ') + ')' : 'Ei tiedossa';
    const nextText = nextInfo ? nextInfo.title + ' (' + (nextInfo.exercises || []).map((e) => e.name).join(', ') + ')' : 'Ei tiedossa';

    return [
      'Laadi minulle yksilöllinen "Oma harjoitus" Turun Atleettiklubin painonnosto-ohjelmaan Toman ohjeen mukaisesti (joka 3.–4. treeni on oma harjoitus).',
      '',
      'URHEILIJAN PROFIILI:',
      '- Nimi: ' + user.nimi + (ageInfo.ageClass ? ' (' + ageInfo.ageClass + (ageInfo.age ? ', ' + ageInfo.age + ' v' : '') + ')' : '') + (user.paino_kg ? ', paino ' + user.paino_kg + ' kg' : ''),
      '- Vahvuudet: ' + (user.vahvuudet || '–'),
      '- Kehityskohteet: ' + (user.heikkoudet || '–'),
      '- Vammat / rajoitteet: ' + (user.vammat_rajoitteet || 'Ei rajoitteita'),
      '- Palautumisprofiili & ohjeet: ' + (user.palautumisprofiili || '–'),
      '- 1RM-maksimit: ' + (maxSummary || '–'),
      '',
      'KAUSIPROGRESSIO (Toman malli kohti Tammikuunkisoja):',
      '- Valittu vaihe: ' + phase.name + ' (' + phase.pctLabel + ', pääliikkeet ' + phase.mainReps + ' toistoa, apuliikkeet ' + phase.auxReps + ' toistoa)',
      '',
      'VIEREISET HARJOITUKSET (HUOMIOI KUORMITUS!):',
      '- Edellinen harjoitus: ' + prevText,
      '- Seuraava harjoitus: ' + nextText,
      '',
      'Palauta valmis harjoitus TAK-treenarin treeni_json-muodossa (title, exercises[{order, name, ref_max, coach_note, ai_note, sets[{reps, pct, weight_kg}]}]) ja perustele lyhyesti ai_muutokset-kentässä, miten edellinen ja seuraava treeni on huomioitu.'
    ].join('\n');
  }

  function bindOmaBuilderEvents(orderedWorkouts) {
    const toggleBtn = document.getElementById('toggle-oma-builder-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        state.omaBuilderOpen = !state.omaBuilderOpen;
        renderWorkoutsPanel();
      });
    }

    if (!state.omaBuilderOpen || !state.omaDraft) return;
    const draft = state.omaDraft;
    const rebuildFromCurrent = () => {
      const phase = TOMA_PHASES.find((p) => p.id === draft.phaseId) || TOMA_PHASES[2];
      const adj = getAdjacentWorkoutsForSlot(orderedWorkouts, state.logs, draft.slotAfterId);
      draft.exercises = buildOmaTemplateExercises(draft.templateId, phase, state.user, adj.nextInfo);
      draft.title = 'Oma harjoitus (' + phase.name + ')';
    };

    const slotSelect = document.getElementById('oma-slot-select');
    if (slotSelect) {
      slotSelect.addEventListener('change', () => {
        draft.slotAfterId = slotSelect.value;
        rebuildFromCurrent();
        renderWorkoutsPanel();
      });
    }

    document.querySelectorAll('[data-oma-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        draft.phaseId = btn.getAttribute('data-oma-phase');
        rebuildFromCurrent();
        renderWorkoutsPanel();
      });
    });

    document.querySelectorAll('[data-oma-template]').forEach((btn) => {
      btn.addEventListener('click', () => {
        draft.templateId = btn.getAttribute('data-oma-template');
        rebuildFromCurrent();
        renderWorkoutsPanel();
      });
    });

    const titleInput = document.getElementById('oma-title-input');
    if (titleInput) {
      titleInput.addEventListener('input', () => { draft.title = titleInput.value; });
    }

    document.querySelectorAll('[data-oma-remove-ex]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-oma-remove-ex'));
        draft.exercises.splice(idx, 1);
        draft.exercises.forEach((e, i) => { e.order = i + 1; });
        renderWorkoutsPanel();
      });
    });

    const addExBtn = document.getElementById('oma-add-ex-btn');
    if (addExBtn) {
      addExBtn.addEventListener('click', () => {
        const name = (document.getElementById('oma-new-ex-name').value || '').trim();
        const setsRaw = (document.getElementById('oma-new-ex-sets').value || '3x3').trim();
        const kgVal = (document.getElementById('oma-new-ex-kg').value || '0').trim();
        if (!name) {
          showToast('Syötä liikkeen nimi.', 'error');
          return;
        }
        const m = setsRaw.match(/^(\d+)\s*[x×]\s*(.+)$/i);
        const setCount = m ? Math.min(10, Math.max(1, Number(m[1]))) : 3;
        const repsStr = m ? m[2].trim() : setsRaw;
        const sets = [];
        for (let i = 0; i < setCount; i++) {
          sets.push({ reps: repsStr, pct: '', weight_kg: kgVal });
        }
        draft.exercises.push({
          order: draft.exercises.length + 1,
          name: name,
          ref_max: '',
          coach_note: 'Urheilijan oma liike.',
          ai_note: '',
          sets: sets
        });
        renderWorkoutsPanel();
      });
    }

    const copyBtn = document.getElementById('oma-copy-gemini-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const phase = TOMA_PHASES.find((p) => p.id === draft.phaseId) || TOMA_PHASES[2];
        const adj = getAdjacentWorkoutsForSlot(orderedWorkouts, state.logs, draft.slotAfterId);
        const prompt = buildGeminiOmaPrompt(state.user, phase, adj.prevInfo, adj.nextInfo, draft);
        try {
          await navigator.clipboard.writeText(prompt);
          showToast('Gemini-kehote kopioitu leikepöydälle!', 'success');
        } catch (_) {
          window.prompt('Kopioi Gemini-kehote:', prompt);
        }
      });
    }

    const saveBtn = document.getElementById('oma-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        if (!draft.exercises.length) {
          showToast('Lisää harjoitukseen vähintään yksi liike.', 'error');
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = 'Tallennetaan…';

        const phase = TOMA_PHASES.find((p) => p.id === draft.phaseId) || TOMA_PHASES[2];
        const adj = getAdjacentWorkoutsForSlot(orderedWorkouts, state.logs, draft.slotAfterId);
        const advice = buildContextAdvice(adj.prevInfo, adj.nextInfo, state.user);

        const treeniObj = {
          title: (draft.title || 'Oma harjoitus').trim(),
          custom_type: 'oma',
          slot_after_workout_id: draft.slotAfterId,
          phase: phase.id,
          exercises: draft.exercises
        };

        const aiSummary =
          'Oma harjoitus (' + phase.name + ' ' + phase.pctLabel + '). ' +
          (adj.prevInfo ? 'Edellinen: ' + adj.prevInfo.title + '. ' : '') +
          (adj.nextInfo ? 'Seuraava: ' + adj.nextInfo.title + '. ' : '') +
          (advice[0] ? advice[0].text : '');

        try {
          const res = await apiCall('createCustomWorkout', {
            ai_muutokset: aiSummary,
            treeni_json: JSON.stringify(treeniObj)
          });

          const refreshed = await apiCall('getAthleteDashboard');
          state.workouts = refreshed.workouts || [];
          state.logs = refreshed.logs || [];
          state.selectedWorkoutId = res.workout_id;
          state.omaBuilderOpen = false;
          state.omaDraft = null;

          renderWorkoutsPanel();
          showToast('Oma harjoitus lisätty treenilistalle!', 'success');
        } catch (err) {
          showToast(err.message || 'Oman harjoituksen tallennus epäonnistui.', 'error');
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Tallenna Oma harjoitus treenilistalle';
        }
      });
    }
  }

  function getOrCreateWorkoutDraft(workoutId, exercises) {
    const existing = state.setProgress[workoutId];
    if (Array.isArray(existing) && existing.length === exercises.length) {
      return existing;
    }
    const fresh = exercises.map((ex) =>
      (ex.sets || []).map((s) => ({
        reps: String(s.reps || ''),
        weight_kg: String(s.weight_kg || ''),
        pct: String(s.pct || ''),
        planned_reps: String(s.reps || ''),
        planned_weight_kg: String(s.weight_kg || ''),
        done: false,
        skipped: false,
        extra: false
      }))
    );
    state.setProgress[workoutId] = fresh;
    saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);
    return fresh;
  }

  function renderLogFormHtml(activeWorkout, workoutData, doneSets, totalSets, skippedSets, totalMisses, missDetails) {
    const d = state.logDraft;
    const missCount = Math.max(0, Number(totalMisses) || 0);
    const missList = Array.isArray(missDetails) ? missDetails : [];

    let readinessBtns = '';
    for (let i = 1; i <= 5; i++) {
      const sel = Number(d.vireystila_1_5) === i ? 'is-selected' : '';
      readinessBtns +=
        '<button type="button" class="scale-btn ' + sel + '" data-readiness="' + i + '">' +
          '<span>' + i + '</span><small>' + READINESS_LABELS[i] + '</small>' +
        '</button>';
    }

    let rpeBtns = '';
    for (let r = 1; r <= 10; r++) {
      const sel = Number(d.rpe_1_10) === r ? 'is-selected' : '';
      const hi = r >= 9 ? 'is-high-rpe' : '';
      rpeBtns +=
        '<button type="button" class="scale-btn ' + sel + ' ' + hi + '" data-rpe="' + r + '">' + r + '</button>';
    }

    return (
      '<div class="log-form-modal-body" id="workout-log-section">' +
        '<p class="muted small" style="margin-bottom:14px;">' +
          'Tallentaa toteutuneet sarjat (<strong>' + doneSets + '/' + totalSets + '</strong>' +
          (skippedSets ? ', ' + skippedSets + ' ohitettu' : '') +
          '), muokatut kilot/toistot, sarjakohtaiset pummit sekä tuntemukset suoraan Google Sheetsiin.' +
        '</p>' +
        '<form id="workout-log-form">' +
          '<div class="field">' +
            '<label for="log-completed-date">Suorituspäivä</label>' +
            '<input id="log-completed-date" type="date" value="' + escapeHtml(d.suoritettu_pvm) + '" required>' +
          '</div>' +

          '<div class="field">' +
            '<div class="label-with-help">' +
              '<label>Vireystila ennen treeniä (1–5)</label>' +
              '<button type="button" class="help-toggle-btn" data-help-toggle="help-readiness" aria-expanded="false" aria-controls="help-readiness" aria-label="Lisätietoa vireystilasta">?</button>' +
            '</div>' +
            '<div id="help-readiness" class="scale-help-box hidden">' +
              '<strong>Miten arvioit vireystilan ennen alkulämmittelyä?</strong>' +
              '<ul>' +
                '<li><strong>1 · Uupunut:</strong> Huono uni, kova väsymys tai sairastelusta toipuminen</li>' +
                '<li><strong>2 · Väsynyt:</strong> Kroppa raskas, tavanomaista heikompi vireys</li>' +
                '<li><strong>3 · Normaali:</strong> Peruspäivä, valmis tekemään suunnitellun treenin</li>' +
                '<li><strong>4 · Hyvä:</strong> Virkeä olo, hyvä keskittyminen ja terävyys</li>' +
                '<li><strong>5 · Huippu:</strong> Erinomainen palautuminen ja paras vireys</li>' +
              '</ul>' +
            '</div>' +
            '<div class="scale-group scale-5">' + readinessBtns + '</div>' +
          '</div>' +

          '<div class="field">' +
            '<div class="label-with-help">' +
              '<label>Koettu rasitus / RPE (1–10)</label>' +
              '<button type="button" class="help-toggle-btn" data-help-toggle="help-rpe" aria-expanded="false" aria-controls="help-rpe" aria-label="Lisätietoa RPE-asteikosta">?</button>' +
            '</div>' +
            '<div id="help-rpe" class="scale-help-box hidden">' +
              '<strong>RPE (Rating of Perceived Exertion) kuvaa koko treenin rasittavuutta:</strong>' +
              '<ul>' +
                '<li><strong>1–4 · Kevyt:</strong> Helppo tekniikka- tai palauttava treeni, paljon varaa</li>' +
                '<li><strong>5–6 · Kohtalainen:</strong> Hallittu kuorma, useita toistoja varastossa</li>' +
                '<li><strong>7 · Melko kova:</strong> Tuntuu työltä, nostot pysyvät puhtaina (2–3 toistoa varaa)</li>' +
                '<li><strong>8 · Kova:</strong> Haastava treeni, n. 1–2 toistoa varaa kovimmassa sarjassa</li>' +
                '<li><strong>9 · Erittäin kova:</strong> Lähellä rajaa (ehdottaa jatkossa kevennystä)</li>' +
                '<li><strong>10 · Maksimi:</strong> Kaikki pelissä / ennätys- tai kisarasitus</li>' +
              '</ul>' +
            '</div>' +
            '<div class="scale-group scale-10">' + rpeBtns + '</div>' +
          '</div>' +

          '<div class="field">' +
            '<label>Pummit (merkitään sarjakohtaisesti yltä)</label>' +
            '<div class="misses-auto-summary tabular ' + (missCount > 0 ? 'has-misses' : '') + '">' +
              (missCount > 0
                ? '<strong>Yhteensä ' + missCount + (missCount === 1 ? ' pummi' : ' pummia') + ':</strong> ' + escapeHtml(missList.join(' · '))
                : '<strong>0 pummia</strong> — jos jossain sarjassa tulee pummi, avaa sarjan <em>⋮</em>-valikko ja valitse <em>Pummi (+1)</em>.') +
            '</div>' +
          '</div>' +

          '<div class="field">' +
            '<label for="log-successes">Onnistumiset ja huomiot</label>' +
            '<textarea id="log-successes" placeholder="Mikä kulki hyvin? Tekniikkahuomiot, terävyys, ennätykset…">' + escapeHtml(d.onnistumiset_huomiot) + '</textarea>' +
          '</div>' +

          '<div class="field">' +
            '<label for="log-challenges">Haasteet ja kivut <span class="muted">(näkyy korostetusti valmentajalle)</span></label>' +
            '<textarea id="log-challenges" placeholder="Esim. ranne aristi etukyykyssä, väsymys, syy pummeihin…">' + escapeHtml(d.haasteet_kivut) + '</textarea>' +
          '</div>' +

          '<button id="save-log-btn" type="submit" class="btn btn-accent btn-block">' +
            'Tallenna treeniloki (' + escapeHtml(workoutData.title || activeWorkout.workout_id) + ')' +
          '</button>' +
        '</form>' +
      '</div>'
    );
  }

  function bindWorkoutEvents(activeWorkout, workoutData, draft) {
    const saveDraft = () => {
      state.setProgress[activeWorkout.workout_id] = draft;
      saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);
    };

    const autoCollapseIfComplete = (exIdx) => {
      const list = draft[exIdx] || [];
      if (!list.length) return;
      const allHandled = list.every((s) => Boolean(s.done || s.skipped));
      const collapseKey = activeWorkout.workout_id + ':' + exIdx;
      if (allHandled) {
        state.exerciseCollapsed[collapseKey] = true;
      }
    };

    document.querySelectorAll('[data-select-workout]').forEach((btn) => {
      btn.addEventListener('click', function () {
        state.selectedWorkoutId = btn.getAttribute('data-select-workout');
        state.editingSetKey = null;
        state.openSetMenuKey = null;
        state.logModalOpen = false;
        state.squatPickerExIdx = null;
        renderWorkoutsPanel();
      });
    });

    // Valmentajan & AI-huomioiden näkyvyyskytkin korteilla
    const notesToggleBtn = document.getElementById('toggle-exercise-notes-btn');
    if (notesToggleBtn) {
      notesToggleBtn.addEventListener('click', function () {
        state.showExerciseNotes = !state.showExerciseNotes;
        try {
          localStorage.setItem(STORAGE_KEYS.SHOW_NOTES, state.showExerciseNotes ? '1' : '0');
        } catch (_) {}
        renderWorkoutsPanel();
      });
    }

    // Kisaan / En kisaa -valitsin (esim. Harjoitus 11.1.)
    document.querySelectorAll('[data-competition-toggle]').forEach((btn) => {
      btn.addEventListener('click', function () {
        draft._competing = btn.getAttribute('data-competition-toggle') === 'yes';
        saveDraft();
        renderWorkoutsPanel();
      });
    });

    // Liikekortin avaaminen/sulkeminen (accordion)
    document.querySelectorAll('[data-toggle-exercise]').forEach((btn) => {
      btn.addEventListener('click', function () {
        const exIdx = Number(btn.getAttribute('data-toggle-exercise'));
        const collapseKey = activeWorkout.workout_id + ':' + exIdx;
        const currentlyExpanded = btn.getAttribute('aria-expanded') === 'true';
        state.exerciseCollapsed[collapseKey] = currentlyExpanded;
        state.openSetMenuKey = null;
        renderWorkoutsPanel();
      });
    });

    // Erillisen kyykkyohjelman (10–30) tyylitelty valitsin (modaali)
    document.querySelectorAll('[data-open-squat-picker]').forEach((btn) => {
      btn.addEventListener('click', function () {
        state.squatPickerExIdx = Number(btn.getAttribute('data-open-squat-picker'));
        state.openSetMenuKey = null;
        renderWorkoutsPanel();
      });
    });

    const closeSquatBtn = document.getElementById('close-squat-picker-btn');
    if (closeSquatBtn) {
      closeSquatBtn.addEventListener('click', function () {
        state.squatPickerExIdx = null;
        renderWorkoutsPanel();
      });
    }

    const squatBackdrop = document.getElementById('squat-picker-modal');
    if (squatBackdrop) {
      squatBackdrop.addEventListener('click', function (e) {
        if (e.target === squatBackdrop) {
          state.squatPickerExIdx = null;
          renderWorkoutsPanel();
        }
      });
    }

    const toggleSquatDoneBtn = document.getElementById('toggle-squat-completed-btn');
    if (toggleSquatDoneBtn) {
      toggleSquatDoneBtn.addEventListener('click', function () {
        state.squatShowCompleted = !state.squatShowCompleted;
        renderWorkoutsPanel();
      });
    }

    const resetSquatUpToBtn = document.getElementById('reset-squat-upto-btn');
    if (resetSquatUpToBtn) {
      resetSquatUpToBtn.addEventListener('click', function () {
        saveSquatDoneUpTo(state.user && state.user.athlete_id, 0);
        renderWorkoutsPanel();
        showToast('Kyykkyohjelman manuaalinen merkintä nollattu.', 'info');
      });
    }

    document.querySelectorAll('[data-squat-mark-upto]').forEach((btn) => {
      btn.addEventListener('click', function () {
        const upTo = Number(btn.getAttribute('data-squat-mark-upto'));
        saveSquatDoneUpTo(state.user && state.user.athlete_id, upTo);
        renderWorkoutsPanel();
        showToast('Kyykyt #10–#' + upTo + ' merkitty tehdyiksi!', 'success');
      });
    });

    document.querySelectorAll('[data-select-squat-id]').forEach((btn) => {
      btn.addEventListener('click', function () {
        const exIdx = Number(btn.getAttribute('data-squat-ex-idx'));
        const item = getSquatProgramItem(btn.getAttribute('data-select-squat-id'));
        if (!item) return;
        const baseMax = Number((state.user && state.user[item.ref_max]) || 0);
        draft[exIdx] = item.sets.map((st) => {
          const w = baseMax > 0 ? String(Math.round((baseMax * st.pctNum) / 100)) : '';
          return {
            reps: st.reps,
            pct: st.pct,
            weight_kg: w,
            planned_reps: st.reps,
            planned_weight_kg: w,
            done: false,
            skipped: false,
            extra: false
          };
        });
        if (!draft._squatSelection) draft._squatSelection = {};
        draft._squatSelection[exIdx] = item.id;
        state.squatPickerExIdx = null;
        state.exerciseCollapsed[activeWorkout.workout_id + ':' + exIdx] = false;
        saveDraft();
        renderWorkoutsPanel();
        showToast('Valittu kyykky #' + item.id + ' (' + item.lift + ') — kilot laskettu 1RM:stä!', 'success');
      });
    });

    // Sarjan kuittaus tehdyksi (sulkee liikekortin automaattisesti kun kaikki sarjat tehty)
    document.querySelectorAll('[data-toggle-set]').forEach((btn) => {
      btn.addEventListener('click', function () {
        const parts = btn.getAttribute('data-toggle-set').split(':');
        const exIdx = Number(parts[0]);
        const s = draft[exIdx][Number(parts[1])];
        s.done = !s.done;
        if (s.done) s.skipped = false;
        state.openSetMenuKey = null;
        autoCollapseIfComplete(exIdx);
        saveDraft();
        renderWorkoutsPanel();
      });
    });

    // Sarjan ⋮-valikko (Pummi / Muokkaa / Ohita / Poista)
    document.querySelectorAll('[data-toggle-set-menu]').forEach((btn) => {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        const key = btn.getAttribute('data-toggle-set-menu');
        state.openSetMenuKey = state.openSetMenuKey === key ? null : key;
        renderWorkoutsPanel();
      });
    });

    if (state.openSetMenuKey) {
      const closeMenuOnOutsideClick = (e) => {
        if (!e.target.closest('.set-menu-wrap')) {
          state.openSetMenuKey = null;
          document.removeEventListener('click', closeMenuOnOutsideClick);
          renderWorkoutsPanel();
        }
      };
      setTimeout(() => document.addEventListener('click', closeMenuOnOutsideClick), 0);
    }

    // Inline-muokkaus napauttamalla toistoja tai kiloja
    document.querySelectorAll('[data-start-edit-set]').forEach((btn) => {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        const key = btn.getAttribute('data-start-edit-set');
        const focusField = btn.getAttribute('data-focus-field') || 'weight';
        state.editingSetKey = key;
        state.openSetMenuKey = null;
        renderWorkoutsPanel();
        const selector = focusField === 'reps'
          ? '[data-edit-reps="' + key + '"]'
          : '[data-edit-weight="' + key + '"]';
        const targetInput = document.querySelector(selector);
        if (targetInput) {
          targetInput.focus();
          if (targetInput.select) targetInput.select();
        }
      });
    });

    document.querySelectorAll('[data-finish-edit-set]').forEach((btn) => {
      btn.addEventListener('click', function () {
        state.editingSetKey = null;
        renderWorkoutsPanel();
      });
    });

    // Sarjan ohittaminen
    document.querySelectorAll('[data-skip-set]').forEach((btn) => {
      btn.addEventListener('click', function () {
        const parts = btn.getAttribute('data-skip-set').split(':');
        const exIdx = Number(parts[0]);
        const s = draft[exIdx][Number(parts[1])];
        s.skipped = !s.skipped;
        if (s.skipped) s.done = false;
        state.openSetMenuKey = null;
        autoCollapseIfComplete(exIdx);
        saveDraft();
        renderWorkoutsPanel();
      });
    });

    // Lisäsarjan poistaminen
    document.querySelectorAll('[data-remove-set]').forEach((btn) => {
      btn.addEventListener('click', function () {
        const parts = btn.getAttribute('data-remove-set').split(':');
        draft[Number(parts[0])].splice(Number(parts[1]), 1);
        state.openSetMenuKey = null;
        state.editingSetKey = null;
        saveDraft();
        renderWorkoutsPanel();
      });
    });

    // Uuden sarjan lisääminen liikkeeseen
    document.querySelectorAll('[data-add-set]').forEach((btn) => {
      btn.addEventListener('click', function () {
        const exIdx = Number(btn.getAttribute('data-add-set'));
        const list = draft[exIdx] || [];
        const last = list.length ? list[list.length - 1] : { reps: '1', weight_kg: '', pct: '' };
        list.push({
          reps: String(last.reps || '1'),
          weight_kg: String(last.weight_kg || ''),
          pct: '',
          planned_reps: '',
          planned_weight_kg: '',
          done: false,
          skipped: false,
          extra: true
        });
        draft[exIdx] = list;
        state.exerciseCollapsed[activeWorkout.workout_id + ':' + exIdx] = false;
        saveDraft();
        renderWorkoutsPanel();
      });
    });

    // Sarjakohtaiset pummit (+1 / -1)
    document.querySelectorAll('[data-miss-inc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parts = btn.getAttribute('data-miss-inc').split(':');
        const s = draft[Number(parts[0])][Number(parts[1])];
        s.misses = Math.min(10, (Number(s.misses) || 0) + 1);
        state.openSetMenuKey = null;
        saveDraft();
        renderWorkoutsPanel();
      });
    });

    document.querySelectorAll('[data-miss-dec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parts = btn.getAttribute('data-miss-dec').split(':');
        const s = draft[Number(parts[0])][Number(parts[1])];
        s.misses = Math.max(0, (Number(s.misses) || 0) - 1);
        state.openSetMenuKey = null;
        saveDraft();
        renderWorkoutsPanel();
      });
    });

    // Toistojen muokkaus suoraan sarjarivillä (dynaaminen leveys, Enter sulkee)
    document.querySelectorAll('[data-edit-reps]').forEach((input) => {
      input.addEventListener('input', function () {
        const parts = input.getAttribute('data-edit-reps').split(':');
        const s = draft[Number(parts[0])][Number(parts[1])];
        s.reps = input.value;
        const ch = Math.min(13, Math.max(6, String(input.value || '').length + 2));
        input.style.width = ch + 'ch';
        saveDraft();
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          state.editingSetKey = null;
          renderWorkoutsPanel();
        }
      });
    });

    // Painon muokkaus suoraan sarjarivillä (Enter sulkee)
    document.querySelectorAll('[data-edit-weight]').forEach((input) => {
      input.addEventListener('input', function () {
        const key = input.getAttribute('data-edit-weight');
        const parts = key.split(':');
        const s = draft[Number(parts[0])][Number(parts[1])];
        s.weight_kg = input.value;
        saveDraft();
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          state.editingSetKey = null;
          renderWorkoutsPanel();
        }
      });
    });

    // Treenin lopetusmodaali (avaus & sulku)
    const openLogModalBtn = document.getElementById('open-log-modal-btn');
    if (openLogModalBtn) {
      openLogModalBtn.addEventListener('click', () => {
        state.openSetMenuKey = null;
        state.editingSetKey = null;
        state.logModalOpen = true;
        renderWorkoutsPanel();
      });
    }

    const closeLogModalBtn = document.getElementById('close-log-modal-btn');
    const logModalBackdrop = document.getElementById('workout-log-modal');
    if (closeLogModalBtn) {
      closeLogModalBtn.addEventListener('click', () => {
        state.logModalOpen = false;
        renderWorkoutsPanel();
      });
    }
    if (logModalBackdrop) {
      logModalBackdrop.addEventListener('click', (e) => {
        if (e.target === logModalBackdrop) {
          state.logModalOpen = false;
          renderWorkoutsPanel();
        }
      });
    }

    // Koko harjoituksen ohittaminen
    const skipReasonInput = document.getElementById('skip-workout-reason');
    document.querySelectorAll('[data-skip-preset]').forEach((btn) => {
      btn.addEventListener('click', function () {
        if (skipReasonInput) {
          skipReasonInput.value = btn.getAttribute('data-skip-preset');
          skipReasonInput.focus();
        }
      });
    });

    const skipForm = document.getElementById('skip-workout-form');
    if (skipForm) {
      skipForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const skipBtn = document.getElementById('skip-workout-btn');
        const reason = (skipReasonInput ? skipReasonInput.value : '').trim();
        if (!reason) {
          showToast('Kirjoita lyhyt syy harjoituksen ohittamiselle.', 'error');
          return;
        }
        skipBtn.disabled = true;
        skipBtn.textContent = 'Merkitään ohitetuksi…';
        try {
          await apiCall('skipWorkout', {
            workout_id: activeWorkout.workout_id,
            suunniteltu_pvm: activeWorkout.suunniteltu_pvm,
            suoritettu_pvm: todayIso(),
            title: workoutData.title || activeWorkout.workout_id,
            syy: reason
          });

          delete state.setProgress[activeWorkout.workout_id];
          saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);

          const refreshed = await apiCall('getAthleteDashboard');
          state.logs = refreshed.logs || [];
          state.workouts = refreshed.workouts || [];
          state.selectedWorkoutId = state.workouts.length ? state.workouts[0].workout_id : null;
          if (state.user.rooli === 'coach') {
            state.coachData = await apiCall('getCoachDashboard');
          }

          showToast('Harjoitus merkitty ohitetuksi.', 'success');
          renderWorkoutsPanel();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err) {
          showToast(err.message || 'Ohituksen tallennus epäonnistui.', 'error');
        } finally {
          skipBtn.disabled = false;
          skipBtn.textContent = 'Merkitse harjoitus ohitetuksi';
        }
      });
    }

    // Päivän kunto & reaaliaikainen AI-mukautus (Gemini API)
    async function triggerAiWorkoutAdjust(reason, painArea, note, daysSinceLast, triggerBtn) {
      const origText = triggerBtn ? triggerBtn.textContent : '';
      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = 'AI mukauttaa treeniä…';
      }
      try {
        const res = await apiCall('aiAdjustWorkout', {
          workout_id: activeWorkout.workout_id,
          reason: reason,
          pain_area: painArea || '',
          note: note || '',
          days_since_last: daysSinceLast || 0
        });
        if (Array.isArray(res.workouts)) {
          state.workouts = res.workouts;
        }
        delete state.setProgress[activeWorkout.workout_id];
        saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);
        showToast(
          'Harjoitus mukautettu AI:lla!' + (res.model_used ? ' (' + res.model_used + ')' : ''),
          'success'
        );
        renderWorkoutsPanel();
      } catch (err) {
        showToast(err.message || 'AI-mukautus epäonnistui.', 'error');
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = origText;
        }
      }
    }

    document.querySelectorAll('[data-quick-ai-reason]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = btn.getAttribute('data-quick-ai-reason');
        const days = Number(btn.getAttribute('data-quick-ai-days')) || 0;
        const note = btn.getAttribute('data-quick-ai-note') || '';
        triggerAiWorkoutAdjust(r, '', note, days, btn);
      });
    });

    const revertAiBtn = document.getElementById('revert-ai-adjust-btn');
    if (revertAiBtn) {
      revertAiBtn.addEventListener('click', async () => {
        const origText = revertAiBtn.textContent;
        revertAiBtn.disabled = true;
        revertAiBtn.textContent = 'Palautetaan…';
        try {
          const res = await apiCall('revertAiAdjustWorkout', {
            workout_id: activeWorkout.workout_id
          });
          if (Array.isArray(res.workouts)) {
            state.workouts = res.workouts;
          }
          delete state.setProgress[activeWorkout.workout_id];
          saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);
          showToast('Alkuperäinen harjoitus palautettu!', 'success');
          renderWorkoutsPanel();
        } catch (err) {
          showToast(err.message || 'Palautus epäonnistui.', 'error');
          revertAiBtn.disabled = false;
          revertAiBtn.textContent = origText;
        }
      });
    }

    const aiAdjustForm = document.getElementById('ai-adjust-form');
    if (aiAdjustForm) {
      let selectedReason = 'tired';
      const painWrap = document.getElementById('ai-pain-area-wrap');
      const reasonChips = aiAdjustForm.querySelectorAll('[data-ai-reason-chip]');
      reasonChips.forEach((chip) => {
        chip.addEventListener('click', () => {
          selectedReason = chip.getAttribute('data-ai-reason-chip');
          reasonChips.forEach((c) => c.classList.remove('is-selected'));
          chip.classList.add('is-selected');
          if (painWrap) {
            if (selectedReason === 'pain') {
              painWrap.classList.remove('hidden');
            } else {
              painWrap.classList.add('hidden');
            }
          }
        });
      });

      aiAdjustForm.addEventListener('submit', function (e) {
        e.preventDefault();
        const painSel = document.getElementById('ai-pain-area');
        const noteEl = document.getElementById('ai-adjust-note');
        const submitBtn = document.getElementById('ai-adjust-submit-btn');
        const daysAttr = Number(aiAdjustForm.getAttribute('data-days-since-last')) || 0;
        triggerAiWorkoutAdjust(
          selectedReason,
          selectedReason === 'pain' && painSel ? painSel.value : '',
          noteEl ? noteEl.value.trim() : '',
          daysAttr,
          submitBtn
        );
      });
    }

    // 2 krt/vko -rytmiehdotuksen pikanappi (ohita Oma harjoitus tai avaa ohituslomake)
    const skipOmaBtn = document.getElementById('cadence-skip-oma-btn');
    if (skipOmaBtn) {
      skipOmaBtn.addEventListener('click', async () => {
        const omaId = skipOmaBtn.getAttribute('data-oma-workout-id');
        const omaTitle = skipOmaBtn.getAttribute('data-oma-workout-title') || 'Oma harjoitus';
        if (!omaId) return;
        if (!window.confirm('Ohitetaanko "' + omaTitle + '", jotta pysyt ryhmän ohjelman tahdissa?')) return;
        skipOmaBtn.disabled = true;
        skipOmaBtn.textContent = 'Ohitetaan…';
        try {
          await apiCall('skipWorkout', {
            workout_id: omaId,
            suunniteltu_pvm: '',
            suoritettu_pvm: todayIso(),
            title: omaTitle,
            syy: '2 krt/vko -rytmi: pidetään ryhmän runko-ohjelma tahdissa'
          });
          delete state.setProgress[omaId];
          saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);
          const refreshed = await apiCall('getAthleteDashboard');
          state.logs = refreshed.logs || [];
          state.workouts = refreshed.workouts || [];
          if (state.selectedWorkoutId === omaId) {
            state.selectedWorkoutId = state.workouts.length ? state.workouts[0].workout_id : null;
          }
          showToast('Oma harjoitus ohitettu – pysyt ryhmän tahdissa!', 'success');
          renderWorkoutsPanel();
        } catch (err) {
          showToast(err.message || 'Ohitus epäonnistui.', 'error');
          skipOmaBtn.disabled = false;
          skipOmaBtn.textContent = 'Ohita Oma harjoitus';
        }
      });
    }

    const openSkipBtn = document.getElementById('cadence-open-skip-btn');
    if (openSkipBtn) {
      openSkipBtn.addEventListener('click', () => {
        const skipDrawer = document.getElementById('skip-workout-form');
        const details = skipDrawer ? skipDrawer.closest('details') : null;
        if (details) {
          details.open = true;
          details.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        if (skipReasonInput && !skipReasonInput.value) {
          skipReasonInput.value = '2 krt/vko -rytmi: jätetään väliin tahdissa pysymiseksi';
        }
      });
    }

    // Kirjauslomakkeen vuorovaikutus
    const dateInput = document.getElementById('log-completed-date');
    if (dateInput) {
      dateInput.addEventListener('change', () => { state.logDraft.suoritettu_pvm = dateInput.value; });
    }

    document.querySelectorAll('[data-readiness]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.logDraft.vireystila_1_5 = Number(btn.getAttribute('data-readiness'));
        document.querySelectorAll('[data-readiness]').forEach((b) => b.classList.remove('is-selected'));
        btn.classList.add('is-selected');
      });
    });

    document.querySelectorAll('[data-rpe]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.logDraft.rpe_1_10 = Number(btn.getAttribute('data-rpe'));
        document.querySelectorAll('[data-rpe]').forEach((b) => b.classList.remove('is-selected'));
        btn.classList.add('is-selected');
      });
    });

    // Kosketusnäyttöystävälliset ?-ohjepainikkeet (Vireystila & RPE)
    document.querySelectorAll('[data-help-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-help-toggle');
        const box = targetId ? document.getElementById(targetId) : null;
        if (!box) return;
        const willOpen = box.classList.contains('hidden');
        box.classList.toggle('hidden', !willOpen);
        btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
    });

    const succEl = document.getElementById('log-successes');
    const chalEl = document.getElementById('log-challenges');
    if (succEl) succEl.addEventListener('input', () => { state.logDraft.onnistumiset_huomiot = succEl.value; });
    if (chalEl) chalEl.addEventListener('input', () => { state.logDraft.haasteet_kivut = chalEl.value; });

    const form = document.getElementById('workout-log-form');
    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        const saveBtn = document.getElementById('save-log-btn');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Tallennetaan…';

        const exercises = Array.isArray(workoutData.exercises) ? workoutData.exercises : [];
        const hasCompToggle = Boolean(workoutData.competition_toggle);
        const isCompeting = hasCompToggle ? (draft._competing !== false) : false;
        let completedSets = 0;
        let totalSets = 0;
        let skippedSets = 0;
        let totalMisses = 0;

        const actualExercises = [];
        exercises.forEach((ex, exIdx) => {
          if (hasCompToggle && isCompeting && ex.only_non_competitors) return;
          const selSquatId = draft._squatSelection && draft._squatSelection[exIdx] ? draft._squatSelection[exIdx] : '';
          const selSquat = selSquatId ? getSquatProgramItem(selSquatId) : null;
          const loggedName = selSquat
            ? ('Kyykky #' + selSquat.id + ': ' + selSquat.lift + (selSquat.note ? ' (' + selSquat.note + ')' : ''))
            : ex.name;

          actualExercises.push({
            order: ex.order || exIdx + 1,
            name: loggedName,
            sets: (draft[exIdx] || []).map((s) => {
              totalSets++;
              if (s.done) completedSets++;
              if (s.skipped) skippedSets++;
              const m = Math.max(0, Number(s.misses) || 0);
              totalMisses += m;
              return {
                reps: s.reps,
                pct: s.pct,
                weight_kg: s.weight_kg,
                planned_reps: s.planned_reps,
                planned_weight_kg: s.planned_weight_kg,
                done: Boolean(s.done),
                skipped: Boolean(s.skipped),
                extra: Boolean(s.extra),
                misses: m
              };
            })
          });
        });

        const actualPayload = {
          title: workoutData.title || activeWorkout.workout_id,
          completed_sets: completedSets,
          skipped_sets: skippedSets,
          total_sets: totalSets,
          total_misses: totalMisses,
          exercises: actualExercises
        };

        try {
          await apiCall('saveWorkoutLog', {
            workout_id: activeWorkout.workout_id,
            suunniteltu_pvm: activeWorkout.suunniteltu_pvm,
            suoritettu_pvm: state.logDraft.suoritettu_pvm || todayIso(),
            vireystila_1_5: state.logDraft.vireystila_1_5,
            rpe_1_10: state.logDraft.rpe_1_10,
            pummit_kpl: totalMisses,
            onnistumiset_huomiot: state.logDraft.onnistumiset_huomiot,
            haasteet_kivut: state.logDraft.haasteet_kivut,
            toteutunut_json: JSON.stringify(actualPayload)
          });

          // Nollataan treenin sarjakuittaukset ja luonnos
          delete state.setProgress[activeWorkout.workout_id];
          saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);
          state.logModalOpen = false;
          state.editingSetKey = null;
          state.openSetMenuKey = null;
          state.logDraft = {
            suoritettu_pvm: todayIso(),
            vireystila_1_5: 4,
            rpe_1_10: 7,
            pummit_kpl: 0,
            onnistumiset_huomiot: '',
            haasteet_kivut: ''
          };

          const refreshed = await apiCall('getAthleteDashboard');
          state.logs = refreshed.logs || [];
          state.workouts = refreshed.workouts || [];
          state.selectedWorkoutId = state.workouts.length ? state.workouts[0].workout_id : null;
          if (state.user.rooli === 'coach') {
            state.coachData = await apiCall('getCoachDashboard');
          }

          showToast('Treeniloki tallennettu onnistuneesti!', 'success');
          if (state.user.rooli !== 'coach') {
            state.activeTab = 'history';
            renderApp();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else {
            renderWorkoutsPanel();
          }
        } catch (err) {
          showToast(err.message || 'Tallennus epäonnistui.', 'error');
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Tallenna treeniloki';
        }
      });
    }
  }

  /* ==========================================================================
   * 6. URHEILIJA: KALENTERI & HISTORIA
   * ========================================================================== */

  function renderHistoryPanel() {
    const container = document.getElementById('panel-history');
    const year = state.calendarCursor.getFullYear();
    const month = state.calendarCursor.getMonth();

    const monthName = new Intl.DateTimeFormat('fi-FI', { month: 'long', year: 'numeric' }).format(
      new Date(year, month, 1)
    );

    const logDates = new Map();
    state.logs.forEach((l) => {
      const d = String(l.suoritettu_pvm || '').slice(0, 10);
      if (!d) return;
      const cur = logDates.get(d) || { count: 0, hasAlert: false };
      cur.count++;
      if (isLogFlagged(l)) cur.hasAlert = true;
      logDates.set(d, cur);
    });

    const plannedDates = new Set(
      state.workouts.map((w) => String(w.suunniteltu_pvm || '').slice(0, 10)).filter(Boolean)
    );

    const firstDay = new Date(year, month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Maanantai = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const todayStr = todayIso();

    let calCells = ['Ma', 'Ti', 'Ke', 'To', 'Pe', 'La', 'Su']
      .map((dow) => '<div class="cal-dow">' + dow + '</div>')
      .join('');

    for (let i = 0; i < startOffset; i++) {
      calCells += '<div class="cal-day is-empty"></div>';
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = year + '-' + pad2(month + 1) + '-' + pad2(day);
      const logInfo = logDates.get(iso);
      const hasPlanned = plannedDates.has(iso);
      const cls = ['cal-day', 'tabular'];
      if (iso === todayStr) cls.push('is-today');
      if (logInfo) cls.push('has-log');
      if (hasPlanned) cls.push('has-planned');

      let dots = '';
      if (logInfo) dots += '<span class="cal-dot dot-log"></span>';
      if (hasPlanned) dots += '<span class="cal-dot dot-planned"></span>';
      if (logInfo && logInfo.hasAlert) dots += '<span class="cal-dot dot-alert"></span>';

      calCells +=
        '<div class="' + cls.join(' ') + '">' +
          '<span>' + day + '</span>' +
          (dots ? '<div class="cal-dots">' + dots + '</div>' : '') +
        '</div>';
    }

    let html =
      '<div class="section-header">' +
        '<div><h2>Kalenteri & historia</h2><p class="muted small">Seuraa tehtyjä treenejä, rasitusta ja palautumista.</p></div>' +
        '<span class="badge badge-navy tabular">' + state.logs.length + ' kirjattua treeniä</span>' +
      '</div>' +

      '<section class="card calendar-card">' +
        '<div class="calendar-head">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="cal-prev" aria-label="Edellinen kuukausi">←</button>' +
          '<h3>' + escapeHtml(monthName) + '</h3>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="cal-next" aria-label="Seuraava kuukausi">→</button>' +
        '</div>' +
        '<div class="calendar-grid">' + calCells + '</div>' +
        '<div class="calendar-legend">' +
          '<span class="legend-item"><span class="cal-dot dot-log"></span>Tehty treeni</span>' +
          '<span class="legend-item"><span class="cal-dot dot-planned"></span>Suunniteltu</span>' +
          '<span class="legend-item"><span class="cal-dot dot-alert"></span>Haaste / pummit</span>' +
        '</div>' +
      '</section>';

    if (!state.logs.length) {
      html +=
        '<div class="card empty-state">' +
          '<h3>Ei vielä kirjattuja harjoituksia</h3>' +
          '<p>Kun tallennat ensimmäisen treenilokin Treenit-välilehdeltä, se näkyy täällä.</p>' +
        '</div>';
    } else {
      state.logs.forEach((log) => {
        html += renderLogCardHtml(log);
      });
    }

    container.innerHTML = html;

    document.getElementById('cal-prev').addEventListener('click', () => {
      state.calendarCursor = new Date(year, month - 1, 1);
      renderHistoryPanel();
    });
    document.getElementById('cal-next').addEventListener('click', () => {
      state.calendarCursor = new Date(year, month + 1, 1);
      renderHistoryPanel();
    });
  }

  function renderLogCardHtml(log) {
    const actual = log.toteutunut || safeParseJson(log.toteutunut_json);
    const title = (actual && actual.title) || log.workout_id || 'Harjoitus';
    const isSkippedWorkout = Boolean(actual && actual.skipped);
    const rpeBadgeClass = Number(log.rpe_1_10) >= CONFIG.ALERT_THRESHOLDS.HIGH_RPE ? 'badge-red' : 'badge-blue';
    const missBadgeClass = Number(log.pummit_kpl) >= CONFIG.ALERT_THRESHOLDS.HIGH_MISSES ? 'badge-red' : 'badge-neutral';
    const readyBadgeClass = Number(log.vireystila_1_5) <= CONFIG.ALERT_THRESHOLDS.LOW_READINESS ? 'badge-gold' : 'badge-green';

    let detailsHtml = '';
    if (actual && Array.isArray(actual.exercises) && actual.exercises.length) {
      const rows = actual.exercises.map((ex) => {
        const setsSummary = (ex.sets || [])
          .map((s) => {
            const prefix = s.skipped ? '– ' : (s.done ? '✓ ' : '○ ');
            const suffix = s.skipped ? ' (ohitettu)' : (s.extra ? ' (+)' : '');
            return prefix + (s.reps || '') + '×' + (s.weight_kg || '') + 'kg' + suffix;
          })
          .join(' · ');
        return '<li style="margin-bottom:4px;"><strong>' + escapeHtml(ex.name || '') + ':</strong> <span class="tabular muted">' + escapeHtml(setsSummary) + '</span></li>';
      }).join('');
      detailsHtml =
        '<details class="athlete-details-drawer">' +
          '<summary>Näytä toteutuneet sarjat (' + escapeHtml(String(actual.completed_sets || 0)) + '/' + escapeHtml(String(actual.total_sets || 0)) + ')</summary>' +
          '<ul style="padding-left:18px;margin:8px 0 0;font-size:0.86rem;">' + rows + '</ul>' +
        '</details>';
    }

    const metricsHtml = isSkippedWorkout
      ? '<span class="badge badge-gold">Harjoitus ohitettu</span>'
      : (
          '<span class="badge ' + readyBadgeClass + '">Vireys ' + escapeHtml(String(log.vireystila_1_5)) + '/5</span>' +
          '<span class="badge ' + rpeBadgeClass + '">RPE ' + escapeHtml(String(log.rpe_1_10)) + '/10</span>' +
          '<span class="badge ' + missBadgeClass + '">Pummit: ' + escapeHtml(String(log.pummit_kpl || 0)) + '</span>'
        );

    return (
      '<article class="card log-card">' +
        '<div class="log-card-top">' +
          '<h3 class="log-card-title">' + escapeHtml(title) + '</h3>' +
          '<span class="muted small tabular">' + escapeHtml(formatDateFi(log.suoritettu_pvm)) + '</span>' +
        '</div>' +
        '<div class="metric-strip tabular">' + metricsHtml + '</div>' +
        (log.onnistumiset_huomiot
          ? '<div class="log-text-block ' + (isSkippedWorkout ? '' : 'is-success') + '" style="' + (isSkippedWorkout ? 'background:var(--tak-gold-soft);color:#543605;' : '') + '"><strong>' + (isSkippedWorkout ? 'Syy:' : 'Onnistumiset:') + '</strong> ' + escapeHtml(log.onnistumiset_huomiot) + '</div>'
          : '') +
        (log.haasteet_kivut
          ? '<div class="log-text-block is-challenge"><strong>Haasteet / kivut:</strong> ' + escapeHtml(log.haasteet_kivut) + '</div>'
          : '') +
        detailsHtml +
      '</article>'
    );
  }

  /* ==========================================================================
   * 7. OMA PROFIILI & 1RM-MAKSIMIT
   * ========================================================================== */

  function deriveAgeInfo(birthYear, gender, fallbackClass) {
    const y = Number(birthYear);
    if (!y || isNaN(y) || y < 1920 || y > 2025) {
      return { age: null, ageClass: String(fallbackClass || '').trim() };
    }
    const age = new Date().getFullYear() - y;
    const g = String(gender || '').trim().toUpperCase();
    const prefix = g === 'N' ? 'N' : (g === 'M' ? 'M' : 'Masters ');
    let ageClass = 'Yleinen';
    if (age >= 35) {
      ageClass = prefix + (Math.floor(age / 5) * 5);
    } else if (age <= 15) {
      ageClass = 'U15';
    } else if (age <= 17) {
      ageClass = 'U17';
    } else if (age <= 20) {
      ageClass = 'U20';
    } else if (age <= 23) {
      ageClass = 'U23';
    }
    return { age: age, ageClass: ageClass };
  }

  function renderProfilePanel() {
    const container = document.getElementById('panel-profile');
    const u = state.user;
    const total = calcOlympicTotal(u);
    const prList = Array.isArray(state.prHistory) ? state.prHistory : [];
    const ageInfo = deriveAgeInfo(u.syntymavuosi, u.sukupuoli, u.ikaluokka);

    // Etsitään kullekin pääliikkeelle viimeisin 1RM-päivämäärä
    const latestDateByField = {};
    prList.forEach((r) => {
      if (String(r.toistot || '1RM').toUpperCase() !== '1RM') return;
      if (!latestDateByField[r.liike] && r.pvm) {
        latestDateByField[r.liike] = r.pvm;
      }
    });

    const maxInputs = Object.keys(MAX_LABELS)
      .map((field) => {
        const achievedDate = latestDateByField[field];
        return (
          '<div class="field" style="margin-bottom:0;">' +
            '<label for="max-' + field + '">' + escapeHtml(MAX_LABELS[field]) + ' (kg)</label>' +
            '<input id="max-' + field + '" name="' + field + '" type="number" step="0.5" min="0" max="400" class="tabular" value="' + escapeHtml(String(u[field] !== undefined && u[field] !== null ? u[field] : '')) + '">' +
            (achievedDate
              ? '<span class="max-date-hint tabular">Tehty ' + escapeHtml(formatDateFi(achievedDate)) + '</span>'
              : '<span class="max-date-hint">Ei päivämäärää</span>') +
          '</div>'
        );
      })
      .join('');

    const prSectionHtml = renderPrHistoryCardHtml(prList);

    container.innerHTML =
      '<div class="section-header">' +
        '<div><h2>Oma profiili & maksimit</h2><p class="muted small">Profiilitiedot ja ohjeistus auttavat valmentajaa ja Geminiä räätälöimään ohjelmat juuri sinulle.</p></div>' +
      '</div>' +

      '<section class="card">' +
        '<div class="profile-hero">' +
          '<div>' +
            '<h3 style="font-size:1.75rem;">' + escapeHtml(u.nimi) + '</h3>' +
            '<div class="metric-strip tabular" style="margin-top:8px;margin-bottom:0;">' +
              '<span class="badge badge-navy">' + escapeHtml(u.ryhma || 'TAK') + '</span>' +
              (ageInfo.ageClass
                ? '<span class="badge badge-blue">' + escapeHtml(ageInfo.ageClass) + (ageInfo.age ? ' · ' + ageInfo.age + ' v' : '') + '</span>'
                : '') +
              (u.paino_kg ? '<span class="badge badge-green">' + escapeHtml(String(u.paino_kg)) + ' kg</span>' : '') +
              '<span class="badge badge-neutral">' + escapeHtml(u.athlete_id) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="total-pill tabular">' +
            '<span>Yhteistulos (T + TY)</span>' +
            '<strong>' + (total > 0 ? total + ' kg' : '–') + '</strong>' +
          '</div>' +
        '</div>' +

        '<form id="profile-edit-form" style="margin-top:14px;">' +
          '<div class="maxes-grid">' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="prof-birthyear">Syntymävuosi</label>' +
              '<input id="prof-birthyear" type="number" min="1920" max="2025" step="1" class="tabular" placeholder="esim. 1972" value="' + escapeHtml(String(u.syntymavuosi || '')) + '">' +
              '<span id="prof-age-preview" class="max-date-hint tabular">' + (ageInfo.age ? 'Ikäluokka: ' + escapeHtml(ageInfo.ageClass) + ' (' + ageInfo.age + ' v)' : 'Ikäluokka lasketaan automaattisesti') + '</span>' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="prof-gender">Sarja / sukupuoli</label>' +
              '<select id="prof-gender">' +
                '<option value="" ' + (!u.sukupuoli ? 'selected' : '') + '>Ei valittu</option>' +
                '<option value="M" ' + (u.sukupuoli === 'M' ? 'selected' : '') + '>Mies (M)</option>' +
                '<option value="N" ' + (u.sukupuoli === 'N' ? 'selected' : '') + '>Nainen (N)</option>' +
              '</select>' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="prof-weight">Oma paino (kg)</label>' +
              '<input id="prof-weight" type="number" min="20" max="250" step="0.1" class="tabular" placeholder="esim. 84.5" value="' + escapeHtml(String(u.paino_kg || '')) + '">' +
            '</div>' +
          '</div>' +

          '<div class="profile-notes-grid" style="margin-top:14px;">' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="prof-strengths">Vahvuudet</label>' +
              '<textarea id="prof-strengths" placeholder="esim. Vahva jalkavoima, kyykyt kovia suhteessa lajituloksiin…">' + escapeHtml(u.vahvuudet || '') + '</textarea>' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="prof-weaknesses">Kehityskohteet / heikkoudet</label>' +
              '<textarea id="prof-weaknesses" placeholder="esim. Lajitekniikkaan pitää panostaa, vastaanoton varmuus…">' + escapeHtml(u.heikkoudet || '') + '</textarea>' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="prof-injuries">Vammat ja rajoitteet</label>' +
              '<textarea id="prof-injuries" placeholder="esim. Oikea polvi / tenniskyynärpää…">' + escapeHtml(u.vammat_rajoitteet || '') + '</textarea>' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="prof-recovery">Palautumisprofiili & ohjeistus AI:lle (Gemini)</label>' +
              '<textarea id="prof-recovery" placeholder="esim. Palautuminen hidastunut — 3 kovaa kolmosta kannattaa muokata niin, että viimeinen on kakkonen tai jätetään väliin…">' + escapeHtml(u.palautumisprofiili || '') + '</textarea>' +
            '</div>' +
          '</div>' +

          '<div style="margin-top:14px;">' +
            '<button id="save-profile-btn" type="submit" class="btn btn-primary btn-block">Tallenna profiili & AI-ohjeistus</button>' +
          '</div>' +
        '</form>' +
      '</section>' +

      '<section class="card">' +
        '<h3 style="font-size:1.5rem;margin-bottom:4px;">1RM-maksimit</h3>' +
        '<p class="muted small" style="margin-bottom:14px;">Muuttuneet maksimit päivittyvät <code>Urheilijat</code>-välilehdelle ja kirjautuvat automaattisesti päivämäärällä <code>Ennatyshistoria</code>-välilehdelle.</p>' +
        '<form id="maxes-form">' +
          '<div class="maxes-grid">' + maxInputs + '</div>' +
          '<div class="pr-add-grid" style="margin-top:14px;">' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="maxes-date">Ennätyksen päivämäärä</label>' +
              '<input id="maxes-date" type="date" value="' + escapeHtml(todayIso()) + '">' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="maxes-note">Huomio (valinnainen)</label>' +
              '<input id="maxes-note" type="text" placeholder="esim. Kisaennätys / Sali-PR">' +
            '</div>' +
          '</div>' +
          '<div style="margin-top:16px;">' +
            '<button id="save-maxes-btn" type="submit" class="btn btn-primary btn-block">Tallenna 1RM-maksimit</button>' +
          '</div>' +
        '</form>' +
      '</section>' +

      renderLiftRatiosCardHtml(u, false) +

      prSectionHtml;

    // Live ikäluokka-esikatselu syntymävuotta tai sukupuolta muokatessa
    const birthInput = document.getElementById('prof-birthyear');
    const genderSelect = document.getElementById('prof-gender');
    const agePreview = document.getElementById('prof-age-preview');
    const updateAgePreview = () => {
      const info = deriveAgeInfo(birthInput.value, genderSelect.value, '');
      agePreview.textContent = info.age
        ? 'Ikäluokka: ' + info.ageClass + ' (' + info.age + ' v)'
        : 'Ikäluokka lasketaan automaattisesti';
    };
    if (birthInput && genderSelect && agePreview) {
      birthInput.addEventListener('input', updateAgePreview);
      genderSelect.addEventListener('change', updateAgePreview);
    }

    document.getElementById('profile-edit-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      const btn = document.getElementById('save-profile-btn');
      btn.disabled = true;
      btn.textContent = 'Tallennetaan…';

      const profile = {
        syntymavuosi: document.getElementById('prof-birthyear').value.trim(),
        sukupuoli: document.getElementById('prof-gender').value,
        paino_kg: document.getElementById('prof-weight').value.trim(),
        vahvuudet: document.getElementById('prof-strengths').value.trim(),
        heikkoudet: document.getElementById('prof-weaknesses').value.trim(),
        vammat_rajoitteet: document.getElementById('prof-injuries').value.trim(),
        palautumisprofiili: document.getElementById('prof-recovery').value.trim()
      };

      try {
        const res = await apiCall('updateProfile', { profile: profile });
        state.user = res.user;
        renderProfilePanel();
        showToast('Profiili ja AI-ohjeistus tallennettu!', 'success');
      } catch (err) {
        showToast(err.message || 'Profiilin tallennus epäonnistui.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Tallenna profiili & AI-ohjeistus';
      }
    });

    function syncRefreshedWorkoutsAfterMaxUpdate(workouts) {
      if (!Array.isArray(workouts)) return;
      state.workouts = workouts;
      let progressChanged = false;
      workouts.forEach((w) => {
        const draft = state.setProgress[w.workout_id];
        if (!Array.isArray(draft)) return;
        const hasActivity = draft.some(
          (exSets) => Array.isArray(exSets) && exSets.some((s) => s && (s.done || s.skipped || s.extra))
        );
        if (!hasActivity) {
          delete state.setProgress[w.workout_id];
          progressChanged = true;
        }
      });
      if (progressChanged) {
        saveJsonStorage(localStorage, STORAGE_KEYS.SET_PROGRESS, state.setProgress);
      }
    }

    document.getElementById('maxes-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      const btn = document.getElementById('save-maxes-btn');
      btn.disabled = true;
      btn.textContent = 'Tallennetaan…';

      const maxes = {};
      Object.keys(MAX_LABELS).forEach((field) => {
        const input = document.getElementById('max-' + field);
        maxes[field] = input ? input.value.trim() : '';
      });
      const pvm = (document.getElementById('maxes-date').value || todayIso()).trim();
      const huomio = (document.getElementById('maxes-note').value || '').trim();

      try {
        const res = await apiCall('updateMaxes', { maxes: maxes, pvm: pvm, huomio: huomio });
        state.user = res.user;
        if (Array.isArray(res.pr_history)) {
          state.prHistory = res.pr_history;
        }
        if (Array.isArray(res.workouts)) {
          syncRefreshedWorkoutsAfterMaxUpdate(res.workouts);
        }
        renderProfilePanel();
        const recalc = Number(res.recalculated_workouts) || 0;
        if (recalc > 0) {
          showToast('1RM-maksimit tallennettu ja ' + recalc + ' tulevan harjoituksen kilot päivitetty automaattisesti!', 'success');
        } else {
          showToast('1RM-maksimit ja ennätyshistoria päivitetty!', 'success');
        }
      } catch (err) {
        showToast(err.message || 'Maksimien päivitys epäonnistui.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Tallenna 1RM-maksimit';
      }
    });

    container.querySelectorAll('[data-pr-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.prFilter = btn.getAttribute('data-pr-filter');
        renderProfilePanel();
      });
    });

    const addPrForm = document.getElementById('add-pr-form');
    const liftSelect = document.getElementById('pr-lift-select');
    const customLiftWrap = document.getElementById('pr-custom-lift-wrap');
    if (liftSelect && customLiftWrap) {
      liftSelect.addEventListener('change', () => {
        if (liftSelect.value === '__custom__') {
          customLiftWrap.classList.remove('hidden');
        } else {
          customLiftWrap.classList.add('hidden');
        }
      });
    }

    if (addPrForm) {
      addPrForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const savePrBtn = document.getElementById('save-pr-btn');
        const selectedLift = liftSelect.value;
        const customLift = (document.getElementById('pr-custom-lift').value || '').trim();
        const liike = selectedLift === '__custom__' ? customLift : selectedLift;
        const toistot = document.getElementById('pr-reps').value;
        const tulosKg = document.getElementById('pr-weight').value.trim();
        const pvm = document.getElementById('pr-date').value || todayIso();
        const huomio = document.getElementById('pr-note').value.trim();

        if (!liike || !tulosKg) {
          showToast('Syötä liike ja tulos kilogrammoina.', 'error');
          return;
        }

        savePrBtn.disabled = true;
        savePrBtn.textContent = 'Tallennetaan…';
        try {
          const res = await apiCall('addPrRecord', {
            liike: liike,
            toistot: toistot,
            tulos_kg: Number(tulosKg),
            pvm: pvm,
            huomio: huomio
          });
          if (res.user) state.user = res.user;
          if (Array.isArray(res.pr_history)) state.prHistory = res.pr_history;
          if (Array.isArray(res.workouts)) {
            syncRefreshedWorkoutsAfterMaxUpdate(res.workouts);
          }
          renderProfilePanel();
          const recalc = Number(res.recalculated_workouts) || 0;
          if (recalc > 0) {
            showToast('Ennätys kirjattu ja ' + recalc + ' tulevan harjoituksen kilot päivitetty automaattisesti!', 'success');
          } else {
            showToast('Ennätys kirjattu historiaan!', 'success');
          }
        } catch (err) {
          showToast(err.message || 'Ennätyksen tallennus epäonnistui.', 'error');
        } finally {
          savePrBtn.disabled = false;
          savePrBtn.textContent = 'Tallenna ennätys';
        }
      });
    }

    container.querySelectorAll('[data-pr-edit-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editingPrId = btn.getAttribute('data-pr-edit-id');
        renderProfilePanel();
      });
    });

    container.querySelectorAll('[data-pr-cancel-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editingPrId = null;
        renderProfilePanel();
      });
    });

    const editPrForm = container.querySelector('[data-pr-edit-form]');
    if (editPrForm) {
      const editSelect = editPrForm.querySelector('[data-pr-edit-lift]');
      const editCustomWrap = editPrForm.querySelector('[data-pr-edit-custom-wrap]');
      if (editSelect && editCustomWrap) {
        editSelect.addEventListener('change', () => {
          if (editSelect.value === '__custom__') {
            editCustomWrap.classList.remove('hidden');
          } else {
            editCustomWrap.classList.add('hidden');
          }
        });
      }

      editPrForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const prId = editPrForm.getAttribute('data-pr-edit-form');
        const submitBtn = editPrForm.querySelector('button[type="submit"]');
        const selLift = editSelect ? editSelect.value : '';
        const customInput = editPrForm.querySelector('[data-pr-edit-custom]');
        const liike = selLift === '__custom__' ? (customInput ? customInput.value.trim() : '') : selLift;
        const toistot = editPrForm.querySelector('[data-pr-edit-reps]').value;
        const tulosKg = editPrForm.querySelector('[data-pr-edit-kg]').value.trim();
        const pvm = editPrForm.querySelector('[data-pr-edit-pvm]').value.trim();
        const huomio = editPrForm.querySelector('[data-pr-edit-note]').value.trim();

        if (!liike || !tulosKg) {
          showToast('Syötä liike ja tulos kilogrammoina.', 'error');
          return;
        }

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Tallennetaan…';
        }
        try {
          const res = await apiCall('updatePrRecord', {
            pr_id: prId,
            liike: liike,
            toistot: toistot,
            tulos_kg: Number(tulosKg),
            pvm: pvm,
            huomio: huomio
          });
          if (res.user) state.user = res.user;
          if (Array.isArray(res.pr_history)) state.prHistory = res.pr_history;
          if (Array.isArray(res.workouts)) {
            syncRefreshedWorkoutsAfterMaxUpdate(res.workouts);
          }
          state.editingPrId = null;
          renderProfilePanel();
          const recalc = Number(res.recalculated_workouts) || 0;
          if (recalc > 0) {
            showToast('Ennätys päivitetty ja ' + recalc + ' tulevan harjoituksen kilot laskettu uudelleen!', 'success');
          } else {
            showToast('Ennätysmerkintä päivitetty!', 'success');
          }
        } catch (err) {
          showToast(err.message || 'Ennätyksen muokkaus epäonnistui.', 'error');
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Tallenna';
          }
        }
      });
    }

    container.querySelectorAll('[data-pr-delete-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const prId = btn.getAttribute('data-pr-delete-id');
        if (!window.confirm('Poistetaanko tämä ennätysmerkintä? Myös 1RM-maksimi ja tulevat kilot synkronoidaan tarvittaessa.')) {
          return;
        }
        btn.disabled = true;
        try {
          const res = await apiCall('deletePrRecord', { pr_id: prId });
          if (res.user) state.user = res.user;
          if (Array.isArray(res.pr_history)) state.prHistory = res.pr_history;
          if (Array.isArray(res.workouts)) {
            syncRefreshedWorkoutsAfterMaxUpdate(res.workouts);
          }
          if (state.editingPrId === prId) state.editingPrId = null;
          renderProfilePanel();
          const recalc = Number(res.recalculated_workouts) || 0;
          if (recalc > 0) {
            showToast('Ennätys poistettu ja ' + recalc + ' tulevan harjoituksen kilot päivitetty!', 'success');
          } else {
            showToast('Ennätysmerkintä poistettu.', 'success');
          }
        } catch (err) {
          showToast(err.message || 'Ennätyksen poisto epäonnistui.', 'error');
          btn.disabled = false;
        }
      });
    });
  }

  function formatLiftName(liike) {
    return MAX_LABELS[liike] || EXTRA_LIFT_LABELS[liike] || liike || 'Liike';
  }

  function renderLiftRatiosCardHtml(athlete, asDrawer) {
    const a = athlete || {};
    const snatch = Number(a.tempaus_1rm) || Number(a.kyykkytempaus_1rm) || 0;
    const cj = Number(a.tyonto_1rm) || 0;
    const bs = Number(a.takakyykky_1rm) || 0;
    const fs = Number(a.etukyykky_1rm) || 0;

    const specs = [
      {
        label: 'Tempaus / Työntö',
        num: snatch,
        den: cj,
        target: '78–83 %',
        low: 77,
        high: 84,
        lowTip: 'Tempaus jäljessä työntöä → panosta tempauksen tekniikkaan ja allemenoon.',
        okTip: 'Tasapainoinen lajisuhde.',
        highTip: 'Tempaus vahva työntöön nähden → ylöstyönnössä ja rinnallevedossa kasvupotentiaalia.'
      },
      {
        label: 'Tempaus / Takakyykky',
        num: snatch,
        den: bs,
        target: '60–66 %',
        low: 58,
        high: 68,
        lowTip: 'Jalkavoima selvästi edellä lajitulosta → panosta lajitekniikkaan ja nopeuteen kyykkyvolyymin sijaan.',
        okTip: 'Hyvä tasapaino jalkavoiman ja tempauksen välillä.',
        highTip: 'Vahva lajitehokkuus → kyykkyvoiman kasvattaminen tuo suoraan uusia kiloja tempaukseen.'
      },
      {
        label: 'Työntö / Etukyykky',
        num: cj,
        den: fs,
        target: '80–88 %',
        low: 78,
        high: 90,
        lowTip: 'Etukyykky vahva työntöön nähden → panosta rinnallevedon nopeuteen ja ylöstyöntöön.',
        okTip: 'Tasapainoinen työntö–etukyykky-suhde.',
        highTip: 'Työntö lähellä etukyykkyä → etukyykyn vahvistaminen antaa lisää reserviä.'
      },
      {
        label: 'Etukyykky / Takakyykky',
        num: fs,
        den: bs,
        target: '82–88 %',
        low: 80,
        high: 90,
        lowTip: 'Etukyykky jäljessä takakyykkyä → vahvista keskivartaloa, etureisiä ja pystyasentoa.',
        okTip: 'Hyvä kyykkytasapaino.',
        highTip: 'Erittäin vahva etukyykky suhteessa takakyykkyyn.'
      }
    ];

    const computed = specs
      .filter((s) => s.num > 0 && s.den > 0)
      .map((s) => {
        const pct = Math.round((s.num / s.den) * 100);
        let statusClass = 'is-good';
        let badgeClass = 'badge-green';
        let badgeText = 'Tasapainossa';
        let tip = s.okTip;
        if (pct < s.low) {
          statusClass = 'is-warn';
          badgeClass = 'badge-amber';
          badgeText = 'Lajipotentiaalia';
          tip = s.lowTip;
        } else if (pct > s.high) {
          statusClass = 'is-warn';
          badgeClass = 'badge-blue';
          badgeText = 'Voimapotentiaalia';
          tip = s.highTip;
        }
        return {
          label: s.label,
          num: s.num,
          den: s.den,
          pct: pct,
          target: s.target,
          statusClass: statusClass,
          badgeClass: badgeClass,
          badgeText: badgeText,
          tip: tip
        };
      });

    if (!computed.length) return '';

    // Koostetaan tiivis yhteenvetovinkki
    const lowTech = computed.filter((c) => c.badgeText === 'Lajipotentiaalia');
    const needStrength = computed.filter((c) => c.badgeText === 'Voimapotentiaalia');
    let summaryText = 'Lajisuhteet ovat hyvin tasapainossa — jatka nykyistä monipuolista ohjelmaa.';
    if (lowTech.length >= 2 || computed.some((c) => c.label === 'Tempaus / Takakyykky' && c.badgeText === 'Lajipotentiaalia')) {
      summaryText = 'Voimataso on selvästi lajituloksia edellä. Omassa harjoituksessa kannattaa painottaa lajitekniikkaa, allemenoja ja nopeutta kyykkyvolyymin kasvattamisen sijaan.';
    } else if (needStrength.length >= 2) {
      summaryText = 'Lajitehokkuus on korkea suhteessa perusvoimaan — perusvoiman (kyykyt ja vedot) kasvattaminen tuo todennäköisesti nopeimmin uusia kiloja.';
    }

    const itemsHtml =
      '<div class="ratio-grid">' +
      computed.map((c) =>
        '<div class="ratio-item">' +
          '<div class="ratio-head tabular">' +
            '<strong style="font-size:0.86rem;">' + escapeHtml(c.label) + '</strong>' +
            '<span class="ratio-pct">' + c.pct + ' %</span>' +
          '</div>' +
          '<div class="muted small tabular" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
            '<span>' + c.num + ' / ' + c.den + ' kg · tavoite ' + c.target + '</span>' +
            '<span class="badge ' + c.badgeClass + '">' + c.badgeText + '</span>' +
          '</div>' +
          '<div class="ratio-bar-track"><div class="ratio-bar-fill ' + c.statusClass + '" style="width:' + Math.min(100, c.pct) + '%"></div></div>' +
          '<div class="muted small">' + escapeHtml(c.tip) + '</div>' +
        '</div>'
      ).join('') +
      '</div>' +
      '<div class="ratio-summary-note"><strong>Yhteenveto:</strong> ' + escapeHtml(summaryText) + '</div>';

    if (asDrawer) {
      return (
        '<details class="athlete-details-drawer">' +
          '<summary>Lajisuhdeanalyysi (1RM-suhteet · ' + computed.length + ')</summary>' +
          '<div style="margin-top:6px;">' + itemsHtml + '</div>' +
        '</details>'
      );
    }

    return (
      '<section class="card">' +
        '<h3 style="font-size:1.45rem;margin-bottom:4px;">Lajisuhdeanalyysi (1RM-suhteet)</h3>' +
        '<p class="muted small" style="margin-bottom:4px;">Vertaa lajituloksiasi ja perusvoimatasoasi painonnoston viitearvoihin — auttaa kohdentamaan Oman harjoituksen oikeisiin heikkouksiin.</p>' +
        itemsHtml +
      '</section>'
    );
  }

  function renderPrHistoryCardHtml(prList) {
    const filterOptions = [{ id: 'all', label: 'Kaikki (' + prList.length + ')' }]
      .concat(
        Object.keys(MAX_LABELS).map((key) => ({
          id: key,
          label: MAX_LABELS[key].replace(' (rinnalleveto)', '').replace(' (mave)', '')
        }))
      )
      .concat([{ id: 'other', label: 'Muut liikkeet' }]);

    const filtered = prList.filter((r) => {
      if (state.prFilter === 'all') return true;
      if (state.prFilter === 'other') return !MAX_LABELS[r.liike];
      return r.liike === state.prFilter;
    });

    const ascAll = prList.slice().sort((a, b) => String(a.pvm || '').localeCompare(String(b.pvm || '')));
    const prevByKey = {};
    const deltaByPrId = {};
    ascAll.forEach((r) => {
      const k = r.liike + '|' + String(r.toistot || '1RM').toUpperCase();
      const val = Number(r.tulos_kg);
      if (prevByKey[k] !== undefined && !isNaN(val)) {
        const diff = Math.round((val - prevByKey[k]) * 10) / 10;
        if (diff > 0) deltaByPrId[r.pr_id] = '+' + diff + ' kg';
      }
      if (!isNaN(val)) prevByKey[k] = val;
    });

    let chartHtml = '';
    if (state.prFilter !== 'all' && state.prFilter !== 'other') {
      const points = filtered
        .filter((r) => String(r.toistot || '1RM').toUpperCase() === '1RM' && Number(r.tulos_kg) > 0)
        .slice()
        .sort((a, b) => String(a.pvm || '').localeCompare(String(b.pvm || '')));
      if (points.length >= 2) {
        chartHtml = renderPrSparklineHtml(formatLiftName(state.prFilter) + ' (1RM)', points);
      }
    }

    const filterHtml =
      '<div class="pr-filter-row">' +
      filterOptions
        .map((opt) => {
          const active = state.prFilter === opt.id ? 'is-active' : '';
          return '<button type="button" class="pr-filter-pill ' + active + '" data-pr-filter="' + opt.id + '">' + escapeHtml(opt.label) + '</button>';
        })
        .join('') +
      '</div>';

    const repChoices = ['1RM', '2RM', '3RM', '5RM', '10RM'];

    const rowsHtml = filtered.length
      ? '<div class="pr-list">' +
        filtered.map((r) => {
          if (state.editingPrId && state.editingPrId === r.pr_id) {
            const isKnownLift = Boolean(MAX_LABELS[r.liike]);
            const editLiftOpts = Object.keys(MAX_LABELS)
              .map((key) =>
                '<option value="' + key + '"' + (r.liike === key ? ' selected' : '') + '>' + escapeHtml(MAX_LABELS[key]) + '</option>'
              )
              .join('') +
              '<option value="__custom__"' + (!isKnownLift ? ' selected' : '') + '>Muu liike…</option>';
            const curRep = String(r.toistot || '1RM').toUpperCase();
            const repOpts = (repChoices.indexOf(curRep) === -1 ? [curRep].concat(repChoices) : repChoices)
              .map((rep) => '<option value="' + escapeHtml(rep) + '"' + (curRep === rep ? ' selected' : '') + '>' + escapeHtml(rep) + '</option>')
              .join('');

            return (
              '<div class="pr-row">' +
                '<form class="pr-edit-form" data-pr-edit-form="' + escapeHtml(r.pr_id) + '">' +
                  '<div class="pr-add-grid">' +
                    '<div class="field" style="margin-bottom:0;">' +
                      '<label>Liike</label>' +
                      '<select data-pr-edit-lift>' + editLiftOpts + '</select>' +
                    '</div>' +
                    '<div class="field' + (isKnownLift ? ' hidden' : '') + '" style="margin-bottom:0;" data-pr-edit-custom-wrap>' +
                      '<label>Oma liike</label>' +
                      '<input type="text" data-pr-edit-custom value="' + escapeHtml(isKnownLift ? '' : r.liike) + '" placeholder="esim. Voimatempaus">' +
                    '</div>' +
                    '<div class="field" style="margin-bottom:0;">' +
                      '<label>Toistot</label>' +
                      '<select data-pr-edit-reps>' + repOpts + '</select>' +
                    '</div>' +
                    '<div class="field" style="margin-bottom:0;">' +
                      '<label>Tulos (kg)</label>' +
                      '<input type="number" step="0.5" min="1" max="500" data-pr-edit-kg value="' + escapeHtml(String(r.tulos_kg)) + '" required>' +
                    '</div>' +
                    '<div class="field" style="margin-bottom:0;">' +
                      '<label>Päivämäärä</label>' +
                      '<input type="date" data-pr-edit-pvm value="' + escapeHtml(String(r.pvm || '').slice(0, 10)) + '" required>' +
                    '</div>' +
                  '</div>' +
                  '<div class="field" style="margin-top:8px;margin-bottom:0;">' +
                    '<label>Huomio</label>' +
                    '<input type="text" data-pr-edit-note value="' + escapeHtml(r.huomio || '') + '" placeholder="esim. sali-PR, kisatulos">' +
                  '</div>' +
                  '<div class="pr-edit-actions">' +
                    '<button type="button" class="btn btn-secondary btn-sm" data-pr-cancel-edit>Peruuta</button>' +
                    '<button type="submit" class="btn btn-primary btn-sm">Tallenna</button>' +
                  '</div>' +
                '</form>' +
              '</div>'
            );
          }

          const delta = deltaByPrId[r.pr_id];
          return (
            '<div class="pr-row">' +
              '<div class="pr-row-left">' +
                '<div class="pr-row-title">' +
                  '<strong>' + escapeHtml(formatLiftName(r.liike)) + '</strong>' +
                  '<span class="badge badge-blue">' + escapeHtml(r.toistot || '1RM') + '</span>' +
                '</div>' +
                '<div class="muted small tabular">' +
                  escapeHtml(formatDateFi(r.pvm)) +
                  (r.huomio ? ' · ' + escapeHtml(r.huomio) : '') +
                '</div>' +
              '</div>' +
              '<div class="pr-row-right tabular" style="display:flex;align-items:center;gap:6px;">' +
                '<div style="text-align:right;">' +
                  '<div class="pr-weight">' + escapeHtml(String(r.tulos_kg)) + ' kg</div>' +
                  (delta ? '<div class="pr-delta">' + escapeHtml(delta) + '</div>' : '') +
                '</div>' +
                '<div class="pr-row-actions">' +
                  '<button type="button" class="pr-action-btn" data-pr-edit-id="' + escapeHtml(r.pr_id) + '" title="Muokkaa merkintää">Muokkaa</button>' +
                  '<button type="button" class="pr-action-btn is-danger" data-pr-delete-id="' + escapeHtml(r.pr_id) + '" title="Poista merkintä">Poista</button>' +
                '</div>' +
              '</div>' +
            '</div>'
          );
        }).join('') +
        '</div>'
      : '<p class="muted small" style="padding:10px 0;">Ei vielä kirjattuja ennätyksiä tällä suodattimella.</p>';

    const liftOptionsHtml = Object.keys(MAX_LABELS)
      .map((key) => '<option value="' + key + '">' + escapeHtml(MAX_LABELS[key]) + '</option>')
      .join('') + '<option value="__custom__">Muu liike…</option>';

    return (
      '<section class="card">' +
        '<h3 style="font-size:1.5rem;margin-bottom:4px;">Ennätyshistoria & kehitys</h3>' +
        '<p class="muted small" style="margin-bottom:12px;">Seuraa ennätysten kehittymistä aikajanalla (1RM, 3RM ja apuliikkeet).</p>' +
        filterHtml +
        chartHtml +
        rowsHtml +
        '<details class="athlete-details-drawer" style="margin-top:14px;">' +
          '<summary>+ Kirjaa uusi ennätys (1RM / 3RM / muu liike)</summary>' +
          '<form id="add-pr-form" style="margin-top:10px;">' +
            '<div class="pr-add-grid">' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="pr-lift-select">Liike</label>' +
                '<select id="pr-lift-select">' + liftOptionsHtml + '</select>' +
              '</div>' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="pr-reps">Toistomaksimi</label>' +
                '<select id="pr-reps">' +
                  '<option value="1RM">1RM</option>' +
                  '<option value="2RM">2RM</option>' +
                  '<option value="3RM">3RM</option>' +
                  '<option value="5RM">5RM</option>' +
                '</select>' +
              '</div>' +
            '</div>' +
            '<div id="pr-custom-lift-wrap" class="field hidden" style="margin-top:10px;margin-bottom:0;">' +
              '<label for="pr-custom-lift">Oman liikkeen nimi</label>' +
              '<input id="pr-custom-lift" type="text" placeholder="esim. Voimatempaus">' +
            '</div>' +
            '<div class="pr-add-grid">' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="pr-weight">Tulos (kg)</label>' +
                '<input id="pr-weight" type="number" step="0.5" min="1" max="400" placeholder="esim. 102" required>' +
              '</div>' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="pr-date">Päivämäärä</label>' +
                '<input id="pr-date" type="date" value="' + escapeHtml(todayIso()) + '" required>' +
              '</div>' +
            '</div>' +
            '<div class="field" style="margin-top:10px;">' +
              '<label for="pr-note">Huomio (valinnainen)</label>' +
              '<input id="pr-note" type="text" placeholder="esim. Atleetticup, sali-PR, pysäytyksellä">' +
            '</div>' +
            '<button id="save-pr-btn" type="submit" class="btn btn-primary btn-block">Tallenna ennätys</button>' +
          '</form>' +
        '</details>' +
      '</section>'
    );
  }

  function parsePrDateMs(raw) {
    const s = String(raw || '').trim();
    if (!s) return NaN;
    // ISO YYYY-MM-DD
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
      return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    }
    // Finnish DD.MM.YYYY
    const fi = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (fi) {
      return Date.UTC(Number(fi[3]), Number(fi[2]) - 1, Number(fi[1]));
    }
    const parsed = Date.parse(s);
    return isNaN(parsed) ? NaN : parsed;
  }

  function renderPrSparklineHtml(title, points) {
    const w = 640;
    const h = 158;
    const padLeft = 34;
    const padRight = 28;
    const padTop = 24;
    const padBottom = 28;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;

    // Järjestä pisteet aikajärjestykseen
    const sorted = points
      .map((p, i) => ({
        kg: Number(p.tulos_kg),
        pvm: p.pvm,
        ts: parsePrDateMs(p.pvm),
        origIdx: i
      }))
      .sort((a, b) => {
        if (!isNaN(a.ts) && !isNaN(b.ts) && a.ts !== b.ts) return a.ts - b.ts;
        return a.origIdx - b.origIdx;
      });

    const values = sorted.map((p) => p.kg);
    const minVal = Math.min.apply(null, values);
    const maxVal = Math.max.apply(null, values);
    const span = Math.max(1, maxVal - minVal);
    const totalDiff = Math.round((values[values.length - 1] - values[0]) * 10) / 10;

    const validTs = sorted.every((p) => !isNaN(p.ts));
    const minTs = validTs ? sorted[0].ts : 0;
    const maxTs = validTs ? sorted[sorted.length - 1].ts : 0;
    const timeSpan = maxTs - minTs;
    const useTimeScale = validTs && timeSpan > 0;

    const coords = sorted.map((p, idx) => {
      const tRatio = useTimeScale
        ? (p.ts - minTs) / timeSpan
        : idx / Math.max(1, sorted.length - 1);
      const x = padLeft + tRatio * plotW;
      const y = padTop + plotH - ((p.kg - minVal) / span) * plotH;
      return {
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        kg: p.kg,
        pvm: p.pvm,
        ts: p.ts
      };
    });

    // Aikaruudukko x-akselille (vuodet tai kuukaudet)
    let timeGridSvg = '';
    if (useTimeScale) {
      const dayMs = 86400000;
      const totalDays = timeSpan / dayMs;
      const ticks = [];
      if (totalDays > 420) {
        const startYear = new Date(minTs).getUTCFullYear();
        const endYear = new Date(maxTs).getUTCFullYear();
        for (let yr = startYear + 1; yr <= endYear; yr++) {
          const t = Date.UTC(yr, 0, 1);
          if (t > minTs && t < maxTs) {
            ticks.push({ ts: t, label: String(yr) });
          }
        }
      } else if (totalDays > 65) {
        const dStart = new Date(minTs);
        let yr = dStart.getUTCFullYear();
        let mo = dStart.getUTCMonth() + 1;
        const step = totalDays > 220 ? 3 : 1;
        while (true) {
          if (mo >= 12) {
            yr += Math.floor(mo / 12);
            mo = mo % 12;
          }
          const t = Date.UTC(yr, mo, 1);
          if (t >= maxTs) break;
          if (t > minTs) {
            ticks.push({ ts: t, label: (mo + 1) + '/' + String(yr).slice(-2) });
          }
          mo += step;
        }
      } else {
        const midTs = Math.round((minTs + maxTs) / 2);
        const midDate = new Date(midTs);
        ticks.push({
          ts: midTs,
          label: midDate.getUTCDate() + '.' + (midDate.getUTCMonth() + 1) + '.'
        });
      }

      timeGridSvg = ticks
        .map((tk) => {
          const tx = Math.round((padLeft + ((tk.ts - minTs) / timeSpan) * plotW) * 10) / 10;
          if (tx < padLeft + 24 || tx > w - padRight - 24) return '';
          return (
            '<line x1="' + tx + '" y1="' + padTop + '" x2="' + tx + '" y2="' + (padTop + plotH) + '" stroke="#DCE3EC" stroke-width="1" stroke-dasharray="3 3"/>' +
            '<text x="' + tx + '" y="' + (h - 7) + '" text-anchor="middle" font-size="10" fill="#64748B">' + escapeHtml(tk.label) + '</text>'
          );
        })
        .join('');
    }

    // Vaakasuuntaiset apuviivat (min & max) + akselilinjat
    const baseAxisY = padTop + plotH;
    const refLinesSvg =
      '<line x1="' + padLeft + '" y1="' + padTop + '" x2="' + (w - padRight) + '" y2="' + padTop + '" stroke="#E2E8F0" stroke-width="1" stroke-dasharray="2 3"/>' +
      '<line x1="' + padLeft + '" y1="' + baseAxisY + '" x2="' + (w - padRight) + '" y2="' + baseAxisY + '" stroke="#CBD5E1" stroke-width="1"/>';

    const polyPoints = coords.map((c) => c.x + ',' + c.y).join(' ');
    const areaPoints =
      coords[0].x + ',' + baseAxisY + ' ' +
      polyPoints + ' ' +
      coords[coords.length - 1].x + ',' + baseAxisY;

    // Pisteet ja kilolabelit törmäyksenestolla (lähekkäiset päivämäärät porrastetaan)
    const placedLabels = [];
    const circles = coords
      .map((c, idx) => {
        let labelY = c.y - 9;
        let labelX = c.x;
        let anchor = 'middle';
        if (idx === 0) anchor = 'start';
        if (idx === coords.length - 1) anchor = 'end';

        const collidesAbove = placedLabels.some(
          (pl) => Math.abs(pl.x - labelX) < 26 && Math.abs(pl.y - labelY) < 13
        );
        if (collidesAbove) {
          const altY = c.y + 16;
          if (altY <= baseAxisY + 4) {
            labelY = altY;
          } else {
            labelY = c.y - 20;
          }
        }
        placedLabels.push({ x: labelX, y: labelY });

        return (
          '<circle cx="' + c.x + '" cy="' + c.y + '" r="4.5" fill="#C42829" stroke="#FFFFFF" stroke-width="2">' +
            '<title>' + escapeHtml(formatDateFi(c.pvm)) + ': ' + escapeHtml(String(c.kg)) + ' kg</title>' +
          '</circle>' +
          '<text x="' + labelX + '" y="' + labelY + '" text-anchor="' + anchor + '" font-size="11" font-weight="700" fill="#112236" paint-order="stroke" stroke="#F8FAFC" stroke-width="3">' +
            escapeHtml(String(c.kg)) +
          '</text>'
        );
      })
      .join('');

    return (
      '<div class="pr-chart-box">' +
        '<div class="pr-chart-head tabular">' +
          '<strong>' + escapeHtml(title) + '</strong>' +
          '<span class="badge badge-green">' + escapeHtml(String(values[0])) + ' kg → ' + escapeHtml(String(values[values.length - 1])) + ' kg (' + (totalDiff >= 0 ? '+' : '') + totalDiff + ' kg)</span>' +
        '</div>' +
        '<svg class="pr-chart-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + escapeHtml(title) + ' kehitys aikajanalla">' +
          refLinesSvg +
          timeGridSvg +
          '<polygon fill="rgba(17, 34, 54, 0.06)" points="' + areaPoints + '"/>' +
          '<polyline fill="none" stroke="#112236" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="' + polyPoints + '"/>' +
          circles +
        '</svg>' +
        '<div style="display:flex;justify-content:space-between;font-size:0.76rem;color:var(--ink-muted);" class="tabular">' +
          '<span>' + escapeHtml(formatDateFi(sorted[0].pvm)) + '</span>' +
          '<span class="muted" style="font-size:0.72rem;">Aikaskaalattu (x-akseli = aika)</span>' +
          '<span>' + escapeHtml(formatDateFi(sorted[sorted.length - 1].pvm)) + '</span>' +
        '</div>' +
      '</div>'
    );
  }

  /* ==========================================================================
   * 8. VALMENTAJA: RYHMÄN TILANNEKUVA
   * ========================================================================== */

  function renderCoachGroupFilterHtml(groups) {
    const list = Array.isArray(groups) ? groups : [];
    if (list.length <= 1) return '';
    let pills = '<button type="button" class="pr-filter-pill ' + (state.coachGroupFilter === 'all' ? 'is-active' : '') + '" data-coach-group-filter="all">Kaikki ryhmät (' + list.length + ')</button>';
    list.forEach((g) => {
      const gid = g.ryhma_id || g.nimi;
      const act = state.coachGroupFilter.toLowerCase() === String(gid).toLowerCase() ? 'is-active' : '';
      const archTag = String(g.tila || '').toLowerCase() === 'arkistoitu' ? ' (ark.)' : '';
      pills += '<button type="button" class="pr-filter-pill ' + act + '" data-coach-group-filter="' + escapeHtml(gid) + '">' + escapeHtml((g.nimi || gid) + archTag) + '</button>';
    });
    return '<div class="pr-filter-row" style="margin-bottom:12px;">' + pills + '</div>';
  }

  function renderCoachOverviewPanel() {
    const container = document.getElementById('panel-coach-overview');
    const data = state.coachData;

    if (!data) {
      container.innerHTML = '<div class="card empty-state"><h3>Valmentajan tietoja ei ladattu</h3></div>';
      return;
    }

    const coachGroups = data.groups || [];
    const grpFilter = state.coachGroupFilter;
    const matchesGroup = (grpName) => {
      if (!grpFilter || grpFilter === 'all') return true;
      return String(grpName || '').trim().toLowerCase() === grpFilter.toLowerCase();
    };

    const athletes = (data.athletes || []).filter((a) => matchesGroup(a.ryhma));
    const activeAthletes = athletes.filter((a) => String(a.tila || 'Aktiivinen').toLowerCase() === 'aktiivinen');
    const pausedAthletes = athletes.filter((a) => String(a.tila || '').toLowerCase() === 'tauolla');
    const allowedIds = new Set(athletes.map((a) => a.athlete_id));
    const logs = (data.logs || []).filter((l) => allowedIds.has(l.athlete_id));
    const workouts = (data.workouts || []).filter((w) => allowedIds.has(w.athlete_id));
    const athleteById = new Map(athletes.map((a) => [a.athlete_id, a]));

    // Viimeisen 7 päivän lokit
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const cutoffIso = toIsoDate(sevenDaysAgo);
    const recentLogsCount = logs.filter((l) => String(l.suoritettu_pvm || '') >= cutoffIso).length;

    // Poikkeamat (kivut/haasteet, paljon pummeja, korkea RPE tai matala vireys) — vain aktiiviset urheilijat
    const flaggedLogs = logs.filter((l) => {
      const ath = athleteById.get(l.athlete_id);
      if (ath && String(ath.tila || 'Aktiivinen').toLowerCase() !== 'aktiivinen') return false;
      return isLogFlagged(l);
    });

    const titleGroupLabel = grpFilter === 'all'
      ? (coachGroups.length > 1 ? coachGroups.length + ' ryhmää' : (data.group || 'TAK'))
      : grpFilter;

    let html =
      '<div class="section-header">' +
        '<div><h2>Ryhmän tilannekuva · ' + escapeHtml(titleGroupLabel) + '</h2>' +
        '<p class="muted small">Nostaa esiin kivut, pummit ja viimeisimmät harjoituskirjaukset.' +
          (pausedAthletes.length ? ' (' + pausedAthletes.length + ' tauolla)' : '') +
        '</p></div>' +
      '</div>' +
      renderCoachGroupFilterHtml(coachGroups) +

      '<div class="kpi-grid tabular">' +
        '<div class="kpi-card"><div class="kpi-label">Aktiivisia</div><div class="kpi-value">' + activeAthletes.length + '</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Lokeja (7 pv)</div><div class="kpi-value">' + recentLogsCount + '</div></div>' +
        '<div class="kpi-card ' + (flaggedLogs.length ? 'has-alerts' : '') + '"><div class="kpi-label">Huomioitavat</div><div class="kpi-value">' + flaggedLogs.length + '</div></div>' +
      '</div>';

    // Uusien urheilijoiden alkukyselyt ja ohjelmointia odottavat (vain aktiiviset)
    const pendingOnboarding = activeAthletes.filter((a) => String(a.alkukysely_tila || '').toLowerCase() === 'odottaa');
    const readyForProgram = activeAthletes.filter((a) => {
      const done = String(a.alkukysely_tila || '').toLowerCase() === 'valmis';
      const hasWorkouts = workouts.some((w) => w.athlete_id === a.athlete_id && String(w.tila || '').toLowerCase() === 'julkaistu');
      return done && !hasWorkouts;
    });
    if (pendingOnboarding.length || readyForProgram.length) {
      html += '<section class="card"><h3 style="font-size:1.5rem;margin-bottom:8px;">Uudet urheilijat & alkukyselyt</h3>';
      readyForProgram.forEach((ath) => {
        html +=
          '<div class="activity-row">' +
            '<div>' +
              '<strong>' + escapeHtml(ath.nimi) + '</strong> ' +
              '<span class="badge badge-green">Alkukysely valmis · odottaa ohjelmaa</span>' +
              '<div class="muted small" style="margin-top:2px;">' +
                (ath.nykyinen_harjoitus ? 'Ilmoitettu tilanne: ' + escapeHtml(ath.nykyinen_harjoitus) : '') +
                (ath.aloitusharjoitus ? ' · Valmentajan aloitus: ' + escapeHtml(ath.aloitusharjoitus) : '') +
              '</div>' +
            '</div>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-jump-athlete="' + escapeHtml(ath.athlete_id) + '">Avaa tiedot →</button>' +
          '</div>';
      });
      pendingOnboarding.forEach((ath) => {
        html +=
          '<div class="activity-row">' +
            '<div>' +
              '<strong>' + escapeHtml(ath.nimi) + '</strong> ' +
              '<span class="badge badge-gold">Alkukysely kesken</span>' +
              (ath.aloitusharjoitus ? '<div class="muted small" style="margin-top:2px;">Aloitusharjoitus asetettu: ' + escapeHtml(ath.aloitusharjoitus) + '</div>' : '') +
            '</div>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-jump-athlete="' + escapeHtml(ath.athlete_id) + '">Avaa →</button>' +
          '</div>';
      });
      html += '</section>';
    }

    // Poikkeamien nosto esiin
    html += '<section class="card"><h3 style="font-size:1.5rem;margin-bottom:10px;">Poikkeamat ja huomiot</h3>';
    if (!flaggedLogs.length) {
      html += '<p class="muted">Ei raportoituja kipuja, korkeaa pummimäärää tai kuormitushälytyksiä.</p>';
    } else {
      flaggedLogs.slice(0, 8).forEach((log) => {
        const ath = athleteById.get(log.athlete_id);
        const reasons = getAlertReasons(log);
        html +=
          '<div class="alert-card">' +
            '<div class="alert-card-top">' +
              '<strong>' + escapeHtml(ath ? ath.nimi : log.athlete_id) + '</strong>' +
              '<span class="muted small tabular">' + escapeHtml(formatDateFi(log.suoritettu_pvm)) + '</span>' +
            '</div>' +
            '<div class="metric-strip" style="margin-bottom:8px;">' +
              reasons.map((r) => '<span class="badge badge-red">' + escapeHtml(r) + '</span>').join('') +
            '</div>' +
            (log.haasteet_kivut
              ? '<p class="small" style="color:#6E1516;margin-bottom:8px;">' + escapeHtml(log.haasteet_kivut) + '</p>'
              : '') +
            '<button type="button" class="btn btn-secondary btn-sm" data-jump-athlete="' + escapeHtml(log.athlete_id) + '">Avaa urheilijan tiedot →</button>' +
          '</div>';
      });
    }
    html += '</section>';

    // Kuka on treenannut viimeksi
    const latestLogByAthlete = new Map();
    logs.forEach((l) => {
      const prev = latestLogByAthlete.get(l.athlete_id);
      if (!prev || String(l.suoritettu_pvm || '') > String(prev.suoritettu_pvm || '')) {
        latestLogByAthlete.set(l.athlete_id, l);
      }
    });

    const publishedCountByAthlete = new Map();
    workouts.forEach((w) => {
      if (String(w.tila || '').toLowerCase() === 'julkaistu') {
        publishedCountByAthlete.set(w.athlete_id, (publishedCountByAthlete.get(w.athlete_id) || 0) + 1);
      }
    });

    const sortedAthletes = athletes.slice().sort((a, b) => {
      const la = latestLogByAthlete.get(a.athlete_id);
      const lb = latestLogByAthlete.get(b.athlete_id);
      return String((lb && lb.suoritettu_pvm) || '').localeCompare(String((la && la.suoritettu_pvm) || ''));
    });

    html += '<section class="card"><h3 style="font-size:1.5rem;margin-bottom:6px;">Viimeisin treeni ryhmässä</h3>';
    if (!sortedAthletes.length) {
      html += '<p class="muted">Ryhmässä ei ole vielä urheilijoita.</p>';
    } else {
      sortedAthletes.forEach((ath) => {
        const lastLog = latestLogByAthlete.get(ath.athlete_id);
        const pubCount = publishedCountByAthlete.get(ath.athlete_id) || 0;
        const athStatus = String(ath.tila || 'Aktiivinen').trim();
        const isPaused = athStatus.toLowerCase() !== 'aktiivinen';
        html +=
          '<div class="activity-row" style="' + (isPaused ? 'opacity:0.72;' : '') + '">' +
            '<div>' +
              '<strong>' + escapeHtml(ath.nimi) + '</strong> ' +
              '<span class="muted small">(' + escapeHtml(ath.ryhma || '') + (ath.ikaluokka ? ' · ' + escapeHtml(ath.ikaluokka) : '') + ')</span> ' +
              (isPaused ? '<span class="badge badge-gold">' + escapeHtml(athStatus) + '</span>' : '') +
              '<div class="muted small tabular">' +
                (lastLog
                  ? 'Viimeisin treeni: <strong>' + escapeHtml(formatDateFi(lastLog.suoritettu_pvm)) + '</strong> · Vireys ' + lastLog.vireystila_1_5 + '/5 · RPE ' + lastLog.rpe_1_10 + ' · Pummit ' + (lastLog.pummit_kpl || 0)
                  : 'Ei vielä kirjattuja treenejä') +
              '</div>' +
            '</div>' +
            '<div class="btn-row" style="align-items:center;">' +
              '<span class="badge ' + (pubCount > 0 ? 'badge-blue' : 'badge-neutral') + '">' + pubCount + ' julkaistu</span>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-jump-athlete="' + escapeHtml(ath.athlete_id) + '">Profiili</button>' +
            '</div>' +
          '</div>';
      });
    }
    html += '</section>';

    container.innerHTML = html;

    container.querySelectorAll('[data-coach-group-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.coachGroupFilter = btn.getAttribute('data-coach-group-filter') || 'all';
        renderCoachOverviewPanel();
      });
    });

    container.querySelectorAll('[data-jump-athlete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.highlightedAthleteId = btn.getAttribute('data-jump-athlete');
        state.coachSearch = '';
        state.activeTab = 'coach-athletes';
        renderApp();
      });
    });
  }

  /* ==========================================================================
   * 9. VALMENTAJA: RYHMIEN HALLINTA & URHEILIJALISTAUS
   * ========================================================================== */

  function renderCoachGroupsManagerHtml(data) {
    if (!state.coachGroupsOpen) return '';
    const groups = data.groups || [];
    const coaches = data.coaches || [];
    const athletes = data.athletes || [];
    const editing = state.editingGroupId
      ? groups.find((g) => g.ryhma_id === state.editingGroupId) || null
      : null;

    const omaModeLabels = {
      rytmi_3_4: 'Oma treeni 3–4:1',
      vapaa: 'Oma treeni vapaa',
      pois: 'Ei omaa treeniä'
    };

    let listHtml = '';
    groups.forEach((g) => {
      const memCount = athletes.filter((a) => String(a.ryhma || '').toLowerCase() === String(g.ryhma_id || '').toLowerCase()).length;
      const isArch = String(g.tila || '').toLowerCase() === 'arkistoitu';
      const coachNames = (g.valmentajat || []).map((cid) => {
        const c = coaches.find((x) => x.athlete_id.toLowerCase() === cid.toLowerCase());
        return c ? c.nimi : cid;
      }).join(', ');

      listHtml +=
        '<div class="group-mgmt-row ' + (isArch ? 'is-archived' : '') + '">' +
          '<div class="group-mgmt-info">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
              '<strong>' + escapeHtml(g.nimi || g.ryhma_id) + '</strong>' +
              '<span class="badge badge-navy">' + memCount + ' urheilijaa</span>' +
              (isArch ? '<span class="badge badge-neutral">Arkistoitu</span>' : '<span class="badge badge-green">Aktiivinen</span>') +
              '<span class="badge badge-blue">' + escapeHtml(omaModeLabels[g.oma_harjoitus_tila] || g.oma_harjoitus_tila) + '</span>' +
              (g.kyykkyohjelma_kaytossa ? '<span class="badge badge-neutral">Kyykky 10–30</span>' : '') +
              (g.seuraava_kisa ? '<span class="badge badge-gold">' + escapeHtml(g.seuraava_kisa) + '</span>' : '') +
            '</div>' +
            '<div class="muted small" style="margin-top:3px;">Valmentajat: ' + escapeHtml(coachNames || '–') +
              (g.ai_ohjeistus ? ' · AI: ' + escapeHtml(g.ai_ohjeistus.slice(0, 90)) + (g.ai_ohjeistus.length > 90 ? '…' : '') : '') +
            '</div>' +
          '</div>' +
          '<div class="btn-row" style="gap:6px;">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-edit-group="' + escapeHtml(g.ryhma_id) + '">Muokkaa</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-archive-group="' + escapeHtml(g.ryhma_id) + '" data-next-status="' + (isArch ? 'Aktiivinen' : 'Arkistoitu') + '">' +
              (isArch ? 'Palauta' : 'Arkistoi') +
            '</button>' +
            (memCount === 0
              ? '<button type="button" class="btn btn-secondary btn-sm" style="color:var(--tak-crimson);" data-delete-group="' + escapeHtml(g.ryhma_id) + '">Poista</button>'
              : '') +
          '</div>' +
        '</div>';
    });

    const curCoaches = editing ? (editing.valmentajat || []) : [String(state.user && state.user.athlete_id || '').toLowerCase()];
    const coachChecksHtml = coaches.map((c) => {
      const checked = curCoaches.includes(c.athlete_id.toLowerCase()) ? 'checked' : '';
      return (
        '<label class="coach-check-chip">' +
          '<input type="checkbox" name="valmentajat" value="' + escapeHtml(c.athlete_id) + '" ' + checked + '>' +
          '<span>' + escapeHtml(c.nimi) + '</span>' +
        '</label>'
      );
    }).join('');

    return (
      '<section class="card group-mgmt-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">' +
          '<h3 style="font-size:1.45rem;">Ryhmien hallinta &amp; ryhmäkohtaiset säännöt</h3>' +
          '<button type="button" id="close-groups-mgmt-btn" class="btn btn-secondary btn-sm">Sulje</button>' +
        '</div>' +
        '<div class="group-mgmt-list">' + (listHtml || '<p class="muted small">Ei vielä ryhmiä.</p>') + '</div>' +
        '<form id="coach-save-group-form" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
            '<strong style="color:var(--tak-navy);">' + (editing ? 'Muokkaa ryhmää: ' + escapeHtml(editing.nimi) : '+ Luo uusi ryhmä') + '</strong>' +
            (editing ? '<button type="button" id="cancel-edit-group-btn" class="btn btn-ghost btn-sm">Peruuta muokkaus</button>' : '') +
          '</div>' +
          '<input type="hidden" name="ryhma_id" value="' + escapeHtml(editing ? editing.ryhma_id : '') + '">' +
          '<input type="hidden" name="is_edit" value="' + (editing ? '1' : '') + '">' +
          '<div class="maxes-grid">' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="grp-nimi">Ryhmän nimi *</label>' +
              '<input id="grp-nimi" name="nimi" type="text" placeholder="esim. Kilparyhmä tai Nuoret" value="' + escapeHtml(editing ? editing.nimi : '') + '" required>' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="grp-next-comp">Seuraava kisa / kausitavoite</label>' +
              '<input id="grp-next-comp" name="seuraava_kisa" type="text" placeholder="esim. 9.1.2027 Seurakisat" value="' + escapeHtml(editing ? editing.seuraava_kisa : '') + '">' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="grp-oma-tila">Oma harjoitus -sääntö</label>' +
              '<select id="grp-oma-tila" name="oma_harjoitus_tila">' +
                '<option value="rytmi_3_4" ' + (!editing || editing.oma_harjoitus_tila === 'rytmi_3_4' ? 'selected' : '') + '>Suositus 3–4:1 (Toman malli)</option>' +
                '<option value="vapaa" ' + (editing && editing.oma_harjoitus_tila === 'vapaa' ? 'selected' : '') + '>Vapaavalintainen (näytetään ilman muistutusta)</option>' +
                '<option value="pois" ' + (editing && editing.oma_harjoitus_tila === 'pois' ? 'selected' : '') + '>Ei käytössä tässä ryhmässä</option>' +
              '</select>' +
            '</div>' +
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="grp-squat-on">Erillinen kyykkyohjelma (10–30)</label>' +
              '<select id="grp-squat-on" name="kyykkyohjelma_kaytossa">' +
                '<option value="Kyllä" ' + (!editing || editing.kyykkyohjelma_kaytossa ? 'selected' : '') + '>Käytössä</option>' +
                '<option value="Ei" ' + (editing && !editing.kyykkyohjelma_kaytossa ? 'selected' : '') + '>Ei käytössä</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="field" style="margin-top:10px;margin-bottom:0;">' +
            '<label>Ryhmän valmentajat (voit valita useita)</label>' +
            '<div class="coach-checks-row">' + coachChecksHtml + '</div>' +
          '</div>' +
          '<div class="field" style="margin-top:10px;margin-bottom:0;">' +
            '<label for="grp-oma-ohje">Ryhmän oma harjoitus -ohje (valinnainen)</label>' +
            '<input id="grp-oma-ohje" name="oma_harjoitus_ohje" type="text" placeholder="esim. 1 oma harjoitus joka 3.–4. kerralle heikkouksien kehittämiseen" value="' + escapeHtml(editing ? editing.oma_harjoitus_ohje : '') + '">' +
          '</div>' +
          '<div class="field" style="margin-top:10px;margin-bottom:10px;">' +
            '<label for="grp-ai-guide">Ryhmän AI-valmennuslinja (ohje Geminille)</label>' +
            '<textarea id="grp-ai-guide" name="ai_ohjeistus" placeholder="esim. Masters-ryhmä: priorisoi lajitekniikka ja hallittu palautuminen…">' + escapeHtml(editing ? editing.ai_ohjeistus : '') + '</textarea>' +
          '</div>' +
          '<button type="submit" id="save-group-submit-btn" class="btn btn-primary btn-sm">' +
            (editing ? 'Tallenna ryhmän muutokset' : 'Luo ryhmä') +
          '</button>' +
        '</form>' +
      '</section>'
    );
  }

  function renderCoachAthletesPanel() {
    const container = document.getElementById('panel-coach-athletes');
    const data = state.coachData;
    if (!data) return;

    const coachGroups = data.groups || [];
    const allActiveGroups = data.all_active_groups || coachGroups;
    const grpFilter = state.coachGroupFilter;
    const athletes = data.athletes || [];
    const workouts = data.workouts || [];
    const logs = data.logs || [];
    const allPrs = data.pr_history || [];
    const q = state.coachSearch.trim().toLowerCase();

    const filtered = athletes.filter((a) => {
      if (grpFilter && grpFilter !== 'all' && String(a.ryhma || '').toLowerCase() !== grpFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      const hay = [a.nimi, a.athlete_id, a.ryhma, a.tila, a.ikaluokka, a.vahvuudet, a.heikkoudet, a.vammat_rajoitteet]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    const programs = data.programs || [];
    const activeCoachGroups = coachGroups.filter((g) => String(g.tila || 'Aktiivinen').toLowerCase() !== 'arkistoitu');
    const defaultGroup = (grpFilter && grpFilter !== 'all')
      ? grpFilter
      : ((activeCoachGroups[0] && activeCoachGroups[0].ryhma_id) || String(data.group || 'Masters').split(',')[0].trim() || 'Masters');
    const suggestedTempPin = generateRandomPin6();

    const groupSelectOptsHtml = (list, selectedVal) => {
      const items = list.length ? list : [{ ryhma_id: defaultGroup, nimi: defaultGroup }];
      return items.map((g) => {
        const gid = g.ryhma_id || g.nimi;
        const sel = String(gid).toLowerCase() === String(selectedVal || '').toLowerCase() ? ' selected' : '';
        return '<option value="' + escapeHtml(gid) + '"' + sel + '>' + escapeHtml(g.nimi || gid) + '</option>';
      }).join('');
    };

    const programOptionsHtml = (selectedVal) => {
      let opts = '<option value="">Ei asetettu (kysytään urheilijalta alkukyselyssä)</option>';
      programs.forEach((p) => {
        const label = p.harjoitus_nimi || p.program_id;
        const sel = selectedVal && selectedVal === label ? ' selected' : '';
        opts += '<option value="' + escapeHtml(label) + '"' + sel + '>' + escapeHtml(label) + '</option>';
      });
      if (selectedVal && !programs.some((p) => (p.harjoitus_nimi || p.program_id) === selectedVal)) {
        opts += '<option value="' + escapeHtml(selectedVal) + '" selected>' + escapeHtml(selectedVal) + '</option>';
      }
      return opts;
    };

    let inviteHtml = '';
    if (state.lastCreatedInvite) {
      const inv = state.lastCreatedInvite;
      const appUrl = window.location.origin + window.location.pathname;
      const inviteText =
        'Hei ' + inv.nimi + '!\n\n' +
        (inv.isReset
          ? 'TAK-treenari -koodisi on nollattu. Uusi kirjautumiskoodisi:\n'
          : 'Sinulle on luotu tunnus Turun Atleettiklubin TAK-treenari -sovellukseen:\n') +
        'Osoite: ' + appUrl + '\n' +
        'Tunnus: ' + inv.athlete_id + '\n' +
        'Koodi: ' + inv.pin + '\n\n' +
        (inv.isReset
          ? 'Kirjaudu sisään tällä koodilla.'
          : 'Kirjaudu sisään, vaihda ensimmäisellä kerralla oma koodi ja täytä lyhyt alkukysely (ennätykset, vahvuudet ja missä harjoituksessa menet).');

      inviteHtml =
        '<section class="invite-box">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
            '<strong>' + (inv.isReset ? 'Uusi koodi luotu: ' : 'Uusi urheilija lisätty: ') + escapeHtml(inv.nimi) + '</strong>' +
            '<button type="button" id="close-invite-btn" class="btn btn-secondary btn-sm">Sulje</button>' +
          '</div>' +
          '<pre id="coach-invite-text">' + escapeHtml(inviteText) + '</pre>' +
          '<button type="button" id="copy-invite-btn" class="btn btn-primary btn-sm">Kopioi kutsuviesti (WhatsApp / sähköposti)</button>' +
        '</section>';
    }

    let addFormHtml = '';
    if (state.coachAddOpen) {
      addFormHtml =
        '<section class="card coach-add-card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">' +
            '<h3 style="font-size:1.4rem;">Lisää uusi urheilija</h3>' +
            '<button type="button" id="cancel-add-athlete-btn" class="btn btn-secondary btn-sm">Sulje</button>' +
          '</div>' +
          '<form id="coach-create-athlete-form">' +
            '<div class="maxes-grid">' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="new-ath-name">Nimi *</label>' +
                '<input id="new-ath-name" name="nimi" type="text" placeholder="esim. Maija Meikäläinen" required>' +
              '</div>' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="new-ath-id">Käyttäjätunnus (athlete_id) *</label>' +
                '<input id="new-ath-id" name="new_athlete_id" type="text" placeholder="esim. maija" pattern="[a-zA-Z0-9_\\-]{2,32}" required>' +
              '</div>' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="new-ath-group">Ryhmä *</label>' +
                '<select id="new-ath-group" name="ryhma" required>' +
                  groupSelectOptsHtml(activeCoachGroups, defaultGroup) +
                '</select>' +
              '</div>' +
              '<div class="field" style="margin-bottom:0;">' +
                '<label for="new-ath-pin">Alustava koodi (min 6 merkkiä) *</label>' +
                '<input id="new-ath-pin" name="temp_pin" type="text" minlength="6" class="tabular" value="' + escapeHtml(suggestedTempPin) + '" required>' +
              '</div>' +
            '</div>' +
            '<div class="field" style="margin-top:10px;">' +
              '<label for="new-ath-start">Aloitusharjoitus (valinnainen – täysin uudelle urheilijalle)</label>' +
              '<select id="new-ath-start" name="aloitusharjoitus">' +
                programOptionsHtml('') +
              '</select>' +
            '</div>' +
            '<p class="muted small" style="margin-bottom:10px;">Urheilija joutuu vaihtamaan oman koodin ja täyttämään alkukyselyn ensimmäisellä kirjautumisella.</p>' +
            '<button id="create-athlete-submit-btn" type="submit" class="btn btn-primary">Luo tunnus & kutsuviesti</button>' +
          '</form>' +
        '</section>';
    }

    let html =
      '<div class="section-header">' +
        '<div><h2>Urheilijat &amp; ryhmät</h2>' +
        '<p class="muted small">Maksimit, vahvuudet, ryhmäsiirrot, tila sekä ryhmäkohtaiset säännöt.</p></div>' +
        '<div class="btn-row" style="gap:8px;">' +
          '<button type="button" id="toggle-groups-mgmt-btn" class="btn btn-secondary btn-sm">' +
            (state.coachGroupsOpen ? 'Sulje ryhmät' : 'Ryhmät & säännöt (' + coachGroups.length + ')') +
          '</button>' +
          '<button type="button" id="toggle-add-athlete-btn" class="btn btn-primary btn-sm">' +
            (state.coachAddOpen ? 'Sulje lomake' : '+ Lisää uusi urheilija') +
          '</button>' +
        '</div>' +
      '</div>' +
      renderCoachGroupFilterHtml(coachGroups) +
      renderCoachGroupsManagerHtml(data) +
      inviteHtml +
      addFormHtml +
      '<div class="field">' +
        '<input id="coach-athlete-search" type="search" placeholder="Hae urheilijaa, ryhmää, vammaa tai vahvuutta…" value="' + escapeHtml(state.coachSearch) + '">' +
      '</div>';

    if (!filtered.length) {
      html += '<div class="card empty-state"><h3>Ei osumia haulla</h3></div>';
    } else {
      filtered.forEach((ath) => {
        const athLogs = logs.filter((l) => l.athlete_id === ath.athlete_id);
        const athWorkouts = workouts.filter((w) => w.athlete_id === ath.athlete_id);
        const athPrs = allPrs.filter((r) => r.athlete_id === ath.athlete_id);
        const total = calcOlympicTotal(ath);
        const isHighlighted = state.highlightedAthleteId === ath.athlete_id;

        const miniMaxHtml = Object.keys(MAX_LABELS)
          .map((field) => {
            const val = ath[field] ? ath[field] + ' kg' : '–';
            return '<div class="mini-max-box tabular"><span>' + escapeHtml(MAX_LABELS[field]) + '</span><strong>' + escapeHtml(val) + '</strong></div>';
          })
          .join('');

        const logsListHtml = athLogs.length
          ? athLogs.slice(0, 5).map((l) => {
              const flagged = isLogFlagged(l);
              return (
                '<div style="padding:10px 0;border-bottom:1px solid var(--border-subtle);">' +
                  '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
                    '<strong class="tabular">' + escapeHtml(formatDateFi(l.suoritettu_pvm)) + ' · ' + escapeHtml((l.toteutunut && l.toteutunut.title) || l.workout_id) + '</strong>' +
                    '<span class="badge ' + (flagged ? 'badge-red' : 'badge-green') + ' tabular">Vireys ' + l.vireystila_1_5 + '/5 · RPE ' + l.rpe_1_10 + ' · Pummit ' + (l.pummit_kpl || 0) + '</span>' +
                  '</div>' +
                  (l.onnistumiset_huomiot ? '<p class="small" style="margin-top:4px;color:#145333;">+ ' + escapeHtml(l.onnistumiset_huomiot) + '</p>' : '') +
                  (l.haasteet_kivut ? '<p class="small" style="margin-top:4px;color:#8E1A1B;">! ' + escapeHtml(l.haasteet_kivut) + '</p>' : '') +
                '</div>'
              );
            }).join('')
          : '<p class="muted small" style="margin-top:8px;">Ei vielä treenilokeja.</p>';

        const prListHtml = renderCoachPrHistoryHtml(ath.athlete_id, athPrs);

        const workoutsListHtml = athWorkouts.length
          ? athWorkouts.slice(0, 6).map((w) => {
              const t = w.treeni || safeParseJson(w.treeni_json) || {};
              return (
                '<div style="padding:8px 0;border-bottom:1px solid var(--border-subtle);">' +
                  '<div style="display:flex;justify-content:space-between;gap:8px;">' +
                    '<strong>' + escapeHtml(t.title || w.workout_id) + '</strong>' +
                    '<span class="badge ' + (w.tila === 'Julkaistu' ? 'badge-green' : 'badge-neutral') + '">' + escapeHtml(w.tila) + '</span>' +
                  '</div>' +
                  (w.ai_muutokset ? '<p class="small muted" style="margin-top:4px;">AI: ' + escapeHtml(w.ai_muutokset) + '</p>' : '') +
                '</div>'
              );
            }).join('')
          : '<p class="muted small" style="margin-top:8px;">Ei suunniteltuja treenejä.</p>';

        const athAge = deriveAgeInfo(ath.syntymavuosi, ath.sukupuoli, ath.ikaluokka);
        const safeId = escapeHtml(ath.athlete_id);
        const isPendingOnboarding = String(ath.alkukysely_tila || '').toLowerCase() === 'odottaa';
        const athStatus = String(ath.tila || 'Aktiivinen').trim() || 'Aktiivinen';
        const isNotActive = athStatus.toLowerCase() !== 'aktiivinen';

        html +=
          '<article class="card athlete-card" id="athlete-card-' + safeId + '" style="' + (isHighlighted ? 'border:2px solid var(--tak-crimson);' : '') + (isNotActive ? 'opacity:0.84;' : '') + '">' +
            '<div class="athlete-card-head">' +
              '<div>' +
                '<h3 style="font-size:1.6rem;">' + escapeHtml(ath.nimi) + '</h3>' +
                '<div class="metric-strip tabular" style="margin-top:4px;margin-bottom:0;">' +
                  '<span class="badge badge-navy">' + escapeHtml(ath.ryhma) + '</span>' +
                  (isNotActive ? '<span class="badge badge-gold">' + escapeHtml(athStatus) + '</span>' : '') +
                  (isPendingOnboarding ? '<span class="badge badge-gold">Alkukysely kesken</span>' : '') +
                  (athAge.ageClass ? '<span class="badge badge-blue">' + escapeHtml(athAge.ageClass) + (athAge.age ? ' · ' + athAge.age + ' v' : '') + '</span>' : '') +
                  (ath.paino_kg ? '<span class="badge badge-green">' + escapeHtml(String(ath.paino_kg)) + ' kg</span>' : '') +
                  '<span class="badge badge-neutral">' + safeId + '</span>' +
                '</div>' +
                ((ath.nykyinen_harjoitus || ath.aloitusharjoitus)
                  ? '<div class="muted small" style="margin-top:6px;">' +
                      (ath.nykyinen_harjoitus ? '<strong>Tilanne:</strong> ' + escapeHtml(ath.nykyinen_harjoitus) : '') +
                      (ath.nykyinen_harjoitus && ath.aloitusharjoitus ? ' · ' : '') +
                      (ath.aloitusharjoitus ? '<strong>Valmentajan aloitus:</strong> ' + escapeHtml(ath.aloitusharjoitus) : '') +
                    '</div>'
                  : '') +
              '</div>' +
              '<div class="badge badge-navy tabular" style="font-size:0.9rem;padding:6px 12px;">Yhteistulos ' + (total > 0 ? total + ' kg' : '–') + '</div>' +
            '</div>' +

            (athWorkouts.length === 0 && !isNotActive
              ? '<div style="margin:10px 0 12px;padding:10px 12px;border-radius:var(--radius-sm);background:var(--tak-gold-soft);border:1px solid var(--tak-gold-border);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
                  '<div style="font-size:0.86rem;color:#543605;">' +
                    '<strong>Ei tulevia harjoituksia</strong> — luo urheilijalle ryhmän (' + escapeHtml(ath.ryhma || '–') + ') tulevat treenit 1RM-maksimien ja profiilin pohjalta.' +
                  '</div>' +
                  '<button type="button" class="btn btn-accent btn-sm" data-generate-workouts="' + safeId + '" data-generate-name="' + escapeHtml(ath.nimi) + '">' +
                    iconSpark() + '<span>Luo tulevat harjoitukset (AI)</span>' +
                  '</button>' +
                '</div>'
              : '') +

            '<div class="mini-max-grid">' + miniMaxHtml + '</div>' +

            '<div class="profile-notes-grid">' +
              '<div class="profile-note-item"><strong>Vahvuudet</strong><span>' + escapeHtml(ath.vahvuudet || '–') + '</span></div>' +
              '<div class="profile-note-item"><strong>Heikkoudet</strong><span>' + escapeHtml(ath.heikkoudet || '–') + '</span></div>' +
              '<div class="profile-note-item"><strong>Vammat / rajoitteet</strong><span>' + escapeHtml(ath.vammat_rajoitteet || 'Ei rajoitteita') + '</span></div>' +
              '<div class="profile-note-item"><strong>Palautumisprofiili & AI-ohjeistus</strong><span>' + escapeHtml(ath.palautumisprofiili || '–') + '</span></div>' +
            '</div>' +

            '<details class="athlete-details-drawer">' +
              '<summary>Muokkaa profiilia, tilaa, ryhmää &amp; koodia</summary>' +
              '<form class="coach-profile-form" data-coach-edit-athlete="' + safeId + '" style="margin-top:10px;">' +
                '<div class="maxes-grid">' +
                  '<div class="field" style="margin-bottom:0;">' +
                    '<label>Syntymävuosi</label>' +
                    '<input name="syntymavuosi" type="number" min="1920" max="2025" class="tabular" value="' + escapeHtml(String(ath.syntymavuosi || '')) + '">' +
                  '</div>' +
                  '<div class="field" style="margin-bottom:0;">' +
                    '<label>Sarja (M/N)</label>' +
                    '<select name="sukupuoli">' +
                      '<option value="" ' + (!ath.sukupuoli ? 'selected' : '') + '>Ei valittu</option>' +
                      '<option value="M" ' + (ath.sukupuoli === 'M' ? 'selected' : '') + '>Mies (M)</option>' +
                      '<option value="N" ' + (ath.sukupuoli === 'N' ? 'selected' : '') + '>Nainen (N)</option>' +
                    '</select>' +
                  '</div>' +
                  '<div class="field" style="margin-bottom:0;">' +
                    '<label>Paino (kg)</label>' +
                    '<input name="paino_kg" type="number" min="20" max="250" step="0.1" class="tabular" value="' + escapeHtml(String(ath.paino_kg || '')) + '">' +
                  '</div>' +
                '</div>' +
                '<div class="field" style="margin-top:10px;margin-bottom:0;">' +
                  '<label>Aloitusharjoitus (valmentajan valinta)</label>' +
                  '<select name="aloitusharjoitus">' +
                    programOptionsHtml(ath.aloitusharjoitus || '') +
                  '</select>' +
                '</div>' +
                '<div class="profile-notes-grid" style="margin-top:10px;">' +
                  '<div class="field" style="margin-bottom:0;"><label>Vahvuudet</label><textarea name="vahvuudet">' + escapeHtml(ath.vahvuudet || '') + '</textarea></div>' +
                  '<div class="field" style="margin-bottom:0;"><label>Heikkoudet</label><textarea name="heikkoudet">' + escapeHtml(ath.heikkoudet || '') + '</textarea></div>' +
                  '<div class="field" style="margin-bottom:0;"><label>Vammat / rajoitteet</label><textarea name="vammat_rajoitteet">' + escapeHtml(ath.vammat_rajoitteet || '') + '</textarea></div>' +
                  '<div class="field" style="margin-bottom:0;"><label>Palautumisprofiili & AI-ohjeistus</label><textarea name="palautumisprofiili">' + escapeHtml(ath.palautumisprofiili || '') + '</textarea></div>' +
                '</div>' +
                '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;">' +
                  '<button type="submit" class="btn btn-primary btn-sm">Tallenna urheilijan profiili</button>' +
                  '<button type="button" class="btn btn-secondary btn-sm" data-reset-pin-athlete="' + safeId + '" data-reset-pin-name="' + escapeHtml(ath.nimi) + '">Nollaa kirjautumiskoodi</button>' +
                '</div>' +
              '</form>' +

              '<div class="athlete-admin-split">' +
                '<div class="athlete-admin-box">' +
                  '<strong>Urheilijan tila</strong>' +
                  '<p class="muted small">Tauolla oleva urheilija ei nosta treenitaukohälytyksiä tilannekuvaan.</p>' +
                  '<div class="btn-row" style="gap:6px;margin-top:6px;">' +
                    '<select class="ath-status-select" data-status-select="' + safeId + '" style="flex:1;">' +
                      '<option value="Aktiivinen" ' + (athStatus === 'Aktiivinen' ? 'selected' : '') + '>Aktiivinen</option>' +
                      '<option value="Tauolla" ' + (athStatus === 'Tauolla' ? 'selected' : '') + '>Tauolla</option>' +
                      '<option value="Arkistoitu" ' + (athStatus === 'Arkistoitu' ? 'selected' : '') + '>Arkistoitu</option>' +
                    '</select>' +
                    '<button type="button" class="btn btn-secondary btn-sm" data-set-athlete-status="' + safeId + '" data-status-name="' + escapeHtml(ath.nimi) + '">Tallenna tila</button>' +
                  '</div>' +
                '</div>' +
                '<div class="athlete-admin-box">' +
                  '<strong>Siirrä toiseen ryhmään</strong>' +
                  '<p class="muted small">Urheilijan historia, lokit ja 1RM-ennätykset pysyvät urheilijalla koskemattomina.</p>' +
                  '<div class="btn-row" style="gap:6px;margin-top:6px;">' +
                    '<select class="ath-transfer-select" data-transfer-select="' + safeId + '" style="flex:1;">' +
                      groupSelectOptsHtml(allActiveGroups, ath.ryhma) +
                    '</select>' +
                    '<button type="button" class="btn btn-secondary btn-sm" data-transfer-athlete="' + safeId + '" data-transfer-name="' + escapeHtml(ath.nimi) + '" data-current-group="' + escapeHtml(ath.ryhma) + '">Siirrä</button>' +
                  '</div>' +
                  '<div class="transfer-checks">' +
                    '<label><input type="checkbox" data-transfer-archive="' + safeId + '" checked> Arkistoi vanhan ryhmän tekemättömät treenit</label>' +
                    '<label><input type="checkbox" data-transfer-generate="' + safeId + '" checked> Luo uuden ryhmän tulevat treenit (AI)</label>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</details>' +

            '<details class="athlete-details-drawer" ' + (isHighlighted ? 'open' : '') + '>' +
              '<summary>Viimeisimmät treenilokit (' + athLogs.length + ')</summary>' +
              logsListHtml +
            '</details>' +

            renderLiftRatiosCardHtml(ath, true) +

            '<details class="athlete-details-drawer" data-coach-pr-drawer="' + safeId + '" ' + (state.coachOpenPrDrawers[ath.athlete_id] ? 'open' : '') + '>' +
              '<summary>Ennätyshistoria & kehitys (' + athPrs.length + ')</summary>' +
              prListHtml +
            '</details>' +

            '<details class="athlete-details-drawer">' +
              '<summary>Suunnitellut treenit (' + athWorkouts.length + ')</summary>' +
              (athWorkouts.length > 0
                ? '<div style="margin:8px 0 6px;display:flex;justify-content:flex-end;">' +
                    '<button type="button" class="btn btn-secondary btn-sm" data-enrich-ai-workouts="' + safeId + '" data-enrich-name="' + escapeHtml(ath.nimi) + '">' +
                      iconSpark() + '<span>Päivitä AI-huomiot</span>' +
                    '</button>' +
                  '</div>'
                : '') +
              workoutsListHtml +
            '</details>' +
          '</article>';
      });
    }

    container.innerHTML = html;

    // Ryhmäsuodatin
    container.querySelectorAll('[data-coach-group-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.coachGroupFilter = btn.getAttribute('data-coach-group-filter') || 'all';
        renderCoachAthletesPanel();
      });
    });

    // Ryhmien hallinta & säännöt
    const toggleGroupsBtn = document.getElementById('toggle-groups-mgmt-btn');
    if (toggleGroupsBtn) {
      toggleGroupsBtn.addEventListener('click', () => {
        state.coachGroupsOpen = !state.coachGroupsOpen;
        if (!state.coachGroupsOpen) state.editingGroupId = null;
        renderCoachAthletesPanel();
      });
    }
    const closeGroupsBtn = document.getElementById('close-groups-mgmt-btn');
    if (closeGroupsBtn) {
      closeGroupsBtn.addEventListener('click', () => {
        state.coachGroupsOpen = false;
        state.editingGroupId = null;
        renderCoachAthletesPanel();
      });
    }
    const cancelEditGroupBtn = document.getElementById('cancel-edit-group-btn');
    if (cancelEditGroupBtn) {
      cancelEditGroupBtn.addEventListener('click', () => {
        state.editingGroupId = null;
        renderCoachAthletesPanel();
      });
    }
    container.querySelectorAll('[data-edit-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editingGroupId = btn.getAttribute('data-edit-group');
        renderCoachAthletesPanel();
      });
    });
    container.querySelectorAll('[data-archive-group]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const gid = btn.getAttribute('data-archive-group');
        const nextSt = btn.getAttribute('data-next-status') || 'Arkistoitu';
        btn.disabled = true;
        try {
          await apiCall('archiveGroup', { ryhma_id: gid, tila: nextSt });
          state.coachData = await apiCall('getCoachDashboard');
          renderCoachAthletesPanel();
          showToast('Ryhmä "' + gid + '" → ' + nextSt + '.', 'success');
        } catch (err) {
          showToast(err.message || 'Ryhmän päivitys epäonnistui.', 'error');
          btn.disabled = false;
        }
      });
    });
    container.querySelectorAll('[data-delete-group]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const gid = btn.getAttribute('data-delete-group');
        if (!window.confirm('Poistetaanko tyhjä ryhmä "' + gid + '" pysyvästi?')) return;
        btn.disabled = true;
        try {
          await apiCall('archiveGroup', { ryhma_id: gid, delete_group: true });
          state.coachData = await apiCall('getCoachDashboard');
          if (state.editingGroupId === gid) state.editingGroupId = null;
          if (state.coachGroupFilter === gid) state.coachGroupFilter = 'all';
          renderCoachAthletesPanel();
          showToast('Ryhmä "' + gid + '" poistettu.', 'success');
        } catch (err) {
          showToast(err.message || 'Ryhmän poisto epäonnistui.', 'error');
          btn.disabled = false;
        }
      });
    });
    const saveGroupForm = document.getElementById('coach-save-group-form');
    if (saveGroupForm) {
      saveGroupForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('save-group-submit-btn');
        btn.disabled = true;
        btn.textContent = 'Tallennetaan…';
        const fd = new FormData(saveGroupForm);
        const coachesChecked = fd.getAll('valmentajat').map((v) => String(v).trim()).filter(Boolean);
        const isEdit = fd.get('is_edit') === '1';
        const nimi = String(fd.get('nimi') || '').trim();
        const ryhmaId = String(fd.get('ryhma_id') || '').trim() || nimi;
        try {
          await apiCall('saveGroup', {
            is_edit: isEdit,
            group: {
              ryhma_id: ryhmaId,
              nimi: nimi,
              valmentajat: coachesChecked,
              oma_harjoitus_tila: String(fd.get('oma_harjoitus_tila') || 'rytmi_3_4'),
              oma_harjoitus_ohje: String(fd.get('oma_harjoitus_ohje') || '').trim(),
              kyykkyohjelma_kaytossa: String(fd.get('kyykkyohjelma_kaytossa') || 'Kyllä'),
              seuraava_kisa: String(fd.get('seuraava_kisa') || '').trim(),
              ai_ohjeistus: String(fd.get('ai_ohjeistus') || '').trim()
            }
          });
          state.coachData = await apiCall('getCoachDashboard');
          state.editingGroupId = null;
          renderCoachAthletesPanel();
          showToast(isEdit ? 'Ryhmän asetukset tallennettu!' : 'Uusi ryhmä "' + nimi + '" luotu!', 'success');
        } catch (err) {
          showToast(err.message || 'Ryhmän tallennus epäonnistui.', 'error');
          btn.disabled = false;
          btn.textContent = isEdit ? 'Tallenna ryhmän muutokset' : 'Luo ryhmä';
        }
      });
    }

    // Urheilijan tilan tallennus (Aktiivinen / Tauolla / Arkistoitu)
    container.querySelectorAll('[data-set-athlete-status]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-set-athlete-status');
        const targetName = btn.getAttribute('data-status-name') || targetId;
        const sel = container.querySelector('[data-status-select="' + targetId + '"]');
        const nextStatus = sel ? sel.value : 'Aktiivinen';
        btn.disabled = true;
        btn.textContent = 'Tallennetaan…';
        try {
          await apiCall('setAthleteStatus', { target_athlete_id: targetId, tila: nextStatus });
          state.coachData = await apiCall('getCoachDashboard');
          renderCoachAthletesPanel();
          showToast(targetName + ' → tila: ' + nextStatus + '.', 'success');
        } catch (err) {
          showToast(err.message || 'Tilan päivitys epäonnistui.', 'error');
          btn.disabled = false;
          btn.textContent = 'Tallenna tila';
        }
      });
    });

    // Urheilijan siirto toiseen ryhmään
    container.querySelectorAll('[data-transfer-athlete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-transfer-athlete');
        const targetName = btn.getAttribute('data-transfer-name') || targetId;
        const curGroup = btn.getAttribute('data-current-group') || '';
        const sel = container.querySelector('[data-transfer-select="' + targetId + '"]');
        const archChk = container.querySelector('[data-transfer-archive="' + targetId + '"]');
        const genChk = container.querySelector('[data-transfer-generate="' + targetId + '"]');
        const destGroup = sel ? sel.value : '';
        if (!destGroup || destGroup.toLowerCase() === curGroup.toLowerCase()) {
          showToast('Valitse eri kohderyhmä kuin nykyinen (' + curGroup + ').', 'info');
          return;
        }
        if (!window.confirm('Siirretäänkö ' + targetName + ' ryhmään "' + destGroup + '"?')) return;
        btn.disabled = true;
        btn.textContent = 'Siirretään…';
        try {
          const res = await apiCall('transferAthlete', {
            target_athlete_id: targetId,
            target_group_id: destGroup,
            archive_old_workouts: archChk ? archChk.checked : true,
            generate_new_workouts: genChk ? genChk.checked : false
          });
          state.coachData = await apiCall('getCoachDashboard');
          renderCoachAthletesPanel();
          showToast(
            targetName + ' siirretty ryhmään "' + destGroup + '"' +
              (res.created_workouts ? ' (+ ' + res.created_workouts + ' uutta treeniä)!' : '!'),
            'success'
          );
        } catch (err) {
          showToast(err.message || 'Siirto epäonnistui.', 'error');
          btn.disabled = false;
          btn.textContent = 'Siirrä';
        }
      });
    });

    // Uuden urheilijan lisäyslomakkeen avaus / sulkeminen
    const toggleAddBtn = document.getElementById('toggle-add-athlete-btn');
    if (toggleAddBtn) {
      toggleAddBtn.addEventListener('click', () => {
        state.coachAddOpen = !state.coachAddOpen;
        renderCoachAthletesPanel();
      });
    }
    const cancelAddBtn = document.getElementById('cancel-add-athlete-btn');
    if (cancelAddBtn) {
      cancelAddBtn.addEventListener('click', () => {
        state.coachAddOpen = false;
        renderCoachAthletesPanel();
      });
    }

    // Automaattinen athlete_id-ehdotus nimestä
    const nameInput = document.getElementById('new-ath-name');
    const idInput = document.getElementById('new-ath-id');
    if (nameInput && idInput) {
      let idTouched = false;
      idInput.addEventListener('input', () => { idTouched = true; });
      nameInput.addEventListener('input', () => {
        if (!idTouched) {
          idInput.value = slugifyAthleteId(nameInput.value);
        }
      });
    }

    const createForm = document.getElementById('coach-create-athlete-form');
    if (createForm) {
      createForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const btn = document.getElementById('create-athlete-submit-btn');
        btn.disabled = true;
        btn.textContent = 'Luodaan…';

        const fd = new FormData(createForm);
        const nimi = String(fd.get('nimi') || '').trim();
        const newId = String(fd.get('new_athlete_id') || '').trim().toLowerCase();
        const ryhma = String(fd.get('ryhma') || '').trim();
        const tempPin = String(fd.get('temp_pin') || '').trim();
        const startWorkout = String(fd.get('aloitusharjoitus') || '').trim();

        try {
          await apiCall('createAthlete', {
            nimi: nimi,
            new_athlete_id: newId,
            ryhma: ryhma,
            temp_pin: tempPin,
            aloitusharjoitus: startWorkout
          });
          state.lastCreatedInvite = {
            nimi: nimi,
            athlete_id: newId,
            pin: tempPin,
            isReset: false
          };
          state.coachAddOpen = false;
          state.coachData = await apiCall('getCoachDashboard');
          renderCoachAthletesPanel();
          showToast('Urheilija ' + nimi + ' lisätty! Kopioi kutsuviesti alta.', 'success');
        } catch (err) {
          showToast(err.message || 'Urheilijan luonti epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Luo tunnus & kutsuviesti';
        }
      });
    }

    const copyInviteBtn = document.getElementById('copy-invite-btn');
    if (copyInviteBtn) {
      copyInviteBtn.addEventListener('click', () => {
        const pre = document.getElementById('coach-invite-text');
        const txt = pre ? pre.textContent : '';
        if (navigator.clipboard && txt) {
          navigator.clipboard.writeText(txt).then(
            () => showToast('Kutsuviesti kopioitu leikepöydälle!', 'success'),
            () => showToast('Kopioi viesti yllä olevasta laatikosta.', 'error')
          );
        }
      });
    }

    const closeInviteBtn = document.getElementById('close-invite-btn');
    if (closeInviteBtn) {
      closeInviteBtn.addEventListener('click', () => {
        state.lastCreatedInvite = null;
        renderCoachAthletesPanel();
      });
    }

    // Kirjautumiskoodin nollaus
    container.querySelectorAll('[data-reset-pin-athlete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-reset-pin-athlete');
        const targetName = btn.getAttribute('data-reset-pin-name') || targetId;
        if (!window.confirm('Luodaanko urheilijalle ' + targetName + ' uusi satunnainen 6-merkkinen kirjautumiskoodi?')) {
          return;
        }
        const newPin = generateRandomPin6();
        btn.disabled = true;
        try {
          await apiCall('resetAthletePin', { target_athlete_id: targetId, new_pin: newPin });
          state.lastCreatedInvite = {
            nimi: targetName,
            athlete_id: targetId,
            pin: newPin,
            isReset: true
          };
          renderCoachAthletesPanel();
          window.scrollTo({ top: 0, behavior: 'smooth' });
          showToast('Uusi koodi luotu urheilijalle ' + targetName + '!', 'success');
        } catch (err) {
          showToast(err.message || 'Koodin nollaus epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });

    // Yhden klikkauksen tulevien harjoitusten luonti (1RM + Gemini AI)
    container.querySelectorAll('[data-generate-workouts]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-generate-workouts');
        const targetName = btn.getAttribute('data-generate-name') || targetId;
        const origHtml = btn.innerHTML;
        btn.disabled = true;
        btn.textContent = 'Luodaan harjoituksia AI:lla…';

        try {
          const res = await apiCall('generateWorkoutsForAthlete', { target_athlete_id: targetId });
          state.coachData = await apiCall('getCoachDashboard');
          renderCoachAthletesPanel();
          const created = Number(res.created) || 0;
          if (created > 0) {
            if (res.ai_used) {
              showToast('Luotiin ' + created + ' yksilöityä harjoitusta urheilijalle ' + targetName + ' (AI)!', 'success');
            } else if (res.ai_error) {
              showToast('Luotiin ' + created + ' harjoitusta 1RM-kaavalla, mutta AI-kutsu epäonnistui: ' + res.ai_error, 'error');
            } else {
              showToast('Luotiin ' + created + ' harjoitusta 1RM-kaavalla urheilijalle ' + targetName + '.', 'success');
            }
          } else {
            showToast(res.reason || 'Uusia harjoituksia ei luotu urheilijalle ' + targetName + '.', 'info');
          }
        } catch (err) {
          showToast(err.message || 'Harjoitusten luonti epäonnistui.', 'error');
          btn.disabled = false;
          btn.innerHTML = origHtml;
        }
      });
    });

    // Olemassa olevien harjoitusten rikastaminen Gemini AI -huomioilla
    container.querySelectorAll('[data-enrich-ai-workouts]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-enrich-ai-workouts');
        const targetName = btn.getAttribute('data-enrich-name') || targetId;
        const origHtml = btn.innerHTML;
        btn.disabled = true;
        btn.textContent = 'Päivitetään AI-huomioita…';

        try {
          const res = await apiCall('generateWorkoutsForAthlete', {
            target_athlete_id: targetId,
            mode: 'enrich_ai'
          });
          state.coachData = await apiCall('getCoachDashboard');
          renderCoachAthletesPanel();
          const updated = Number(res.updated) || 0;
          if (updated > 0) {
            showToast('AI-huomiot päivitetty ' + updated + ' harjoitukseen urheilijalle ' + targetName + '!', 'success');
          } else {
            showToast(res.reason || 'AI-huomioita ei päivitetty.', 'info');
          }
        } catch (err) {
          showToast(err.message || 'AI-huomioiden päivitys epäonnistui.', 'error');
          btn.disabled = false;
          btn.innerHTML = origHtml;
        }
      });
    });

    // Ennätyshistorian avoinnaolon muisti ja suodatinpillerit urheilijakohtaisesti
    container.querySelectorAll('details[data-coach-pr-drawer]').forEach((drawer) => {
      drawer.addEventListener('toggle', () => {
        const athId = drawer.getAttribute('data-coach-pr-drawer');
        state.coachOpenPrDrawers[athId] = drawer.open;
      });
    });

    container.querySelectorAll('[data-coach-pr-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const athId = btn.getAttribute('data-coach-pr-athlete');
        const filterVal = btn.getAttribute('data-coach-pr-filter');
        state.coachPrFilterByAthlete[athId] = filterVal;
        state.coachOpenPrDrawers[athId] = true;
        renderCoachAthletesPanel();
      });
    });

    // Valmentajan profiilinmuokkauslomakkeet
    container.querySelectorAll('.coach-profile-form').forEach((form) => {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        const targetId = form.getAttribute('data-coach-edit-athlete');
        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;
        btn.textContent = 'Tallennetaan…';

        const fd = new FormData(form);
        const profile = {
          syntymavuosi: String(fd.get('syntymavuosi') || '').trim(),
          sukupuoli: String(fd.get('sukupuoli') || '').trim(),
          paino_kg: String(fd.get('paino_kg') || '').trim(),
          aloitusharjoitus: String(fd.get('aloitusharjoitus') || '').trim(),
          vahvuudet: String(fd.get('vahvuudet') || '').trim(),
          heikkoudet: String(fd.get('heikkoudet') || '').trim(),
          vammat_rajoitteet: String(fd.get('vammat_rajoitteet') || '').trim(),
          palautumisprofiili: String(fd.get('palautumisprofiili') || '').trim()
        };

        try {
          await apiCall('updateProfile', { target_athlete_id: targetId, profile: profile });
          state.coachData = await apiCall('getCoachDashboard');
          renderCoachAthletesPanel();
          showToast('Urheilijan profiili ja AI-ohjeistus tallennettu!', 'success');
        } catch (err) {
          showToast(err.message || 'Profiilin tallennus epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Tallenna urheilijan profiili';
        }
      });
    });

    const searchInput = document.getElementById('coach-athlete-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        state.coachSearch = searchInput.value;
        state.highlightedAthleteId = null;
        renderCoachAthletesPanel();
        const refocused = document.getElementById('coach-athlete-search');
        if (refocused) {
          refocused.focus();
          refocused.setSelectionRange(refocused.value.length, refocused.value.length);
        }
      });
    }

    if (state.highlightedAthleteId) {
      const targetCard = document.getElementById('athlete-card-' + state.highlightedAthleteId);
      if (targetCard) {
        targetCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      state.highlightedAthleteId = null;
    }
  }

  function renderCoachPrHistoryHtml(athleteId, prList) {
    if (!prList || !prList.length) {
      return '<p class="muted small" style="margin-top:8px;">Ei vielä ennätyshistoriaa.</p>';
    }

    const activeFilter = state.coachPrFilterByAthlete[athleteId] || 'all';
    const safeAthId = escapeHtml(athleteId);

    const countByLift = {};
    let otherCount = 0;
    prList.forEach((r) => {
      if (MAX_LABELS[r.liike]) {
        countByLift[r.liike] = (countByLift[r.liike] || 0) + 1;
      } else {
        otherCount++;
      }
    });

    const filterOptions = [{ id: 'all', label: 'Kaikki (' + prList.length + ')' }];
    Object.keys(MAX_LABELS).forEach((key) => {
      if (countByLift[key]) {
        const shortName = MAX_LABELS[key].replace(' (rinnalleveto)', '').replace(' (mave)', '');
        filterOptions.push({ id: key, label: shortName + ' (' + countByLift[key] + ')' });
      }
    });
    if (otherCount > 0) {
      filterOptions.push({ id: 'other', label: 'Muut (' + otherCount + ')' });
    }

    const filtered = prList.filter((r) => {
      if (activeFilter === 'all') return true;
      if (activeFilter === 'other') return !MAX_LABELS[r.liike];
      return r.liike === activeFilter;
    });

    // Laske kehitys (+kg) ja aikasarjat per liike + toistomaksimi
    const ascAll = prList.slice().sort((a, b) => String(a.pvm || '').localeCompare(String(b.pvm || '')));
    const prevByKey = {};
    const deltaByPrId = {};
    const seriesByKey = {};
    ascAll.forEach((r) => {
      const rep = String(r.toistot || '1RM').toUpperCase();
      const k = r.liike + '|' + rep;
      const val = Number(r.tulos_kg);
      if (prevByKey[k] !== undefined && !isNaN(val)) {
        const diff = Math.round((val - prevByKey[k]) * 10) / 10;
        if (diff > 0) deltaByPrId[r.pr_id] = '+' + diff + ' kg';
      }
      if (!isNaN(val) && val > 0) {
        prevByKey[k] = val;
        if (!seriesByKey[k]) seriesByKey[k] = [];
        seriesByKey[k].push(r);
      }
    });

    let progressionHtml = '';
    if (activeFilter !== 'all' && activeFilter !== 'other') {
      const points1rm = filtered
        .filter((r) => String(r.toistot || '1RM').toUpperCase() === '1RM' && Number(r.tulos_kg) > 0)
        .slice()
        .sort((a, b) => String(a.pvm || '').localeCompare(String(b.pvm || '')));
      if (points1rm.length >= 2) {
        progressionHtml = renderPrSparklineHtml(formatLiftName(activeFilter) + ' (1RM)', points1rm);
      } else {
        const byRep = {};
        filtered.forEach((r) => {
          const rep = String(r.toistot || '1RM').toUpperCase();
          if (Number(r.tulos_kg) > 0) {
            if (!byRep[rep]) byRep[rep] = [];
            byRep[rep].push(r);
          }
        });
        const multiRep = Object.keys(byRep).find((rep) => byRep[rep].length >= 2);
        if (multiRep) {
          const pts = byRep[multiRep].slice().sort((a, b) => String(a.pvm || '').localeCompare(String(b.pvm || '')));
          progressionHtml = renderPrSparklineHtml(formatLiftName(activeFilter) + ' (' + multiRep + ')', pts);
        }
      }
    } else if (activeFilter === 'all') {
      const progressItems = [];
      Object.keys(seriesByKey).forEach((k) => {
        const pts = seriesByKey[k];
        if (pts.length >= 2) {
          const parts = k.split('|');
          const liftKey = parts[0];
          const rep = parts[1];
          const first = Number(pts[0].tulos_kg);
          const last = Number(pts[pts.length - 1].tulos_kg);
          const diff = Math.round((last - first) * 10) / 10;
          progressItems.push({ liftKey, rep, first, last, diff });
        }
      });

      if (progressItems.length) {
        progressionHtml =
          '<div class="pr-chart-box" style="margin-top:8px;">' +
            '<div class="pr-chart-head">' +
              '<strong>Kehitys liikkeittäin (klikkaa nähdäksesi käyrän)</strong>' +
            '</div>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">' +
              progressItems.map((item) => {
                const targetFilter = MAX_LABELS[item.liftKey] ? item.liftKey : 'other';
                const diffStr = (item.diff >= 0 ? '+' : '') + item.diff + ' kg';
                return (
                  '<button type="button" class="pr-filter-pill" data-coach-pr-athlete="' + safeAthId + '" data-coach-pr-filter="' + escapeHtml(targetFilter) + '">' +
                    escapeHtml(formatLiftName(item.liftKey)) + ' ' + escapeHtml(item.rep) + ': ' +
                    item.first + ' → ' + item.last + ' kg (' + diffStr + ')' +
                  '</button>'
                );
              }).join('') +
            '</div>' +
          '</div>';
      }
    }

    const filterHtml =
      '<div class="pr-filter-row" style="margin-top:10px;">' +
      filterOptions
        .map((opt) => {
          const active = activeFilter === opt.id ? 'is-active' : '';
          return (
            '<button type="button" class="pr-filter-pill ' + active + '" data-coach-pr-athlete="' + safeAthId + '" data-coach-pr-filter="' + escapeHtml(opt.id) + '">' +
              escapeHtml(opt.label) +
            '</button>'
          );
        })
        .join('') +
      '</div>';

    const rowsHtml = filtered.length
      ? '<div class="pr-list">' +
        filtered.map((r) => {
          const delta = deltaByPrId[r.pr_id];
          return (
            '<div class="pr-row">' +
              '<div class="pr-row-left">' +
                '<div class="pr-row-title">' +
                  '<strong>' + escapeHtml(formatLiftName(r.liike)) + '</strong>' +
                  '<span class="badge badge-blue">' + escapeHtml(r.toistot || '1RM') + '</span>' +
                '</div>' +
                '<div class="muted small tabular">' +
                  escapeHtml(formatDateFi(r.pvm)) +
                  (r.huomio ? ' · ' + escapeHtml(r.huomio) : '') +
                '</div>' +
              '</div>' +
              '<div class="pr-row-right tabular">' +
                '<div class="pr-weight">' + escapeHtml(String(r.tulos_kg)) + ' kg</div>' +
                (delta ? '<div class="pr-delta">' + escapeHtml(delta) + '</div>' : '') +
              '</div>' +
            '</div>'
          );
        }).join('') +
        '</div>'
      : '<p class="muted small" style="padding:10px 0;">Ei ennätyksiä tällä suodattimella.</p>';

    return filterHtml + progressionHtml + rowsHtml;
  }

  /* ==========================================================================
   * 9A. VALMENTAJA / YLLÄPITÄJÄ: OHJELMAT & LUONNOKSET (GMAIL + GEMINI PRO)
   * ========================================================================== */

  async function renderCoachProgramsPanel() {
    const container = document.getElementById('panel-coach-programs');
    if (!container) return;

    if (!state.programsData) {
      container.innerHTML = '<div class="card"><p class="muted">Ladataan ohjelmia ja luonnoksia…</p></div>';
      try {
        state.programsData = await apiCall('getProgramsAndDrafts');
      } catch (err) {
        container.innerHTML =
          '<div class="card empty-state">' +
            '<h3>Ohjelmien lataus epäonnistui</h3>' +
            '<p class="muted small">' + escapeHtml(err.message || '') + '</p>' +
            '<button type="button" id="retry-programs-btn" class="btn btn-secondary">Yritä uudelleen</button>' +
          '</div>';
        const retryBtn = document.getElementById('retry-programs-btn');
        if (retryBtn) {
          retryBtn.addEventListener('click', () => {
            state.programsData = null;
            renderCoachProgramsPanel();
          });
        }
        return;
      }
    }

    const data = state.programsData || { programs: [], drafts: [], athletes: [] };
    const subTabBarHtml =
      '<div class="subtab-bar">' +
        '<button type="button" class="btn btn-sm ' + (state.programsSubTab === 'inbox' ? 'btn-primary' : 'btn-secondary') + '" data-programs-subtab="inbox">Gmail & Luonnokset (' + (data.drafts || []).length + ')</button>' +
        '<button type="button" class="btn btn-sm ' + (state.programsSubTab === 'composer' ? 'btn-primary' : 'btn-secondary') + '" data-programs-subtab="composer">Ohjelmien koostaja (Kokeilu)</button>' +
      '</div>';

    if (state.programsSubTab === 'composer') {
      await renderWorkoutComposerView(container, data, subTabBarHtml);
      return;
    }

    const programs = data.programs || [];
    const drafts = data.drafts || [];
    const athletes = data.athletes || [];
    const athleteById = new Map(athletes.map((a) => [a.athlete_id, a]));

    const pendingPrograms = programs.filter((p) => String(p.kasitelty || 'Ei').toLowerCase() === 'ei');
    const handledPrograms = programs.filter((p) => String(p.kasitelty || 'Ei').toLowerCase() !== 'ei');

    const coachActiveGroups = ((state.coachData && state.coachData.groups) || [])
      .filter((g) => String(g.tila || 'Aktiivinen').toLowerCase() !== 'arkistoitu');

    const renderProgramCard = (p, isPending) => {
      const isPublic = Boolean(p.nakyvyys_urheilijoille);
      const hasAttachmentNote = /\[LIITEHUOMIO:/i.test(p.raakateksti || '');
      const otherGroups = coachActiveGroups.filter((g) => String(g.ryhma_id || '').toLowerCase() !== String(p.ryhma || '').toLowerCase());
      return (
        '<div class="card" style="padding:14px;margin-bottom:10px;' + (isPending ? 'border-left:4px solid var(--tak-crimson);' : '') + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">' +
            '<div>' +
              '<strong style="font-size:1.05rem;">' + escapeHtml(p.harjoitus_nimi || p.program_id) + '</strong>' +
              '<div class="metric-strip" style="margin-top:4px;margin-bottom:0;">' +
                '<span class="badge badge-navy">' + escapeHtml(p.ryhma || 'Masters') + '</span>' +
                '<span class="badge badge-neutral">' + escapeHtml(p.program_id) + '</span>' +
                (isPublic ? '<span class="badge badge-green">Näkyy urheilijoille</span>' : '<span class="badge badge-neutral">Vain valmentajille</span>') +
                (hasAttachmentNote ? '<span class="badge badge-gold">Sisältää kuvan / liitteen – tarkista sähköposti!</span>' : '') +
              '</div>' +
            '</div>' +
            '<span class="badge ' + (isPending ? 'badge-red' : 'badge-green') + '">' +
              (isPending ? 'Käsittelemätön' : escapeHtml(p.kasitelty)) +
            '</span>' +
          '</div>' +
          '<details class="athlete-details-drawer" style="margin-top:8px;" ' + (isPending ? 'open' : '') + '>' +
            '<summary>Näytä raakateksti</summary>' +
            '<pre style="margin-top:8px;padding:10px;background:var(--bg-inset);border-radius:var(--radius-sm);font-family:inherit;font-size:0.82rem;white-space:pre-wrap;max-height:260px;overflow:auto;">' +
              escapeHtml(p.raakateksti || '') +
            '</pre>' +
          '</details>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">' +
            '<button type="button" class="btn btn-primary btn-sm" data-copy-program-prompt="' + escapeHtml(p.program_id) + '">' +
              '1. Kopioi Gemini-kehote (Google AI Pro)' +
            '</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-toggle-prog-vis="' + escapeHtml(p.program_id) + '" data-next-vis="' + (isPublic ? '0' : '1') + '">' +
              (isPublic ? 'Piilota urheilijoilta' : 'Näytä urheilijoille') +
            '</button>' +
            (otherGroups.length > 0
              ? '<button type="button" class="btn btn-secondary btn-sm" data-copy-prog-group="' + escapeHtml(p.program_id) + '">Kopioi ryhmään…</button>'
              : '') +
            (isPending
              ? '<button type="button" class="btn btn-secondary btn-sm" data-dismiss-program="' + escapeHtml(p.program_id) + '">Ohita (ei treeniohjelma)</button>'
              : '') +
          '</div>' +
        '</div>'
      );
    };

    // Esikatselu liitetystä JSON-paketista
    let previewHtml = '';
    if (state.programImportPreview && state.programImportPreview.length) {
      previewHtml =
        '<div style="margin-top:12px;padding:12px;background:#F4F9F5;border:1.5px solid #B7DEC2;border-radius:var(--radius-md);">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">' +
            '<strong>Esikatselu (' + state.programImportPreview.length + ' treeniä valmiina tuotavaksi)</strong>' +
            '<button type="button" id="confirm-import-drafts-btn" class="btn btn-primary btn-sm">Tallenna luonnoksina Sheetsiin</button>' +
          '</div>' +
          state.programImportPreview.map((item) => {
            const ath = athleteById.get(item.athlete_id);
            const t = item.treeni || {};
            const exs = Array.isArray(t.exercises) ? t.exercises : [];
            return (
              '<div style="padding:8px 10px;background:#fff;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);margin-bottom:6px;">' +
                '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
                  '<strong>' + escapeHtml(ath ? ath.nimi : item.athlete_id) + ' · ' + escapeHtml(t.title || 'Harjoitus') + '</strong>' +
                  '<span class="badge badge-blue">' + exs.length + ' liikettä</span>' +
                '</div>' +
                (item.ai_muutokset ? '<p class="small muted" style="margin-top:4px;">AI: ' + escapeHtml(item.ai_muutokset) + '</p>' : '') +
                '<div class="small tabular" style="margin-top:6px;">' +
                  exs.map((e) => {
                    const setsTxt = (e.sets || []).map((s) => (s.weight_kg ? s.weight_kg + 'kg×' : '') + s.reps).join(', ');
                    return '<div>• <strong>' + escapeHtml(e.name) + '</strong>: ' + escapeHtml(setsTxt) + '</div>';
                  }).join('') +
                '</div>' +
              '</div>'
            );
          }).join('') +
        '</div>';
    }

    // Julkaisua odottavat luonnokset
    let draftsHtml = '';
    if (!drafts.length) {
      draftsHtml = '<p class="muted small">Ei julkaisua odottavia luonnoksia.</p>';
    } else {
      draftsHtml =
        '<div style="margin-bottom:10px;display:flex;justify-content:flex-end;">' +
          '<button type="button" id="publish-all-drafts-btn" class="btn btn-primary btn-sm">Julkaise kaikki luonnokset (' + drafts.length + ')</button>' +
        '</div>' +
        drafts.map((w) => {
          const ath = athleteById.get(w.athlete_id);
          const t = w.treeni || safeParseJson(w.treeni_json) || {};
          const exs = Array.isArray(t.exercises) ? t.exercises : [];
          return (
            '<div style="padding:12px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);margin-bottom:10px;background:var(--bg-surface);">' +
              '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">' +
                '<div>' +
                  '<strong>' + escapeHtml(ath ? ath.nimi : w.athlete_id) + ' — ' + escapeHtml(t.title || w.workout_id) + '</strong>' +
                  '<div class="muted small">' + escapeHtml(w.workout_id) + ' · ' + exs.length + ' liikettä</div>' +
                '</div>' +
                '<span class="badge badge-gold">Luonnos</span>' +
              '</div>' +
              (w.ai_muutokset ? '<p class="small" style="margin-top:6px;color:#163A63;"><strong>AI:</strong> ' + escapeHtml(w.ai_muutokset) + '</p>' : '') +
              '<details class="athlete-details-drawer" style="margin-top:8px;">' +
                '<summary>Tarkista liikkeet ja kilot (' + exs.length + ')</summary>' +
                '<div class="small tabular" style="margin-top:6px;">' +
                  exs.map((e) => {
                    const setsTxt = (e.sets || []).map((s) => (s.weight_kg ? s.weight_kg + 'kg×' : '') + s.reps + (s.pct ? ' (' + s.pct + ')' : '')).join(', ');
                    return '<div style="padding:4px 0;border-bottom:1px solid var(--border-subtle);"><strong>' + escapeHtml(e.name) + '</strong><br>' + escapeHtml(setsTxt) + '</div>';
                  }).join('') +
                '</div>' +
              '</details>' +
              '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">' +
                '<button type="button" class="btn btn-primary btn-sm" data-publish-draft="' + escapeHtml(w.workout_id) + '">Julkaise urheilijalle</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-reject-draft="' + escapeHtml(w.workout_id) + '">Hylkää luonnos</button>' +
              '</div>' +
            '</div>'
          );
        }).join('');
    }

    container.innerHTML =
      subTabBarHtml +
      '<div class="section-header">' +
        '<div>' +
          '<h2>Ohjelmat & Luonnokset</h2>' +
          '<p class="muted small">Hae Toman uudet sähköpostit, luo yksilöidyt luonnokset Google AI Prolla ja julkaise tarkistuksen jälkeen.</p>' +
        '</div>' +
        '<button type="button" id="sync-gmail-btn" class="btn btn-primary btn-sm">Hae uudet postit Gmailista</button>' +
      '</div>' +

      '<section class="card">' +
        '<h3 style="font-size:1.45rem;margin-bottom:8px;">1. Saapuneet ohjelmapostit (' + pendingPrograms.length + ' uutta)</h3>' +
        (pendingPrograms.length
          ? pendingPrograms.map((p) => renderProgramCard(p, true)).join('')
          : '<p class="muted small">Ei uusia käsittelemättömiä ohjelmaposteja. Paina yltä "Hae uudet postit Gmailista" tarkistaaksesi uudet viestit.</p>') +
        (handledPrograms.length
          ? '<details class="athlete-details-drawer" style="margin-top:10px;">' +
              '<summary>Käsitellyt ohjelmapostit (' + handledPrograms.length + ')</summary>' +
              '<div style="margin-top:10px;">' + handledPrograms.slice(0, 10).map((p) => renderProgramCard(p, false)).join('') + '</div>' +
            '</details>'
          : '') +
      '</section>' +

      '<section class="card">' +
        '<h3 style="font-size:1.45rem;margin-bottom:4px;">2. Tuo Geminin JSON-vastaus luonnoksiksi</h3>' +
        '<p class="muted small" style="margin-bottom:10px;">Liitä Google AI Pron palauttama JSON-taulukko alle, tarkista esikatselu ja tallenna luonnoksina Sheetsiin.</p>' +
        '<div class="field">' +
          '<label for="gemini-json-input">Geminin palauttama JSON' + (state.programImportSourceId ? ' (lähde: ' + escapeHtml(state.programImportSourceId) + ')' : '') + '</label>' +
          '<textarea id="gemini-json-input" rows="6" placeholder=\'[{"athlete_id":"harri","ai_muutokset":"...","treeni":{"title":"Harjoitus 29","exercises":[...]}}]\'>' + escapeHtml(state.programImportText || '') + '</textarea>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          '<button type="button" id="preview-json-btn" class="btn btn-secondary btn-sm">Esikatsele JSON</button>' +
          '<button type="button" id="clear-json-btn" class="btn btn-secondary btn-sm">Tyhjennä</button>' +
        '</div>' +
        previewHtml +
      '</section>' +

      '<section class="card">' +
        '<h3 style="font-size:1.45rem;margin-bottom:10px;">3. Julkaisua odottavat luonnokset (' + drafts.length + ')</h3>' +
        draftsHtml +
      '</section>';

    bindProgramsSubTabEvents(container);

    // Tapahtumat
    const syncBtn = document.getElementById('sync-gmail-btn');
    if (syncBtn) {
      syncBtn.addEventListener('click', async () => {
        syncBtn.disabled = true;
        syncBtn.textContent = 'Haetaan Gmailista…';
        try {
          const res = await apiCall('syncGmailPrograms');
          state.programsData = res;
          renderCoachProgramsPanel();
          showToast(
            res.imported > 0
              ? ('Tuotu ' + res.imported + ' uutta ohjelmapostia Gmailista!')
              : 'Ei uusia TAK/Ohjelmat-viestejä Gmailissa.',
            'success'
          );
        } catch (err) {
          showToast(err.message || 'Gmail-haku epäonnistui.', 'error');
        } finally {
          syncBtn.disabled = false;
          syncBtn.textContent = 'Hae uudet postit Gmailista';
        }
      });
    }

    container.querySelectorAll('[data-copy-program-prompt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prgId = btn.getAttribute('data-copy-program-prompt');
        const prg = programs.find((p) => p.program_id === prgId);
        if (!prg) return;
        state.programImportSourceId = prg.program_id;
        const promptText = buildProgramGeminiPrompt(prg, athletes, (state.coachData && state.coachData.logs) || []);
        if (navigator.clipboard) {
          navigator.clipboard.writeText(promptText).then(
            () => {
              renderCoachProgramsPanel();
              showToast('Gemini-kehote kopioitu! Liitä Google AI Prohon ja tuo JSON-vastaus kohtaan 2.', 'success');
            },
            () => showToast('Leikepöydälle kopiointi epäonnistui.', 'error')
          );
        }
      });
    });

    container.querySelectorAll('[data-dismiss-program]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const prgId = btn.getAttribute('data-dismiss-program');
        btn.disabled = true;
        try {
          state.programsData = await apiCall('dismissProgram', { program_id: prgId, status: 'Ohitettu' });
          renderCoachProgramsPanel();
          showToast('Viesti merkitty ohitetuksi.', 'success');
        } catch (err) {
          showToast(err.message || 'Päivitys epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll('[data-toggle-prog-vis]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const prgId = btn.getAttribute('data-toggle-prog-vis');
        const nextVis = btn.getAttribute('data-next-vis') === '1';
        btn.disabled = true;
        try {
          await apiCall('toggleProgramVisibility', { program_id: prgId, visible: nextVis });
          state.programsData = await apiCall('getProgramsAndDrafts');
          renderCoachProgramsPanel();
          showToast(nextVis ? 'Ohjelma näkyy nyt seuran kirjastossa urheilijoille.' : 'Ohjelma piilotettu urheilijoilta (vain valmentajille).', 'success');
        } catch (err) {
          showToast(err.message || 'Näkyvyyden päivitys epäonnistui.', 'error');
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll('[data-copy-prog-group]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const prgId = btn.getAttribute('data-copy-prog-group');
        const names = coachActiveGroups.map((g) => g.ryhma_id || g.nimi).join(', ');
        const target = window.prompt('Mihin ryhmään ohjelma kopioidaan? (' + names + ')');
        if (!target || !target.trim()) return;
        btn.disabled = true;
        try {
          await apiCall('copyProgramToGroup', { program_id: prgId, target_group_id: target.trim() });
          state.programsData = await apiCall('getProgramsAndDrafts');
          renderCoachProgramsPanel();
          showToast('Ohjelma kopioitu ryhmään "' + target.trim() + '"!', 'success');
        } catch (err) {
          showToast(err.message || 'Kopiointi epäonnistui.', 'error');
          btn.disabled = false;
        }
      });
    });

    const jsonInput = document.getElementById('gemini-json-input');
    if (jsonInput) {
      jsonInput.addEventListener('input', () => {
        state.programImportText = jsonInput.value;
      });
    }

    const previewBtn = document.getElementById('preview-json-btn');
    if (previewBtn) {
      previewBtn.addEventListener('click', () => {
        try {
          const parsed = parseGeminiWorkoutsJson(state.programImportText);
          state.programImportPreview = parsed;
          renderCoachProgramsPanel();
          showToast('JSON luettu (' + parsed.length + ' harjoitusta). Tarkista esikatselu ja tallenna luonnoksina!', 'success');
        } catch (err) {
          showToast(err.message || 'Virheellinen JSON-muoto.', 'error');
        }
      });
    }

    const clearJsonBtn = document.getElementById('clear-json-btn');
    if (clearJsonBtn) {
      clearJsonBtn.addEventListener('click', () => {
        state.programImportText = '';
        state.programImportPreview = null;
        renderCoachProgramsPanel();
      });
    }

    const confirmImportBtn = document.getElementById('confirm-import-drafts-btn');
    if (confirmImportBtn) {
      confirmImportBtn.addEventListener('click', async () => {
        confirmImportBtn.disabled = true;
        confirmImportBtn.textContent = 'Tallennetaan…';
        try {
          const res = await apiCall('importDraftWorkouts', {
            workouts: state.programImportPreview,
            source_program_id: state.programImportSourceId,
            tila: 'Luonnos'
          });
          state.programsData = res;
          state.programImportText = '';
          state.programImportPreview = null;
          state.programImportSourceId = '';
          renderCoachProgramsPanel();
          showToast('Tallennettu ' + (res.created || 0) + ' luonnosta tarkistettavaksi!', 'success');
        } catch (err) {
          showToast(err.message || 'Tuonti epäonnistui.', 'error');
        } finally {
          confirmImportBtn.disabled = false;
          confirmImportBtn.textContent = 'Tallenna luonnoksina Sheetsiin';
        }
      });
    }

    const pubAllBtn = document.getElementById('publish-all-drafts-btn');
    if (pubAllBtn) {
      pubAllBtn.addEventListener('click', async () => {
        pubAllBtn.disabled = true;
        try {
          const res = await apiCall('updateDraftStatus', { publish_all: true, new_status: 'Julkaistu' });
          state.programsData = res;
          const athRes = await apiCall('getAthleteDashboard');
          state.workouts = athRes.workouts || [];
          renderCoachProgramsPanel();
          showToast('Julkaistu ' + (res.updated || 0) + ' harjoitusta urheilijoille!', 'success');
        } catch (err) {
          showToast(err.message || 'Julkaisu epäonnistui.', 'error');
        } finally {
          pubAllBtn.disabled = false;
        }
      });
    }

    container.querySelectorAll('[data-publish-draft]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wId = btn.getAttribute('data-publish-draft');
        btn.disabled = true;
        try {
          state.programsData = await apiCall('updateDraftStatus', { workout_id: wId, new_status: 'Julkaistu' });
          const athRes = await apiCall('getAthleteDashboard');
          state.workouts = athRes.workouts || [];
          renderCoachProgramsPanel();
          showToast('Harjoitus julkaistu urheilijalle!', 'success');
        } catch (err) {
          showToast(err.message || 'Julkaisu epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll('[data-reject-draft]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wId = btn.getAttribute('data-reject-draft');
        btn.disabled = true;
        try {
          state.programsData = await apiCall('updateDraftStatus', { workout_id: wId, new_status: 'Hylätty' });
          renderCoachProgramsPanel();
          showToast('Luonnos hylätty.');
        } catch (err) {
          showToast(err.message || 'Hylkäys epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  function parseGeminiWorkoutsJson(rawText) {
    let cleaned = String(rawText || '').trim();
    if (!cleaned) throw new Error('Liitä ensin Geminin palauttama JSON-teksti.');
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.workouts) ? parsed.workouts : [parsed]);
    if (!list.length) throw new Error('JSON ei sisältänyt yhtään harjoitusta.');
    list.forEach((item, i) => {
      if (!item || !item.athlete_id || !item.treeni || !Array.isArray(item.treeni.exercises)) {
        throw new Error('Harjoitus #' + (i + 1) + ' ei vastaa odotettua muotoa (athlete_id + treeni.exercises).');
      }
    });
    return list;
  }

  function buildProgramGeminiPrompt(program, athletes, allLogs) {
    const athleteBlocks = athletes.map((a) => {
      const maxStr = Object.keys(MAX_LABELS)
        .filter((k) => a[k])
        .map((k) => MAX_LABELS[k] + ': ' + a[k] + ' kg')
        .join(', ');
      const recentLogs = allLogs
        .filter((l) => l.athlete_id === a.athlete_id)
        .slice(0, 3)
        .map((l) => '  - ' + (l.suoritettu_pvm || '') + ' ' + ((l.toteutunut && l.toteutunut.title) || l.workout_id) + ' (RPE ' + l.rpe_1_10 + ', pummit ' + (l.pummit_kpl || 0) + (l.haasteet_kivut ? ', haasteet: ' + l.haasteet_kivut : '') + ')')
        .join('\n');

      return [
        '- athlete_id: "' + a.athlete_id + '" (' + a.nimi + ', ' + a.ryhma + (a.ikaluokka ? ', ' + a.ikaluokka : '') + (a.paino_kg ? ', ' + a.paino_kg + ' kg' : '') + ')',
        '  1RM: ' + (maxStr || 'ei kirjattu'),
        '  Vahvuudet: ' + (a.vahvuudet || '–'),
        '  Heikkoudet: ' + (a.heikkoudet || '–'),
        '  Vammat/rajoitteet: ' + (a.vammat_rajoitteet || '–'),
        '  Palautuminen/AI-ohje: ' + (a.palautumisprofiili || '–'),
        '  Tilanne: ' + (a.nykyinen_harjoitus || '–') + (a.aloitusharjoitus ? ' | Aloitus: ' + a.aloitusharjoitus : ''),
        recentLogs ? '  Viimeisimmät lokit:\n' + recentLogs : ''
      ].filter(Boolean).join('\n');
    }).join('\n\n');

    return [
      'Olet Turun Atleettiklubin (TAK) painonnostovalmennuksen apuri.',
      'Tehtäväsi on purkaa valmentaja Toman lähettämä runko-ohjelma erillisiksi harjoituksiksi ja laskea jokaiselle urheilijalle yksilöidyt kilot ja mukautukset.',
      '',
      '=== TOMAN RUNKO-OHJELMA (' + program.program_id + ': ' + program.harjoitus_nimi + ') ===',
      program.raakateksti || '',
      '',
      '=== URHEILIJAT ===',
      athleteBlocks,
      '',
      '=== SÄÄNNÖT ===',
      '1. Jos viestissä on useita harjoituksia, luo jokaisesta erillinen alkio kullekin urheilijalle.',
      '2. Laske jokaisen sarjan weight_kg pyöristettynä lähimpään kokonaiseen kiloon urheilijan oikeasta 1RM-maksimista.',
      '3. Jos liike on "Kyykky erillisen ohjelman mukaan", lisää liikkeelle "squat_program_picker": true.',
      '4. Noudata kunkin urheilijan palautumisprofiilia ja vammoja (kerro tehdyt muutokset kentässä ai_muutokset ja ai_note).',
      '5. Palauta VAIN kelvollinen JSON-taulukko (ei muuta tekstiä) tässä täsmällisessä muodossa:',
      '[',
      '  {',
      '    "athlete_id": "harri",',
      '    "program_id": "' + program.program_id + '",',
      '    "ai_muutokset": "Lyhyt yhteenveto yksilöinnistä",',
      '    "treeni": {',
      '      "title": "Harjoitus XX",',
      '      "exercises": [',
      '        {',
      '          "order": 1,',
      '          "name": "Liikkeen nimi",',
      '          "ref_max": "tempaus_1rm",',
      '          "coach_note": "Valmentajan ohje",',
      '          "ai_note": "Yksilöllinen vinkki",',
      '          "sets": [{ "reps": "3", "pct": "75%", "weight_kg": "58" }]',
      '        }',
      '      ]',
      '    }',
      '  }',
      ']'
    ].join('\n');
  }

  function bindProgramsSubTabEvents(container) {
    container.querySelectorAll('[data-programs-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.programsSubTab = btn.getAttribute('data-programs-subtab');
        renderCoachProgramsPanel();
      });
    });
  }

  async function renderWorkoutComposerView(container, programsData, subTabBarHtml) {
    if (!state.movementBlocks) {
      container.innerHTML = subTabBarHtml + '<div class="card"><p class="muted">Ladataan liikeohjelmakirjastoa (Liikeohjelmat)…</p></div>';
      bindProgramsSubTabEvents(container);
      try {
        const res = await apiCall('getMovementBlocks');
        state.movementBlocks = res.blocks || [];
      } catch (err) {
        container.innerHTML =
          subTabBarHtml +
          '<div class="card empty-state">' +
            '<h3>Liikeohjelmien lataus epäonnistui</h3>' +
            '<p class="muted small">' + escapeHtml(err.message || '') + '</p>' +
            '<button type="button" id="retry-blocks-btn" class="btn btn-secondary">Yritä uudelleen</button>' +
          '</div>';
        bindProgramsSubTabEvents(container);
        const rb = document.getElementById('retry-blocks-btn');
        if (rb) rb.addEventListener('click', () => { state.movementBlocks = null; renderCoachProgramsPanel(); });
        return;
      }
    }

    const blocks = state.movementBlocks || [];
    const athletes = (programsData && programsData.athletes) || [];
    if (!state.composerPreviewAthleteId && athletes.length) {
      state.composerPreviewAthleteId = athletes[0].athlete_id;
    }
    const previewAth = athletes.find((a) => a.athlete_id === state.composerPreviewAthleteId) || null;

    // Kategoriat järjestyksessä
    const catList = [];
    const countByCat = {};
    blocks.forEach((b) => {
      const c = b.kategoria || 'Muut';
      if (!countByCat[c]) {
        countByCat[c] = 0;
        catList.push(c);
      }
      countByCat[c]++;
    });
    if (catList.length && !countByCat[state.composerCategory]) {
      state.composerCategory = catList[0];
    }

    const catBlocks = blocks
      .filter((b) => b.kategoria === state.composerCategory)
      .slice()
      .sort((a, b) => (a.jarjestys || 0) - (b.jarjestys || 0));

    // Ensimmäinen käyttämätön palikka tässä kategoriassa
    const nextUnused = catBlocks.find((b) => !b.kaytetty_harjoituksessa);

    const catPillsHtml =
      '<div class="pr-filter-row" style="margin-bottom:10px;">' +
      catList.map((c) => {
        const active = c === state.composerCategory ? 'is-active' : '';
        return '<button type="button" class="pr-filter-pill ' + active + '" data-composer-cat="' + escapeHtml(c) + '">' + escapeHtml(c) + ' (' + countByCat[c] + ')</button>';
      }).join('') +
      '</div>';

    const editingBlock = state.composerEditingBlockId
      ? blocks.find((b) => b.block_id === state.composerEditingBlockId) || null
      : null;
    const isFormOpen = Boolean(state.composerAddBlockOpen || editingBlock);

    const refMaxOptionsHtml = (selectedRef) =>
      '<option value=""' + (!selectedRef ? ' selected' : '') + '>Ei viitemaksimia (oma paino / vapaa)</option>' +
      Object.keys(MAX_LABELS)
        .map((k) => '<option value="' + k + '"' + (selectedRef === k ? ' selected' : '') + '>' + escapeHtml(MAX_LABELS[k]) + '</option>')
        .join('');

    const formSetsText = editingBlock
      ? (editingBlock.sets || []).map((s) => (s.pct ? s.pct + 'x' : '') + s.reps).join(', ')
      : '';
    const formLoad = editingBlock ? (editingBlock.kuormitus || 'Normaali') : 'Normaali';

    const addBlockFormHtml = isFormOpen
      ? '<form id="composer-new-block-form" style="padding:12px;background:var(--bg-inset);border:1.5px solid var(--tak-navy);border-radius:var(--radius-sm);margin-bottom:12px;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
            '<strong>' + (editingBlock ? ('Muokkaa liikeharjoitetta #' + (editingBlock.jarjestys || '')) : 'Uusi liikeharjoite kirjastoon') + '</strong>' +
            '<button type="button" id="close-new-block-btn" class="btn btn-secondary btn-sm">Sulje</button>' +
          '</div>' +
          '<input name="block_id" type="hidden" value="' + escapeHtml(editingBlock ? editingBlock.block_id : '') + '">' +
          '<div class="maxes-grid">' +
            '<div class="field" style="margin-bottom:0;"><label>Kategoria</label><input name="kategoria" type="text" value="' + escapeHtml(editingBlock ? editingBlock.kategoria : (state.composerCategory || 'Tempaus')) + '" required></div>' +
            '<div class="field" style="margin-bottom:0;"><label>Järjestys #</label><input name="jarjestys" type="number" min="1" value="' + escapeHtml(String(editingBlock ? (editingBlock.jarjestys || 1) : (catBlocks.length + 1))) + '" class="tabular"></div>' +
            '<div class="field" style="margin-bottom:0;"><label>Kuormitus</label><select name="kuormitus">' +
              '<option value="Kevyt"' + (formLoad === 'Kevyt' ? ' selected' : '') + '>Kevyt</option>' +
              '<option value="Normaali"' + (formLoad === 'Normaali' ? ' selected' : '') + '>Normaali</option>' +
              '<option value="Kova"' + (formLoad === 'Kova' ? ' selected' : '') + '>Kova</option>' +
            '</select></div>' +
          '</div>' +
          '<div class="field" style="margin-top:8px;margin-bottom:0;"><label>Liikkeen nimi *</label><input name="nimi" type="text" placeholder="esim. Tempaus kyykkyyn riipusta PA" value="' + escapeHtml(editingBlock ? editingBlock.nimi : '') + '" required></div>' +
          '<div class="field" style="margin-top:8px;margin-bottom:0;"><label>Viitemaksimi (1RM)</label><select name="ref_max">' + refMaxOptionsHtml(editingBlock ? editingBlock.ref_max : '') + '</select></div>' +
          '<div class="field" style="margin-top:8px;margin-bottom:0;"><label>Sarjat (esim. 72%x3, 78%x2, 83%x2, 88%x1) *</label><input name="sarjat_text" type="text" placeholder="72%x3, 78%x2, 83%x2, 88%x1" value="' + escapeHtml(formSetsText) + '" required></div>' +
          '<div class="field" style="margin-top:8px;margin-bottom:8px;"><label>Valmentajan ohje (valinnainen)</label><input name="valmentajan_ohje" type="text" placeholder="esim. Pidä tanko lähellä polven ohituksessa" value="' + escapeHtml(editingBlock ? (editingBlock.valmentajan_ohje || '') : '') + '"></div>' +
          (editingBlock
            ? '<div class="field" style="margin-bottom:10px;"><label>Käytetty harjoituksessa (tyhjennä nollataksesi)</label><input name="kaytetty_harjoituksessa" type="text" value="' + escapeHtml(editingBlock.kaytetty_harjoituksessa || '') + '"></div>'
            : '') +
          '<label class="coach-check-chip" style="margin-bottom:10px;">' +
            '<input type="checkbox" name="nakyvyys_urheilijoille" value="1" ' + (editingBlock && editingBlock.nakyvyys_urheilijoille ? 'checked' : '') + '>' +
            '<span>Näkyy yleisesti urheilijoille (Seuran kirjasto)</span>' +
          '</label>' +
          '<button type="submit" id="save-new-block-btn" class="btn btn-primary btn-sm">' + (editingBlock ? 'Tallenna muutokset' : 'Tallenna uusi liikeharjoite') + '</button>' +
        '</form>'
      : '';

    const blocksListHtml = catBlocks.length
      ? catBlocks.map((b, bIdx) => {
          const isNext = nextUnused && nextUnused.block_id === b.block_id;
          const isUsed = Boolean(b.kaytetty_harjoituksessa);
          const isEditing = editingBlock && editingBlock.block_id === b.block_id;
          const setsTxt = (b.sets || []).map((s) => (s.pct ? s.pct + '×' : '') + s.reps).join(', ');
          const loadBadge = b.kuormitus === 'Kova' ? 'badge-red' : (b.kuormitus === 'Kevyt' ? 'badge-green' : 'badge-blue');
          return (
            '<div class="block-card ' + (isEditing ? 'is-editing ' : '') + (isNext ? 'is-next' : (isUsed ? 'is-used' : '')) + '">' +
              '<div>' +
                '<strong>#' + (b.jarjestys || (bIdx + 1)) + ' · ' + escapeHtml(b.nimi) + '</strong>' +
                '<div class="metric-strip" style="margin-top:4px;margin-bottom:0;">' +
                  '<span class="badge ' + loadBadge + '">' + escapeHtml(b.kuormitus) + '</span>' +
                  (b.nakyvyys_urheilijoille ? '<span class="badge badge-green">Näkyy urheilijoille</span>' : '') +
                  (isNext ? '<span class="badge badge-green">Seuraava vuorossa</span>' : '') +
                  (isUsed ? '<span class="badge badge-neutral">✓ Käytetty: ' + escapeHtml(b.kaytetty_harjoituksessa) + '</span>' : '') +
                '</div>' +
              '</div>' +
              '<div class="small tabular" style="margin-top:6px;color:var(--tak-navy);">' + escapeHtml(setsTxt || 'Vapaa / ei sarjoja') + '</div>' +
              (b.valmentajan_ohje ? '<div class="muted small" style="margin-top:3px;">' + escapeHtml(b.valmentajan_ohje) + '</div>' : '') +
              '<div class="block-actions">' +
                '<button type="button" class="btn btn-primary btn-sm" data-tooltip="Lisää tämä liike oikealla koottavaan harjoitukseen" data-add-block-to-workout="' + escapeHtml(b.block_id) + '">+ Harjoitukseen</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Muokkaa liikkeen nimeä, sarjoja, prosentteja ja ohjetta" data-edit-block="' + escapeHtml(b.block_id) + '">Muokkaa</button>' +
                '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Luo uusi palikka listan loppuun +2 % kovemmilla prosenteilla" data-clone-block="' + escapeHtml(b.block_id) + '">Kopioi (+2 %)</button>' +
                (bIdx > 0 ? '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Siirrä ylemmäs progressiossa" data-move-block-up="' + escapeHtml(b.block_id) + '">↑</button>' : '') +
                (bIdx < catBlocks.length - 1 ? '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Siirrä alemmas progressiossa" data-move-block-down="' + escapeHtml(b.block_id) + '">↓</button>' : '') +
                '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Poista tämä liikeharjoite kirjastosta" data-delete-block="' + escapeHtml(b.block_id) + '">Poista</button>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<p class="muted small">Ei vielä liikeharjoitteita tässä kategoriassa.</p>';

    // Koostettavan harjoituksen laskurit & varoitukset
    const compItems = state.composerItems || [];
    let totalSets = 0;
    let totalReps = 0;
    let hasHeavyPull = false;
    let hasHeavySquat = false;
    compItems.forEach((it) => {
      const sets = it.sets || [];
      totalSets += sets.length;
      sets.forEach((s) => {
        const nums = String(s.reps || '').match(/\d+/g);
        if (nums) totalReps += nums.reduce((acc, n) => acc + Number(n), 0);
      });
      if ((it.kategoria === 'Maastaveto' || it.kategoria === 'Vedot & irrotukset') && it.kuormitus === 'Kova') hasHeavyPull = true;
      if (it.kategoria === 'Kyykyt' && it.kuormitus === 'Kova') hasHeavySquat = true;
    });

    const overlapWarning = (hasHeavyPull && hasHeavySquat)
      ? '<div class="oma-advice-item is-warn" style="margin-bottom:10px;"><strong>Kuormitushuomio:</strong> Samassa harjoituksessa on sekä raskas kyykky että raskas veto/maastaveto. Harkitse kevennettyä kyykkyä tai siirrä toinen toiselle päivälle.</div>'
      : '';

    const athPreviewOpts =
      '<option value="">Näytä vain prosentit</option>' +
      athletes.map((a) => '<option value="' + escapeHtml(a.athlete_id) + '"' + (a.athlete_id === state.composerPreviewAthleteId ? ' selected' : '') + '>' + escapeHtml(a.nimi) + ' (1RM-kilot)</option>').join('');

    const composedListHtml = compItems.length
      ? compItems.map((it, idx) => {
          const setsHtml = (it.sets || []).map((s) => {
            const kgVal = previewAth ? calcSetKgForAthlete(previewAth, it.ref_max, s.pct) : '';
            return (kgVal ? kgVal + ' kg × ' : (s.pct ? s.pct + ' × ' : '')) + s.reps + (kgVal && s.pct ? ' (' + s.pct + ')' : '');
          }).join(' · ');
          return (
            '<div class="composer-item">' +
              '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">' +
                '<div>' +
                  '<strong>' + (idx + 1) + '. ' + escapeHtml(it.nimi) + '</strong>' +
                  '<div class="muted small">' + escapeHtml(it.kategoria) + (it.ref_max ? ' · ' + escapeHtml(formatLiftName(it.ref_max)) : '') + '</div>' +
                '</div>' +
                '<div style="display:flex;gap:4px;">' +
                  (idx > 0 ? '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Siirrä liikettä ylemmäs harjoituksessa" title="Siirrä ylemmäs" data-move-comp-up="' + idx + '">↑</button>' : '') +
                  (idx < compItems.length - 1 ? '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Siirrä liikettä alemmas harjoituksessa" title="Siirrä alemmas" data-move-comp-down="' + idx + '">↓</button>' : '') +
                  '<button type="button" class="btn btn-secondary btn-sm" data-tooltip="Poista liike tästä harjoituksesta" title="Poista harjoituksesta" data-remove-comp="' + idx + '">×</button>' +
                '</div>' +
              '</div>' +
              '<div class="small tabular" style="margin-top:6px;color:var(--tak-navy);">' + escapeHtml(setsHtml) + '</div>' +
              (it.valmentajan_ohje ? '<div class="muted small" style="margin-top:2px;">' + escapeHtml(it.valmentajan_ohje) + '</div>' : '') +
            '</div>'
          );
        }).join('')
      : '<p class="muted small" style="padding:14px 0;">Valitse vasemmalta liikeharjoitteita <strong>+ Harjoitukseen</strong> -napilla kootaksesi harjoituksen.</p>';

    container.innerHTML =
      subTabBarHtml +
      '<div class="section-header">' +
        '<div>' +
          '<h2>Ohjelmien koostaja (Kokeilunäkymä)</h2>' +
          '<p class="muted small">Hallitse liikekohtaisia progressioita, kokoa niistä harjoitus ja lähetä se AI-yksilöintiin.</p>' +
        '</div>' +
        '<button type="button" id="toggle-new-block-btn" class="btn btn-primary btn-sm" data-tooltip="Lisää uusi liikeharjoite valittuun kategoriaan">' +
          (isFormOpen && !editingBlock ? 'Sulje lomake' : '+ Uusi liikeharjoite') +
        '</button>' +
      '</div>' +

      '<div class="composer-grid">' +
        '<section class="card">' +
          '<h3 style="font-size:1.35rem;margin-bottom:8px;">1. Liikeohjelmakirjasto (' + blocks.length + ' palikkaa)</h3>' +
          '<div class="composer-helper-note">Vinkki: lisää palikoita harjoitukseen <strong>+ Harjoitukseen</strong> -napilla, muokkaa sarjoja <strong>Muokkaa</strong>-napilla tai kasvata progressiota <strong>Kopioi (+2 %)</strong> -napilla.</div>' +
          catPillsHtml +
          addBlockFormHtml +
          '<div style="max-height:660px;overflow:auto;padding-right:2px;">' + blocksListHtml + '</div>' +
        '</section>' +

        '<section class="card" style="border-left:4px solid var(--tak-navy);">' +
          '<h3 style="font-size:1.35rem;margin-bottom:8px;">2. Koostettava harjoitus</h3>' +
          '<div class="maxes-grid" style="margin-bottom:10px;">' +
            '<div class="field" style="margin-bottom:0;"><label for="comp-title">Harjoituksen nimi</label><input id="comp-title" type="text" value="' + escapeHtml(state.composerTitle) + '"></div>' +
            '<div class="field" style="margin-bottom:0;"><label for="comp-group">Ryhmä</label><input id="comp-group" type="text" value="' + escapeHtml(state.composerGroup) + '"></div>' +
          '</div>' +
          '<div class="field" style="margin-bottom:10px;">' +
            '<label for="comp-preview-ath">Esikatsele kilot urheilijalle</label>' +
            '<select id="comp-preview-ath">' + athPreviewOpts + '</select>' +
          '</div>' +
          '<div class="metric-strip tabular" style="margin-bottom:10px;">' +
            '<span class="badge badge-navy">' + compItems.length + ' liikettä</span>' +
            '<span class="badge badge-blue">' + totalSets + ' sarjaa</span>' +
            '<span class="badge badge-neutral">~' + totalReps + ' nostoa</span>' +
          '</div>' +
          overlapWarning +
          composedListHtml +
          (compItems.length
            ? '<div style="display:flex;flex-direction:column;gap:8px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border-subtle);">' +
                '<button type="button" id="comp-save-gemini-btn" class="btn btn-primary btn-block" data-tooltip="Tallentaa Runko_Ohjelmat-listalle → Antigravity-automaatio luo urheilijakohtaiset luonnokset tarkistettavaksi">Lähetä AI-yksilöintiin (tallenna runko-ohjelma)</button>' +
                '<p class="muted small" style="margin:-2px 0 4px;">Tallentaa <code>Runko_Ohjelmat</code>-listalle, josta automaatio luo urheilijakohtaiset luonnokset julkaistavaksi.</p>' +
                '<button type="button" id="comp-create-drafts-btn" class="btn btn-accent btn-block" data-tooltip="Laskee kilot suoraan 1RM-maksimeista ilman AI-muokkauksia ja vie Luonnokset-listalle">Luo luonnokset heti (pelkät 1RM-kilot)</button>' +
                '<div style="display:flex;gap:8px;">' +
                  '<button type="button" id="comp-copy-text-btn" class="btn btn-secondary btn-sm" style="flex:1;" data-tooltip="Kopioi koottu harjoitus tekstinä esim. sähköpostiin tai WhatsAppiin">Kopioi tekstinä</button>' +
                  '<button type="button" id="comp-clear-btn" class="btn btn-secondary btn-sm" data-tooltip="Tyhjennä koottavan harjoituksen liikkeet">Tyhjennä</button>' +
                '</div>' +
              '</div>'
            : '') +
        '</section>' +
      '</div>';

    bindProgramsSubTabEvents(container);

    // Kategoria-pillerit
    container.querySelectorAll('[data-composer-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.composerCategory = btn.getAttribute('data-composer-cat');
        state.composerEditingBlockId = null;
        renderCoachProgramsPanel();
      });
    });

    const toggleNewBtn = document.getElementById('toggle-new-block-btn');
    if (toggleNewBtn) {
      toggleNewBtn.addEventListener('click', () => {
        if (state.composerEditingBlockId) {
          state.composerEditingBlockId = null;
          state.composerAddBlockOpen = true;
        } else {
          state.composerAddBlockOpen = !state.composerAddBlockOpen;
        }
        renderCoachProgramsPanel();
      });
    }
    const closeNewBtn = document.getElementById('close-new-block-btn');
    if (closeNewBtn) {
      closeNewBtn.addEventListener('click', () => {
        state.composerAddBlockOpen = false;
        state.composerEditingBlockId = null;
        renderCoachProgramsPanel();
      });
    }

    // Muokkaa olemassa olevaa liikeharjoitetta
    container.querySelectorAll('[data-edit-block]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.composerEditingBlockId = btn.getAttribute('data-edit-block');
        state.composerAddBlockOpen = false;
        renderCoachProgramsPanel();
      });
    });

    const newBlockForm = document.getElementById('composer-new-block-form');
    if (newBlockForm) {
      newBlockForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('save-new-block-btn');
        btn.disabled = true;
        btn.textContent = 'Tallennetaan…';
        const fd = new FormData(newBlockForm);
        const sets = parseSimpleSetsString(String(fd.get('sarjat_text') || ''));
        const existingId = String(fd.get('block_id') || '').trim();
        try {
          const res = await apiCall('saveMovementBlock', {
            block: {
              block_id: existingId || undefined,
              kategoria: String(fd.get('kategoria') || '').trim(),
              jarjestys: Number(fd.get('jarjestys') || 1),
              nimi: String(fd.get('nimi') || '').trim(),
              ref_max: String(fd.get('ref_max') || '').trim(),
              kuormitus: String(fd.get('kuormitus') || 'Normaali').trim(),
              valmentajan_ohje: String(fd.get('valmentajan_ohje') || '').trim(),
              kaytetty_harjoituksessa: existingId ? String(fd.get('kaytetty_harjoituksessa') || '').trim() : '',
              nakyvyys_urheilijoille: fd.get('nakyvyys_urheilijoille') === '1',
              sets: sets
            }
          });
          state.movementBlocks = res.blocks || [];
          state.composerCategory = String(fd.get('kategoria') || state.composerCategory).trim();
          state.composerAddBlockOpen = false;
          state.composerEditingBlockId = null;
          renderCoachProgramsPanel();
          showToast(existingId ? 'Liikeharjoite päivitetty!' : 'Uusi liikeharjoite tallennettu kirjastoon!', 'success');
        } catch (err) {
          showToast(err.message || 'Tallennus epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = existingId ? 'Tallenna muutokset' : 'Tallenna uusi liikeharjoite';
        }
      });
    }

    // Järjestyksen vaihto liikekirjastossa (↑ / ↓)
    const swapLibraryBlocks = async (blockId, direction) => {
      const idx = catBlocks.findIndex((x) => x.block_id === blockId);
      const targetIdx = idx + direction;
      if (idx === -1 || targetIdx < 0 || targetIdx >= catBlocks.length) return;
      const a = catBlocks[idx];
      const b = catBlocks[targetIdx];
      let ordA = Number(a.jarjestys) || (idx + 1);
      let ordB = Number(b.jarjestys) || (targetIdx + 1);
      if (ordA === ordB) {
        ordA = idx + 1;
        ordB = targetIdx + 1;
      }
      try {
        await apiCall('saveMovementBlock', { block: Object.assign({}, a, { jarjestys: ordB }) });
        const res = await apiCall('saveMovementBlock', { block: Object.assign({}, b, { jarjestys: ordA }) });
        state.movementBlocks = res.blocks || [];
        renderCoachProgramsPanel();
        showToast('Liikkeen järjestys päivitetty!', 'success');
      } catch (err) {
        showToast(err.message || 'Järjestyksen vaihto epäonnistui.', 'error');
      }
    };

    container.querySelectorAll('[data-move-block-up]').forEach((btn) => {
      btn.addEventListener('click', () => swapLibraryBlocks(btn.getAttribute('data-move-block-up'), -1));
    });
    container.querySelectorAll('[data-move-block-down]').forEach((btn) => {
      btn.addEventListener('click', () => swapLibraryBlocks(btn.getAttribute('data-move-block-down'), 1));
    });

    // Lisää palikka harjoitukseen
    container.querySelectorAll('[data-add-block-to-workout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bid = btn.getAttribute('data-add-block-to-workout');
        const blk = blocks.find((b) => b.block_id === bid);
        if (!blk) return;
        state.composerItems.push(JSON.parse(JSON.stringify(blk)));
        renderCoachProgramsPanel();
      });
    });

    // Kopioi palikka (+2 %)
    container.querySelectorAll('[data-clone-block]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const bid = btn.getAttribute('data-clone-block');
        const blk = blocks.find((b) => b.block_id === bid);
        if (!blk) return;
        btn.disabled = true;
        const maxOrd = catBlocks.reduce((m, x) => Math.max(m, Number(x.jarjestys) || 0), 0);
        try {
          const res = await apiCall('saveMovementBlock', {
            block: {
              kategoria: blk.kategoria,
              jarjestys: maxOrd + 1,
              nimi: blk.nimi,
              ref_max: blk.ref_max,
              kuormitus: blk.kuormitus,
              valmentajan_ohje: blk.valmentajan_ohje,
              sets: bumpSetsPct(blk.sets || [], 2)
            }
          });
          state.movementBlocks = res.blocks || [];
          renderCoachProgramsPanel();
          showToast('Kopioitu uudeksi palikaksi #' + (maxOrd + 1) + ' (+2 %)!', 'success');
        } catch (err) {
          showToast(err.message || 'Kopiointi epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });

    // Poista palikka kirjastosta
    container.querySelectorAll('[data-delete-block]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const bid = btn.getAttribute('data-delete-block');
        if (!window.confirm('Poistetaanko tämä liikeharjoite kirjastosta?')) return;
        btn.disabled = true;
        try {
          const res = await apiCall('deleteMovementBlock', { block_id: bid });
          state.movementBlocks = res.blocks || [];
          if (state.composerEditingBlockId === bid) state.composerEditingBlockId = null;
          renderCoachProgramsPanel();
          showToast('Liikeharjoite poistettu.');
        } catch (err) {
          showToast(err.message || 'Poisto epäonnistui.', 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });

    // Koostajan kentät & järjestyksen vaihto
    const titleInp = document.getElementById('comp-title');
    if (titleInp) titleInp.addEventListener('input', () => { state.composerTitle = titleInp.value; });
    const groupInp = document.getElementById('comp-group');
    if (groupInp) groupInp.addEventListener('input', () => { state.composerGroup = groupInp.value; });
    const prevSel = document.getElementById('comp-preview-ath');
    if (prevSel) {
      prevSel.addEventListener('change', () => {
        state.composerPreviewAthleteId = prevSel.value;
        renderCoachProgramsPanel();
      });
    }

    container.querySelectorAll('[data-move-comp-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-move-comp-up'));
        if (i > 0) {
          const tmp = state.composerItems[i - 1];
          state.composerItems[i - 1] = state.composerItems[i];
          state.composerItems[i] = tmp;
          renderCoachProgramsPanel();
        }
      });
    });
    container.querySelectorAll('[data-move-comp-down]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-move-comp-down'));
        if (i < state.composerItems.length - 1) {
          const tmp = state.composerItems[i + 1];
          state.composerItems[i + 1] = state.composerItems[i];
          state.composerItems[i] = tmp;
          renderCoachProgramsPanel();
        }
      });
    });
    container.querySelectorAll('[data-remove-comp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.composerItems.splice(Number(btn.getAttribute('data-remove-comp')), 1);
        renderCoachProgramsPanel();
      });
    });

    // 1. Lähetä AI-yksilöintiin (tallentaa Runko_Ohjelmat-listalle → Antigravity-automaatio poimii sen!)
    const saveGeminiBtn = document.getElementById('comp-save-gemini-btn');
    if (saveGeminiBtn) {
      saveGeminiBtn.addEventListener('click', async () => {
        const title = (state.composerTitle || 'Koostettu harjoitus').trim();
        const group = (state.composerGroup || 'Masters').trim();
        const plainText = buildComposedPlainText(title, state.composerItems);
        const usedIds = state.composerItems.map((it) => it.block_id).filter(Boolean);
        saveGeminiBtn.disabled = true;
        saveGeminiBtn.textContent = 'Lähetetään…';
        try {
          const res = await apiCall('saveComposedProgram', {
            harjoitus_nimi: title,
            ryhma: group,
            raakateksti: plainText,
            used_block_ids: usedIds
          });
          state.programsData = res;
          if (res.blocks) state.movementBlocks = res.blocks;
          state.programImportSourceId = res.program_id || '';
          state.composerItems = [];
          renderCoachProgramsPanel();
          showToast('Tallennettu Runko_Ohjelmat-listalle! Automaatio luo urheilijakohtaiset luonnokset tarkistettavaksi.', 'success');
        } catch (err) {
          showToast(err.message || 'Tallennus epäonnistui.', 'error');
        } finally {
          saveGeminiBtn.disabled = false;
          saveGeminiBtn.textContent = 'Lähetä AI-yksilöintiin (tallenna runko-ohjelma)';
        }
      });
    }

    // 2. Luo luonnokset heti (pelkät 1RM-kilot)
    const createDraftsBtn = document.getElementById('comp-create-drafts-btn');
    if (createDraftsBtn) {
      createDraftsBtn.addEventListener('click', async () => {
        const title = (state.composerTitle || 'Koostettu harjoitus').trim();
        const usedIds = state.composerItems.map((it) => it.block_id).filter(Boolean);
        const draftsPayload = buildDirectDraftsForGroup(title, state.composerItems, athletes);
        if (!draftsPayload.length) {
          showToast('Ryhmässä ei ole urheilijoita.', 'error');
          return;
        }
        createDraftsBtn.disabled = true;
        createDraftsBtn.textContent = 'Luodaan luonnoksia…';
        try {
          const res = await apiCall('importDraftWorkouts', {
            workouts: draftsPayload,
            tila: 'Luonnos',
            used_block_ids: usedIds,
            used_workout_title: title
          });
          state.programsData = res;
          state.movementBlocks = null;
          state.composerItems = [];
          state.programsSubTab = 'inbox';
          renderCoachProgramsPanel();
          showToast('Luotu ' + (res.created || draftsPayload.length) + ' luonnosta ryhmälle! Tarkista ja julkaise alla.', 'success');
        } catch (err) {
          showToast(err.message || 'Luonnosten luonti epäonnistui.', 'error');
        } finally {
          createDraftsBtn.disabled = false;
          createDraftsBtn.textContent = 'Luo luonnokset heti (pelkät 1RM-kilot)';
        }
      });
    }

    // 3. Kopioi tekstinä
    const copyTextBtn = document.getElementById('comp-copy-text-btn');
    if (copyTextBtn) {
      copyTextBtn.addEventListener('click', () => {
        const txt = buildComposedPlainText((state.composerTitle || 'Harjoitus').trim(), state.composerItems);
        if (navigator.clipboard) {
          navigator.clipboard.writeText(txt).then(
            () => showToast('Koottu harjoitus kopioitu tekstinä leikepöydälle!', 'success'),
            () => showToast('Kopiointi epäonnistui.', 'error')
          );
        }
      });
    }

    const clearCompBtn = document.getElementById('comp-clear-btn');
    if (clearCompBtn) {
      clearCompBtn.addEventListener('click', () => {
        state.composerItems = [];
        renderCoachProgramsPanel();
      });
    }
  }

  function parseSimpleSetsString(str) {
    return String(str || '')
      .split(/[,;]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const m1 = part.match(/(\d+(?:[–\-]\d+)?%)\s*[x×]\s*([0-9+]+)/i);
        if (m1) return { pct: m1[1], reps: m1[2] };
        const m2 = part.match(/([0-9+]+)\s*[x×]\s*(\d+(?:[–\-]\d+)?%)/i);
        if (m2) return { pct: m2[2], reps: m2[1] };
        return { pct: '', reps: part };
      });
  }

  function bumpSetsPct(sets, delta) {
    return (sets || []).map((s) => {
      const pct = String(s.pct || '').replace(/\d+/g, (n) => String(Math.min(130, Number(n) + delta)));
      return { reps: s.reps, pct: pct };
    });
  }

  function calcSetKgForAthlete(ath, refMaxField, pctStr) {
    if (!ath || !refMaxField || !ath[refMaxField] || !pctStr) return '';
    const nums = String(pctStr).match(/\d+/g);
    if (!nums || !nums.length) return '';
    const avgPct = nums.reduce((a, b) => a + Number(b), 0) / nums.length;
    return String(Math.round((Number(ath[refMaxField]) * avgPct) / 100));
  }

  function buildComposedPlainText(title, items) {
    const lines = [title, ''];
    (items || []).forEach((it, idx) => {
      const setsTxt = (it.sets || []).map((s) => (s.pct ? s.pct + 'x' : '') + s.reps).join('  ');
      const refHint = it.ref_max ? (' (% ' + formatLiftName(it.ref_max) + ')') : '';
      lines.push((idx + 1) + '. ' + it.nimi + refHint);
      if (setsTxt) lines.push('   ' + setsTxt);
      if (it.valmentajan_ohje) lines.push('   Ohje: ' + it.valmentajan_ohje);
      lines.push('');
    });
    return lines.join('\n').trim();
  }

  function buildDirectDraftsForGroup(title, items, athletes) {
    return (athletes || []).map((ath) => {
      const exercises = (items || []).map((it, idx) => ({
        order: idx + 1,
        name: it.nimi,
        ref_max: it.ref_max || '',
        coach_note: it.valmentajan_ohje || '',
        ai_note: 'Koostettu liikeohjelmakirjastosta — kilot laskettu 1RM-maksimeistasi.',
        sets: (it.sets || []).map((s) => ({
          reps: String(s.reps || ''),
          pct: String(s.pct || ''),
          weight_kg: calcSetKgForAthlete(ath, it.ref_max, s.pct) || '0'
        }))
      }));
      return {
        athlete_id: ath.athlete_id,
        program_id: 'KOOSTE',
        ai_muutokset: 'Koostettu suoraan Liikeohjelmat-kirjastosta (1RM-kilot laskettu automaattisesti).',
        treeni: { title: title, exercises: exercises }
      };
    });
  }

  /* ==========================================================================
   * 9B. URHEILIJAN PAKOLLINEN ALKUKYSELY (3 VAIHETTA)
   * ========================================================================== */

  function getOnboardingDraft() {
    if (!state.onboardingDraft) {
      const u = state.user || {};
      state.onboardingDraft = {
        new_pin: '',
        new_pin_confirm: '',
        syntymavuosi: u.syntymavuosi || '',
        sukupuoli: u.sukupuoli || '',
        paino_kg: u.paino_kg || '',
        progress_mode: 'none', // 'none' | 'existing'
        selected_program: '',
        custom_program: '',
        pr_pvm: todayIso(),
        maxes: {},
        vahvuudet: u.vahvuudet || '',
        heikkoudet: u.heikkoudet || '',
        vammat_rajoitteet: u.vammat_rajoitteet || '',
        palautumisprofiili: u.palautumisprofiili || ''
      };
    }
    return state.onboardingDraft;
  }

  function renderOnboardingPanel() {
    const container = document.getElementById('panel-workouts');
    const user = state.user || {};
    const draft = getOnboardingDraft();
    const step = state.onboardingStep || 1;
    const programs = state.groupPrograms || [];

    const stepPill = (n, label) => {
      const cls = step === n ? 'is-active' : (step > n ? 'is-done' : '');
      return '<div class="onboarding-step-pill ' + cls + '">' + n + '. ' + escapeHtml(label) + '</div>';
    };

    let bodyHtml = '';

    if (step === 1) {
      const progOptions = programs
        .map((p) => {
          const lbl = p.harjoitus_nimi || p.program_id;
          const sel = draft.selected_program === lbl ? ' selected' : '';
          return '<option value="' + escapeHtml(lbl) + '"' + sel + '>' + escapeHtml(lbl) + '</option>';
        })
        .join('');

      bodyHtml =
        '<h3 style="font-size:1.45rem;margin-bottom:4px;">1. Aseta oma koodi & harjoitustilanne</h3>' +
        '<p class="muted small" style="margin-bottom:14px;">Vaihda ensin valmentajan antama alustava koodi omaksesi ja kerro perustietosi sekä missä harjoituksessa menet.</p>' +
        (user.aloitusharjoitus
          ? '<div class="oma-advice-item is-tip" style="margin-bottom:14px;"><strong>Valmentajan aloitussuositus:</strong> ' + escapeHtml(user.aloitusharjoitus) + '</div>'
          : '') +
        '<div class="maxes-grid">' +
          '<div class="field" style="margin-bottom:0;">' +
            '<label for="ob-new-pin">Uusi oma koodi / salasana (min 6 merkkiä) *</label>' +
            '<input id="ob-new-pin" type="password" minlength="6" autocomplete="new-password" placeholder="Vähintään 6 merkkiä" value="' + escapeHtml(draft.new_pin) + '" required>' +
          '</div>' +
          '<div class="field" style="margin-bottom:0;">' +
            '<label for="ob-new-pin-confirm">Vahvista uusi koodi *</label>' +
            '<input id="ob-new-pin-confirm" type="password" minlength="6" autocomplete="new-password" placeholder="Kirjoita sama koodi uudelleen" value="' + escapeHtml(draft.new_pin_confirm) + '" required>' +
          '</div>' +
        '</div>' +
        '<div class="maxes-grid" style="margin-top:12px;">' +
          '<div class="field" style="margin-bottom:0;">' +
            '<label for="ob-birth-year">Syntymävuosi</label>' +
            '<input id="ob-birth-year" type="number" min="1920" max="2025" placeholder="esim. 1985" class="tabular" value="' + escapeHtml(String(draft.syntymavuosi || '')) + '">' +
          '</div>' +
          '<div class="field" style="margin-bottom:0;">' +
            '<label for="ob-gender">Sarja (M/N)</label>' +
            '<select id="ob-gender">' +
              '<option value="" ' + (!draft.sukupuoli ? 'selected' : '') + '>Valitse…</option>' +
              '<option value="M" ' + (draft.sukupuoli === 'M' ? 'selected' : '') + '>Mies (M)</option>' +
              '<option value="N" ' + (draft.sukupuoli === 'N' ? 'selected' : '') + '>Nainen (N)</option>' +
            '</select>' +
          '</div>' +
          '<div class="field" style="margin-bottom:0;">' +
            '<label for="ob-bodyweight">Kehonpaino (kg)</label>' +
            '<input id="ob-bodyweight" type="number" min="20" max="250" step="0.1" placeholder="esim. 82" class="tabular" value="' + escapeHtml(String(draft.paino_kg || '')) + '">' +
          '</div>' +
        '</div>' +

        '<div class="field" style="margin-top:16px;">' +
          '<label>Missä ohjelman harjoituksessa menet nyt? *</label>' +
          '<div class="onboarding-choice-grid">' +
            '<label class="onboarding-choice-card ' + (draft.progress_mode === 'none' ? 'is-selected' : '') + '">' +
              '<input type="radio" name="ob-progress-mode" value="none" ' + (draft.progress_mode === 'none' ? 'checked' : '') + '>' +
              '<div>' +
                '<strong>En ole vielä tehnyt ohjelman harjoituksia</strong>' +
                '<div class="muted small">Aloitan alusta tai valmentajan valitsemasta kohdasta.</div>' +
              '</div>' +
            '</label>' +
            '<label class="onboarding-choice-card ' + (draft.progress_mode === 'existing' ? 'is-selected' : '') + '">' +
              '<input type="radio" name="ob-progress-mode" value="existing" ' + (draft.progress_mode === 'existing' ? 'checked' : '') + '>' +
              '<div>' +
                '<strong>Olen jo tehnyt ryhmän harjoituksia</strong>' +
                '<div class="muted small">Kerro mikä harjoitus on tehty viimeksi, jotta jatketaan oikeasta kohdasta.</div>' +
              '</div>' +
            '</label>' +
          '</div>' +
        '</div>' +

        '<div id="ob-existing-wrap" class="' + (draft.progress_mode === 'existing' ? '' : 'hidden') + '" style="margin-top:10px;padding:12px;background:var(--bg-inset);border-radius:var(--radius-sm);">' +
          (programs.length
            ? '<div class="field" style="margin-bottom:8px;">' +
                '<label for="ob-program-select">Viimeksi tehty harjoitus listalta</label>' +
                '<select id="ob-program-select">' +
                  '<option value="">Valitse harjoitus…</option>' +
                  progOptions +
                '</select>' +
              '</div>'
            : '') +
          '<div class="field" style="margin-bottom:0;">' +
            '<label for="ob-program-custom">Tai kirjoita harjoituksen numero / nimi (jos ei listalla)</label>' +
            '<input id="ob-program-custom" type="text" placeholder="esim. Harjoitus 24" value="' + escapeHtml(draft.custom_program || '') + '">' +
          '</div>' +
        '</div>' +

        '<div class="onboarding-nav-row">' +
          '<span></span>' +
          '<button type="button" id="ob-next-1" class="btn btn-primary">Seuraava: Ennätykset →</button>' +
        '</div>';
    } else if (step === 2) {
      const maxInputs = Object.keys(MAX_LABELS)
        .map((field) => {
          const val = draft.maxes[field] !== undefined ? draft.maxes[field] : '';
          return (
            '<div class="field" style="margin-bottom:0;">' +
              '<label for="ob-max-' + field + '">' + escapeHtml(MAX_LABELS[field]) + ' (kg)</label>' +
              '<input id="ob-max-' + field + '" data-ob-max="' + field + '" type="number" step="0.5" min="0" max="500" class="tabular" placeholder="–" value="' + escapeHtml(String(val)) + '">' +
            '</div>'
          );
        })
        .join('');

      bodyHtml =
        '<h3 style="font-size:1.45rem;margin-bottom:4px;">2. Nykyiset ennätykset (1RM)</h3>' +
        '<p class="muted small" style="margin-bottom:12px;">Syötä ne maksimit jotka tiedät – muut voit jättää tyhjäksi ja päivittää myöhemmin Profiilista. Näitä käytetään harjoituspainojen laskentaan.</p>' +
        '<div class="field" style="max-width:240px;">' +
          '<label for="ob-pr-date">Ennätysten päivämäärä (arvio)</label>' +
          '<input id="ob-pr-date" type="date" value="' + escapeHtml(draft.pr_pvm || todayIso()) + '">' +
        '</div>' +
        '<div class="maxes-grid">' + maxInputs + '</div>' +
        '<div class="onboarding-nav-row">' +
          '<button type="button" id="ob-prev-2" class="btn btn-secondary">← Takaisin</button>' +
          '<button type="button" id="ob-next-2" class="btn btn-primary">Seuraava: Vahvuudet & haasteet →</button>' +
        '</div>';
    } else {
      bodyHtml =
        '<h3 style="font-size:1.45rem;margin-bottom:4px;">3. Vahvuudet, haasteet & palautuminen</h3>' +
        '<p class="muted small" style="margin-bottom:14px;">Nämä tiedot auttavat valmentajaa ja tekoälyä mukauttamaan harjoitusohjelman juuri sinulle sopivaksi.</p>' +
        '<div class="field">' +
          '<label for="ob-strengths">Vahvuudet</label>' +
          '<textarea id="ob-strengths" rows="2" placeholder="esim. Vahvat jalat / kyykyt, hyvä liikkuvuus, nopeus">' + escapeHtml(draft.vahvuudet) + '</textarea>' +
        '</div>' +
        '<div class="field">' +
          '<label for="ob-weaknesses">Haasteet ja kehityskohteet</label>' +
          '<textarea id="ob-weaknesses" rows="2" placeholder="esim. Tempauksen allemeno, työntösuunta, yläselän pito, pään päälle vakaus">' + escapeHtml(draft.heikkoudet) + '</textarea>' +
        '</div>' +
        '<div class="field">' +
          '<label for="ob-injuries">Vammat ja rajoitteet</label>' +
          '<textarea id="ob-injuries" rows="2" placeholder="esim. Oikea olkapää arka punnerruksissa, polvet vaativat hyvän lämmittelyn (tai: Ei rajoitteita)">' + escapeHtml(draft.vammat_rajoitteet) + '</textarea>' +
        '</div>' +
        '<div class="field">' +
          '<label for="ob-recovery">Palautuminen & treenirytmi</label>' +
          '<textarea id="ob-recovery" rows="3" placeholder="esim. Treenaan 3 krt/vko. Palaudun hitaammin kovista sarjoista, viimeinen kova kolmonen menee usein heikoksi.">' + escapeHtml(draft.palautumisprofiili) + '</textarea>' +
        '</div>' +
        '<div class="onboarding-nav-row">' +
          '<button type="button" id="ob-prev-3" class="btn btn-secondary">← Takaisin</button>' +
          '<button type="button" id="ob-finish-btn" class="btn btn-primary">Tallenna & aloita harjoittelu</button>' +
        '</div>';
    }

    container.innerHTML =
      '<div class="onboarding-wrap">' +
        '<div class="section-header">' +
          '<div>' +
            '<h2>Tervetuloa TAK-treenariin, ' + escapeHtml(user.nimi || '') + '!</h2>' +
            '<p class="muted small">Täytä tämä lyhyt alkukysely kerran ennen harjoittelun aloitusta.</p>' +
          '</div>' +
        '</div>' +
        '<div class="onboarding-steps">' +
          stepPill(1, 'Koodi & tilanne') +
          stepPill(2, 'Ennätykset') +
          stepPill(3, 'Profiili') +
        '</div>' +
        '<section class="card">' + bodyHtml + '</section>' +
      '</div>';

    // Vaiheen 1 tapahtumat
    if (step === 1) {
      container.querySelectorAll('input[name="ob-progress-mode"]').forEach((radio) => {
        radio.addEventListener('change', () => {
          syncStep1Draft();
          draft.progress_mode = radio.value;
          renderOnboardingPanel();
        });
      });

      const next1 = document.getElementById('ob-next-1');
      if (next1) {
        next1.addEventListener('click', () => {
          syncStep1Draft();
          if (draft.new_pin.length < 6) {
            showToast('Aseta vähintään 6 merkkiä pitkä oma koodi.', 'error');
            return;
          }
          if (draft.new_pin !== draft.new_pin_confirm) {
            showToast('Koodit eivät täsmää. Tarkista molemmat kentät.', 'error');
            return;
          }
          if (draft.progress_mode === 'existing' && !draft.selected_program && !draft.custom_program) {
            showToast('Valitse viimeksi tehty harjoitus listalta tai kirjoita se kenttään.', 'error');
            return;
          }
          state.onboardingStep = 2;
          renderOnboardingPanel();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      }
    }

    // Vaiheen 2 tapahtumat
    if (step === 2) {
      document.getElementById('ob-prev-2').addEventListener('click', () => {
        syncStep2Draft();
        state.onboardingStep = 1;
        renderOnboardingPanel();
      });
      document.getElementById('ob-next-2').addEventListener('click', () => {
        syncStep2Draft();
        state.onboardingStep = 3;
        renderOnboardingPanel();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    // Vaiheen 3 tapahtumat
    if (step === 3) {
      document.getElementById('ob-prev-3').addEventListener('click', () => {
        syncStep3Draft();
        state.onboardingStep = 2;
        renderOnboardingPanel();
      });

      const finishBtn = document.getElementById('ob-finish-btn');
      finishBtn.addEventListener('click', async () => {
        syncStep3Draft();
        const currentWorkoutText = draft.progress_mode === 'none'
          ? 'Ei vielä tehtyjä harjoituksia'
          : ('Viimeksi tehty: ' + (draft.custom_program || draft.selected_program));

        finishBtn.disabled = true;
        finishBtn.textContent = 'Tallennetaan ja luodaan treenejä AI:lla…';

        try {
          const res = await apiCall('completeOnboarding', {
            new_pin: draft.new_pin,
            syntymavuosi: draft.syntymavuosi,
            sukupuoli: draft.sukupuoli,
            paino_kg: draft.paino_kg,
            nykyinen_harjoitus: currentWorkoutText,
            pr_pvm: draft.pr_pvm,
            maxes: draft.maxes,
            vahvuudet: draft.vahvuudet,
            heikkoudet: draft.heikkoudet,
            vammat_rajoitteet: draft.vammat_rajoitteet,
            palautumisprofiili: draft.palautumisprofiili
          });

          state.user = res.user;
          state.workouts = res.workouts || [];
          state.logs = res.logs || [];
          state.prHistory = res.pr_history || [];
          state.groupPrograms = res.group_programs || [];
          state.onboardingDraft = null;
          state.onboardingStep = 1;
          state.activeTab = 'workouts';
          state.selectedWorkoutId = state.workouts.length ? state.workouts[0].workout_id : null;

          renderApp();
          const genCount = Number(res.generated_workouts) || 0;
          if (genCount > 0) {
            showToast(
              'Alkukysely tallennettu ja ' + genCount + ' yksilöityä harjoitusta luotu heti valmiiksi' +
                (res.generated_with_ai ? ' (AI)!' : '!'),
              'success'
            );
          } else {
            showToast('Alkukysely tallennettu! Tervetuloa treenaamaan.', 'success');
          }
        } catch (err) {
          showToast(err.message || 'Tallennus epäonnistui.', 'error');
        } finally {
          finishBtn.disabled = false;
          finishBtn.textContent = 'Tallenna & aloita harjoittelu';
        }
      });
    }

    function syncStep1Draft() {
      const p1 = document.getElementById('ob-new-pin');
      const p2 = document.getElementById('ob-new-pin-confirm');
      const y = document.getElementById('ob-birth-year');
      const g = document.getElementById('ob-gender');
      const w = document.getElementById('ob-bodyweight');
      const sel = document.getElementById('ob-program-select');
      const cust = document.getElementById('ob-program-custom');
      if (p1) draft.new_pin = p1.value.trim();
      if (p2) draft.new_pin_confirm = p2.value.trim();
      if (y) draft.syntymavuosi = y.value.trim();
      if (g) draft.sukupuoli = g.value.trim();
      if (w) draft.paino_kg = w.value.trim();
      if (sel) draft.selected_program = sel.value.trim();
      if (cust) draft.custom_program = cust.value.trim();
    }

    function syncStep2Draft() {
      const d = document.getElementById('ob-pr-date');
      if (d) draft.pr_pvm = d.value || todayIso();
      container.querySelectorAll('[data-ob-max]').forEach((inp) => {
        const key = inp.getAttribute('data-ob-max');
        draft.maxes[key] = inp.value.trim();
      });
    }

    function syncStep3Draft() {
      const s = document.getElementById('ob-strengths');
      const w = document.getElementById('ob-weaknesses');
      const i = document.getElementById('ob-injuries');
      const r = document.getElementById('ob-recovery');
      if (s) draft.vahvuudet = s.value.trim();
      if (w) draft.heikkoudet = w.value.trim();
      if (i) draft.vammat_rajoitteet = i.value.trim();
      if (r) draft.palautumisprofiili = r.value.trim();
    }
  }

  function generateRandomPin6() {
    if (window.crypto && window.crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      return String(100000 + (buf[0] % 900000));
    }
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  function slugifyAthleteId(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/ä/g, 'a')
      .replace(/ö/g, 'o')
      .replace(/å/g, 'a')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);
  }

  /* ==========================================================================
   * 10. APUFUNKTIOT (LEVYPAINOT, PÄIVÄT, HÄLYTYKSET, TURVALLISUUS)
   * ========================================================================== */

  function formatPlateHint(totalKg, barKg) {
    if (!totalKg || isNaN(totalKg) || totalKg < barKg) return '';
    if (totalKg === barKg) return 'Pelkkä ' + barKg + ' kg tanko';

    let perSide = (totalKg - barKg) / 2;
    const plates = [25, 20, 15, 10, 5, 2.5, 2, 1.5, 1, 0.5];
    const used = [];

    for (let i = 0; i < plates.length; i++) {
      const p = plates[i];
      while (perSide + 1e-6 >= p) {
        used.push(p);
        perSide = Math.round((perSide - p) * 100) / 100;
      }
    }

    if (!used.length) return '';
    return used.join(' + ') + ' kg / puoli';
  }

  function calcOlympicTotal(u) {
    const s = Number(u && u.tempaus_1rm) || 0;
    const cj = Number(u && u.tyonto_1rm) || 0;
    return s > 0 && cj > 0 ? s + cj : 0;
  }

  function isLogFlagged(log) {
    return getAlertReasons(log).length > 0;
  }

  function getAlertReasons(log) {
    const t = CONFIG.ALERT_THRESHOLDS || { HIGH_MISSES: 2, HIGH_RPE: 9, LOW_READINESS: 2 };
    const reasons = [];
    if (String(log.haasteet_kivut || '').trim()) {
      reasons.push('Haaste / kipu');
    }
    if (Number(log.pummit_kpl || 0) >= t.HIGH_MISSES) {
      reasons.push(log.pummit_kpl + ' pummia');
    }
    if (Number(log.rpe_1_10 || 0) >= t.HIGH_RPE) {
      reasons.push('Korkea RPE ' + log.rpe_1_10);
    }
    if (log.vireystila_1_5 !== '' && Number(log.vireystila_1_5) <= t.LOW_READINESS) {
      reasons.push('Matala vireys ' + log.vireystila_1_5 + '/5');
    }
    return reasons;
  }

  function todayIso() {
    return toIsoDate(new Date());
  }

  function toIsoDate(dateObj) {
    return dateObj.getFullYear() + '-' + pad2(dateObj.getMonth() + 1) + '-' + pad2(dateObj.getDate());
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatDateFi(isoStr) {
    const s = String(isoStr || '').trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return s || '–';
    return Number(m[3]) + '.' + Number(m[2]) + '.' + m[1];
  }

  function safeParseJson(str) {
    if (!str || typeof str !== 'string') return null;
    try {
      return JSON.parse(str);
    } catch (_) {
      return null;
    }
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function loadSavedCreds() {
    return (
      loadJsonStorage(localStorage, STORAGE_KEYS.CREDS, null) ||
      loadJsonStorage(sessionStorage, STORAGE_KEYS.CREDS, null)
    );
  }

  function saveCreds(creds) {
    clearSavedCreds();
    const target = creds.remember ? localStorage : sessionStorage;
    saveJsonStorage(target, STORAGE_KEYS.CREDS, creds);
  }

  function clearSavedCreds() {
    localStorage.removeItem(STORAGE_KEYS.CREDS);
    sessionStorage.removeItem(STORAGE_KEYS.CREDS);
  }

  function loadJsonStorage(storage, key, fallback) {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveJsonStorage(storage, key, val) {
    try {
      storage.setItem(key, JSON.stringify(val));
    } catch (_) {
      // Sivuutetaan tallennusvirhe esim. yksityisessä selauksessa
    }
  }

  function showToast(message, type) {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' is-' + type : '');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3400);
  }

  /* Inline SVG -ikonit */
  function iconBarbell() {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 6.5v11"/><path d="M17.5 6.5v11"/><path d="M3 9.5v5"/><path d="M21 9.5v5"/><path d="M6.5 12h11"/></svg>';
  }
  function iconCalendar() {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>';
  }
  function iconUser() {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
  }
  function iconUsers() {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  }
  function iconPulse() {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>';
  }
  function iconCheck() {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  }
  function iconSpark() {
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z"/></svg>';
  }
  function iconChevron() {
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  }

  document.addEventListener('DOMContentLoaded', init);
})();
