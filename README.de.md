# Claude Code Studio

[English](README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · **Deutsch**

Eine Desktop-Oberfläche für die lokale [Claude Code](https://claude.com/product/claude-code) CLI,
die das ergänzt, was ein Terminal nicht leisten kann: **LaTeX setzen**.

Die Anwendung ist keine Nachbildung der Oberfläche. Claude Code läuft in einem echten
Pseudo-Terminal, seine Ausgabe wird Byte für Byte an einen eingebetteten Terminal-Emulator
weitergeleitet, und deine Tastendrücke gehen direkt zurück. Banner, Eingabefeld, Spinner und
Statuszeile werden alle von der CLI selbst gezeichnet, sodass du die tatsächliche Claude-Code-TUI
siehst und keine Nachahmung.

Daneben liest ein Panel die neueste Nachricht des Assistenten aus dem Transkript, das Claude Code
schreibt, und rendert deren Formeln mit KaTeX.

---

## Voraussetzungen

- **Claude Code CLI**, installiert und authentifiziert (`claude --version` sollte funktionieren).
- **Node.js 22+** — nur um die Anwendung zu bauen, nicht um einen fertig gepackten Build
  auszuführen.

Die Anwendung greift nie auf deinen API-Schlüssel zu. Die Authentifizierung bleibt vollständig bei
der CLI.

## Erste Schritte

```bash
npm install
npm run dev          # development, with hot reload
npm run build:win    # Windows installer -> release/
```

Vorgefertigte Windows-Installer und portable Builds sind auf der Seite
[Releases](https://github.com/daichengze35-design/latex_for_claude_code/releases) angehängt.

> `npm run build` (und `dev`) aktualisieren nur `out/`. Die Installer in `release/` sind ein
> separater Schritt — Codeänderungen erreichen sie erst, wenn `build:win` erneut ausgeführt wird,
> und ein veralteter Installer sieht genauso aus wie ein nicht wirksamer Fix.

Prüfungen:

```bash
npm run typecheck        # main + preload, and renderer
npm test                 # unit tests (fast, no network)
npm run test:integration # drives the real CLI over a PTY — costs API usage
```

---

## Verwendung

Das Fenster öffnet sich direkt in einer Claude-Code-Sitzung. Alles funktioniert wie in einem
Terminal, weil es *ein* Terminal *ist*: Pfeiltasten, Tab-Vervollständigung, `Ctrl+C`, `Shift+Tab`
zum Durchschalten der Berechtigungsmodi, `/`-Befehle, `↑` für den Verlauf, Auswahl und Scrollen
mit der Maus.

Neben dem Terminal setzt ein **Formel-Panel** die Mathematik aus der letzten Antwort des
Assistenten. Es zeigt *nur* die Formeln — der Fließtext bleibt im Terminal, genau wie geschrieben,
also gibt es nichts umzuschalten und nichts synchron zu halten. Das Panel erscheint von selbst,
wenn eine Antwort Formeln enthält, und belegt überhaupt keinen Platz, wenn das nicht der Fall ist.

Da ein LaTeX-Renderer nur *abgegrenztes* LaTeX setzen kann und Modelle oft schlichtes
Unicode-Mathematik schreiben (`∮_∂V E·dA`), hängt die Anwendung einen kurzen System-Prompt an, der
das Modell bittet, `$…$` / `$$…$$` zu verwenden. Dieser ist standardmäßig aktiv und lässt sich in
den Einstellungen deaktivieren; gibst du im Feld für zusätzliche Argumente ein eigenes
`--append-system-prompt` an, wird er automatisch deaktiviert, da das Flag das vorhandene ersetzt
statt es anzuhängen.

| Tastenkürzel | Aktion |
| --- | --- |
| `Ctrl+N` / `Ctrl+R` | Neue Sitzung / Sitzung neu starten |
| `Ctrl+Shift+O` | Arbeitsverzeichnis wählen |
| `Ctrl+,` | Einstellungen |
| `Ctrl+±`, `Ctrl+0` | Schriftgröße |
| `Ctrl+Shift+C` | Auswahl kopieren |
| `Ctrl+C` | Kopieren, wenn etwas ausgewählt ist, sonst den laufenden Durchlauf unterbrechen |
| `Ctrl+V` / `X` / `A` | Einfügen / Ausschneiden / Alles auswählen |

Die Zwischenablage folgt der Konvention, die Terminal-Emulatoren verwenden, weil dies *ein*
Terminal *ist*: `Ctrl+C` muss für die CLI als Unterbrechung verfügbar bleiben, daher kopiert ein
einfaches `Ctrl+C` nur, wenn es eine Auswahl zu kopieren gibt. Ein Menü-Beschleuniger wird
abgearbeitet, bevor die Seite die Taste überhaupt sieht; würde man Kopieren im Menü auf `Ctrl+C`
legen, entfiele damit stillschweigend die Möglichkeit, einen laufenden Agenten zu unterbrechen.
`Ctrl+Shift+C` kopiert immer.

Die Einstellungen umfassen den CLI-Pfad, das Arbeitsverzeichnis, zusätzliche CLI-Argumente (z. B.
`--model opus`), den Reasoning-Aufwand, das Thema, die Schrift und den Scrollback.

**Arbeitsverzeichnis.** Wenn du keines gewählt hast, starten neue Sitzungen im eigenen Verzeichnis
der Anwendung — beim portablen Build in dem Ordner, in dem die `.exe` liegt; bei einem
installierten Build in seinem Installationsverzeichnis; unter `npm run dev` im Projekt.
`process.cwd()` wird bewusst nicht verwendet: Das portable Ziel entpackt sich bei jedem Start in
ein frisches temporäres Verzeichnis, sodass Sitzungen andernfalls jedes Mal in einem anderen
Wegwerfpfad geöffnet würden und Claude Code seine Transkripte irgendwo ablegte, wo du sie nie
wiederfinden könntest. Wähle ein Verzeichnis in den Einstellungen, und es gilt immer.

**Der Reasoning-Aufwand ist standardmäßig `max`** und wird als `--effort max` an jede neue Sitzung
übergeben; er lässt sich in den Einstellungen anpassen. Er ist bewusst ein Startargument und keine
Umgebungsvariable: Ein geerbtes `CLAUDE_CODE_EFFORT_LEVEL` überschreibt stillschweigend, was immer
die Sitzung oder `/effort` wählt, weshalb die Anwendung diese Variablen gänzlich aus der Umgebung
der CLI entfernt. Höherer Aufwand bedeutet tieferes Reasoning und oft spürbar längere Wartezeiten.

---

## Funktionsweise

```
keystrokes ──IPC──▶ node-pty ──▶ claude CLI
xterm.js   ◀──IPC── raw PTY bytes
maths panel ◀── tail of ~/.claude/projects/<dir>/<uuid>.jsonl
```

**Warum ein Pseudo-Terminal statt der strukturierten Ausgabe der CLI.** Claude Code kann über
`--output-format stream-json` sauberes JSON ausgeben, und das war der erste hier versuchte Ansatz.
In diesem Modus gibt es jedoch *keine* Oberfläche aus — kein Banner, kein Eingabefeld, keine
Statuszeile —, sodass die UI von Hand in React nachgebaut werden müsste. Diese Nachbildung kann
mit dem Original nie Schritt halten. Weil das Terminal der CLI gibt, was sie erwartet, zeichnet
sie ihre eigene UI, und die Originaltreue ergibt sich automatisch. Die strukturierte
Schnittstelle ist weiterhin die richtige Wahl für alles, was ein Gespräch *lesen* und nicht
anzeigen soll.

**Warum das Formel-Panel das Transkript liest.** Ein Terminal-Emulator kann eine Formel nicht
setzen, und das Abgreifen des ANSI-Stroms ist verlustbehaftet, weil die CLI ihn neu zeichnet und
umfließt. Claude Code schreibt bereits ein strukturiertes Transkript jeder Sitzung; liest man es,
erhält man sauberen Assistententext mit unverändertem LaTeX. Es wird nichts hineingeschrieben —
es ist der eigene Speicher der CLI und der einzige Gesprächsspeicher, den die Anwendung nutzt.

### Das Icon

Das App-Icon ist das Clawd-Maskottchen von Claude Code, entnommen aus der `clawd.svg`, die mit der
Claude-Code-Erweiterung für VS Code ausgeliefert wird, und gerendert von
`scripts/make-icon.py`: transparenter Hintergrund, orangefarbener Körper, schwarze Augen.

Dieses Skript parst die Grafik, statt sie zu rastern. Die SVG ist ein einzelner Pfad, dessen `d`
eine Liste achsenparalleler Rechtecke ist — Pixel Art auf einem Raster —, sodass das direkte
Zeichnen dieser Rechtecke sie in jeder Größe exakt wiedergibt und keinen SVG-Renderer benötigt.
Die Augen des Maskottchens sind *Lücken* in diesem Pfad und keine gefüllten Formen, was auf einem
transparenten Hintergrund Löcher hinterließe; das Skript findet sie, indem es das Raster von der
Kante nach innen flutet, und färbt alles Umschlossene schwarz.

Nach Änderungen an der Grafik mit `python scripts/make-icon.py` neu erzeugen. Beachte, dass Clawd
ein Markenzeichen von Anthropic ist: für einen persönlichen Build in Ordnung, aber liefere es
nicht als deine eigene Marke aus.

### Aufbau

```
src/
  shared/     types + IPC channel whitelist, shared by all three processes
  main/
    terminal/ TerminalSession   spawns and owns one PTY
              TerminalManager   registry, lifecycle
              AssistantTextTail reads the CLI's transcript for the maths panel
    cliDetect, settings, menu, ipc, index
  preload/    the contextBridge surface — the only way out of the renderer
  renderer/   React: the terminal view, the maths panel, settings
```

---

## Wissenswerte Stolperfallen

Diese haben echte Debugging-Zeit gekostet und sind aus dem Code nicht offensichtlich.

**Eine verschachtelte CLI stellt das Schreiben ihres Transkripts stillschweigend ein.** Wird die
Anwendung aus einer Shell gestartet, die selbst in einer Claude-Code-Sitzung liegt, erbt das Kind
die Variablen zur Sitzungsidentität (`CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION`,
`CLAUDE_CODE_SESSION_ID`, …), schließt daraus, eine Untersitzung zu sein, und schaltet das
Speichern des Transkripts ab — und gibt in seiner Statuszeile lediglich eine Warnung aus. Das
Terminal sieht weiterhin einwandfrei aus; nur das Formel-Panel bleibt leer.
`TerminalSession.buildEnv()` entfernt diese Marker. Bewusst **behält es `ANTHROPIC_*` bei**, denn
diese sind Zugangsdaten und Provider-Konfiguration und für den Betrieb überhaupt erforderlich.

**Transkript-Verzeichnisse erscheinen mit der ersten Nachricht, nicht beim Start.** Eine CLI zu
spawnen und wieder zu beenden beweist nichts darüber, ob das Speichern funktioniert.

**Der Container des Terminals darf niemals Padding haben.** Zwei separate Bugs stammen davon, und
keiner sieht nach einem Layout-Problem aus. FitAddon misst den Container, sodass Padding die
Spalten und Zeilen zu hoch zählen lässt — die letzte Zeile und die abschließenden Spalten werden
aus dem sichtbaren Bereich geschoben (die Statuszeile wird am unteren Rand abgeschnitten).
Davon unabhängig hält xterm am Cursor eine versteckte Textarea und fokussiert sie beim Klick, und
der Browser scrollt den nächstgelegenen scrollbaren Vorfahren, um sie sichtbar zu machen; ein
gepolsterter Kasten ist genau um sein eigenes Padding scrollbar, sodass das gesamte Terminal um
ein Zeichen zur Seite rutscht, sobald du hineinklickst. Der Innenabstand liegt daher auf
`.terminal-pane`, und `.terminal-host` ist paddingfrei, mit einem Scroll-Reset als Rückfalllösung.

**Blockgrafik zerfällt im Standard-Renderer in Streifen.** Claude Code zeichnet sein Maskottchen
aus Blockelement-Zeichen (`█ ▐ ▛ ▜ ▀ ▝`). xterm kann diese prozedural zeichnen — dafür gibt es
seine Option `customGlyphs` —, doch die Option funktioniert nur mit einem canvas-basierten
Renderer, und standardmäßig ist der DOM-Renderer eingestellt, der über die Schrift geht. Gewöhnliche
Monospace-Schriften lassen bei diesen Glyphen einen schmalen Streifen seitlichen Vorlauf, sodass
die Grafik in vertikale Streifen unterteilt herauskommt. Deshalb wird das WebGL-Addon geladen;
ohne WebGL wirft das Addon einen Fehler, und das Terminal fällt auf den DOM-Renderer zurück,
samt Nahtstellen. Auch die Zeilenhöhe spielt eine Rolle: Jeder Wert über `1.0` erzeugt über
dieselbe Grafik horizontale Lücken, und ein echtes Terminal hat ohnehin keinen zusätzlichen
Durchschuss.

**IME-Komposition muss neu verankert werden.** xterm legt die laufende Komposition — die Pinyin,
die du gerade tippst, bevor du einen Kandidaten wählst — an die Cursorzelle des Terminals. Claude
Code zeichnet seine eigene Schreibmarke und parkt den echten Cursor in der *letzten* Zelle des
Bildschirms, sodass der komponierende Text in der unteren rechten Ecke statt im Eingabefeld
landet. Ein echtes Terminal verhält sich genauso, dies ist also kein Bug der Anwendung, aber es
ist ein schlechtes Erlebnis und deutlich schlechter für alle, die Chinesisch oder Japanisch
tippen. `lib/imeAnchor.ts` verschiebt ihn in die Eingabezeile.

Drei Dinge an dieser Korrektur sind wissenswert, weil jedes eine Debugging-Runde gekostet hat:

- **Verschiebe die Textarea, nicht die Kompositionsansicht.** Was das Betriebssystem zeichnet,
  folgt der *Schreibmarke des fokussierten Elements*, also der versteckten Hilfs-Textarea von
  xterm — und xterm positioniert diese Textarea anhand des Kastens der Kompositionsansicht und
  liest ihn unmittelbar, nachdem er auf den Cursor gesetzt wurde. Allein die Ansicht zu
  verschieben ändert daher nichts Sichtbares: Jede Kompositionsaktualisierung verankert die
  Textarea neu, bevor die Korrektur greift. Beide Elemente müssen verschoben werden.
- **Miss die Zelle am gerenderten Bildschirm, nicht an der Textarea.** `textarea.left / cursorX`
  stimmt genau einmal; nach der ersten Verschiebung liest man den eigenen Wert zurück, sodass die
  Spalte bei jeder Aktualisierung schrumpft und die IME zum linken Rand kriecht. Die Geometrie von
  `.xterm-screen` ist gegen alles immun, was wir mit der Textarea tun.
- **Finde die Eingabezeile anhand ihrer Linien, nicht nur anhand ihrer Glyphe.** Gewöhnliche
  Ausgabe kann mit demselben `>` beginnen — eine zitierte Zeile, ein Diff —, daher gewinnt eine von
  Linien umrahmte Zeile, mit der untersten Glyphenzeile als Rückfalllösung. Der Eingriff wird
  vollständig übersprungen, wenn der Cursor bereits in der Eingabezeile steht, da xterms eigene
  Platzierung dann innerhalb des Eingabefelds liegt. Das deckt alle drei Layouts ab, in denen die
  CLI ein Eingabefeld zeichnet: den Startbildschirm, die Sitzungsliste und die Unterhaltung.

**node-pty muss hier nicht neu gebaut werden.** Es ist ein Node-API-Addon mit Prebuilds pro
Plattform und daher über Node- *und* Electron-Versionen hinweg ABI-stabil. Füge kein
`electron-rebuild` hinzu — es scheitert unter Windows mit einem winpty-gyp-Fehler und ist nicht
erforderlich.

**Native Module können nicht aus einem asar geladen werden.** `electron-builder.yml` entpackt aus
diesem Grund `node_modules/node-pty`; ohne das scheitert die gepackte Anwendung beim ersten Spawn.

---

## Sicherheit

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
- Der Renderer sieht nur eine feste, über `contextBridge` bereitgestellte API; die IPC-Kanäle
  stammen aus einer gemeinsamen Whitelist, sodass er nie einen beliebigen Kanal benennen kann.
- Eine strikte CSP mit **keinem Inline-Skript** — das Anfangsthema kommt über die
  Preload-Brücke und die Hintergrundfarbe des Fensters, was vermeidet, `script-src` aufzuweichen.
- KaTeX läuft mit `trust: false`, sodass eine Formel weder Markup noch URLs einschleusen kann.
- Zusätzliche CLI-Argumente werden als argv-Array übergeben, nie als Shell-String.
- Externe Links öffnen im Systembrowser; das Fenster kann nie wegnavigieren.

---

## Designentscheidungen

Mehrere Ansätze, die auf dem Papier offensichtlich wirken, wurden versucht oder erwogen und
verworfen. Stattdessen tut die Implementierung Folgendes:

| Alternative | Was diese Anwendung stattdessen tut |
| --- | --- |
| node-pty + ANSI-Parsing | node-pty + Weiterleitung, mit ausdrücklich verworfenem `stream-json` — siehe „Funktionsweise“ |
| SQLite-Verlaufsdatenbank | Die eigenen Transkripte von Claude Code, schreibgeschützt |
| Shiki zur Code-Hervorhebung | Keine Hervorhebung — das Terminal wird wortgetreu weitergeleitet |
| Chat-artige UI | Das echte Terminal, unverändert |
| Chinesische UI | Englische UI |

Nicht implementiert: Auto-Update (es benötigt ein echtes Veröffentlichungsziel und Codesignierung,
um überhaupt etwas zu bedeuten). Die Paketierungsziele für macOS und Linux sind konfiguriert, aber
nicht gebaut und nicht verifiziert — sie benötigen einen Rechner auf der jeweiligen Plattform, und
ein signierter macOS-Build benötigt ein Apple-Zertifikat.

---

## Fehlerbehebung

**Die Anwendung beendet sich sofort mit `Cannot read properties of undefined (reading 'isPackaged')`.**
Deine Umgebung setzt `ELECTRON_RUN_AS_NODE=1`, wodurch sich Electron wie schlichtes Node verhält.
Hebe die Variable vor dem Start auf:

```bash
unset ELECTRON_RUN_AS_NODE
npm run dev
```

**`npm install` kann Electron nicht herunterladen.** Es bezieht seine Binärdatei aus den
GitHub-Releases, die in manchen Netzen nicht erreichbar sind. `.npmrc` verweist bereits auf einen
Mirror; ist auch dieser blockiert, setze `ELECTRON_MIRROR` auf einen erreichbaren Mirror.

**„Claude Code CLI not found“.** Installiere sie (`npm i -g @anthropic-ai/claude-code`) oder
verweise die Anwendung in den Einstellungen auf die Binärdatei. Unter Windows löst sie die native
`claude.exe` statt des `claude.cmd`-Shims auf, sodass keine Shell beteiligt ist.

**Das Formel-Panel bleibt leer.** Es hat nichts anzuzeigen, wenn die letzte Antwort keine
Mathematik enthält, und es kann auch nichts lesen, wenn die CLI ihr Transkript nicht schreibt —
prüfe die Statuszeile der CLI auf eine Warnung zum Transkript-Speichern;
siehst du eine, wird die Sitzung als verschachtelt behandelt. Das ist das oben beschriebene
Umgebungsproblem, und es tritt auch auf, wenn deine Shell diese Variablen selbst exportiert.

---

## Lizenz

MIT
