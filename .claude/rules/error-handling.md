# Fehlerbehandlung mit Result-Types (neverthrow)

- Erwartbare Fehler werden über Result-Types kommuniziert, nicht über Exceptions. Dafür wird [neverthrow](https://github.com/supermacro/neverthrow) verwendet.
- Funktionen, die fachlich fehlschlagen können, geben `Result<T, E>` zurück, asynchrone Funktionen `ResultAsync<T, E>`. Kein `throw` für Fälle wie „nicht gefunden“, „ungültiger Zustand“ oder „Zugriff verweigert“.
- Fehler sind getypte, unterscheidbare Objekte (Discriminated Unions mit einem `type`-Feld), keine generischen `Error`-Instanzen oder Strings. Jedes Modul definiert seine eigenen Fehlertypen.
- Code, der Exceptions werfen kann (Bibliotheken, I/O, `JSON.parse`, DB-Clients), wird an der Grenze mit `Result.fromThrowable` bzw. `ResultAsync.fromPromise` eingewickelt und in einen getypten Fehler übersetzt.
- Lesbarkeit geht vor Verkettung. Kurze, geradlinige Abläufe werden über `map`, `mapErr`, `andThen` und `orElse` verkettet.
- Wird eine Kette lang oder verschachtelt, braucht sie Zwischenwerte aus mehreren Schritten oder enthält sie Schleifen bzw. Fallunterscheidungen, wird der Ablauf stattdessen mit `async`/`await` geschrieben: jedes `ResultAsync` awaiten, das `Result` in einer Variablen ablegen und mit `match` auswerten. Für einen frühen Return liefert `match` Wert und Fehler als Paar (`const [value, error] = result.match((v) => [v, null] as const, (e) => [null, e] as const)`), danach `if (error !== null) return err(error);`. `isOk()`/`isErr()` erkennt die Lint-Regel `must-use-result` nicht als Behandlung. Der Code bleibt dabei flach, ohne verschachtelte `if`-Blöcke. Nach außen gibt die Funktion weiterhin ein `ResultAsync` zurück.
- Für mehrere unabhängige Results `Result.combine` verwenden.
- `_unsafeUnwrap()` und `_unsafeUnwrapErr()` sind nur in Tests erlaubt.
- Ein zurückgegebenes `Result` darf nie ignoriert werden. Das wird über `eslint-plugin-neverthrow` (Regel `must-use-result`) abgesichert.
- `throw` bleibt Programmierfehlern und nicht behebbaren Zuständen vorbehalten (z. B. ungültige Konfiguration beim Start).
