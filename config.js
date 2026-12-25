/**
 * TAK-treenari – Asetukset
 *
 * 1. Julkaise apps-script/Code.gs Google Apps Script -editorissa Web Appina.
 * 2. Kopioi saamasi Web App -osoite (https://script.google.com/macros/s/.../exec)
 *    alla olevaan API_URL-kenttään.
 *
 * Kun API_URL on tyhjä, sovellus tarjoaa paikallisen demotilan testausta varten.
 */
window.TAK_CONFIG = {
  // Aseta tähän julkaistun Google Apps Script Web Appin URL:
  API_URL: 'https://script.google.com/macros/s/AKfycbwmliuGcIS0FumXRzK7mlFmeHSjMeFSu3qoA6ibt4UqnwFXTTHwlXfhpCcYI2u8n54/exec',

  // Seuran perustiedot (näytetään käyttöliittymässä)
  CLUB_NAME: 'Turun Atleettiklubi',
  CLUB_SHORT: 'TAK',
  CLUB_FOUNDED: '1953',
  CLUB_GYM: 'Telekatu 10, Turku',
  CLUB_WEBSITE: 'https://www.turunatleettiklubi.fi/',

  // Sallii demotilan käytön, jos API_URL on vielä tyhjä
  ALLOW_DEMO_MODE: true,

  // Valmentajan poikkeamarajat tilannekuvaan
  ALERT_THRESHOLDS: {
    HIGH_MISSES: 2,
    HIGH_RPE: 9,
    LOW_READINESS: 2
  }
};
