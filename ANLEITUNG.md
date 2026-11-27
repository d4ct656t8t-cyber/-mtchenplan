# Ämtchenplan – Anleitung

So kommt der Ämtchenplan aufs iPad an der Wand. Du brauchst dafür keine Programmierkenntnisse, nur einen Computer mit Browser und das iPad.

## Was ist im Ordner?

| Datei | Wozu |
|---|---|
| `index.html`, `styles.css`, `app.js` | die App selbst |
| `logic.js` | der Planungs-Algorithmus |
| `store.js` | Speichern und Backup |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline-Betrieb und Home-Bildschirm-Symbol |
| `test.html`, `tests.js` | Selbsttest der Logik |
| `ANLEITUNG.md` | diese Anleitung |

Deine Daten (Namen, Plan, Historie) stecken **nicht** in diesen Dateien. Sie entstehen erst auf dem iPad und bleiben dort.

---

## 1. Dateien online stellen (GitHub Pages, gratis)

Die Dateien müssen einmal unter einer https-Adresse erreichbar sein, damit das iPad sie laden und offline speichern kann.

1. Auf **github.com** ein Konto erstellen (gratis) und anmelden.
2. Oben rechts auf **+** → **New repository** klicken.
   - Name: `aemtchenplan`
   - **Public** auswählen (für GitHub Pages im Gratis-Konto nötig; es stehen keine persönlichen Daten drin).
   - **Create repository** klicken.
3. Auf der neuen Seite den Link **uploading an existing file** anklicken.
4. Den **Inhalt** des Ordners `aemtchen` (alle Dateien *und* den Ordner `icons`) ins Browserfenster ziehen. Wichtig: `index.html` muss danach direkt in der obersten Ebene liegen, nicht in einem Unterordner.
5. Unten auf **Commit changes** klicken.
6. Oben auf **Settings** → links **Pages**.
   - Bei „Source“: **Deploy from a branch**
   - Bei „Branch“: **main** und **/ (root)** wählen → **Save**.
7. 1–2 Minuten warten und die Seite neu laden. Oben erscheint die Adresse, z.B.
   `https://DEIN-NAME.github.io/aemtchenplan/`
8. Die Adresse auf dem Computer öffnen: Der Ämtchenplan sollte erscheinen. Zur Kontrolle `…/aemtchenplan/test.html` öffnen: Alle Tests sollten grün sein.

> Alternative ohne Git-Konto: **Netlify Drop** (app.netlify.com/drop). Dort den Ordner hineinziehen. Damit die Seite dauerhaft bleibt, braucht es aber auch dort ein Gratis-Konto.

---

## 2. Auf dem iPad zum Home-Bildschirm hinzufügen

1. Auf dem iPad **Safari** öffnen und die Adresse von oben eingeben.
2. Oben auf das **Teilen-Symbol** (Quadrat mit Pfeil nach oben) tippen → **Zum Home-Bildschirm** → **Hinzufügen**.
3. Safari schliessen und die App **über das neue Symbol „Ämtchen“** auf dem Home-Bildschirm öffnen.
   Wichtig: Die App vom Home-Bildschirm hat einen eigenen Datenspeicher. Immer dieses Symbol benutzen, nicht den Safari-Tab.
4. Die App einmal mit Internet öffnen und ein paar Sekunden warten. Danach läuft sie auch offline (zum Testen: Flugmodus an, App neu öffnen).

---

## 3. Einrichten

1. Unten rechts auf **Plan & Verwaltung** tippen, dann oben rechts auf **Verwaltung**.
2. PIN eingeben: Am Anfang ist sie **1234**.
3. **Einstellungen** → **PIN ändern** → eigene 4-stellige PIN wählen.
4. **Personen**: Namen eintragen („Bearbeiten“) und Farben wählen. Mit ▲▼ die Reihenfolge auf der Hauptseite festlegen.
5. **Ämtchen**: Die Beispiel-Ämtchen anpassen, löschen oder neue hinzufügen.
6. **Prüfung**: Die Beispieldaten sind absichtlich zu voll, darum steht dort Rot. Einen Vorschlag mit **Übernehmen** annehmen oder die Ämtchen von Hand anpassen, bis die Ampel grün oder gelb ist.

Gut zu wissen:
- Die **laufende Woche bleibt fix**. Änderungen an Personen und Ämtchen wirken ab nächster Woche. Wer diese Woche nicht kann, tauscht in der **Vorschau** (Knopf „⇄ Tauschen“ in der Wochenzeile).
- **Abwesenheiten** werden mit Datum eingetragen. Eine Woche zählt als Ferienwoche, wenn mindestens 4 ihrer 7 Tage abgedeckt sind. Ferien erzeugen keine „Schulden“.
- Nach 3 Minuten ohne Berührung springt die App von selbst zur Hauptseite zurück und sperrt die Verwaltung wieder.

---

## 4. Bildschirm immer an lassen

Safari 15 kann den Bildschirm nicht selbst wach halten, deshalb:

