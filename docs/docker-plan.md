# Horizon Tiers als Docker-Container mit Datenbank

## Context

Heute ist die App eine statische Seite auf GitHub Pages. Die Daten liegen als `data.enc` im öffentlichen Repository, und Admins speichern mit einem GitHub-Token direkt nach `main`. Nachteile: Das Admin-Passwort wird nur im Browser geprüft, jeder Besucher kann die gesamten Daten samt Admin-Hash entschlüsseln, es ist nicht erkennbar, wer etwas geändert hat, und Änderungen brauchen Minuten.

Ziel: ein Container mit Node-Server und SQLite, serverseitiger Anmeldung, sofort wirksamen Änderungen und Änderungsprotokoll. Aussehen und Bedienung bleiben gleich.

**Entschieden:** vorhandener zentraler Apache 2 als Reverse Proxy, Pfad `/horizon`, SQLite, gemeinsames Besucherkennwort plus persönliche Admin-Konten, Stats per API vom Plugin.

## Aufbau

```
Browser ──HTTPS──> zentraler Apache 2 ──HTTP intern──> App-Container (Node 24, Fastify) ──> SQLite im Volume /data
HorizonStats-Plugin ──PUT /horizon/api/stats/… mit Token──┘
```

- Backend: Fastify und `better-sqlite3`; kein Frontend-Framework, kein Build-Schritt.
- Dateien: Frontend nach `public/`, Backend nach `server/` (eigene `package.json`), dazu `Dockerfile`, `compose.yaml`, `.env.example`, `.dockerignore`, `.gitignore`.

### Betrieb unter `/horizon`

Die App läuft auf beliebiger Domain unter dem Pfad `/horizon` (`https://<domain>/horizon/`).

- `BASE_PATH=/horizon` in `.env` (Standardwert). Fastify registriert alle Seiten, Dateien und Endpunkte unter diesem Präfix; die API-Pfade unten sind relativ dazu, z. B. `/horizon/api/data`, `/horizon/healthz`.
- Der Proxy leitet `/horizon` **unverändert** weiter, schneidet das Präfix also nicht ab. Keine Domain in der App-Konfiguration.
- `/horizon` leitet auf `/horizon/` um, sonst lösen relative Links falsch auf.
- Das Frontend nutzt nur relative Adressen (`api/data`, `fonts/fonts.css`), nie mit führendem `/`. Die heutigen Verweise sind bereits relativ.
- Sitzungscookie mit `Path=/horizon` und eigenem Namen (`horizon_session`), damit es andere Apps auf derselben Domain nicht stört.

**Zentraler Apache 2** (Ergänzung im vorhandenen HTTPS-VirtualHost, Module `proxy`, `proxy_http`, `headers`):

```apache
# <docker-host> = interne Adresse des Docker-Hosts
ProxyPass        "/horizon" "http://<docker-host>:3000/horizon"
ProxyPassReverse "/horizon" "http://<docker-host>:3000/horizon"
<Location "/horizon">
    RequestHeader set X-Forwarded-Proto "https"
</Location>
```

`X-Forwarded-For` ergänzt Apache selbst. Fastify wertet den Header nur aus, wenn die Anfrage von der Adresse des Proxys kommt (`trustProxy` = `PROXY_IP`), damit die Begrenzung der Anmeldeversuche je Besucher-IP greift und nicht für alle gemeinsam. Die Konfiguration kommt als `deploy/apache-horizon.conf` ins Repository, die Einrichtung (`a2enmod`, `apachectl configtest`, Reload) in die `README.md`.

## Umsetzung

### 1. Datenbank (`server/db.mjs`, `server/migrations/*.sql`)

| Tabelle | Inhalt |
|---|---|
| `players` | Name (eindeutig, Groß-/Kleinschreibung egal), Reihenfolge |
| `ranks` | Spieler, Mode **als Name**, Rang, retired, prime; höchstens ein Champion je Mode per Unique-Index |
| `about`, `about_tags` | Players-Seite mit Tags und Reihenfolge |
| `stats` | Season, Spielername, Blocks, Kills, Deaths |
| `settings` | Serveradresse, Hash des Besucherkennworts, Revision der Daten |
| `users`, `sessions` | Admin-Konten, Sitzungen mit Ablauf und Zeitpunkt der Einwilligung |
| `audit_log` | wer, wann, was (alt → neu) |

Migrationen laufen beim Start. WAL-Modus und Fremdschlüssel sind aktiv.

### 2. API (`server/app.mjs`)

| Endpunkt | Zugriff | Zweck |
|---|---|---|
| `POST /api/login` | offen | Besucherkennwort + Einwilligung |
| `POST /api/admin/login` | Besucher | Benutzername + Passwort |
| `POST /api/logout` | Besucher | Sitzung löschen |
| `GET /api/data` | Besucher | gleiche JSON-Form wie heute, ohne `hash`, mit `revision` |
| `PUT /api/data` | Admin | Gesamtstand in einer Transaktion speichern; bei veralteter `revision` Antwort 409 |
| `PUT /api/visitor-password`, `PUT /api/admin/password` | Admin | Passwörter ändern |
| `GET /api/stats/:season` | Besucher | Stats lesen |
| `PUT /api/stats/:season` | Plugin-Token | Stats ersetzen, Format wie bisher: `{Name: [blocks, kills, deaths]}` |
| `GET /healthz` | offen | Healthcheck |

Die bisherige JSON-Form bleibt bewusst erhalten, damit Darstellung und Admin-Menü fast unverändert weiterlaufen. Der Server übersetzt zwischen Positionen im Array und Mode-Namen und prüft alle Eingaben.

