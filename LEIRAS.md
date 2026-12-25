# Anyone TV

**Nem hivatalos OneTV-lejátszó LG webOS tévékre.**

Ha van OneTV-előfizetésed (One Magyarország), az Anyone TV-vel közvetlenül a tévéden nézheted a csatornáidat,
set-top box vagy telefon nélkül. Hobbiprojekt, a One Magyarország Zrt.-vel nem áll kapcsolatban.
Használat előtt olvasd el a [jogi nyilatkozatot](DISCLAIMER.md) (angolul).

*English: [README.md](README.md)*

![Csatornalista](docs/images/channels.png)

## Mit tud

- Élő adás az előfizetésed összes csatornáján, csatornalogókkal és műsoradatokkal (most / következő, leírás)
- Műsorújság 7 napra vissza és 10 napra előre: a futó műsort élőben, a visszanézhetőt az elejétől indítja
- Kérésre induláskor teljes képernyőn nyitja meg az utoljára nézett csatornát (Beállítások, alapból kikapcsolva)
- Visszanézés és tekerés, ahol a OneTV engedi (kb. 7 napra visszamenőleg), az idősávon vagy a ⏪ / ⏩ gombokkal
- Ha a OneTV a sok csatornaváltás miatt átmenetileg nem indít új adást, az app kiírja az okát, visszaszámol, majd magától újrapróbálja
- Kedvencek, kategóriaszűrő, profilválasztás („Ki nézi?”) és PIN-kóddal védett gyerekprofil
- Csatornaváltás CH+ / CH− gombbal, számgombokkal vagy oldalsó csatornalistával (◀); kis előnézet a listában
- Magyar felirat be/ki, állítható feliratméret és -háttér
- Fogaskerék menü a lejátszóban: minőség az aktuális csatornán (Automatikus, vagy a csatorna valódi felbontásai közül egy), felirat és hangsáv
- Az adást mindig előre tölti, így a rövid netes akadások nem állítják meg a képet
- Magyar és angol kezelőfelület
- LG Magic Remote támogatás (mutató, görgő)
- Automatikus újracsatlakozás, ha megszakad az adás vagy a hálózat

| Lejátszás | Oldalsó csatornalista | Beállítások |
|---|---|---|
| ![Lejátszás](docs/images/player.png) | ![Oldalsó lista](docs/images/side-list.png) | ![Beállítások](docs/images/settings.png) |

*A képeken a videó helye szándékosan fekete vagy szürke: az adás DRM-védett, ezért nem kerül rá a képernyőfotóra.*

## Mi kell hozzá

- LG TV (webOS 22 vagy újabb)
- Saját, érvényes OneTV-előfizetés (e-mail cím és jelszó)
- Egy számítógép (Windows, macOS vagy Linux) ugyanazon a hálózaton, mint a tévé – a telepítéshez

## Telepítés

Az app nincs az LG Content Store-ban, ezért fejlesztői appként, `.ipk` fájlból kell telepíteni.

### 1. Developer Mode bekapcsolása a tévén

*Ezt a lépést kihagyhatod, ha a tévéd rootolt, és fent van a Homebrew Channel.*

