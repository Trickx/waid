# Waid

Waid ist ein Webserver mit INDIGO-Schnittstelle. Seine übersichtlichen Seiten führen durch die Nacht am Teleskop.
Er läuft direkt auf dem Astro-Rechner; auf Tablet oder Mac/PC genügt ein Browser.
Der Name kommt vom Färberwaid, der Pflanze, aus der in Europa Indigo gewonnen wurde.
Waid ist ein unabhängiges Projekt und gehört nicht zur INDIGO Initiative.

- **Session:** führt als Checkliste durch die Nacht, von der Planung bis zur Überwachung, und zeigt vergessene Einstellungen
- **Fokus:** zeigt die Autofokus-Kurve und prüft den Fokus mit einer Bahtinov-Maske, mit Richtung, Schrittzahl und Backlash
- **Polar Alignment:** zeigt nach jedem Bild den Fehler beider Achsen und welche Schraube wohin zu drehen ist
- **Telescopius:** übernimmt Koordinaten und Rotationswinkel eines Ziels, ohne das Teleskop zu bewegen
- **Kalibrierbilder:** misst die Belichtung für Flats und nimmt Flats, Flatdarks, Darks und Biases auf
- **Überwachung:** misst Schärfe und Sternzahl jedes Bildes und meldet Störungen auf Wunsch über Pushover
- **Speicherziel:** SD-Karte, USB-Stick oder intern, mit sicherem Auswerfen

![Aufnahme mit letztem Bild, Guiding, Montierung, Anlage und Histogramm](docs/bilder/aufnahme.png)

| | |
|---|---|
| **Planung** mit Nachtverlauf, Höhe des Ziels und Mond<br>![Planung](docs/bilder/planung.png) | **Autofokus** mit Stern, Fokuskurve und Bild je Position<br>![Autofokus](docs/bilder/autofokus.png) |
| **Kamerawinkel** mit geplantem Ausschnitt über dem Bild<br>![Ziel und Kamerawinkel](docs/bilder/winkel.png) | **Polar Alignment** mit Fehler und Drehrichtung je Schraube<br>![Polar Alignment](docs/bilder/polar-alignment.png) |
| **Nachtsicht** auf allen Seiten, ganz in Rot<br>![Nachtsicht](docs/bilder/nachtsicht.png) | **Fokus mit Maske** mit Fehler, Schritten bis zum Fokus und Backlash<br>![Fokus mit Maske](docs/bilder/maske.png) |

Die Bilder stammen aus dem Probelauf mit erfundenen Werten.

Der Name kommt vom Färberwaid, der Pflanze, aus der in Europa Indigo gewonnen wurde.

Waid ist ein unabhängiges Projekt und gehört nicht zur INDIGO Initiative.

## Stand

Die Seiten sind mit nachgestellten INDIGO-Servern getestet, aber noch nicht am Himmel erprobt.
Die Schraubenrichtungen beim Polar Alignment gelten für die Skywatcher EQ6-R Pro auf der Nordhalbkugel.

## Installation

Voraussetzung sind Linux mit systemd, Python 3 und ein laufender INDIGO-Server auf demselben Rechner. Weitere Pakete sind nicht nötig.

```bash
git clone https://github.com/Trickx/waid.git
cd waid
sudo sh install.sh
```

Danach ist Waid unter `http://<rechner>.local:8095` erreichbar. `sudo sh install.sh --remove` entfernt es wieder.

Waid hat keine Anmeldung und gehört nur ins eigene Heimnetz. Jeder dort kann die Montierung bewegen und den Rechner ausschalten.
Der Browser braucht außerdem Zugriff auf den INDIGO-Port 7624, denn von dort holt er die Live-Werte.

## Aufbau

![Deployment diagram: browser, Waid, INDIGO server, system services and devices](docs/deployment.en.png)

Waid liefert die Seiten und den Stand der Session über Port 8095. Live-Werte holt sich der Browser direkt vom INDIGO-Server über Port 7624. Was auch ohne offene Seite weiterlaufen muss, etwa die Kühlrampe, erledigt der Dienst selbst.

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
