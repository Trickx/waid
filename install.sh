#!/bin/sh
# Auf dem Astro-Rechner: sudo sh install.sh   (entfernen: sudo sh install.sh --remove)
set -e
hier=$(cd "$(dirname "$0")" && pwd)
ziel=/usr/local/lib/waid
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo starten."; exit 1; }
if [ "$1" = "--remove" ]; then
  systemctl disable --now waid.service 2>/dev/null || true
  systemctl disable --now waid-speicher.timer waid-speicher@anwenden.service 2>/dev/null || true
  rm -f /etc/systemd/system/waid-speicher@.service /etc/systemd/system/waid-speicher.timer /etc/udev/rules.d/99-waid-speicher.rules
  udevadm control --reload 2>/dev/null || true
  rm -f /etc/systemd/system/waid.service "$ziel/speicher.py" "$ziel/wlan.py" "$ziel/zielliste.py" "$ziel/zugang.py" "$ziel/panorama.py" "$ziel/kalibrierung.py" "$ziel/speicher_helfer.py" "$ziel/mitteilungen.py" "$ziel/hausmelder.py" "$ziel/ereignisse.py" "$ziel/abweichung.py" "$ziel/nachtbericht.py" "$ziel/status.py" "$ziel/bildkontrolle.py" "$ziel/bahtinov.py" "$ziel/handfokus.py" "$ziel/server.py" "$ziel/seite.py" "$ziel/telescopius.py" "$ziel/helligkeit.py" "$ziel/fahren.py" "$ziel/kuehlung.py" "$ziel/autofokus.py" "$ziel/system.py" /etc/polkit-1/rules.d/40-waid.rules "$ziel"/*.html "$ziel"/*.js "$ziel"/*.css "$ziel"/*.webmanifest "$ziel"/*.txt "$ziel"/*.svg "$ziel"/*.png "$ziel"/profile/*.json
  rmdir "$ziel/profile" 2>/dev/null || true
  rmdir "$ziel" 2>/dev/null || true
  if grep -q '^waid:' /etc/passwd; then userdel waid || true; fi
  systemctl daemon-reload
  echo "Entfernt. Sicherungen der Sequenzen bleiben in /var/lib/waid."
  exit 0
fi
# Vor der ersten Änderung: Ist Python zu alt, bleibt ein schon installiertes Waid, wie es ist. Derselbe Pfad wie in waid.service.
if ! /usr/bin/python3 -I -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
  echo "Waid braucht Python ab 3.11, gefunden: $(/usr/bin/python3 -V 2>&1 || true). Es wurde nichts geändert."
  exit 1
fi
# Ein fester Systembenutzer: Den flüchtigen von DynamicUser lässt der Systembus nicht herein, dann gehen weder Herunterfahren noch Speicherziel.
# Gibt es ihn, nimmt systemd ihn; die Abschottung durch DynamicUser bleibt. Der flüchtige gleichen Namens muss vorher weg sein.
if ! grep -q '^waid:' /etc/passwd; then
  systemctl stop waid.service 2>/dev/null || true
  for _ in 1 2 3 4 5; do getent passwd waid >/dev/null || break; sleep 1; done
  useradd --system --user-group --no-create-home --home-dir / --shell /usr/sbin/nologin waid || echo "Der Benutzer waid ließ sich nicht anlegen. Waid läuft trotzdem, aber ohne die Rechte."
fi
install -d "$ziel" "$ziel/profile"
rm -f "$ziel/pa.html" "$ziel/kalibrierung.html"  # gehört jetzt zur Session
install -m 644 "$hier"/waid/*.py "$hier"/waid/*.html "$hier"/waid/*.js "$hier"/waid/*.css "$hier"/waid/*.webmanifest "$hier"/waid/*.txt "$hier"/waid/*.svg "$hier"/waid/*.png "$ziel/"
install -m 644 "$hier"/waid/profile/*.json "$ziel/profile/"
install -m 644 "$hier/waid.service" /etc/systemd/system/
# Neustart und Herunterfahren des Rechners erlauben
# Erst fertig danebenlegen, dann umbenennen: polkit liest die Datei, sobald sie auftaucht (sonst noch ohne Leserecht)
if [ -d /etc/polkit-1/rules.d ]; then
  install -m 644 "$hier/waid.rules" /etc/polkit-1/40-waid.neu
  mv -f /etc/polkit-1/40-waid.neu /etc/polkit-1/rules.d/40-waid.rules
  systemctl reload polkit.service 2>/dev/null || true
fi
# Speicherziel: SD-Karte oder USB-Stick über dem Bilderordner von INDIGO, dazu die Protokolle
install -m 644 "$hier/waid-speicher@.service" "$hier/waid-speicher.timer" /etc/systemd/system/
if [ -d /etc/udev/rules.d ]; then install -m 644 "$hier/waid-speicher.rules" /etc/udev/rules.d/99-waid-speicher.rules; udevadm control --reload; fi
systemctl daemon-reload
systemctl enable waid.service waid-speicher@anwenden.service
systemctl enable --now waid-speicher.timer
systemctl start waid-speicher@logs.service || echo "Das Speicherziel ließ sich nicht einrichten: journalctl -u 'waid-speicher@*'"
systemctl restart waid.service
sleep 1
systemctl is-active waid.service
# Nur eine Frage, schaltet nichts aus
case "$(curl -s -m 10 http://127.0.0.1:8095/system)" in
  *'"aus": true'*) echo "Rechte: in Ordnung" ;;
  *) echo "Rechte: Waid darf den Rechner nicht herunterfahren und das Speicherziel nicht umstellen. Zur Fehlersuche:"
    pid=$(systemctl show -p MainPID --value waid.service)
    ls -l /etc/polkit-1/rules.d
    echo "- Antwort für den Benutzer waid:"
    setpriv --reuid=waid --regid=waid --clear-groups busctl call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager CanPowerOff 2>&1 || true
    echo "- Antwort im Dienst:"
    nsenter -t "$pid" -m setpriv --reuid=waid --regid=waid --clear-groups --no-new-privs busctl call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager CanPowerOff 2>&1 || true
    for a in power-off power-off-multiple-sessions reboot; do echo "- polkit, $a:"; pkcheck -a "org.freedesktop.login1.$a" -p "$pid" 2>&1 || true; done
    ;;
esac
echo "Adresse: http://$(hostname).local:8095"
