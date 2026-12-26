# Waid

Waid ergänzt einen INDIGO-Server um einfache Webseiten für die Nacht am Teleskop.
Es läuft direkt auf dem Astro-Rechner und braucht auf iPad, Mac oder Handy nur einen Browser.

- **Session:** führt als Checkliste durch die Nacht, von der Planung bis zur Überwachung, und zeigt vergessene Einstellungen
- **Polar Alignment:** zeigt nach jedem Bild den Fehler beider Achsen und welche Schraube wohin zu drehen ist
- **Telescopius:** übernimmt Koordinaten und Rotationswinkel eines Ziels, ohne das Teleskop zu bewegen
- **Kalibrierbilder:** misst die Belichtung für Flats und nimmt Flats, Flatdarks, Darks und Biases auf

![Aufnahme mit letztem Bild, Guiding, Montierung, Anlage und Histogramm](docs/bilder/aufnahme.png)

| | |
|---|---|
| **Planung** mit Nachtverlauf, Höhe des Ziels und Mond<br>![Planung](docs/bilder/planung.png) | **Autofokus** mit Stern, Fokuskurve und Bild je Position<br>![Autofokus](docs/bilder/autofokus.png) |
| **Kamerawinkel** mit geplantem Ausschnitt über dem Bild<br>![Ziel und Kamerawinkel](docs/bilder/winkel.png) | **Polar Alignment** mit Fehler und Drehrichtung je Schraube<br>![Polar Alignment](docs/bilder/polar-alignment.png) |
| **Nachtsicht** auf allen Seiten, ganz in Rot<br>![Nachtsicht](docs/bilder/nachtsicht.png) | |

Die Bilder stammen aus dem Probelauf mit erfundenen Werten.

Der Name kommt vom Färberwaid, der Pflanze, aus der in Europa Indigo gewonnen wurde.

Waid ist ein unabhängiges Projekt und gehört nicht zur INDIGO Initiative.

## Stand

Die Seiten sind mit nachgestellten INDIGO-Servern getestet, aber noch nicht am Himmel erprobt.
Die Schraubenrichtungen beim Polar Alignment gelten für die Skywatcher EQ6-R Pro auf der Nordhalbkugel. Sie sind aus den Zeichnungen im Handbuch abgeleitet und lassen sich in den Einstellungen je Achse umkehren.

## Installation

Voraussetzung sind Linux mit systemd, Python 3 und ein laufender INDIGO-Server auf demselben Rechner. Weitere Pakete sind nicht nötig.

```bash
git clone https://github.com/Trickx/waid.git
cd waid
sudo sh install.sh
```

Danach ist Waid unter `http://<rechner>.local:8095` erreichbar. `sudo sh install.sh --remove` entfernt es wieder.

Im Menü oben links lassen sich Waid und der ganze Rechner neu starten und der Rechner herunterfahren. Vorher zeigt Waid, was dagegen spricht, zum Beispiel eine laufende Aufnahme oder eine gekühlte Kamera. Das Recht dazu gibt die polkit-Regel `/etc/polkit-1/rules.d/40-waid.rules`. Sie erlaubt dem Dienst nur Neustart und Herunterfahren.

Waid hat keine Anmeldung und gehört nur ins eigene Heimnetz. Jeder dort kann die Montierung bewegen und den Rechner ausschalten. Der Browser braucht beim Polar Alignment auch Zugriff auf den INDIGO-Port 7624.

## Aufbau

![Deployment diagram: browser, Waid, INDIGO server, system services and devices](docs/deployment.en.png)

Waid liefert die Seiten und den Stand der Session über Port 8095. Live-Werte holt sich der Browser direkt vom INDIGO-Server über Port 7624. Was auch ohne offene Seite weiterlaufen muss, etwa die Kühlrampe, erledigt der Dienst selbst. Das Diagramm lässt sich mit draw.io bearbeiten: [englisch](docs/deployment.en.drawio), [deutsch](docs/deployment.drawio).

## Seiten