**Sicherheit:** Passwörter mit scrypt gehasht; Cookie `HttpOnly`, `Secure`, `SameSite=Strict`; Begrenzung der Anmeldeversuche; Content-Security-Policy; `app.html` nur mit gültiger Sitzung. Ein geändertes Besucherkennwort beendet alle Besuchersitzungen.

### 3. Frontend

- `index.html`, `app.html`, `datenschutz.html`, `fonts/`, `vendor/` nach `public/` verschieben.
- Die beiden Inline-Skripte aus `app.html` und das aus `index.html` in eigene Dateien auslagern (nötig für eine strenge Content-Security-Policy).
- `modes` und die Rangnamen in eine gemeinsame Datei auslagern, die Browser und Server nutzen.
- Anpassen: `load()`, „Online speichern“ und die Passwort-Buttons in `renderAdmin()`, Admin-Dialog (zusätzlich Benutzername), `statsPage()`, Abmelden.
- Entfernen: `build()` in der heutigen Form, `HASH`/`checkPw`/`makeHash`, GitHub-Token. Der JSON-Export bleibt.
- `datenschutz.html`: Hosting (Betreiber des Servers statt GitHub), Speicherort der Daten, technisch notwendiges Cookie, Admin-Konten und Änderungsprotokoll. Den Text sollte Hendrik als Verantwortlicher prüfen.

### 4. Verwaltung per Kommandozeile (`server/cli.mjs`)

- `import <data.json|data.enc>`: einmaliger Import; nutzt für `data.enc` das vorhandene `HC.open()` aus `crypto.js`. Meldet doppelte Champions, unbekannte Ränge und `retired`/`prime` ohne passenden Spieler, statt sie still zu verwerfen.
- `create-admin <name>`, `reset-password <name>`, `set-visitor-password`
- `backup`: konsistente Kopie im laufenden Betrieb nach `/data/backups`, alte Stände werden gelöscht. Aufruf täglich per Cron auf dem Host.

### 5. Container

- `Dockerfile`: mehrstufig, `node:24-slim`, Benutzer ohne Root-Rechte, Healthcheck.
- `compose.yaml`: Port nur an der internen Adresse des Docker-Hosts (`${BIND_IP:-127.0.0.1}:${HOST_PORT:-3000}:3000`). Die Firewall lässt dort nur den zentralen Proxy zu; die Regel gehört in die Kette `DOCKER-USER`, weil Docker veröffentlichte Ports an `ufw` vorbei öffnet. Volume für `/data`, `restart: unless-stopped`, schreibgeschütztes Dateisystem außer `/data` und `/tmp`.
- `.env`: `BASE_PATH`, `BIND_IP`, `HOST_PORT`, `PROXY_IP`, Plugin-Token.
- GitHub Actions: Tests ausführen und Image nach GHCR veröffentlichen. Das Image enthält keine Daten.
- `CLAUDE.md` auf den neuen Stand bringen, `README.md` mit Installation, Update, Backup und Wiederherstellung.

### 6. Umstellung

1. Container unter einer Testadresse aufsetzen, Daten probeweise importieren und vergleichen.
2. Admins bitten, nicht mehr über die alte Seite zu speichern; aktuelles `data.enc` von `main` endgültig importieren.
3. Neue Adresse bekannt geben, dann GitHub Pages abschalten. **Erst danach** den Branch nach `main` mergen, weil das Verschieben der Dateien die alte Seite sonst sofort unbrauchbar macht.
4. `data.enc` und `tools/encrypt-data.mjs` entfernen. `crypto.js` bleibt nur für den Import und zieht nach `server/`.

## Nicht enthalten

- Anpassung des Plugins HorizonStats: Es liegt nicht in diesem Repository. Bis dahin zeigt die Stats-Seite weiter „Noch keine Stats“.

## Annahme

Der zentrale Apache läuft auf einem anderen Rechner als Docker, beendet HTTPS und erreicht den Docker-Host über ein vertrauenswürdiges internes Netz. Die Strecke dazwischen ist unverschlüsseltes HTTP; führt sie über ein fremdes Netz, kommt ein VPN (z. B. WireGuard) dazu.

Für die Inbetriebnahme nötig: interne Adresse des Docker-Hosts, Adresse des Proxys und jemand, der die Apache-Regel einträgt.

## Verifikation

- `npm test` in `server/` (`node:test`, Datenbank im Speicher): Zugriffsrechte je Endpunkt, Konflikt 409, Champion-Regel, Eingabeprüfung, Anmeldebegrenzung, Stats-Token.
- Import-Rundlauf: importieren, `GET /api/data` abrufen, mit dem Original vergleichen (bis auf `hash`, `revision` und auf volle Länge ergänzte Zeilen).
- `docker compose up --build`, dann im Browser: Anmeldung, alle vier Seiten, Active/Legacy, Profil mit 3D-Skin, Änderung als Admin speichern, zweiter Tab mit altem Stand wird abgewiesen.
- Unterpfad: `/horizon` leitet auf `/horizon/` um, keine Anfrage der Seite geht an einen Pfad außerhalb von `/horizon/`, Anmelden und Abmelden funktionieren hinter einem Apache-Testcontainer (`httpd:2.4`) mit den Regeln aus `deploy/apache-horizon.conf`.
- Ohne Sitzung liefern `/horizon/app.html` und `/horizon/api/data` keine Inhalte; die Startseite lädt nichts von Dritten.
- Container neu erstellen: Daten bleiben erhalten. Backup in ein leeres Volume zurückspielen und prüfen.