1. A számítógépen regisztrálj ingyenes fiókot az [LG webOS TV Developer oldalon](https://webostv.developer.lge.com/)
   (**Sign in → Create account**), és erősítsd meg az e-mail címedet.
2. A tévén nyisd meg az LG Content Store-t, keresd meg a **Developer Mode** appot, és telepítsd.
3. Indítsd el a **Developer Mode** appot, lépj be a fejlesztői fiókoddal, és kapcsold be a **Dev Mode Status**-t.
   A tévé újraindul.
4. Nyisd meg újra a Developer Mode appot, és kapcsold be a **Key Server**-t. Jegyezd fel a tévé **IP címét**
   és a képernyőn látható 6 karakteres **jelszót** (passphrase).

### 2. A webOS Dev Manager telepítése a számítógépre

Töltsd le a [webOS Dev Manager letöltési oldaláról](https://github.com/webosbrew/dev-manager-desktop/releases),
és telepítsd.

### 3. Kapcsolódás a tévéhez

1. A Dev Managerben kattints az **Add device** gombra.
2. Add meg a tévé IP címét, válaszd a **Developer Mode** módot (rootolt tévénél a **Rooted**-et),
   és írd be a Developer Mode appban látott jelszót.
3. A tévé megjelenik az eszközlistában.

### 4. Az app telepítése

1. Töltsd le az `AnyoneTV_<verzió>.ipk` fájlt.
2. A Dev Managerben nyisd meg az **Apps** fület, és kattints az **Install** gombra (vagy húzd az `.ipk` fájlt az ablakba).
3. Az Anyone TV megjelenik a tévé appjai között.

### 5. Első indítás

Indítsd el az **Anyone TV**-t a tévén, alul a zászlókkal válaszd ki a nyelvet, és lépj be a OneTV-s
e-mail címeddel és jelszavaddal. A belépési adatok csak a tévéden tárolódnak.

![Bejelentkezés](docs/images/login.png)

### Hogy ne kapcsoljon ki a Developer Mode

Developer Mode-ban a tévé csak korlátozott ideig tartja meg a fejlesztői appokat. Időnként nyisd meg a
Developer Mode appot, és nyomd meg az **Extend** gombot a *Remain Session* mellett, különben a munkamenet
lejártakor az app törlődik. A Key Server minden újraindításkor kikapcsol; csak telepítéshez és frissítéshez kell.
Rootolt tévén (Homebrew Channel) nincs ilyen korlát.

## Használat

| Gomb | Csatornalista | Nézés közben |
|---|---|---|
| ▲ / ▼ | Csatorna kijelölése | Vezérlők megjelenítése |
| OK | Nézés | Vezérlők megjelenítése |
| ◀ | Kedvenc be/ki (♡) | Oldalsó csatornalista |
| ▶ | Műsor részletei | Vezérlők megjelenítése |
| 0–9 | Ugrás a csatornaszámra | Ugrás a csatornaszámra |
| ▶❚❚ | – | Szünet / lejátszás |
| ⏪ / ⏩ | – | Tekerés vissza / előre |
| CH+ / CH− | – | Következő / előző csatorna |
| Vissza | Fel a fülekre, majd a Kilépés gombra (ott OK-ra bezárul az app) | Vissza a listára |
| Sárga | Összes csatorna / kedvencek | |

A vezérlőkben ▲ gombbal érsz az idősávra, ott ◀ / ▶ gombbal tekerhetsz (visszanézhető csatornákon); a ⏪ / ⏩
gomb ugyanezt teszi közvetlenül. Az utolsó egy percen belül azonnal ugrik, régebbre a műsort az elejétől tölti be.
Az **ÉLŐ ▸▸** gomb visszavisz az élő adásba.

A **Műsorújság** a fülek sorából, a távirányító műsorújság (Guide) vagy zöld gombjával nyílik; a Guide gomb újabb megnyomása bezárja:

| Gomb | Műsorújság |
|---|---|
| ◀ / ▶ | Előző / következő műsor |
| ▲ / ▼, CH+ / CH− | Csatorna, illetve oldalanként |
| OK | Futó műsor: élőben · visszanézhető (↺): az elejétől · későbbi: leírás |
| ⏪ / ⏩ | Előző / következő nap |
| 0–9 | Ugrás a csatornaszámra |
| Zöld / sárga | Vissza a jelenhez / csak a kedvencek |
| Vissza | Fel a napokhoz, majd kilépés; műsornézésből vissza a műsorújságba |

![Műsorújság](docs/images/guide.png)

A fülek sorának jobb végén:

- a **profil gomb** (az aktív profil képe és neve) a „Ki nézi?” képernyőt nyitja: ◀ / ▶ választ, OK-ra átvált;
  ▼-ra érhető el a **Kijelentkezés**, alatta látszik, melyik fiókkal vagy bejelentkezve; a Vissza visszavisz a listára
- a **fogaskerék** a **Beállításokat** nyitja (nyelv, minőség minden csatornára: Automatikus / Legjobb / Jó / Gyenge,
  feliratméret és -háttér, induláskor teljes képernyő, gyerekprofil PIN-kód)
- a **Kilépés** gomb (kijelölve piros) bezárja az appot

![Ki nézi?](docs/images/profiles.png)

## Gyerekprofil

A profilválasztóban („Ki nézi?”) van egy **Gyerek** profil, amely csak a tévéden létezik, a OneTV-fiókodon
nem változtat. Első megnyitáskor egy 4 jegyű PIN-kódot kell megadni.

- Egyetlen egyszerű lista, csak a OneTV *Gyerekműsorok* kategóriájába tartozó csatornákkal: nincs kategóriaválasztó
  és nincsenek kedvencek. A számgombokkal, a CH+ / CH− gombbal és az oldalsó listával is csak ezekre lehet váltani.
- A 12+ korhatárú műsorok tiltottak: nem indíthatók el és nem nézhetők vissza, és ha ilyen kezdődik, a lejátszás
  leáll, az app visszalép a csatornalistára. A korhatár nélküli műsorok engedélyezettek.
- A profil elhagyásához (profilváltás, kijelentkezés) PIN-kód kell. Ha az appot a gyerekprofilban zárod be,
  legközelebb is abban indul.
- Elfelejtetted a PIN-t? A PIN-képernyőn nyomd meg a ▲ gombot, és add meg a OneTV-jelszavadat. A PIN törlődik,
  és legközelebb újat adhatsz meg. Bármelyik másik profilból a **Beállítások → Gyerekprofil PIN-kód** sorban is
  visszaállíthatod.
- A OneTV-fiókodban gyerekprofilként jelölt profil ugyanígy működik.

![Gyerekprofil](docs/images/kids.png)

## Fordítás forrásból

Kell hozzá: Node.js 18+ és a webOS CLI (`npm install -g @webos-tools/cli`).

    bash scripts/build-tv.sh --package     # dist/AnyoneTV_<verzió>.ipk (megosztható, személyes adat nélkül)
    bash scripts/build-tv.sh <eszköz>      # fordítás, telepítés és indítás az ares-setup-device-szal hozzáadott tévén

A `--my` kapcsoló a `.onetv-session.json`-ban lévő eszköz ID-t is beleteszi a csomagba (`AnyoneTV_<verzió>_my.ipk`),
így a saját tévéd nem foglal új eszközhelyet a OneTV-fiókodban. Ezt a csomagot soha ne add tovább.

A CDN hiányos tanúsítványláncot küld; a hiányzó, nyilvános köztes tanúsítvány a `certs/` mappában van
(szükség esetén frissíthető: `bash scripts/fetch-intermediate.sh <hoszt>`).

A projekt felépítése:

- `webos/app/` – a tévés app (felület; Shaka Player 5.3.8, Apache-2.0, a `lib/` mappában; fordítások: `i18n.js`)
- `webos/service/` – webOS JS service; a tévén a 127.0.0.1:47800 porton futtatja a `core.cjs`-t
  (OneTV API, műsorújság, Widevine licenc, média proxy)
- `webos/brand/anyone/` – logók
- `scripts/` – build scriptek

## Jogi nyilatkozat

Nem hivatalos, nem kereskedelmi hobbiprojekt, a One Magyarország Zrt.-vel, az LG-vel és a műsorszolgáltatókkal
nem áll kapcsolatban. Csak saját, érvényes előfizetéssel működik, nem kerüli meg a DRM-et, műsort nem rögzít és
nem továbbít.
Részletek: [DISCLAIMER.md](DISCLAIMER.md).

## Licenc

[MIT](LICENSE). A Shaka Player (`webos/app/lib`) Apache 2.0 licenc alatt áll.
