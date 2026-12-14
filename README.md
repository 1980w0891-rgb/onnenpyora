# Onnenpyörä — Viiden hengen arvontapyörä

Kevyt, suomenkielinen ja täysin selaimessa toimiva viiden hengen onnenpyörä omilla kuvilla ja ääniefekteillä. Sovellus ei vaadi palvelinta tai tietokantaa, joten sen voi julkaista kenen tahansa käytettäväksi Internetiin alle minuutissa.

## Ominaisuudet

- **5 osallistujaa omilla kuvilla**: Kaikki viisi henkilöä pysyvät aina mukana pyörässä myös sen jälkeen, kun valinta osuu heidän kohdalleen.
- **Helppo muokkaus suoraan selaimessa**: Voit muokata nimiä ja vaihtaa kuvia klikkaamalla tai pudottamalla kuvatiedoston suoraan osallistujan riville. Kuvat rajataan automaattisesti neliöksi (256 × 256 px) ja tallennetaan paikallisesti selaimeen.
- **Ääniefektit**: Sisäänrakennettu Web Audio -äänimoottori (pyörähdyksen käynnistys, puu/messinkitappien naksahdukset ja voittofanfaari) äänenvoimakkuuden säädöllä ja mykistyksellä.
- **Arvontahistoria**: Viimeisimmät voittajat tallentuvat selaimen muistiin.
- **Mobiili- ja tietokoneystävällinen**: Toimii sujuvasti puhelimella ja tietokoneella, myös välilyönnillä pyöräyttäen.

## Julkaisu Internetiin alle minuutissa

Sivusto koostuu pelkistä staattisista tiedostoista (`index.html`, `styles.css`, `app.js`, `wheel.js`, `audio.js` ja `assets/`), joten julkaisu onnistuu ilmaiseksi esimerkiksi jollakin näistä:

### 1. Netlify Drop (nopein, ei vaadi komentoriviä)
1. Avaa selaimessa [app.netlify.com/drop](https://app.netlify.com/drop).
2. Vedä koko `onnenpyora`-kansio suoraan sivun pudotusalueelle.
3. Saat hetkessä julkisen `https://...netlify.app`-osoitteen, jonka voit jakaa kenelle tahansa.

### 2. GitHub Pages
1. Luo uusi julkinen repository GitHubissa ja lataa `onnenpyora`-kansion tiedostot sen juureen.
2. Avaa repositoryn asetukset: **Settings → Pages**.
3. Valitse lähteeksi **Deploy from a branch**, haaraksi `main` ja kansioksi `/ (root)`, ja tallenna.
4. Sivusto julkaistaan osoitteeseen `https://<käyttäjänimi>.github.io/<repository>/`.

### 3. Cloudflare Pages
1. Kirjaudu [Cloudflare Dashboardiin](https://dash.cloudflare.com/) ja valitse **Workers & Pages → Create → Pages → Upload assets**.
2. Anna projektille nimi ja lataa `onnenpyora`-kansio.
3. Sivusto on heti käytettävissä julkisessa `https://<nimi>.pages.dev`-osoitteessa.

## Oletuskuvien ja -nimien pysyvä vaihtaminen

Jos haluat, että tietyt 5 kuvaa näkyvät automaattisesti kaikille kävijöille heti sivun avauduttua:

1. Korvaa `assets/`-kansiossa olevat tiedostot omilla kuvillasi täsmälleen samoilla nimillä:
   - `assets/person-1.jpg`
   - `assets/person-2.jpg`
   - `assets/person-3.jpg`
   - `assets/person-4.jpg`
   - `assets/person-5.jpg`
   *(Neliönmuotoinen noin 400 × 400 px JPG-kuva, jossa kasvot ovat keskellä, toimii parhaiten.)*
2. Jos haluat vaihtaa myös oletusnimet pysyvästi, muokkaa `app.js`-tiedoston alussa olevaa `DEFAULT_PARTICIPANTS`-listaa (`Henkilö 1` … `Henkilö 5`).
3. Julkaise päivitetty kansio uudelleen.

## Paikallinen esikatselu

Voit avata `index.html`-tiedoston suoraan selaimessa tai käynnistää paikallisen testipalvelimen kansiossa:

```bash
python3 -m http.server 8080
```

Avaa sen jälkeen selaimessa `http://localhost:8080`.
