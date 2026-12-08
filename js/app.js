// =========================================================
//  app.js – Ptasi Dziennik – TWOJE ZADANIE
//
//  Aplikacja działa, ale tylko z siecią: przy awarii obserwacja
//  przepada. Poziom 4 panelu testów wymaga zapisu offline:
//  kolejka w IndexedDB (gotowy moduł kolejkaDB w js/db.js)
//  i wysłanie jej, gdy sieć wróci. TODO 7–10 poniżej.
//
//  kolejkaDB.dodaj(obiekt)  – dodaje obserwację (obiekt musi mieć pole id)
//  kolejkaDB.wszystkie()    – zwraca tablicę obserwacji w kolejce
//  kolejkaDB.usun(id)       – usuwa obserwację z kolejki
// =========================================================

const $ = (sel) => document.querySelector(sel);
let gatunkiPoId = {};

// ---------- 1. Service Worker ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js')
    .catch((err) => console.error('[app] Błąd rejestracji SW:', err));
}

// ---------- 2. Status sieci ----------
function pokazStatus() {
  const el = $('#status-sieci');
  el.textContent = navigator.onLine ? 'online' : 'offline';
  el.className = `znaczek ${navigator.onLine ? 'online' : 'offline'}`;
}
window.addEventListener('online', pokazStatus);
window.addEventListener('offline', pokazStatus);
pokazStatus();

// TODO 9: gdy sieć wróci, wysyłamy kolejkę
window.addEventListener('online', wyslijKolejke);

function komunikat(tekst, typ = '') {
  const el = $('#komunikat');
  el.textContent = tekst;
  el.className = `komunikat ${typ}`;
}

// ---------- 3. Gatunki (atlas + lista wyboru) ----------
async function wczytajGatunki() {
  const res = await fetch('data/gatunki.json');
  const gatunki = await res.json();
  gatunkiPoId = Object.fromEntries(gatunki.map((g) => [g.id, g]));

  $('#gatunek').innerHTML = gatunki
    .map((g) => `<option value="${g.id}">${g.nazwa}</option>`).join('');

  const atlas = $('#gatunki');
  atlas.innerHTML = '';
  for (const g of gatunki) {
    const fig = document.createElement('figure');
    fig.innerHTML = `<img src="${g.obrazek}" alt="" loading="lazy"><figcaption></figcaption>`;
    fig.querySelector('figcaption').innerHTML = `${g.nazwa}<i>${g.lacina}</i>`;
    atlas.append(fig);
  }
}

// ---------- 4. Obserwacje ----------
async function wczytajObserwacje() {
  let zSerwera = [];
  try {
    const res = await fetch('api/obserwacje');
    zSerwera = await res.json();
    $('#ostatnia-aktualizacja').textContent = res.headers.get('X-Z-Cache')
      ? 'Brak połączenia – pokazuję ostatnio zapisane dane.'
      : `Zaktualizowano: ${new Date().toLocaleTimeString('pl-PL')}`;
  } catch {
    $('#ostatnia-aktualizacja').textContent = 'Nie udało się pobrać obserwacji.';
  }

  // TODO 8: obserwacje oczekujące z kolejki (IndexedDB)
  let oczekujace = [];
  try {
    oczekujace = await kolejkaDB.wszystkie();
  } catch (err) {
    console.error('[app] Nie udało się odczytać kolejki:', err);
  }

  rysujObserwacje(zSerwera, oczekujace);
}

