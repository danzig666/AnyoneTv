/* UI language: Hungarian (default) and English.
 * All UI texts in the sources are Hungarian; T('Hungarian text') returns it in the current language.
 * applyI18n() translates the static HTML texts (it remembers the Hungarian originals, so switching works both ways). */
'use strict';

var LANGS = [{ id: 'hu', n: 'Magyar' }, { id: 'en', n: 'English' }];
var LANG = null; // null = not chosen yet (first start)
try { LANG = localStorage.getItem('lang'); } catch (e) {}
var LANG_CHOSEN = LANG === 'hu' || LANG === 'en';
if (!LANG_CHOSEN) LANG = /^hu/i.test(navigator.language || '') ? 'hu' : 'en';

var EN = {
  // header, tabs, list
  'Profil': 'Profile',
  'Beállítások': 'Settings',
  'Összes csatorna': 'All channels',
  '♥ Kedvencek': '♥ Favourites',
  'Kategóriák': 'Categories',
  'Egyéb': 'Other',
  // TV guide
  'A OneTV most nem indít új csatornát': 'OneTV is not starting new channels right now',
  'A OneTV nem engedi elindítani ezt a csatornát': 'OneTV does not allow this channel to start',
  'Rövid idő alatt túl sok csatornaváltás történt. Ez a szolgáltató korlátja.': 'There were too many channel changes in a short time. This is a limit of the provider.',
  'Próbáld meg később, vagy válassz másik csatornát.': 'Try again later or choose another channel.',
  'Újrapróbálás: ': 'Trying again in ',
  'Hibakód: ': 'Error code: ',
  'Most megy: ': 'Now playing: ',
  'Műsorújság': 'TV guide',
  'Kilépsz az appból?': 'Exit the app?',
  'Kilépés': 'Exit',
  'Maradok': 'Stay',
  'Vissza: maradok': 'Back: stay',
  'Most': 'Now',
  'Ma': 'Today',
  'Tegnap': 'Yesterday',
  'Holnap': 'Tomorrow',
  'VISSZANÉZHETŐ': 'REPLAY AVAILABLE',
  '{0} perc': '{0} min',
  'még {0} perc': '{0} min left',
  'nézés élőben': 'watch live', 'élőben vagy az elejétől': 'live or from the start',
  'visszanézés az elejétől': 'watch from the start',
  'részletek': 'details',
  '◀ ▶ ▲ ▼ mozgás · Vissza: napok': '◀ ▶ ▲ ▼ move · Back: days',
  '◀ ▶ nap · OK / ▼: műsorok · Vissza: kilépés a műsorújságból': '◀ ▶ day · OK / ▼: programmes · Back: close the guide',
  'Nem sikerült betölteni': 'Could not be loaded',
  'Ehhez a műsorhoz nincs leírás.': 'This programme has no description.',
  'OK / Vissza: bezárás': 'OK / Back: close',
  'Csatornák': 'Channels',
  ' (folyt.)': ' (cont.)',
  'MOST': 'NOW',
  'KÖVETKEZŐ': 'NEXT',
  'Előző': 'Previous',
  'Következő': 'Next',
  'ÉLŐ': 'LIVE',
  'VISSZANÉZÉS': 'REPLAY',
  'Nincs műsoradat': 'No programme information',
  'OK: nézés · ◀ balra: kedvenc · ▶ jobbra: részletek': 'OK: watch · ◀ left: favourite · ▶ right: details',
  '▲ ▼ választás · OK: váltás · ◀ ▶ bezárás': '▲ ▼ select · OK: switch · ◀ ▶ close',
  '◀ ▶ tekerés': '◀ ▶ seek',
  'OK: ugrás ide · Vissza: mégse': 'OK: jump here · Back: cancel',
  'Még nincs kedvenc csatornád.': 'You have no favourite channels yet.',
  'Nincs {0}. csatorna': 'There is no channel {0}',
  'Betöltés…': 'Loading…',
  'Csatornák betöltése…': 'Loading channels…',
  // overlay buttons
  'Vissza': 'Back',
  'Vissza az élő adáshoz': 'Back to live',
  'Előző csatorna': 'Previous channel',
  'Következő csatorna': 'Next channel',
  'Szünet / lejátszás': 'Pause / play',
  'Hangsáv': 'Audio track',
  'Felirat': 'Subtitles',
  'Hang': 'Audio',
  'Kikapcsolva': 'Off',
  'Videó': 'Video',
  'Képminőség': 'Video quality',
  'Automatikus': 'Automatic',
  'Legjobb': 'Best',
  'Minőség': 'Quality',
  'A képminőség az internet sebességéhez igazodik.': 'Picture quality adapts to your internet speed.',
  'Mindig a csatorna legnagyobb felbontása.': 'Always the channel\'s highest resolution.',
  'Legfeljebb {0}p, lassú internethez: több tartalék, kb. fél perccel az élő adás mögött.': 'Up to {0}p, for slow internet: bigger safety buffer, about half a minute behind live.',
  // login
  'Jelentkezz be a OneTV fiókoddal': 'Sign in with your OneTV account',
  'Nem hivatalos alkalmazás OneTV-előfizetőknek': 'Unofficial app for OneTV subscribers',
  'Ezen a tévén nincs mentett eszközazonosító: a bejelentkezés új eszközhelyet foglal a OneTV-fiókodban.':
    'No device ID is saved on this TV: signing in takes a new device slot of your OneTV account.',
  'E-mail cím': 'E-mail address',
  'Jelszó': 'Password',
  'Bejelentkezés': 'Sign in',
  'Bejelentkezés…': 'Signing in…',
  'Nyelv': 'Language',
  'Add meg az e-mail címet és a jelszót.': 'Enter your e-mail address and password.',
  'A bejelentkezés lejárt, lépj be újra.': 'Your session has expired, please sign in again.',
  'Kijelentkeztél.': 'You have signed out.',
  'Hibás e-mail cím vagy jelszó.': 'Wrong e-mail address or password.',
  'Elérted az eszközkorlátot. Törölj egy régi eszközt a OneTV fiókodban.': 'Device limit reached. Remove an old device from your OneTV account.',
  'A OneTV fiók megszűnt vagy fel van függesztve.': 'The OneTV account is closed or suspended.',
  'Ez az eszköz le van tiltva a OneTV fiókodban.': 'This device is blocked in your OneTV account.',
  'Bejelentkezés szükséges': 'Sign-in required',
  // profile
  'Bejelentkezve mint': 'Signed in as',
  'Profil: ': 'Profile: ',
  'Profilváltás': 'Switch profile',
  'Kijelentkezés': 'Sign out',
  'Ki nézi?': 'Who’s watching?',
  '◀ ▶ választás · OK kiválasztás': '◀ ▶ select · OK choose',
  'Gyerek': 'Kids',
  'Csak ezen a TV-n': 'Only on this TV',
  'Ez a műsor nem gyerekeknek való.': 'This programme is not for children.',
  'Nincs gyerekcsatorna az előfizetésedben': 'There are no children\'s channels in your subscription',
  'Adj meg egy 4 jegyű PIN-kódot a gyerekprofilhoz': 'Choose a 4-digit PIN for the Kids profile',
  'Add meg újra a PIN-kódot': 'Enter the PIN again',
  'A két PIN-kód nem egyezik': 'The two PINs do not match',
  'PIN-kód a gyerekprofil elhagyásához': 'PIN to leave the Kids profile',
  'Hibás PIN-kód': 'Wrong PIN',
  'Számgombok: PIN · ▲ elfelejtett PIN · Vissza: mégse': 'Number keys: PIN · ▲ forgot PIN · Back: cancel',
  'Számgombok: PIN · Vissza: mégse': 'Number keys: PIN · Back: cancel',
  'Elfelejtett PIN: add meg a OneTV jelszavad': 'Forgot the PIN: enter your One TV password',
  'Ellenőrzés…': 'Checking…',
  'Hibás jelszó': 'Wrong password',
  'Gyerekprofil PIN-kód': 'Kids profile PIN',
  'Nincs beállítva': 'Not set',
  'Visszaállítás': 'Reset',
  'Biztosan? OK: igen': 'Sure? OK: yes',
  'A gyerekprofil PIN-kódja törölve. Következő megnyitáskor újat kell megadni.': 'The Kids profile PIN was cleared. A new one is set the next time it is opened.',
  'PIN védett': 'PIN protected',
  'Profil betöltése…': 'Loading profile…',
  'Nem sikerült a profilváltás: ': 'Could not switch profile: ',
  // settings
  'Felirat mérete': 'Subtitle size',
  'Felirat háttere': 'Subtitle background',
  'Kicsi': 'Small',
  'Közepes': 'Medium',
  'Nagy': 'Large',
  'Nagyon nagy': 'Extra large',
  'Fekete': 'Black',
  'Átlátszó': 'Transparent',
  'Ez egy példa felirat, így fog kinézni': 'This is a sample subtitle, this is how it',
  'a tévén nézés közben.': 'will look while watching TV.',
  '▲ ▼ beállítás · ◀ ▶ választás · OK / Vissza: kész': '▲ ▼ setting · ◀ ▶ choose · OK / Back: done',
  'Nem hivatalos alkalmazás, a OneTV-vel / One Magyarország Zrt.-vel nem áll kapcsolatban. Csak saját, érvényes előfizetéssel használható. A védjegyek és logók a jogtulajdonosaiké.':
    'Unofficial app, not affiliated with OneTV / One Magyarország Zrt. Use only with your own valid subscription. Trademarks and logos belong to their respective owners.',
  'Elejétől': 'From start',
  'A műsor elejétől': 'From the start of the programme',
  'Élőben': 'Live',
  'Az elejétől': 'From the start',
  '◀ ▶ választás · OK · Vissza: mégse': '◀ ▶ choose · OK · Back: cancel',
  // languages (audio tracks)
  'Magyar': 'Hungarian', 'Eredeti nyelv': 'Original language', 'Angol': 'English', 'Német': 'German',
  'Francia': 'French', 'Ukrán': 'Ukrainian', 'Narrált (hangos leírás)': 'Narrated (audio description)',
  'Narrált': 'Narrated', 'Ismeretlen': 'Unknown',
  // playback, errors
  'Visszaállt a kapcsolat': 'Connection restored',
  'Megszakadt az adás': 'The stream was interrupted',
  '{0}. Újracsatlakozás {1} mp múlva…': '{0}. Reconnecting in {1} s…',
  'Nincs internetkapcsolat': 'No internet connection',
  'Elakadt az adás': 'The stream stalled',
  'Megszakadt az internetkapcsolat': 'Internet connection lost',
  'Még nincs kapcsolat': 'Still no connection',
  'Ez a műsor nem nézhető vissza (a szolgáltató nem engedi).': 'This programme cannot be replayed (not allowed by the provider).',
  'Lejátszási hiba ': 'Playback error ',
  '\nA böngészőben nincs Widevine.': '\nWidevine is not available in this browser.',
  'Hiba: ': 'Error: ',
  'A videólejátszó nem válaszol': 'The video player is not responding',
  'A háttérszolgáltatás nem válaszol': 'The background service is not responding',
  'A Shaka Player nem támogatott ezen az eszközön': 'Shaka Player is not supported on this device',
  'Nincs elérhető csatorna az előfizetésedben': 'No channels are available in your subscription'
};
// beginnings of texts with a variable ending (e.g. error message + details)
var EN_PREFIX = [
  ['Nem sikerült kapcsolódni: ', 'Could not connect: '],
  ['Bejelentkezési hiba (', 'Sign-in error ('],
  ['Háttérszolgáltatás hiba: ', 'Background service error: '],
  ['Időtúllépés: ', 'Timeout: '],
  ['Megszakadt a kapcsolat: ', 'Connection lost: ']
];

