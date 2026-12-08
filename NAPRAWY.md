# NAPRAWY – Ptasi Dziennik (offline-first)

Każdy błąd opisany według schematu: **co nie działało → przyczyna → jak naprawiono**.

## Poziom 1 · Powłoka aplikacji

### 1. Aplikacja nie otwierała się bez internetu
- **Co nie działało:** po wyłączeniu sieci strona się nie ładowała, przeglądarka pokazywała błąd.
- **Przyczyna:** Service Worker przekazywał każde żądanie prosto do sieci (`event.respondWith(fetch(request))`), a w `install` nie zapisywał żadnych plików w cache.
- **Jak naprawiono:** dodano listę `APP_SHELL` (strona, `offline.html`, CSS, pliki JS, `gatunki.json`, `zastepczy.svg`, manifest, ikony). W zdarzeniu `install` jest zapisywana w cache przez `cache.addAll()`, a router w `fetch` oddaje te pliki z cache.

### 2. Strona startowa z `?source=pwa` nie działała offline
- **Co nie działało:** otwarcie aplikacji z ikony PWA (`./?source=pwa`) bez sieci kończyło się błędem.
- **Przyczyna:** w cache jest tylko adres `./`, a przeglądarka pytała o adres z parametrem, który nie pasował do zapisanego wpisu.
- **Jak naprawiono:** dla nawigacji (`request.mode === 'navigate'`) szukamy w cache z opcją `{ ignoreSearch: true }`.

### 3. Nieznana strona offline pokazywała błąd przeglądarki
- **Co nie działało:** wejście bez sieci na stronę, której nie ma w cache, pokazywało standardowy błąd przeglądarki.
- **Przyczyna:** brakowało strategii awaryjnej dla nawigacji.
- **Jak naprawiono:** kolejność dla stron to cache, potem sieć, a gdy sieć zawiedzie (`catch`), zwracamy `caches.match('./offline.html')`.

## Poziom 2 · Zarządzanie cache

### 4. Nazwy cache bez wersji
- **Co nie działało:** nie dało się odróżnić starych i nowych cache, a po aktualizacji kodu użytkownik mógł dostawać stare pliki.
- **Przyczyna:** nie było stałej z numerem wersji ani osobnych, nazwanych cache.
- **Jak naprawiono:** dodano `WERSJA = 'v1'` i trzy cache z wersją w nazwie: `ptasi-statyczny-v1`, `ptasi-dane-v1`, `ptasi-obrazy-v1`. Przy zmianie aplikacji wystarczy podnieść `WERSJA`.

### 5. Stare cache nigdy nie były usuwane
- **Co nie działało:** cache `ptasi-statyczny-v0` z poprzedniej wersji zostawał w przeglądarce na zawsze.
- **Przyczyna:** zdarzenie `activate` robiło tylko `clients.claim()` i niczego nie sprzątało.
- **Jak naprawiono:** w `activate` pobieramy `caches.keys()`, usuwamy przez `caches.delete()` wszystkie nazwy spoza aktualnej listy, a dopiero potem wywołujemy `clients.claim()`.

### 6. Obrazki nie były w cache i cache mógł rosnąć bez końca
- **Co nie działało:** obrazki ptaków ładowały się tylko z sieci, a gdyby je zapisywać bez limitu, cache rosłby w nieskończoność.
- **Przyczyna:** brak osobnej strategii dla obrazków i brak przycinania.
- **Jak naprawiono:** obrazki mają strategię cache first w osobnym cache `ptasi-obrazy-v1`. Po każdym zapisie funkcja `przytnijCache(nazwa, 10)` usuwa najstarsze wpisy (`cache.keys()` zwraca je w kolejności dodania), więc zostaje maksymalnie 10.

### 7. Brakujący obrazek offline = puste miejsce
- **Co nie działało:** obrazek, którego nie było w cache, pokazywał się jako „zepsuty”.
- **Przyczyna:** brak obsługi błędu sieci przy pobieraniu obrazka.
- **Jak naprawiono:** w `catch` zwracamy `caches.match('./img/zastepczy.svg')`.

## Poziom 3 · Dane z API

### 8. Lista obserwacji znikała bez sieci
- **Co nie działało:** offline lista obserwacji była pusta, z komunikatem o błędzie.
- **Przyczyna:** odpowiedzi API nie były nigdzie zapisywane, więc nie było kopii do pokazania.
- **Jak naprawiono:** dla `/api/` zastosowano strategię network first. Udana odpowiedź jest zapisywana w `ptasi-dane-v1` (przez `res.clone()`), a przy błędzie sieci oddajemy kopię z cache z nagłówkiem `X-Z-Cache`. Aplikacja pokazuje wtedy komunikat „Brak połączenia – pokazuję ostatnio zapisane dane”. Gdy nie ma ani sieci, ani kopii, zwracamy pustą tablicę `[]`.

