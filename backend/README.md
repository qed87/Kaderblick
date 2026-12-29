# Kaderblick-Backend

## Lokal starten

### Voraussetzungen

- Node.js 24.x
- Docker (für die lokale KurrentDB)

Alle Befehle werden im Ordner `backend/` ausgeführt.

### 1. KurrentDB starten

```sh
docker compose -f compose.dev.yaml up -d
```

KurrentDB läuft danach ohne TLS auf Port 2113, die Oberfläche unter <http://localhost:2113>. Die Daten bleiben im Docker-Volume erhalten. Mit `docker compose -f compose.dev.yaml down -v` wird die Datenbank samt Daten entfernt.

### 2. Trainer-Datei anlegen

Die Trainer-Datei liegt außerhalb des Repositorys, z. B. unter `C:/kaderblick-dev/trainers.json` (Aufbau siehe Spezifikation, Abschnitt 8.1):

```json
{
  "Trainer": {
    "max.muster@web.de": {
      "AccessKey": "<Zugangsschlüssel, mindestens 32 Zeichen>",
      "Name": "Max Muster"
    }
  }
}
```

Die Trainer-ID muss eine gültige E-Mail-Adresse sein. Mit dem `AccessKey` meldet man sich an.

Zufällige Schlüssel (für `AccessKey` und `KADERBLICK_SESSION_KEY`) erzeugt dieser Befehl:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Umgebungsvariablen in `.env` eintragen

`npm run dev` liest die Datei `backend/.env`, sofern vorhanden. Sie ist per `.gitignore` ausgeschlossen und wird nie eingecheckt.

```ini
KADERBLICK_TRAINERS_FILE=C:/kaderblick-dev/trainers.json
KADERBLICK_SESSION_KEY=<64 Hex-Zeichen>
KADERBLICK_KURRENTDB_URL=kurrentdb://localhost:2113?tls=false
KADERBLICK_KURRENTDB_HTTP_URL=http://localhost:2113
DATA_DIR=C:/kaderblick-dev/data
NODE_ENV=development
```

- `DATA_DIR` nimmt Profile, Fotos, Wappen und Einstellungen auf. Der Standard `/data` passt nur im Container.
- `NODE_ENV=development` schaltet die API-Dokumentation ein (siehe unten).
- Optional: `PORT` (Standard `8080`) und `LOG_LEVEL` (Standard `info`).
- Variablen, die schon in der Shell gesetzt sind, haben Vorrang vor der `.env`.

### 4. Backend starten

```sh
npm install
npm run dev
```

Das Backend startet bei Änderungen am Code automatisch neu. Ist die Konfiguration ungültig, bricht der Start mit einer Meldung ab, welche Variable nicht passt.

### 5. Ausprobieren

Die API ist unter <http://localhost:8080/api/v1> erreichbar:

- `GET /api/v1/version` ist ohne Anmeldung erreichbar.
- Die API-Dokumentation (Swagger UI) liegt unter <http://localhost:8080/api/v1/docs>, nur mit `NODE_ENV=development`.
- Für die Bruno-Collection in `bruno/` passt die Umgebung `local`.

Alle anderen Endpunkte setzen eine Anmeldung voraus. Mit `curl` (unter Windows `curl.exe`, nicht das PowerShell-Alias `curl`) sieht das so aus. Den Zugangsschlüssel legt man dafür in eine Datei `login.json` außerhalb des Repositorys: `{ "accessKey": "<AccessKey>" }`.

```sh
curl.exe -c cookies.txt -H "Content-Type: application/json" --data-binary "@login.json" http://localhost:8080/api/v1/session
curl.exe -b cookies.txt http://localhost:8080/api/v1/me
```

Das Session-Cookie ist als `Secure` markiert. Browser und `curl` senden es an `http://localhost` trotzdem mit, `Invoke-WebRequest` aus PowerShell dagegen nicht. Dort schlägt jede Anfrage nach der Anmeldung mit `401` fehl.

## Daten der bisherigen App importieren

Das Skript übernimmt eine Exportdatei der bisherigen App (Spezifikation, Abschnitt 8.3). Es braucht dieselben Umgebungsvariablen wie das Backend, lokal aus der `.env`:

```sh
npm run import -- C:/kaderblick-dev/Kaderblick_Backup.json
```

Auf dem Server, im Verzeichnis der Kaderblick-Compose:

```sh
docker compose exec -T kaderblick-backend node dist/cli/import.js - < Kaderblick_Backup.json
```

Die Exportdatei enthält personenbezogene Daten: nie einchecken und nach dem Import löschen.

## Tests

```sh
npm run lint
npm run typecheck
npm test                  # Unit-Tests und Gherkin-Features, ohne Datenbank
npm run test:integration  # gegen die lokale KurrentDB aus Schritt 1
```
