# Ämtchenplan – Anleitung (Version 2.0)

Diese Anleitung erklärt, wie der Ämtchenplan aufs iPad an der Wand kommt, wie du von Version 1 auf Version 2 wechselst und wie die Handys eine Nur-Lese-Ansicht bekommen. Programmierkenntnisse brauchst du keine, nur einen Computer (oder das iPad) mit Browser.

## Was ist im Ordner?

| Datei | Wozu |
|---|---|
| `index.html`, `styles.css`, `app.js` | die App selbst |
| `logic.js` | Planungs-Algorithmus, Abhaken, Zusatz-Ämtchen |
| `store.js` | Speichern (dreifach), Prüfen beim Start, Backup |
| `sync.js` | Abgleich mit GitHub für die Handy-Ansicht (neu in Version 2) |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline-Betrieb und Home-Bildschirm-Symbol |
| `test.html`, `tests.js` | Selbsttest |
| `ANLEITUNG.md` | diese Anleitung |

---

## A. Update von Version 1 auf Version 2 (euer Fall)

Eure Daten auf dem iPad bleiben erhalten. Zur Sicherheit trotzdem vorher ein Backup machen.

1. **Backup am iPad:** Verwaltung → Einstellungen → **Backup exportieren** → in Dateien sichern.
2. **Dateien auf GitHub ersetzen:** Am Computer github.com öffnen, euer Repository `aemtchenplan` öffnen → **Add file** → **Upload files** → den **Inhalt** des Ordners `aemtchen` (alle Dateien und den Ordner `icons`) hineinziehen → **Commit changes**. Gleichnamige Dateien werden ersetzt, `sync.js` kommt neu dazu.
3. 1–2 Minuten warten. Dann am iPad die App öffnen und **Verwaltung → Einstellungen → App neu laden** tippen, nötigenfalls zweimal. Unten in den Einstellungen sollte „Version 2.0.0“ stehen.
4. **Selbsttest:** Verwaltung → Einstellungen → **Selbsttest**. Alle Tests sollten grün sein.

Was sich beim Update automatisch umstellt:
- **Alte Wochen** (vor dem Update) haben keine Häkchen und gelten deshalb nie als „offen“.
- **Die laufende Woche** kann man ab sofort abhaken. Für diese eine Woche gilt eine Schonfrist: Was nicht abgehakt wird, erscheint nächste Woche nicht als „nachholen“.
- **Ab der nächsten Woche** gilt alles normal.

---

## B. Neu einrichten (falls ihr einmal ganz von vorne beginnt)

### 1. Dateien online stellen (GitHub Pages, gratis)

1. Auf **github.com** ein Konto erstellen und anmelden.
2. **+** → **New repository**, Name `aemtchenplan`, **Public**, **Create repository**.
3. **uploading an existing file** → den Inhalt des Ordners `aemtchen` hineinziehen → **Commit changes**. Wichtig: `index.html` muss in der obersten Ebene liegen.
4. **Settings** → **Pages** → „Deploy from a branch“, Branch **main**, Ordner **/ (root)** → **Save**.
5. Nach 1–2 Minuten ist die App unter `https://DEIN-NAME.github.io/aemtchenplan/` erreichbar.

### 2. Aufs iPad

1. Die Adresse in **Safari** öffnen → **Teilen** → **Zum Home-Bildschirm** → **Hinzufügen**.
2. Die App immer über das Symbol **„Ämtchen“** öffnen, nicht über Safari.
3. Beim ersten Öffnen **„Wand-iPad“** wählen. Danach entweder **„Von GitHub wiederherstellen“** (wenn es schon Daten gibt), **„Aus Backup-Datei“** oder **„Neu beginnen“**.
4. Verwaltung (Standard-PIN **1234**) → Einstellungen → **PIN ändern**.

### 3. Bildschirm und Geführter Zugriff

- **Bildschirm anlassen:** Einstellungen → **Anzeige & Helligkeit** → **Automatische Sperre** → **Nie**, und das iPad am Ladegerät lassen.
- **Geführter Zugriff einrichten:** Einstellungen → **Bedienungshilfen** → **Geführter Zugriff** → einschalten und unter Code-Einstellungen einen Code festlegen.
- **Geführten Zugriff starten:** App öffnen → **Home-Taste 3× drücken** → **Starten**.
- **Geführten Zugriff beenden:** Home-Taste 3× drücken → Code eingeben → **Beenden**.

