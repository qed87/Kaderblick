# Commits

- Commit-Nachrichten folgen [Conventional Commits](https://www.conventionalcommits.org/de/v1.0.0/): `typ(scope): beschreibung`, z. B. `feat(matches): Spieltage anlegen, auflisten und lesen` oder `fix: Startfehler beheben`.
- Typen: `feat`, `fix`, `refactor`, `test`, `docs`, `ci`, `chore`, `build`, `perf`, `style`.
- Der Scope ist optional und benennt den Fachbereich oder Teil des Projekts (z. B. `matches`, `trainings`, `csv`, `spec`).
- Beschreibung und Body sind auf Deutsch. Die Beschreibung ist kurz und sagt, was sich ändert, ohne Punkt am Ende.
- Breaking Changes werden mit `!` nach Typ bzw. Scope markiert (`feat(api)!: …`) und im Body erläutert.
- Thematisch getrennte Änderungen kommen in getrennte Commits.
