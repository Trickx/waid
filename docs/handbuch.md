# Handbuch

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