---

## C. Abhaken, Erinnerungen, Nachholen

- **Abhaken:** Neben jedem Ämtchen stehen grosse Kästchen, eines pro Durchgang (z.B. 3 beim Geschirrspüler). Antippen hakt ab, nochmals antippen macht es rückgängig. Ist alles abgehakt, wird die Zeile grau mit grünem Häkchen. Jedes Antippen wird sofort gespeichert.
- **Erinnerung (gelb):** Ab Freitag 18 Uhr steht bei allen, die noch nicht fertig sind: „Bitte erledige noch dein Ämtchen für diese Woche.“ Zeitpunkt änderbar unter Verwaltung → Einstellungen → **Erinnerung**.
- **Nachholen (rot):** Was in einer vergangenen Woche nicht abgehakt wurde, erscheint beim Namen als „Ämtchen von letzter Woche noch offen: … Bitte nachholen.“ Dazu gibt es ein Kästchen, mit dem man es nachträglich abhakt. Kurz danach erscheint unten „Rückgängig“, falls man sich vertippt hat. Offene Ämtchen bleiben sichtbar, bis sie abgehakt sind, auch über mehrere Wochen.
- **Erlassen:** Verwaltung → **Offen** zeigt alle offenen Ämtchen. Dort „Erlassen“ tippen, z.B. wenn jemand krank war. Mit „Erlass aufheben“ lässt sich das rückgängig machen.
- **Was sich nicht ändert:** Die Verteilung und die Punkte hängen nur von der Zuteilung ab. Offene Ämtchen verändern den Plan nicht.
- **Statistik:** Zeigt pro Person erledigt, nachgeholt, erlassen und offen.

## D. Zusatz-Ämtchen (z.B. ein eigenes Bad für 3 Personen)

- **Anlegen:** Verwaltung → **Ämtchen** → **+ Ämtchen hinzufügen** → **Zusatz-Ämtchen** wählen, die beteiligten Personen antippen, Intervall eintragen (z.B. alle 2 Wochen) → **Speichern**.
- **Rotation:** Es rotiert nur unter diesen Personen, der Reihe nach. Ist jemand in den Ferien, übernimmt die nächste Person und wird danach einmal übersprungen. So gleicht es sich wieder aus.
- **Unabhängig vom normalen Plan:** Zusatz-Ämtchen belegen keinen Platz, geben keine Punkte und zählen in der Prüfung nicht mit. Man kann also in derselben Woche ein normales Ämtchen und ein Zusatz-Ämtchen haben.
- **Anzeige:** Auf der Hauptseite steht es als kleinere zweite Zeile mit eigenen Kästchen. In der Vorschau steht „+ Name“.

---

## E. Handy-Ansicht über GitHub

So funktioniert es: Das iPad lädt die Daten nach jeder Änderung (gesammelt nach 1 Minute) und einmal täglich als Datei auf GitHub hoch. Die Handys lesen diese Datei, ohne GitHub-Konto. Ändern kann man weiterhin nur am iPad.

> **Gut zu wissen:** Euer Repository ist öffentlich. Wer den genauen Link kennt, kann die Datei lesen: Namen, Ferien-Daten und den Plan. Die PIN und der Token sind **nicht** darin. Den Link also nur in der WG teilen.

### 1. Token auf GitHub erstellen

Am einfachsten machst du das direkt am iPad in Safari. Dann musst du den Token nicht abtippen.

1. Auf **github.com** anmelden.
2. Oben rechts auf dein **Profilbild** → **Settings**.
3. Links ganz unten **Developer settings**.
4. Links **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
5. Die Felder ausfüllen:
   - **Token name:** z.B. `Ämtchenplan iPad`
   - **Expiration:** z.B. 1 Jahr. Trag dir das Ablaufdatum in den Kalender ein. Läuft der Token ab, zeigt das iPad „GitHub-Abgleich klappt nicht: Token ungültig oder abgelaufen“. Dann einfach einen neuen erstellen und eintragen.
   - **Repository access:** **Only select repositories** → `aemtchenplan` auswählen.
   - **Permissions:** Unter **Repository permissions** den Eintrag **Contents** auf **Read and write** stellen. In neueren Ansichten zuerst **Add permissions** → **Contents** wählen. „Metadata: Read-only“ wird automatisch dazugenommen. Sonst nichts anhaken.