| Adresse | Aufgabe |
|---|---|
| `/` | Startseite |
| `/session` | geführte Checkliste, mit `/session?probe` als Probelauf ohne Teleskop |
| `/session?schritt=polar` | dieselbe Seite, gleich beim Schritt Polar Alignment. Die alte Adresse `/pa` führt auch dorthin |
| `/kalibrierung` | Flats, Flatdarks, Darks und Biases, mit `/kalibrierung?probe` als Probelauf ohne Kamera |
| `/telescopius` | zeigt die Adresse für die Custom URL in Telescopius |

Die Checkliste hat sieben Schritte: Planung, Geräte, Autofokus, Polar Alignment, Ziel und Kamerawinkel, Guiding, Aufnahme. Sie liest die Werte laufend aus INDIGO. Beim Neuladen bleibt die Seite beim selben Schritt, ein neuer Tab beginnt mit der Planung. In der Planung zeigt der Nachtverlauf die Nacht als Zeitleiste: Rüstzeit, Lights und was danach frei bleibt. Darüber liegt die Höhe des Ziels mit einer Linie bei 30°, unter dem Zeiger oder Finger steht der genaue Wert. Die graue Fläche ist die Höhe des Mondes, je voller er ist, desto heller. Orange ist der Teil der Lights, in dem das Ziel unter 30° steht oder es nicht dunkel ist, gelb heißt, dass sie knapp vor dem Ende dieser Zeit aufhören. Die Prüfung warnt, wenn der Mond während der Lights zu nah steht: bei Vollmond unter 90°, mit Schmalbandfilter unter 45°, bei schmalerem Mond entsprechend weniger. Ohne Startzeit bleibt die Planung offen. Die Prüfung schlägt eine vor, „Übernehmen“ trägt sie ein. Gesucht wird die früheste Zeit, zu der es dunkel ist, das Ziel über 30° steht und 30 min Rüstzeit bleiben. Flippt die Aufnahme nicht selbst, legt der Vorschlag sie wenn möglich ganz vor oder ganz hinter den Meridian. Der Nachtverlauf rechnet bis dahin mit diesem Vorschlag. Die Startzeit dient nur der Planung, Waid startet die Aufnahme nicht von selbst. Geändert wird nur etwas, wenn man einen Knopf drückt, und vor dem Anfahren eines Ziels und dem Parken wird gefragt. Plan und erledigte Schritte liegen auf dem Server und gelten für alle Geräte. Erledigte Schritte verfallen nach zwölf Stunden. Die einfache Aufnahmeserie macht keinen Meridian Flip, dafür braucht es eine Sequenz.

Oben zeigt ein Statusbereich in jedem Schritt das Objekt mit RA und Dec, den Fortschritt, Kamera, Guiding, Montierung und Fokus. Ein Klick auf ein Feld öffnet den passenden Schritt.

Alle Schritte haben denselben Aufbau: oben für jeden Schritt ein Feld mit seinem Zustand, oben rechts der Hauptknopf. Ein Klick auf ein Feld öffnet den Schritt, das Zeichen daneben zeigt, ob er erledigt ist. Der Hauptknopf führt zum nächsten offenen Schritt. Er ist blass, solange im aktuellen Schritt noch etwas offen ist, lässt sich aber trotzdem drücken. Ein offener Schritt lässt sich rechts neben „Prüfung“ überspringen. Autofokus und Aufnahme sind Bildseiten: Das letzte Bild füllt den Bildschirm, alles andere liegt durchsichtig darüber. Im Schritt Aufnahme startet der Hauptknopf die Aufnahme. Während sie läuft, bricht er sie ab, wenn man ihn 5 s hält.

