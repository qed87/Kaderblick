# Fehlerbehandlung mit Result-Types (neverthrow)

- Erwartbare Fehler werden über Result-Types kommuniziert, nicht über Exceptions. Dafür wird [neverthrow](https://github.com/supermacro/neverthrow) verwendet.
- Funktionen, die fachlich fehlschlagen können, geben `Result<T, E>` zurück, asynchrone Funktionen `ResultAsync<T, E>` bzw. als `async`-Funktion `Promise<Result<T, E>>`. Kein `throw` für Fälle wie „nicht gefunden“, „ungültiger Zustand“ oder „Zugriff verweigert“.
- Fehler sind getypte, unterscheidbare Objekte (Discriminated Unions mit einem `type`-Feld), keine generischen `Error`-Instanzen oder Strings. Jedes Modul definiert seine eigenen Fehlertypen.
- Code, der Exceptions werfen kann (Bibliotheken, I/O, `JSON.parse`, DB-Clients), wird an der Grenze mit `Result.fromThrowable` bzw. `ResultAsync.fromPromise` eingewickelt und in einen getypten Fehler übersetzt.
- Lesbarkeit geht vor Verkettung. Kurze, geradlinige Abläufe werden über `map`, `mapErr`, `andThen` und `orElse` verkettet.
- Wird eine Kette lang oder verschachtelt, braucht sie Zwischenwerte aus mehreren Schritten oder enthält sie Schleifen bzw. Fallunterscheidungen, wird der Ablauf stattdessen mit `async`/`await` geschrieben: jedes `ResultAsync` awaiten und den Fehler per frühem Return weitergeben (`if (result.isErr()) return err(result.error);`). Der Code bleibt dabei flach, ohne verschachtelte `if`-Blöcke. Die Funktion ist dann `async` und gibt `Promise<Result<T, E>>` zurück. Synchrone Abläufe mit Fallunterscheidungen werden genauso mit frühem Return geschrieben.
- Für mehrere unabhängige Results `Result.combine` verwenden.
- `_unsafeUnwrap()` und `_unsafeUnwrapErr()` sind nur in Tests erlaubt.
- Ein zurückgegebenes `Result` darf nie ignoriert werden. Für `ResultAsync` sichert das `@typescript-eslint/no-floating-promises` ab, für synchrone `Result`s das Review.
- `throw` bleibt Programmierfehlern und nicht behebbaren Zuständen vorbehalten (z. B. ungültige Konfiguration beim Start).
