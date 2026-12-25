#!/bin/sh
# Auf dem Astro-Rechner: sudo sh install.sh   (entfernen: sudo sh install.sh --remove)
set -e
hier=$(cd "$(dirname "$0")" && pwd)
ziel=/usr/local/lib/waid
[ "$(id -u)" = 0 ] || { echo "Bitte mit sudo starten."; exit 1; }
if [ "$1" = "--remove" ]; then
  systemctl disable --now waid.service 2>/dev/null || true
  rm -f /etc/systemd/system/waid.service "$ziel/server.py" "$ziel/seite.py" "$ziel/telescopius.py" "$ziel/helligkeit.py" "$ziel"/*.html "$ziel"/*.js "$ziel"/*.css
  rmdir "$ziel" 2>/dev/null || true
  systemctl daemon-reload
  echo "Entfernt. Sicherungen der Sequenzen bleiben in /var/lib/waid."
  exit 0
fi
install -d "$ziel"
install -m 644 "$hier"/waid/*.py "$hier"/waid/*.html "$hier"/waid/*.js "$hier"/waid/*.css "$ziel/"
install -m 644 "$hier/waid.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable waid.service
systemctl restart waid.service
sleep 1
systemctl is-active waid.service
echo "Adresse: http://$(hostname).local:8095"