Im Schritt Aufnahme zeigt Waid das letzte Bild mit Histogramm, die Guiding-Fehler als Mittel über 30 s, 60 s oder 5 min mit Verlauf, die Zeit bis zum Meridian oder zum Flip, die Pier-Seite und eine 3D-Ansicht der Montierung. Sie ist gesperrt (Schloss) und lässt sich erst nach einem Doppelklick drehen. Oben links steht das Guiding, unten links das Histogramm und unten rechts der Fortschritt. Im Menü Ebenen neben dem Hauptmenü blendet man Histogramm, Guiding, Montierung, Fahrtasten und Anlage (Temperaturen, Kühlleistung, Fensterheizung, Lüfter, Fokus, CPU-Last und -Temperatur, freier Speicher) und Verlauf (Warnungen und Meldungen von INDIGO) ein und aus und schaltet den Stretch des Vorschaubilds; das gilt ab dem nächsten Bild und betrifft nicht die gespeicherte Datei. Ohne Stretch liefert INDIGO kein Histogramm. Hinweise erscheinen von selbst, ein Doppelklick auf das Bild blendet alles andere aus, und das Vorschaubild ist immer an. Neben dem Histogramm stehen Min, Max, Mittel und Median je Farbe. Min und Max gelten für alle Pixel, INDIGO A1 kann davon abweichen. Auf den Bildseiten lässt sich der Fokussierer mit Rein, Raus und Stopp um 1 bis 500 Schritte bewegen, außer während einer Aufnahme oder des Autofokus. Dort zeigen die Icons links den Zustand: Guiding und Montierung sind grün, wenn sie laufen, Histogramm (mehr als 0,1 % der Pixel einer Farbe gesättigt), Guiding (Leitstern verloren) und Anlage werden bei einem Problem rot. Dafür muss INDIGO das Bild auch an Clients schicken (Upload „Both“ oder „Client“) und als FITS oder RAW. Die Fahrtasten bewegen die Montierung nur, solange man sie hält. Reißt die Verbindung zum Browser ab, hält Waid die Montierung nach einer Sekunde an. Während Aufnahme und Guiding sind sie gesperrt. Gewarnt wird bei verlorenem oder schwächer werdendem Leitstern, zu großem Guiding-Fehler, davonlaufendem Leitstern, wiederholt gescheitertem Dithern, ausgebliebenem oder gescheitertem Meridian-Flip getrennten Geräten und knappem Arbeitsspeicher des Rechners. Waid warnt nur, solange die Seite offen ist.

Beim Kamerawinkel zeigt Waid nach jedem Messen das gelöste Bild und darüber als Rechteck den geplanten Ausschnitt, mit Pfeil und fehlendem Winkel. Passt der Winkel auf 1° genau, wird es grün.

Auf dem iPad startet Waid über „Zum Home-Bildschirm“ als App im Vollbild. Das Bild lässt sich mit zwei Fingern bis achtfach vergrößern und verschieben, am Rechner mit dem Trackpad oder auf den Bildseiten mit dem Mausrad. Ein Tipp auf die Vergrößerung zeigt wieder das ganze Bild. Wischen nach links oder rechts wechselt den Schritt, auf einer Tafel der Bildseiten blendet es sie aus. Alle Gesten haben auch einen Knopf.

Eine INDIGO-Konfiguration speichert keine Sensortemperatur. Steht sie in einem INDIGO-Skript als `"Name": { kuehlung: -10 }`, trägt Waid sie beim Auswählen der Konfiguration in den Plan ein. Nach dem Speichern fragt Waid, ob es die Konfiguration laden soll.

Lädt man eine Konfiguration über Waid, bietet es danach an, Gain, Offset und Sensortemperatur in den Plan zu übernehmen. Weichen INDIGO und Plan sonst voneinander ab, steht im Schritt Geräte der Knopf „In den Plan“. Kühlt ein INDIGO-Skript die Kamera schon langsam, sperrt Waid seinen eigenen Knopf „Kühlen“.

Waid kühlt die Kamera langsam ab (Schritt Geräte) und wärmt sie nach den Aufnahmen langsam auf (Schritt Aufnahme, über „Anlage“). Eine Kurve zeigt Soll und Ist über der Zeit und den noch geplanten Verlauf, schon vor dem Start. Gibt es nichts zu kühlen, bleibt sie im Schritt Geräte blass stehen, und darunter steht der Grund. Die Zieltemperatur ändert sich um 1 °C alle 20 Sekunden. Kommt die Kamera nicht nach oder steigt die Kühlleistung über 85 %, wartet die Rampe, nach fünf Minuten gibt sie auf und meldet, dass das Ziel zu kalt ist. Aufgewärmt wird bis zur Temperatur am Fokussierer oder bis der Sensor nicht mehr wärmer wird. Dann geht die Kühlung aus, und nach fünf Minuten kann die Kamera vom Strom. Die Rampe läuft im Dienst weiter, auch wenn die Seite geschlossen ist. Sie bricht ab, wenn jemand die Temperatur woanders verstellt oder beim Aufwärmen eine Aufnahme startet. Wird Waid währenddessen beendet, hält die Kamera die zuletzt gesetzte Temperatur. Im Probelauf läuft die Rampe zehnmal so schnell.

