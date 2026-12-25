# TAK-treenari – Turun Atleettiklubin valmennus-PoC

Mobiiliystävällinen PWA-tyylinen Proof of Concept -web-sovellus **Turun Atleettiklubin (perustettu 1953)** painonnostoharjoittelun tueksi. Arkkitehtuuri toimii ilman erillistä tietokantapalvelinta tai Gemini API -avainta:

- **Tietokanta:** Yksityinen Google Sheets (`TAK_Valmennus_PoC`)
- **Backend & Gmail-automaatio:** Google Apps Script ([`apps-script/Code.gs`](apps-script/Code.gs))
- **Käyttöliittymä:** Staattinen HTML/CSS/Vanilla JS -sovellus ([`index.html`](index.html), [`styles.css`](styles.css), [`app.js`](app.js), [`config.js`](config.js)) GitHub Pagesiin
- **AI-yksilöinti (PoC):** Manuaalisesti Google AI Pro -tilillä suoraan Sheetsissä; sovellus näyttää `tila = "Julkaistu"` -treenit urheilijalle ja tallentaa treenilokit takaisin Sheetsiin.

---

## 1. Google Sheets -tietokanta (`TAK_Valmennus_PoC`)

Tietokanta sisältää 4 välilehteä:

| Välilehti | Tarkoitus |
| :--- | :--- |
| `Urheilijat` | Profiilit, ryhmä, rooli (`athlete` / `coach`), PIN-koodi, 1RM-maksimit, vahvuudet, heikkoudet, vammat ja palautumisprofiili |
| `Runko_Ohjelmat` | Valmentajan sähköpostitse lähettämät raakaohjelmat (`fetchCoachEmails()` täyttää automaattisesti) |
| `Yksiloidyt_Treenit` | Urheilijakohtaiset ohjelmat JSON-muodossa (`tila = "Julkaistu"` näkyy urheilijalle) |
| `Treenilokit` | Urheilijoiden kirjaamat suoritukset, vireystila, RPE, pummit, onnistumiset ja haasteet/kivut |

### Valmiit PoC-testitunnukset

| Rooli | Nimi | `athlete_id` | `pin_koodi` | Ryhmä |
| :--- | :--- | :--- | :--- | :--- |
| Valmentaja | Mikko Valmentaja | `coach_mikko` | `1953` | `Masters` |
| Urheilija | Kaisa Korhonen | `ath_kaisa` | `1234` | `Masters` |
| Urheilija | Tero Turunen | `ath_tero` | `5678` | `Masters` |

---

## 2. Google Apps Scriptin julkaisu Web Appina (minimoiduilla oikeuksilla)

Skripti on rajattu käyttämään **vain kahta minimioikeutta**:
- `spreadsheets.currentonly` — pääsy **ainoastaan** tähän yhteen `TAK_Valmennus_PoC`-taulukkoon (ei muihin Drive/Docs/Sheets-tiedostoihin)
- `gmail.readonly` — **vain lukuoikeus** Gmailiin (ei lähetys-, muokkaus- eikä poisto-oikeutta)

### Käyttöönotto
1. Avaa Google Sheets -tiedosto **TAK_Valmennus_PoC**.
2. Valitse ylävalikosta **Laajennukset → Apps Script**.
3. Ota manifestitiedosto näkyviin: klikkaa vasemmalta **Projektiasetukset (hammasratas)** → rastita **Näytä "appsscript.json"-manifestitiedosto editorissa**.
4. Palaa **Editoriin (`<>`)**:
   - Avaa `appsscript.json` ja korvaa sen sisältö tiedostolla [`apps-script/appsscript.json`](apps-script/appsscript.json) *(tämä aktivoi samalla Gmail API v1:n ja lukitsee oikeudet vain `spreadsheets.currentonly`- ja `gmail.readonly`-scopeihin)*.
   - Avaa `Code.gs` ja korvaa sen sisältö tiedostolla [`apps-script/Code.gs`](apps-script/Code.gs).
   - Tallenna projekti (esim. nimellä `TAK_Valmennus_API`).
5. Klikkaa oikeasta yläkulmasta **Ota käyttöön (Deploy) → Uusi käyttöönotto (New deployment)**.
6. Valitse tyypiksi **Verkkosovellus (Web app)** ja aseta:
   - **Kuvaus:** `TAK-treenari API v1`
   - **Suorita nimellä (Execute as):** `Minä (Me)`
   - **Kellä on pääsy (Who has access):** `Kaikki (Anyone)`
     *(Sovelluksen oma `athlete_id` + `pin_koodi` -tarkistus rajaa datan käyttäjä- ja ryhmäkohtaisesti.)*
7. Klikkaa **Ota käyttöön**, hyväksy pyydetyt kaksi minimioikeutta ja kopioi saamasi **Verkkosovelluksen URL** (`https://script.google.com/macros/s/.../exec`).

