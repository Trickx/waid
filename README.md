# Waid

Waid ergänzt einen INDIGO-Server um einfache Webseiten für die Nacht am Teleskop.
Es läuft direkt auf dem Astro-Rechner und braucht auf iPad, Mac oder Handy nur einen Browser.

- **Session:** führt als Checkliste durch die Nacht, von der Planung bis zur Überwachung, und zeigt vergessene Einstellungen
- **Polar Alignment:** zeigt nach jedem Bild den Fehler beider Achsen und welche Schraube wohin zu drehen ist
- **Telescopius:** übernimmt Koordinaten und Rotationswinkel eines Ziels, ohne das Teleskop zu bewegen
- **Geplant:** Flat-Assistent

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

Waid hat keine Anmeldung und gehört nur ins eigene Heimnetz. Der Browser braucht beim Polar Alignment auch Zugriff auf den INDIGO-Port 7624.

## Seiten

| Adresse | Aufgabe |
|---|---|
| `/` | Startseite |
| `/session` | geführte Checkliste, mit `/session?probe` als Probelauf ohne Teleskop |
| `/pa` | Polar Alignment, mit `/pa?probe` als Probelauf ohne Teleskop |
| `/telescopius` | zeigt die Adresse für die Custom URL in Telescopius |

Die Checkliste hat sieben Schritte: Planung, Geräte, Autofokus, Polar Alignment, Ziel und Kamerawinkel, Guiding, Aufnahme. Sie liest die Werte laufend aus INDIGO. Geändert wird nur etwas, wenn man einen Knopf drückt, und vor dem Anfahren eines Ziels und dem Parken wird gefragt. Plan und erledigte Schritte liegen auf dem Server und gelten für alle Geräte. Erledigte Schritte verfallen nach zwölf Stunden. Die einfache Aufnahmeserie macht keinen Meridian Flip, dafür braucht es eine Sequenz.

Beim Polar Alignment schwenkt die Montierung nach einer Rückfrage selbst. Die Übernahme aus Telescopius ändert nur das Ziel des Solvers und gespeicherte Sequenzen. Die alte Fassung einer Sequenz wird vorher in `/var/lib/waid` gesichert.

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