/** Translate; {0}, {1}… are replaced with the extra arguments. */
function T(s) {
  var out = s;
  if (LANG === 'en' && s != null) {
    if (Object.prototype.hasOwnProperty.call(EN, s)) out = EN[s];
    else for (var i = 0; i < EN_PREFIX.length; i++)
      if (String(s).indexOf(EN_PREFIX[i][0]) === 0) { out = EN_PREFIX[i][1] + String(s).slice(EN_PREFIX[i][0].length); break; }
  }
  for (var j = 1; j < arguments.length; j++) out = String(out).split('{' + (j - 1) + '}').join(arguments[j]);
  return out;
}

// static HTML texts: collect the Hungarian originals once
var _i18nTexts = null, _i18nAttrs = null;
function collectI18n() {
  _i18nTexts = []; _i18nAttrs = [];
  var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false), n;
  while ((n = w.nextNode())) {
    var t = n.nodeValue.trim();
    if (!t || !Object.prototype.hasOwnProperty.call(EN, t)) continue;
    var p = n.parentNode;
    // if the element contains only this text, track the element (JS may replace its text later)
    if (p.childNodes.length === 1 && p.tagName !== 'SCRIPT') _i18nTexts.push({ el: p, hu: t });
    else _i18nTexts.push({ node: n, hu: t, raw: n.nodeValue });
  }
  ['title', 'placeholder', 'alt'].forEach(function (a) {
    var els = document.querySelectorAll('[' + a + ']');
    for (var i = 0; i < els.length; i++) {
      var v = els[i].getAttribute(a);
      if (v && Object.prototype.hasOwnProperty.call(EN, v)) _i18nAttrs.push({ el: els[i], a: a, hu: v });
    }
  });
}
function applyI18n() {
  if (!_i18nTexts) collectI18n();
  document.documentElement.lang = LANG;
  _i18nTexts.forEach(function (x) {
    if (x.el) { if (x.el.textContent === x.hu || x.el.textContent === EN[x.hu]) x.el.textContent = T(x.hu); }
    else x.node.nodeValue = x.raw.replace(x.hu, T(x.hu));
  });
  _i18nAttrs.forEach(function (x) { x.el.setAttribute(x.a, T(x.hu)); });
}
function setLang(id) {
  if (id !== 'hu' && id !== 'en') return;
  LANG = id; LANG_CHOSEN = true;
  try { localStorage.setItem('lang', id); } catch (e) {}
  applyI18n();
  if (typeof onLangChange === 'function') onLangChange();
}
