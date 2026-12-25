# Frontend

React, Vite, TypeScript (strict). Es gelten die Design-Prinzipien aus `.claude/rules/design-principles.md`; die übrigen Regeln betreffen das Backend.

- **API-Typen** kommen als `import type` aus den Zod-Schemas des Backends (`@backend/…`, siehe `src/api/types.ts`). Kein Import von Werten: Das Image wird ohne das Backend gebaut.
- **Zugriff auf die API** nur über `src/api/`: `useApi`-Abfragen mit ETag und Polling, Schreiben über `save()`. Fehler sind `ApiError` (Exception statt `Result`, weil TanStack Query das so erwartet); Texte dazu stehen in `src/lib/messages.ts`.
- **Speichern je Feld:** Eingaben zu bestehenden Daten nutzen die `Saved…`-Felder aus `src/ui/fields.tsx`. Sie schicken `previous` mit und behandeln Konflikte. Einen Speichern-Button gibt es nur beim Anlegen.
- **Keine personenbezogenen Daten im Browserspeicher**, auch nicht in `localStorage`.
- **Farben** nur über die Variablen in `src/styles.css`, immer für Hell und Dunkel.
- Keine Komponenten- oder Diagrammbibliothek; vorhandene Bausteine liegen in `src/ui/`.
- Nach Änderungen `npm run lint`, `npm run typecheck`, `npm test` und `npm run build && npm run test:e2e` ausführen.