Der Schritt Autofokus ist genauso aufgebaut. Oben links steht der ausgewertete Stern vergrößert mit seinem Helligkeitsprofil, unten die Fokuskurve mit der Position, die INDIGO berechnet hat, dazwischen zu jeder Position ein kleines Bild. Ein Klick darauf zeigt diesen Stern groß. Das Profil stammt aus dem gestreckten Vorschaubild und dient nur dem Vergleich, der HFD-Wert kommt von INDIGO. Der Dienst schreibt jeden Lauf mit, auch wenn die Seite geschlossen ist oder INDIGO A1 ihn gestartet hat. Danach stellt er Anzahl und Belichtung der Serie zurück, wenn Waid sie dafür verstellt hat. Nach dem Neuladen der Seite ist die Kurve wieder da, die Bilder nicht.

Die Vorschau rechnet INDIGO (`CCD_PREVIEW`). Waid schaltet sie nur ein, solange während der Aufnahme oder des Autofokus jemand zusieht, und stellt danach den alten Wert zurück. Das Häkchen „Vorschaubild“ schaltet sie ganz ab. Im Probelauf lösen `&stoerung=stern`, `fehler`, `signal` und `flip` Warnungen aus, `fokus` lässt den Autofokus scheitern.

Bei den Kalibrierbildern sucht Waid für Flats mit Testbildern die Belichtung, bis der hellste Farbkanal die gewünschte Helligkeit hat. Bei sehr kurzer Belichtung oder einem Farbkanal unter 10 % gibt es einen Hinweis. Flatdarks übernehmen die Belichtung der Flats. Bei Darks ist die Belichtung aus dem Plan der Session vorgegeben und lässt sich ändern, ein eigener Balken zeigt den Fortschritt des laufenden Darks. Biases nutzen die kürzeste Zeit der Kamera. Als Objektname für die Dateien setzt Waid „Flatdarks“, „Darks“, „Biases“ oder bei Flats das Ziel aus dem Plan. Danach stellt die Seite Bildtyp, Anzahl, Belichtung und Objektnamen zurück. War sie dabei geschlossen, holt sie das beim nächsten Öffnen nach.

Waid übernimmt die Filternamen aus dem Filterrad, das im Imager Agent gewählt ist. Für Filter, die man von Hand wechselt, gibt es in INDIGO den Treiber `indigo_wheel_manual`. INDIGO trägt den gewählten Filter als `FILTER` in jedes Bild ein. Waid vergleicht ihn mit dem Plan und fragt beim Wechsel, ob er wirklich eingesetzt ist. Die Flat-Belichtung und die Anzahl fertiger Flats merkt es sich je Filter. Ist im Imager Agent noch kein Filterrad gewählt, lässt es sich im Feld „Filter“ auswählen.

Beim Polar Alignment schwenkt die Montierung nach einer Rückfrage selbst. Danach nimmt Waid nach jeder Drehpause ein neues Bild auf, bis du anhältst oder den Schritt verlässt. Die Übernahme aus Telescopius ändert nur das Ziel des Solvers und gespeicherte Sequenzen. In der Sequenz setzt sie das Ziel beim Anfahren und in den Höhenprüfungen, auf Wunsch auch den Objektnamen und das Dithering. Die alte Fassung einer Sequenz wird vorher in `/var/lib/waid` gesichert.

## Entwicklung

Ohne Installation starten, mit INDIGO auf einem anderen Rechner:

```bash
INDIGO_HOST=astro.local python3 waid/server.py
```

`INDIGO_PORT` (7624) und `WAID_PORT` (8095) lassen sich ebenso setzen. Tests:

```bash
python3 tests/test_waid.py
```

## Lizenz

Waid steht unter der [GNU General Public License v3.0](LICENSE). Die 3D-Ansicht stammt aus Airgus und nutzt [three.js](https://threejs.org) unter der [MIT-Lizenz](waid/three-LICENSE.txt).