6. Unten **Generate token** tippen und den Token (beginnt mit `github_pat_…`) **kopieren**. GitHub zeigt ihn nur dieses eine Mal an.

### 2. Token am iPad eintragen

1. App → Verwaltung → **Einstellungen** → **Handy-Ansicht über GitHub**.
2. **GitHub-Name** und **Repository** sind normalerweise schon ausgefüllt. Sonst eintragen, z.B. `DEIN-NAME` und `aemtchenplan`.
3. Den Token ins Feld **Token** einfügen → **Token speichern und hochladen**.
4. Nach ein paar Sekunden sollte bei „Letzter Abgleich“ **heute … ✓** stehen. Im Repository gibt es danach einen zweiten Branch **daten** mit der Datei `aemtchenplan.json`. Diesen Branch nicht löschen. GitHub Pages bleibt auf **main**.

Der Token wird nur auf dem iPad gespeichert, nie angezeigt und kommt nie ins Backup. Wenn du ihn ersetzen willst: **Entfernen** tippen und neu eintragen.

### 3. Auf den Handys

1. Den Link (steht in den Einstellungen unter „Link für die Handys“, z.B. `https://DEIN-NAME.github.io/aemtchenplan/`) an alle schicken.
2. Auf dem Handy öffnen → **„Nur ansehen“** wählen → einmal die eigene Person antippen. Das Handy merkt sich die Person.
3. Optional: **Teilen** → **Zum Home-Bildschirm**, dann ist es wie eine App.
4. Oben steht, wie aktuell die Daten sind (z.B. „Stand: heute 12:05“). Nach einer Änderung am iPad dauert es ein paar Minuten, bis die Handys sie sehen.

---

## F. Daten absichern

- **Dreifach gespeichert:** Das iPad speichert jede Änderung dreimal: Hauptkopie, Zweitkopie und eine Kopie in einem zweiten Speicher (IndexedDB). Jede Kopie hat eine Prüfsumme.
- **Prüfung beim Start:** Ist die Hauptkopie beschädigt, nimmt die App automatisch die Zweitkopie und zeigt einen roten Hinweis.
- **Wenn alles fehlt:** Findet die App gar keine Daten mehr, fängt sie **nicht** still von vorne an. Sie zeigt eine Warnung mit „Von GitHub wiederherstellen“ und „Aus Backup-Datei“.
- **Dauerhafter Speicher:** Die App bittet Safari darum. Ob Safari das gewährt, steht in den Einstellungen.
- **Überblick:** In den Einstellungen unter **Speicher** stehen „Zuletzt gespeichert“, „Letztes Backup“ und das Ergebnis der Datenprüfung.
- **Backup:** Trotzdem regelmässig eins machen: Einstellungen → **Backup exportieren** → in Dateien sichern. Nach 30 Tagen ohne Backup erinnert die Hauptseite daran. Die Datei auf GitHub ist zusätzlich ein laufendes Backup: Einstellungen → **Von GitHub wiederherstellen**.

## G. Weitere Updates

1. Die geänderten Dateien auf GitHub hochladen (**Add file** → **Upload files**).
2. In `sw.js` die Versionsnummer in der ersten Zeile erhöhen (z.B. `aemtchenplan-v2.0.1`).
3. Am iPad: **Einstellungen** → **App neu laden**.

Das geht von jedem Computer aus, an dem du bei GitHub angemeldet bist.

## Wenn etwas nicht stimmt

- **Rote Warnung „keine Daten gefunden“:** „Von GitHub wiederherstellen“ oder „Aus Backup-Datei“ wählen.
- **Handy zeigt alte Daten:** Ist das iPad online? In den iPad-Einstellungen unter „Letzter Abgleich“ nachsehen.
- **„Token ungültig oder abgelaufen“:** Einen neuen Token erstellen (Abschnitt E.1) und eintragen.
- **Falsche Woche oder Uhrzeit:** Am iPad unter Einstellungen → Allgemein → Datum & Uhrzeit „Automatisch einstellen“ aktivieren.
- **Logik prüfen:** Verwaltung → Einstellungen → **Selbsttest**.