1. iPad-**Einstellungen** → **Anzeige & Helligkeit** → **Automatische Sperre** → **Nie**.
2. Das iPad dauerhaft am Ladegerät lassen.
3. Der **Nachtmodus** der App (Standard 23–6 Uhr) macht den Bildschirm fast schwarz. Antippen zeigt den Plan für 1 Minute. Die Hintergrundbeleuchtung bleibt dabei aber an. Wer es nachts ganz dunkel möchte, stellt die Helligkeit tief ein.

---

## 5. Geführter Zugriff einrichten

Damit an der Wand niemand versehentlich aus der App fällt:

1. **Einstellungen** → **Bedienungshilfen** → **Geführter Zugriff** → einschalten.
2. Dort **Code-Einstellungen** → **Code für den geführten Zugriff festlegen** (merken!).
3. Ebenfalls dort **Automatische Sperre** → **Nie** wählen, falls die Option angezeigt wird.
4. Die App **Ämtchen** über den Home-Bildschirm öffnen.
5. Die **Home-Taste dreimal schnell drücken** → **Geführter Zugriff**. Unten links unter **Optionen** z.B. die Standby-Taste und die Lautstärketasten ausschalten, dann oben rechts auf **Starten**.
6. **Beenden:** Home-Taste dreimal drücken, Code eingeben, **Beenden**.

Hinweis: Je nach Einstellung blockiert iOS im geführten Zugriff das Teilen-Menü oder die Dateiauswahl. Klappt das Backup dort nicht, kurz den geführten Zugriff beenden (Schritt 6), das Backup machen und ihn wieder starten.

---

## 6. Das erste Backup

Safari kann die Daten einer Web-App in seltenen Fällen löschen, z.B. bei sehr wenig Speicherplatz oder wenn man „Verlauf und Websitedaten löschen“ wählt. Darum regelmässig sichern:

1. **Verwaltung** → **Einstellungen** → **Backup exportieren**.
2. **Teilen / In Dateien sichern** → **In Dateien sichern** → z.B. **iCloud Drive** → **Sichern**.
   (Alternativ: „Als Text kopieren“ und in eine Notiz oder eine Mail an dich selbst einfügen.)
3. Ist das letzte Backup älter als 30 Tage, erscheint unten auf der Hauptseite ein dezenter Hinweis.

**Wiederherstellen:** **Verwaltung** → **Einstellungen** → **Backup importieren** → Datei wählen (oder Text einfügen) → **Importieren**. Achtung: Das ersetzt alle aktuellen Daten auf dem iPad.

---

## 7. Updates einspielen (falls du später etwas änderst)

1. Die geänderten Dateien wieder auf GitHub hochladen („Add file“ → „Upload files“).
2. In `sw.js` die Versionsnummer in der ersten Zeile erhöhen, z.B. `aemtchenplan-v1.0.1`. Ohne diesen Schritt behält das iPad die alte Version.
3. Das iPad holt das Update beim nächsten Start oder spätestens nach ein paar Stunden. Sofort geht es mit **Verwaltung** → **Einstellungen** → **App neu laden**, eventuell zweimal.

Die Daten auf dem iPad bleiben bei einem Update erhalten.

---

## So entsteht der Plan (kurz)

- Jede Person hat pro Kalenderwoche (Mo–So) genau ein Ämtchen oder „frei“.
- **Fällig** ist ein Ämtchen, wenn seit dem letzten Mal so viele Wochen vergangen sind wie sein Intervall. Gibt es mehr fällige Ämtchen als anwesende Personen, gewinnt das dringendste. Der Rest rutscht eine Woche nach hinten, aber nie zweimal hintereinander, solange es aufgeht.
- **Vorziehen** (abschaltbar): Ein Ämtchen, das schon einmal verspätet war, darf 1 Woche früher drankommen, wenn es sonst wieder nicht passen würde. So bleibt der Rhythmus im Mittel genau erhalten.
- **Wer macht was:** Die App wählt jede Woche die Verteilung mit den tiefsten „Kosten“ (Ungarische Methode). Teuer ist, wenn jemand bei den Punkten vorne liegt und trotzdem etwas Aufwändiges bekommt, wenn jemand dasselbe Ämtchen (oder „frei“) kürzlich hatte, besonders letzte Woche, und wenn jemand ein bestimmtes Ämtchen öfter gemacht hat als die anderen.
- **Punkte** = Aufwand (1–3) des zugeteilten Ämtchens. Was zugeteilt ist, gilt als gemacht. Bei einem Tausch zählen die Punkte für die Person, die tatsächlich dran war.
- **Machbarkeitsprüfung:** Nach jeder Änderung rechnet die App 104 Wochen im Voraus durch und zeigt eine Ampel mit Lösungsvorschlägen. Jeder Vorschlag ist selbst durchgerechnet.

## Wenn etwas nicht stimmt

- **Alle Daten weg:** Backup importieren (Abschnitt 6).
- **Falsche Woche oder Uhrzeit:** Datum, Uhrzeit und Zeitzone des iPads prüfen (Einstellungen → Allgemein → Datum & Uhrzeit → „Automatisch einstellen“).
- **Alte Version wird angezeigt:** Abschnitt 7, Schritt 3.
- **Logik prüfen:** **Verwaltung** → **Einstellungen** → **Selbsttest**. Alle Tests sollten grün sein.
