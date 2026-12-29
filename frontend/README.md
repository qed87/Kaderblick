# Kaderblick – Frontend

React, Vite und TypeScript. Fachliche Grundlage ist die [Spezifikation](../docs/Kaderblick.md).

## Ausprobieren ohne KurrentDB

```sh
(cd ../backend && npm ci)
npm ci
npm run demo
```

Startet das echte Backend mit erfundenen Daten im Speicher und das Frontend unter http://localhost:5173. Der Zugangsschlüssel steht danach in der Konsole. Nach dem Beenden ist alles weg.

## Entwickeln mit eigenem Backend

`npm run dev` leitet `/api` an `http://localhost:8080` weiter, mit `KADERBLICK_BACKEND` an eine andere Adresse. Das Session-Cookie ist `Secure`: Chrome und Firefox nehmen es auf `localhost` an, Safari nicht.

## Prüfen

| Befehl | Prüft |
|---|---|
| `npm run lint`, `npm run typecheck` | Stil und Typen, auch gegen die API-Schemas des Backends |
| `npm test` | Rechenregeln, Prüfungen, Speichern je Feld |
| `npm run build && npm run test:e2e` | Abläufe im Browser gegen das echte Backend im Speicher |

Die Browser-Tests brauchen einmalig `npx playwright install chromium` oder einen vorhandenen Chrome über `CHROME_PATH`.
