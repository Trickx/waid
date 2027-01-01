# Handbuch

- [Status fürs Handy](#status-fürs-handy)
- [3D-Ansicht](#3d-ansicht)
- [Einstellungen](#einstellungen)
- [Log level von INDIGO](#log-level-von-indigo)
- [Abweichung zwischen Plate Solve und Montierung](#abweichung-zwischen-plate-solve-und-montierung)

Die Bilder stammen aus dem Probelauf mit erfundenen Werten.

## Status fürs Handy

Die Seite `http://<rechner>.local:8095/status` zeigt auf einen Blick, ob alles läuft. Sie zeigt nur an, verstellen lässt sich dort nichts. Im Menü heißt sie **Status fürs Handy**.

<img src="bilder/status.png" alt="Statusseite mit Ampel, Aufnahme, Guiding, Meridian, Montierung, Kamera, letztem Bild und Speicher" width="300">

| Anzeige oben | Bedeutung |
|---|---|
| Grün | Aufnahme läuft ohne gemeldete Störung, oder sie ist fertig |
| Grau | Es läuft nichts, oder du hast selbst angehalten |
| Gelb | Warnung, INDIGO fehlt, oder die Werte sind veraltet |
| Rot | Störung, oder die letzte Aufnahme ist abgebrochen |

Die Ampel richtet sich nach denselben Prüfungen wie die Mitteilungen, auch wenn diese ausgeschaltet sind. Manche Störungen zählen erst nach einer Wartezeit. Antwortet Waid 20 s lang nicht, steht dort „Veraltet“ und die Werte werden blass.

**Fertig frühestens** rechnet nur die Belichtungszeit. Dithern, Autofokus und Meridian-Flip kommen dazu.

Auf dem iPhone in Safari **Teilen** und **Zum Home-Bildschirm** wählen, dann startet die Seite wie eine App. Der Mond oben rechts schaltet die Nachtsicht um. Die Seite zeigt nur etwas an, solange sie offen ist. Zum Wecken sind die Mitteilungen da.

## 3D-Ansicht

Die 3D-Ansicht zeigt den Weg des Ziels durch die Nacht vor dem eigenen Panorama. Sie öffnet sich in der Planung mit dem Knopf **3D** über dem Nachtverlauf.

![3D-Ansicht mit Weg des Ziels, Zeitachse und Bedingungen](bilder/3d-ansicht.png)

### Zeitachse

Der runde Griff verstellt die **Uhrzeit**. Das Fadenkreuz wandert mit, und rechts stehen Höhe, Richtung, Abstand zum Mond und Sicht für diesen Moment. Höhe und Sicht sind farbig, wenn das Ziel unter 30° steht oder verdeckt ist.

Die beiden Marken darüber begrenzen die **Auswahl**. Sie rasten auf 5 Minuten ein und lassen die Uhrzeit stehen. Der gewählte Zeitraum ist auf der Zeitachse und im Bild dick gezeichnet.

| Farbe | Bedeutung |
|---|---|
| Grün | alles passt |
| Blau | dunkel und frei, aber unter 30° |
| Orange | verdeckt oder unter dem Horizont |
| Gelb | nur der Mond ist zu nah |
| Grau | noch nicht oder nicht mehr dunkel |

In der Nachtsicht sind es verschieden helle Rottöne.

### Beste Zeit

Rechts steht für jede Bedingung, wann sie erfüllt ist: Nacht, über 30°, freie Sicht und Mondabstand. **Beste Zeit** ist, was allen gemeinsam ist. „Nie“ heißt, dass sie in dieser Nacht nicht zusammenkommen. Ohne Panorama zählt die freie Sicht nicht mit.

- **Auswahl auf beste Zeit** setzt die Marken auf den längsten dieser Zeiträume, frühestens ab jetzt.
- **In Planung übernehmen** speichert Startzeit und Anzahl der Lights im Plan und stellt sie in INDIGO ein, wie „Speichern und in INDIGO einstellen“. Andere noch nicht gespeicherte Eingaben im Formular gehen mit. Während einer Aufnahme ist der Knopf gesperrt.

### Mondabstand

Ein Klick auf die Zeile **Mondabstand** klappt die Auswahl auf: die Empfehlung, feste Werte von 30° bis 120° oder „Aus“. Im Bild liegt ein Kreis mit diesem Abstand um den Mond. Steht der Mond unter dem Horizont, gilt der Abstand als eingehalten.

Die Empfehlung folgt der Formel „Moon Avoidance“, die auch ACP und N.I.N.A. nutzen. Sie hängt vom Mondlicht und vom Filter im Plan ab:

| Filter | bei Vollmond | die Hälfte davon |
|---|---|---|
| Breitband | 120° | 14 Tage davor oder danach |
| Schmalband | 60° | 7 Tage davor oder danach |

Ist der Mond zu weniger als 5 % beleuchtet, empfiehlt Waid keinen Abstand. Ob ein Filter schmalbandig ist, erkennt Waid am Namen.

### Blick

**Ganze Nacht** wählt die ganze Nacht aus und zeigt den gesamten Weg. **Ziel zentrieren** hält das Ziel in der Bildmitte, auch wenn sich die Uhrzeit ändert. Wer das Bild selbst dreht, löst beides.

### Panorama einrichten

Im Menü unter **Einstellungen → Panorama** oder in der 3D-Ansicht unter **Einstellungen**.

![Fenster „Panorama“ mit Drehung und Hinweisen zu Stellarium](bilder/panorama.png)

**Mit Stellarium:** „Ordner wählen“ antippen und den Ordner der Landschaft wählen, in dem die `landscape.ini` und das Panoramabild liegen. Das geht am einfachsten an dem Rechner, auf dem Stellarium läuft. Enthält der Ordner mehrere Landschaften, fragt Waid nach. Waid legt eine eigene Kopie ab, sie gilt danach für alle Geräte.

**Ohne Stellarium:** „Einzelnes Bild“ nimmt ein 360°-Bild, doppelt so breit wie hoch. Bei Drehung 0 ist der linke Bildrand Osten.

Hindernisse erkennt Waid nur, wenn der Himmel im Bild durchsichtig ist, also in PNG oder WebP. Bei JPEG steht unter „Freie Sicht“ deshalb „unbekannt“.

## Einstellungen

Was dauerhaft gespeichert bleibt, steht im Menü unter **Einstellungen**: Panorama, Speicherziel, Mitteilungen, Ort und Zeit und Passwortschutz.

![Menü „Einstellungen“](bilder/einstellungen.png)

## Log level von INDIGO

INDIGO schreibt alles in ein gemeinsames Protokoll, der Server ebenso wie die Agenten und Treiber. Der Log level legt fest, wie ausführlich es ist. Er gilt immer für alle zusammen.

| Stufe | Startoption | Was im Protokoll steht |
|---|---|---|
| Error | keine | Fehler und die wichtigsten Meldungen |
| **Info** | `-v` | zusätzlich allgemeine Hinweise zum Betrieb, **als Standard empfohlen** |
| Debug | `-vv` | zusätzlich Befehle und Antworten der Geräte, soweit der Treiber sie auf dieser Stufe schreibt |
| Trace bus | `-vvb` | zusätzlich der Verkehr zwischen Treibern, Agenten und Programmen |
| Trace | `-vvv` | alles |

Ohne Startoption gilt „Error“.

### Vorübergehend umstellen

In INDIGO unter **Server → Main → Log level**. Das wirkt sofort, INDIGO speichert es aber nicht: Nach einem Neustart gilt wieder der Standard.

Der **Flip-Test** von Waid stellt selbst um: beim Start auf Debug, damit die Befehle an die Montierung im Protokoll stehen, und am Ende auf Info, auch nach einem Fehler oder „Stopp“. War vorher eine andere Stufe eingestellt, bleibt es trotzdem bei Info.

### Info als Standard einrichten

Der Standard steht in der Startzeile des Dienstes. Zuerst nachsehen, wie INDIGO bei dir startet:

```bash
systemctl cat indigo-server
```

Maßgeblich ist die letzte Zeile mit `ExecStart=`. Alle Optionen, die dort stehen, müssen in die neue Zeile, sonst fallen sie weg. Dazu kommt `-v`.

```bash
sudo systemctl edit --drop-in=zz-loglevel indigo-server
```

Im Editor eintragen und speichern, hier ohne weitere Optionen:

```ini
[Service]
ExecStart=
ExecStart=/usr/bin/indigo_server -v
```

Die leere Zeile `ExecStart=` gehört dazu, sie hebt die bisherige Startzeile auf. Das `zz` im Namen sorgt dafür, dass die Datei nach anderen Zusatzdateien gelesen wird. Ändert sich später eine davon, muss die Änderung auch hier hinein.

Dann INDIGO neu starten. **Nicht während einer Aufnahme und nicht bei gekühlter Kamera**, denn dabei werden alle Geräte getrennt.

```bash
sudo systemctl restart indigo-server
```

Danach steht unter **Server → Main → Log level** „Info“.

### Rückgängig machen

```bash
sudo rm /etc/systemd/system/indigo-server.service.d/zz-loglevel.conf
sudo systemctl daemon-reload
sudo systemctl restart indigo-server
```

## Abweichung zwischen Plate Solve und Montierung

Bei jedem Plate Solve vergleicht Waid die Stelle am Himmel mit der Position, die die Montierung meldet, und zwar bevor INDIGO die Montierung synchronisiert. Das läuft im Dienst, auch ohne offene Seite. Waid zeigt den Wert nur an, an der Montierung ändert es nichts.

Zu sehen ist er in den Schritten „Montierung“ und „Winkel“ sowie im Fenster „Montierung parken“. **Ab 2° warnt Waid**, dann auch im Schritt „Aufnahme“. Im Ereignisbuch steht jeder Plate Solve als `platesolve`.

| Montierung | Was zählt | Warum |
|---|---|---|
| SynScan, zum Beispiel EQ6-R | der Schrittzähler beim letzten Plate Solve | INDIGO meldet ihn unkorrigiert. Ein Sync ändert ihn nicht |
| andere, zum Beispiel iOptron HEM44 | der **erste** Plate Solve seit dem Verbinden | Die Montierung verrechnet den Sync selbst, danach ist die Abweichung nicht mehr zu sehen |

„Der erste“ beginnt neu, wenn die Montierung in INDIGO getrennt wurde, wenn eine neue Nacht anfängt (mittags), mit „Neue Session“ und mit „Neu messen“.

### Was tun bei einer Warnung

1. Uhrzeit und Standort in INDIGO prüfen. Vier Minuten Fehler in der Uhrzeit sind 1° in RA.
2. Nullstellung prüfen. SynScan: „Nullen“ antippen. HEM44: Nullstellung neu suchen lassen, dann in INDIGO trennen und neu verbinden.
3. Polausrichtung messen.
4. Noch einmal ein Ziel anfahren. Der neue erste Wert zeigt, ob es geholfen hat.

### Folgen für den Meridian-Flip

Der SynScan-Treiber wählt die Seite der Säule nach dem unkorrigierten Schrittzähler. Je Grad Fehler in RA wechselt die Seite 4 Minuten früher oder später als am Meridian, Waid nennt die Zeit in der Warnung. Bei der HEM44 entscheidet die Montierung selbst, dazu macht Waid keine Aussage.

### Grenzen

Näher als 5° am Pol misst Waid nicht, dort sagt ein Unterschied in RA nichts aus. Bilder, die von Hand an den Solver gegeben werden, zählen nicht.
