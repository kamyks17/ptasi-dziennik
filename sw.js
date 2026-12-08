// =========================================================
//  ▼▼▼ NIE USUWAJ – symulacja sieci dla panelu testów ▼▼▼
//  Panel może „wyłączyć sieć” albo ją spowolnić. Działa to na
//  każde wywołanie fetch() w tym pliku, więc testuje TWOJE strategie.
// =========================================================
let symulacja = { offline: false, opoznienieMs: 0 };
const prawdziwyFetch = self.fetch.bind(self);
self.fetch = async (...argumenty) => {
  if (symulacja.offline) throw new TypeError('Symulowany brak sieci (panel testów)');
  if (symulacja.opoznienieMs) await new Promise((r) => setTimeout(r, symulacja.opoznienieMs));
  return prawdziwyFetch(...argumenty);
};
const prawdziweRespondWith = FetchEvent.prototype.respondWith;
FetchEvent.prototype.respondWith = function (odpowiedz) {
  this.__obsluzone = true;
  return prawdziweRespondWith.call(this, odpowiedz);
};
self.addEventListener('message', (event) => {
  if (event.data?.typ === 'symulacja') {
    symulacja = { offline: Boolean(event.data.offline), opoznienieMs: Number(event.data.opoznienieMs) || 0 };
    event.ports[0]?.postMessage('ok');
  }
});
// ▲▲▲ koniec bloku NIE USUWAJ ▲▲▲

// =========================================================
//  sw.js – Ptasi Dziennik – wersja offline-first
// =========================================================

importScripts('./js/db.js');   // BONUS: kolejkaDB w Service Workerze (Background Sync)

// ---------- TODO 1: stałe ----------
const WERSJA = 'v1';
const CACHE_STATYCZNY = `ptasi-statyczny-${WERSJA}`;
const CACHE_DANE = `ptasi-dane-${WERSJA}`;
const CACHE_OBRAZY = `ptasi-obrazy-${WERSJA}`;
const AKTUALNE_CACHE = [CACHE_STATYCZNY, CACHE_DANE, CACHE_OBRAZY];

const MAX_OBRAZOW = 10;
const LIMIT_SIECI_MS = 3000;

const APP_SHELL = [
  './',
  './index.html',
  './offline.html',
  './css/style.css',
  './js/app.js',
  './js/db.js',
  './js/panel-testow.js',
  './data/gatunki.json',
  './img/zastepczy.svg',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// ---------- TODO 2: install – precache app shell ----------
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_STATYCZNY)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// ---------- TODO 3: activate – sprzątanie starych cache ----------
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((nazwy) => Promise.all(
        nazwy.filter((n) => !AKTUALNE_CACHE.includes(n)).map((n) => caches.delete(n))
      ))
      .then(() => self.clients.claim())
  );
});

// ---------- TODO 4: fetch – router ----------
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname.includes('/api/')) {
    event.respondWith(networkFirstZLimitem(request, event));
  } else if (request.destination === 'image') {
    event.respondWith(obrazek(request, event));
  } else if (request.mode === 'navigate') {
    event.respondWith(strona(request));
  } else {
    event.respondWith(cacheFirst(request));
  }
});

// Strony: app shell z cache (bez parametrów ?source=pwa) -> sieć -> offline.html
async function strona(request) {
  const zCache = await caches.match(request, { ignoreSearch: true });
  if (zCache) return zCache;
  try {
    return await fetch(request);
  } catch {
    return caches.match('./offline.html');
  }
}

// Pliki statyczne (CSS, JS, JSON): cache first
async function cacheFirst(request) {
  const zCache = await caches.match(request);
  if (zCache) return zCache;
  const odpowiedz = await fetch(request);
  if (odpowiedz.ok) {
    const cache = await caches.open(CACHE_STATYCZNY);
    await cache.put(request, odpowiedz.clone());
  }
  return odpowiedz;
}

// ---------- TODO 5: obrazki – cache first + limit + obrazek zastępczy ----------
async function obrazek(request, event) {
  const cache = await caches.open(CACHE_OBRAZY);
  const zCache = await cache.match(request);
  if (zCache) return zCache;
  try {
    const odpowiedz = await fetch(request);
    if (odpowiedz.ok) {
      event.waitUntil(
        cache.put(request, odpowiedz.clone()).then(() => przytnijCache(CACHE_OBRAZY, MAX_OBRAZOW))
      );
    }
    return odpowiedz;
  } catch {
    return caches.match('./img/zastepczy.svg');
  }
}

// Usuwa najstarsze wpisy, gdy jest ich więcej niż max
async function przytnijCache(nazwa, max) {
  const cache = await caches.open(nazwa);
  const klucze = await cache.keys();          // w kolejności dodania
  const nadmiar = klucze.length - max;
  for (let i = 0; i < nadmiar; i++) {
    await cache.delete(klucze[i]);
  }
}

// ---------- TODO 6: dane z API – network first z limitem czasu ----------
async function networkFirstZLimitem(request, event) {
  const cache = await caches.open(CACHE_DANE);

  // Sieć: udaną odpowiedź zapisujemy w cache (res.clone()!)
  const zapytanie = fetch(request).then(async (odpowiedz) => {
    if (!odpowiedz.ok) throw new Error(`HTTP ${odpowiedz.status}`);
    await cache.put(request, odpowiedz.clone());
    return odpowiedz;
  });
  zapytanie.catch(() => {});                  // brak "unhandled rejection", gdy wyścig już się skończył
  event.waitUntil(zapytanie.catch(() => {})); // SW nie zasypia, dopóki cache się nie zaktualizuje

  const limit = new Promise((_, odrzuc) =>
    setTimeout(() => odrzuc(new Error('Limit czasu')), LIMIT_SIECI_MS));

  try {
    return await Promise.race([zapytanie, limit]);
  } catch {
    const kopia = await cache.match(request);
    if (kopia) {
      const naglowki = new Headers(kopia.headers);
      naglowki.set('X-Z-Cache', '1');
      return new Response(kopia.body, {
        status: kopia.status, statusText: kopia.statusText, headers: naglowki,
      });
    }
    return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
  }
}

// ---------- BONUS: Background Sync ----------
self.addEventListener('sync', (event) => {
  if (event.tag === 'wyslij-kolejke') {
    event.waitUntil(wyslijKolejkeWTle());
  }
});

async function wyslijKolejkeWTle() {
  const kolejka = await kolejkaDB.wszystkie();
  for (const obserwacja of kolejka) {
    const res = await fetch('api/obserwacje', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obserwacja),
    });
    if (!res.ok) throw new Error(`Serwer odpowiedział ${res.status}`); // odrzucona obietnica = ponowna próba później
    await kolejkaDB.usun(obserwacja.id);
  }
}

// =========================================================
//  ▼▼▼ NIE USUWAJ – musi zostać NA KOŃCU pliku ▼▼▼
//  Żądania, których nie obsłużył Twój kod, w trybie symulacji
//  offline kończą się błędem sieci – tak jak naprawdę bez internetu.
// =========================================================
self.addEventListener('fetch', (event) => {
  if (symulacja.offline && !event.__obsluzone && new URL(event.request.url).origin === self.location.origin) {
    event.respondWith(Response.error());
  }
});
// ▲▲▲ koniec bloku NIE USUWAJ ▲▲▲