### 9. Przy wolnej sieci lista ładowała się bardzo długo
- **Co nie działało:** przy łączu opóźnionym o 6 s użytkownik czekał na listę 6 s i dłużej.
- **Przyczyna:** czekaliśmy na sieć bez żadnego limitu czasu.
- **Jak naprawiono:** żądanie do sieci jest ścigane z limitem 3 s przez `Promise.race()`. Po przekroczeniu limitu oddajemy kopię z cache, a pobieranie z sieci dokańcza się w tle i aktualizuje cache.

## Poziom 4 · Zapis offline

### 10. Obserwacja zapisana przy awarii przepadała
- **Co nie działało:** przy braku połączenia lub awarii serwera pojawiał się komunikat „Obserwacja przepadła”.
- **Przyczyna:** w bloku `catch` obserwacja była porzucana, a `fetch()` nie zgłasza wyjątku przy odpowiedzi 503, więc awaria serwera w ogóle nie była traktowana jako błąd.
- **Jak naprawiono:** w `wyslij()` sprawdzamy `res.ok` i rzucamy wyjątek, gdy odpowiedź nie jest poprawna. W `catch` obserwacja trafia do kolejki w IndexedDB przez `kolejkaDB.dodaj()`, a użytkownik widzi komunikat, że zostanie wysłana później.

### 11. Oczekujące obserwacje nie były widoczne na liście
- **Co nie działało:** obserwacja z kolejki nie pojawiała się w liście obserwacji.
- **Przyczyna:** lista była rysowana tylko z danych serwera (`const oczekujace = []`).
- **Jak naprawiono:** `wczytajObserwacje()` odczytuje kolejkę przez `kolejkaDB.wszystkie()`. Oczekujące elementy dostają `data-status="oczekuje"` i napis „oczekuje na wysłanie”.

### 12. Kolejka nigdy nie była wysyłana po powrocie sieci
- **Co nie działało:** obserwacje po powrocie internetu zostawały w kolejce na stałe.
- **Przyczyna:** brakowało funkcji wysyłającej kolejkę i nasłuchiwania zdarzenia `online`.
- **Jak naprawiono:** dodano `wyslijKolejke()`, wywoływaną przy zdarzeniu `online` i przy starcie aplikacji. Dla każdej obserwacji wywołuje `wyslij()`, a po sukcesie `kolejkaDB.usun(id)`. Przy błędzie przerywa i próbuje później. Flaga `wysylanie` blokuje równoległe wysyłanie, a na końcu lista jest odświeżana.

### 13. Duplikaty obserwacji przy ponownym wysłaniu
- **Co nie działało:** ta sama obserwacja wysłana dwa razy mogła pojawić się na serwerze podwójnie.
- **Przyczyna:** obserwacja nie miała własnego identyfikatora, więc serwer nadawał nowe id przy każdej wysyłce i nie umiał rozpoznać powtórki.
- **Jak naprawiono:** id jest nadawane raz, w momencie zapisu: `id: crypto.randomUUID()`. Wysyłka z kolejki używa tego samego id, a serwer przy powtórce zwraca istniejący wpis zamiast tworzyć nowy (idempotencja).

## Bonusy

### 14. Brak Background Sync
- **Co nie działało:** kolejka była wysyłana tylko wtedy, gdy aplikacja była otwarta.
- **Przyczyna:** brak rejestracji zadania synchronizacji i obsługi zdarzenia `sync`.
- **Jak naprawiono:** po dodaniu do kolejki wywołujemy `reg.sync.register('wyslij-kolejke')`. W `sw.js` jest obsługa zdarzenia `sync`, która importuje `db.js` (`importScripts`), wysyła kolejkę i usuwa wysłane wpisy. Odrzucona obietnica powoduje ponowną próbę przez przeglądarkę.

### 15. Brak licznika oczekujących i zajętości pamięci
- **Co nie działało:** pola `#licznik-kolejki` i `#pamiec` były puste.
- **Przyczyna:** funkcje nie były zaimplementowane.
- **Jak naprawiono:** licznik pokazuje „Oczekuje: N” i jest aktualizowany przy każdym rysowaniu listy. Zajętość pamięci pochodzi z `navigator.storage.estimate()` i jest podawana w MB.

## Problem środowiska

### 16. Testy API nie przechodziły (10 z 14)
- **Co nie działało:** testy „lista offline”, „lista świeża”, „kolejka wysłana” i „brak duplikatów” pokazywały błąd.
- **Przyczyna:** aplikacja była serwowana przez zwykły serwer plików pod adresem `/ptasi-dziennik/` (np. Live Server), który nie ma API `api/obserwacje`. Żądania do API kończyły się błędem 404.
- **Jak naprawiono:** aplikację uruchomiono przez dołączony serwer (`python server.py`) i otwarto pod adresem `http://localhost:8080`. Wynik: 14 z 14.