> **Huomio päivityksistä:** Jos muokkaat `Code.gs`-tiedostoa myöhemmin, valitse **Ota käyttöön → Hallinnoi käyttöönottoja → Muokkaa (kynäikoni) → Uusi versio**, jotta sama Web App -URL päivittyy.

---

## 3. Gmail-suodattimen ja ajastuksen asettaminen

Automaatio lukee valmentajan lähettämät ohjelmasähköpostit Gmailista **pelkällä lukuoikeudella (`gmail.readonly`)** ja tallentaa niiden leipätekstin `Runko_Ohjelmat`-välilehdelle. Jo käsiteltyjen viestien tunnisteet tallennetaan Apps Scriptin omaan muistiin (`PropertiesService`), joten skriptin ei tarvitse muokata Gmailia eikä tuoda samoja viestejä kahdesti.

### A. Luo tunniste ja suodatin Gmailissa
1. Luo Gmailissa tunniste `TAK/Ohjelmat` *(et tarvitse enää `TAK/Käsitelty`-tunnistetta, kun käytössä on pelkkä lukuoikeus)*.
2. Avaa Gmailissa **Asetukset → Näytä kaikki asetukset → Suodattimet ja estetyt osoitteet → Luo uusi suodatin**:
   - **Lähettäjä:** valmentajan sähköpostiosoite (ja/tai **Aihe:** esim. `Harjoitus` tai `[Masters]`)
   - Valitse **Luo suodatin** → rastita **Käytä tunnistetta: `TAK/Ohjelmat`** → **Luo suodatin**.

> **Vinkki useille ryhmille:** Jos viestin otsikossa on hakasulkeissa ryhmän nimi (esim. `[Juniorit] Harjoitus 14`) tai viestin alussa rivi `Ryhmä: Juniorit`, skripti kirjaa ryhmän automaattisesti oikein. Muuten käytetään oletusryhmää `Masters`.

### B. Aseta automaattinen ajastus (15 min välein)
- Avaa Apps Script -editorissa vasemmalta **Triggerit (kellokuvake) → Lisää triggeri**:
  - **Suoritettava funktio:** `fetchCoachEmails`
  - **Tapahtumalähde:** `Aikaan perustuva` → `Minuuttiajastin` → `15 minuutin välein` → **Tallenna**.
- Voit ajaa haun milloin tahansa myös käsin Google Sheetsin ylävalikosta **TAK Valmennus → Hae sähköpostiohjelmat nyt (Gmail)**.

---

## 4. Julkaisu GitHub Pagesissa

1. Avaa tiedosto [`config.js`](config.js) ja liitä vaiheessa 2 kopioimasi Apps Script Web App -osoite `API_URL`-kenttään:
   ```js
   window.TAK_CONFIG = {
     API_URL: 'https://script.google.com/macros/s/OMA-TUNNUS/exec',
     ...
   };
   ```
2. Vie (push) tiedostot GitHub-repositorioon (`main`-haaraan).
3. Avaa GitHubissa repositorion **Settings → Pages**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` ja kansio `/ (root)` → **Save**.
4. Muutaman minuutin kuluttua sovellus on käytettävissä osoitteessa `https://<käyttäjätunnus>.github.io/TAK-treenari/`.
5. **Asennus puhelimeen (PWA):** Avaa osoite puhelimen selaimessa (Safari / Chrome) ja valitse **Lisää aloitusnäyttöön**.

> **Paikallinen demotila:** Kun `API_URL` jätetään tyhjäksi (`''`), sovellus käynnistyy paikallisessa demotilassa, jossa voit testata urheilija- ja valmentajanäkymiä heti ilman Apps Script -julkaisua. Voit myös syöttää Apps Script -URL:n väliaikaisesti suoraan kirjautumissivun *Yhteysasetus*-valikosta.

---

## 5. Skaalautuminen koko seuralle

Tietomalli ja käyttöoikeudet on rakennettu tukemaan useita ryhmiä ja valmentajia ilman koodimuutoksia:
- **Useita ryhmiä:** Lisää `Urheilijat`-välilehdelle uusia ryhmiä (esim. `Masters`, `Juniorit`, `Kilparyhmä`, `60+`).
- **Usean ryhmän valmentaja:** Kirjoita valmentajan `ryhma`-sarakkeeseen pilkulla erotellut ryhmät (esim. `Masters, Kilparyhmä`) tai `*` / `Kaikki` seuran päävalmentajalle.
- **Tietoturva:** `Code.gs` ei koskaan palauta `pin_koodi`-saraketta rajapinnassa, tarkistaa roolin ja ryhmäoikeudet palvelinpuolella jokaisessa kutsussa ja rajoittaa urheilijan oikeudet vain omaan profiiliin, omiin `Julkaistu`-treeneihin ja omiin treenilokeihin.
