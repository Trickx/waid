# Waid

Waid ist ein Webserver mit INDIGO-Schnittstelle. Seine übersichtlichen Seiten führen durch die Nacht am Teleskop.
Er läuft direkt auf dem Astro-Rechner; auf Tablet oder Mac/PC genügt ein Browser.
Der Name kommt vom Färberwaid, der Pflanze, aus der in Europa Indigo gewonnen wurde.
Waid ist ein unabhängiges Projekt und gehört nicht zur INDIGO Initiative.

- **Session:** führt als Checkliste durch die Nacht, von der Planung bis zur Überwachung, und zeigt vergessene Einstellungen
- **Planung:** zeigt Dunkelheit, Höhe des Ziels, Mond und Meridian im Nachtverlauf und schlägt eine Startzeit vor. Ziele kommen auch als Export aus Telescopius
- **3D-Ansicht:** zeigt den Weg des Ziels durch die ganze Nacht vor dem eigenen Panorama, auch aus Stellarium (Bild und `landscape.ini`). Mit durchsichtigem Himmel im Bild steht dabei, wann Haus oder Bäume das Ziel verdecken. Waid findet die beste Zeit aus Dunkelheit, Höhe, freier Sicht und Mondabstand und übernimmt sie auf Wunsch in den Plan. Das Bild bleibt auf dem Rechner von Waid. Mehr dazu im [Handbuch](docs/handbuch.md#3d-ansicht)
- **Sequenzen:** legt aus zwei Vorlagen Sequenzen in INDIGO an und setzt die Werte aus dem Plan ein, mit Kühlen, Zentrieren, Autofokus, Guiding, Meridian-Flip, Parken und Aufwärmen. Bearbeiten lassen sie sich in INDIGO A1 und in Waid auf die Vorlage zurücksetzen, Waid prüft vor dem Start, ob alles Nötige da ist. Der Sequenz-Viewer zeigt jeden Schritt und den Fortschritt
- **Geräte:** zeigt alle Geräte auf einen Blick. Die wichtigsten Einstellungen lassen sich direkt ändern, nicht gebrauchte Geräte deaktivieren oder ausblenden. Was der Treiber darüber hinaus anbietet, steht unter „Weitere Einstellungen“. Namen und Reihenfolge der Felder stehen in JSON-Dateien unter `waid/profile`, eine je Geräteart und Hersteller
- **Fokus:** zeigt die Autofokus-Kurve. „Manuell fokussieren“ misst Bild für Bild die Sterngröße oder den Fehler einer Bahtinov-Maske, mit Richtung, Schrittzahl und Backlash, auch für die Guiding-Kamera
- **Polar Alignment:** zeigt nach jedem Bild den Fehler beider Achsen und welche Schraube wohin zu drehen ist
- **Kalibrierbilder:** misst die Belichtung für Flats und nimmt Flats, Flatdarks, Darks und Biases auf
- **Überwachung:** misst Schärfe und Sternzahl jedes Bildes und meldet Störungen auf Wunsch über Pushover
- **Home Assistant:** meldet auf Wunsch den Zustand der Anlage über MQTT. Die Geräte legen sich dort von selbst an, und ein Ausfall des Rechners fällt sofort auf
- **Flip-Test:** probt den Meridian-Flip bei Tag, auf Wunsch bis zu zehnmal nacheinander, und zeigt je Flip Pier-Seite, Dauer und Abweichung
- **Nachtbericht:** fasst jede Nacht auf einer Seite zusammen: Belichtung je Ziel, Schärfe, Guiding, Störungen und auffällige Bilder. Er liegt als HTML-Datei bei den Protokollen und meldet sich auf Wunsch über Pushover
- **Speicherziel:** SD-Karte, USB-Stick oder intern, mit sicherem Auswerfen
- **Ereignisprotokoll:** hält je Nacht fest, was wann geschah: Aufnahmen, jedes Bild mit Schärfe und Guiding-Fehler, Autofokus, Flip und Störungen. Es liegt als JSON Lines bei den anderen Protokollen auf dem Speicherziel
- **Ort und Zeit:** vergleicht die Uhren, stellt sie ohne Internet auf Wunsch und wechselt zwischen gespeicherten Orten
- **Passwortschutz:** lässt sich einschalten, gilt nur für Waid und nicht für INDIGO selbst. Vergessen? `sudo rm /var/lib/waid/zugang.json`

![Aufnahme mit letztem Bild, Guiding, Montierung, Anlage und Histogramm](docs/bilder/aufnahme.png)

| | |
|---|---|
| **Planung** mit Nachtverlauf, Höhe des Ziels und Mond<br>![Planung](docs/bilder/planung.png) | **Geräte** mit Zustand, Kühlung und Prüfung<br>![Geräte](docs/bilder/geraete.png) |
| **Sequenz-Viewer** mit allen Schritten der Nacht<br>![Sequenz-Viewer](docs/bilder/sequenz.png) | **Autofokus** mit Stern, Fokuskurve und Bild je Position<br>![Autofokus](docs/bilder/autofokus.png) |
| **Manuell fokussieren** mit Bahtinov-Maske<br>![Manuell fokussieren](docs/bilder/maske.png) | **Polar Alignment** mit Fehler und Drehrichtung je Schraube<br>![Polar Alignment](docs/bilder/polar-alignment.png) |
| **Kamerawinkel** mit geplantem Ausschnitt über dem Bild<br>![Ziel und Kamerawinkel](docs/bilder/winkel.png) | **Kalibrierbilder** mit gemessener Belichtung<br>![Kalibrierbilder](docs/bilder/kalibrierbilder.png) |
| **3D-Ansicht** mit Weg des Ziels, bester Zeit und Auswahl für den Plan<br>![3D-Ansicht](docs/bilder/3d-ansicht.png) | **Flip-Test** probt den Meridian-Flip bei Tag<br>![Flip-Test](docs/bilder/flip-test.png) |
| **Nachtsicht** auf allen Seiten, ganz in Rot<br>![Nachtsicht](docs/bilder/nachtsicht.png) | **Einstellungen** im Menü, alles was dauerhaft gespeichert bleibt<br>![Einstellungen](docs/bilder/einstellungen.png) |

Die Bilder stammen aus dem Probelauf mit erfundenen Werten.

## Stand

Die Seiten sind mit nachgestellten INDIGO-Servern und bei Tag mit echten Geräten getestet, aber noch nicht über eine ganze Nacht am Himmel erprobt.
Die Schraubenrichtungen beim Polar Alignment gelten für die Skywatcher EQ6-R Pro auf der Nordhalbkugel.

## Installation

Voraussetzung sind Linux mit systemd, Python ab 3.11 (getestet mit 3.14) und ein laufender INDIGO-Server auf demselben Rechner. Weitere Pakete sind nicht nötig.

```bash
git clone https://github.com/Trickx/waid.git
cd waid
sudo sh install.sh
```

Danach ist Waid unter `http://<rechner>.local:8095` erreichbar. `sudo sh install.sh --remove` entfernt es wieder.

Waid hat keine Anmeldung und gehört nur ins eigene Heimnetz. Jeder dort kann die Montierung bewegen und den Rechner ausschalten.
Der Browser braucht außerdem Zugriff auf den INDIGO-Port 7624, denn von dort holt er die Live-Werte.

Wie sich der Log level von INDIGO dauerhaft einstellen lässt, steht im [Handbuch](docs/handbuch.md).

Nach jedem Plate Solve vergleicht Waid den Himmel mit der Position der Montierung und warnt ab 2° Abweichung, siehe [Handbuch](docs/handbuch.md#abweichung-zwischen-plate-solve-und-montierung).

## Aufbau

![Deployment diagram: browser, Waid, INDIGO server, system services and devices](docs/deployment.en.png)

Waid liefert die Seiten und den Stand der Session über Port 8095. Live-Werte holt sich der Browser direkt vom INDIGO-Server über Port 7624. Das langsame Kühlen und Aufwärmen läuft als Skript in INDIGO. Der Dienst sieht dabei zu und meldet Probleme, auch ohne offene Seite.

Im Detail, mit den Interna von INDIGO, den Schnittstellen und den Kommunikationswegen:

![Architektur: Bausteine von Waid und INDIGO mit Netzwerk-Server, Bus, Agenten, Treibern und Schnittstellen](docs/architektur.png)

<details>
<summary>INDIGO-Agenten: wer steuert wen</summary>

![Agenten: Scripting, Imager, Guider, Mount und Platesolver Agent mit den wichtigsten Properties](docs/agenten.png)

</details>

<details>
<summary>Abläufe: Aufnahme mit Bild und Nachtsequenz mit Dithern</summary>

![Abläufe: Nachrichten zwischen Browser, INDIGO, Agenten, Treibern und Waid](docs/ablaeufe.png)

</details>

Die Diagramme lassen sich mit draw.io bearbeiten: [architektur.drawio](docs/architektur.drawio).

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

Waid steht unter der [GNU General Public License v3.0](LICENSE).
Die 3D-Ansicht stammt aus Airgus und nutzt [three.js](https://threejs.org) unter der [MIT-Lizenz](waid/three-LICENSE.txt).