// Rysuje listę: najpierw oczekujące (data-status="oczekuje"), potem te z serwera
function rysujObserwacje(zSerwera, oczekujace) {
  const lista = $('#lista-obserwacji');
  lista.innerHTML = '';
  const idSerwera = new Set(zSerwera.map((o) => o.id));
  const wszystkie = [
    ...oczekujace.filter((o) => !idSerwera.has(o.id)).map((o) => ({ ...o, oczekuje: true })),
    ...zSerwera,
  ];
  for (const o of wszystkie) {
    const g = gatunkiPoId[o.gatunek];
    const li = document.createElement('li');
    li.dataset.status = o.oczekuje ? 'oczekuje' : 'wyslana';
    li.innerHTML = `<img src="${g ? g.obrazek : 'img/zastepczy.svg'}" alt="">
      <div><strong></strong><div class="szczegoly"></div></div>
      ${o.oczekuje ? '<span class="stan">oczekuje na wysłanie</span>' : ''}`;
    li.querySelector('strong').textContent = `${g ? g.nazwa : o.gatunek} × ${o.liczba}`;
    li.querySelector('.szczegoly').textContent =
      `${o.miejsce} · ${new Date(o.data).toLocaleString('pl-PL')}`;
    lista.append(li);
  }
  // BONUS: licznik oczekujących
  $('#licznik-kolejki').textContent = oczekujace.length ? `Oczekuje: ${oczekujace.length}` : '';
  pokazPamiec();
}

// ---------- 5. Zapis obserwacji ----------
$('#formularz').addEventListener('submit', async (e) => {
  e.preventDefault();
  const obserwacja = {
    // TODO 10: stałe id nadane przy zapisie – ponowne wysłanie nie zrobi duplikatu
    id: noweId(),
    gatunek: $('#gatunek').value,
    liczba: Number($('#liczba').value),
    miejsce: $('#miejsce').value.trim(),
    data: new Date().toISOString(),
  };
  const przycisk = e.submitter || $('#formularz button');
  przycisk.disabled = true;
  try {
    await wyslij(obserwacja);
    komunikat('Zapisano obserwację.', 'ok');
  } catch {
    // TODO 7: zamiast porzucać obserwację – do kolejki
    try {
      await kolejkaDB.dodaj(obserwacja);
      komunikat('Brak połączenia – obserwacja czeka w kolejce i zostanie wysłana później.', 'ok');
      zaplanujSync();
    } catch {
      komunikat('Nie udało się zapisać obserwacji (nawet lokalnie).', 'blad');
    }
  } finally {
    przycisk.disabled = false;
  }
  $('#miejsce').value = '';
  await wczytajObserwacje();
});

async function wyslij(obserwacja) {
  const res = await fetch('api/obserwacje', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(obserwacja),
  });
  // TODO 7: fetch() nie zgłasza błędu przy 503 – sprawdzamy res.ok sami
  if (!res.ok) throw new Error(`Serwer odpowiedział ${res.status}`);
  return res.json();
}

// Stałe id (randomUUID działa tylko w bezpiecznym kontekście: https lub localhost)
function noweId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `obs-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// TODO 9: wysyłanie kolejki
let wysylanie = false;   // blokada: nie wysyłamy dwa razy jednocześnie
async function wyslijKolejke() {
  if (wysylanie) return;
  wysylanie = true;
  try {
    const kolejka = await kolejkaDB.wszystkie();
    for (const obserwacja of kolejka) {
      await wyslij(obserwacja);              // błąd → przerywamy, reszta poczeka
      await kolejkaDB.usun(obserwacja.id);
    }
    if (kolejka.length) komunikat('Wysłano obserwacje z kolejki.', 'ok');
  } catch (err) {
    console.warn('[app] Kolejka nie została wysłana, spróbuję później:', err.message);
  } finally {
    wysylanie = false;
  }
  await wczytajObserwacje();
}

// BONUS: Background Sync – przeglądarka sama wyśle kolejkę, gdy wróci sieć (Chrome, Edge)
async function zaplanujSync() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if ('sync' in reg) await reg.sync.register('wyslij-kolejke');
  } catch (err) {
    console.warn('[app] Background Sync niedostępny:', err.message);
  }
}

// BONUS: zajętość pamięci
async function pokazPamiec() {
  if (!navigator.storage?.estimate) return;
  const { usage = 0 } = await navigator.storage.estimate();
  $('#pamiec').textContent = `Zajętość pamięci: ${(usage / 1024 / 1024).toFixed(2)} MB`;
}

// ---------- Start ----------
(async () => {
  try {
    await wczytajGatunki();
  } catch {
    komunikat('Nie udało się wczytać listy gatunków.', 'blad');
  }
  await wczytajObserwacje();
  if (navigator.onLine) wyslijKolejke();   // zaległości z poprzedniej sesji
})();