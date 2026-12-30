# SPDX-License-Identifier: GPL-3.0-only
"""Speicherziel der Bilder: SD-Karte, USB-Stick oder intern. Die Arbeit macht speicher_helfer.py als waid-speicher@.service."""
import json
import subprocess
import sys
import time

import system
import telescopius

STAND = "/run/waid-speicher/stand.json"
TATEN = ("anwenden", "sd", "usb", "intern", "auswerfen", "protokolle-an", "protokolle-aus")
KAMERA, GUIDER, SKRIPT = "Imager Agent", "Guider Agent", "Scripting Agent"
FRAGEN = ((KAMERA, "AGENT_START_PROCESS"), (GUIDER, "AGENT_START_PROCESS"), (SKRIPT, "SEQUENCE_STATE"))
LOG, FEATURES = (GUIDER, "AGENT_GUIDER_LOG"), (GUIDER, "AGENT_PROCESS_FEATURES")
BEOBACHTET = (LOG, FEATURES, (GUIDER, "AGENT_START_PROCESS"))
PAUSE = 20.0  # so lange bis zum nächsten Versuch, das Guiding-Protokoll einzustellen


def stand():
    try:
        with open(STAND, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) and d.get("da") else {"da": False}
    except (OSError, ValueError):
        return {"da": False}


def oeffentlich():
    """Was der Browser braucht, ohne die Kennungen der Laufwerke."""
    return {k: v for k, v in stand().items() if k not in ("marke", "ausgeworfen", "gemessen", "ergebnis", "guiding")}


def sperre():
    """Warum das Medium gerade nicht gewechselt werden darf, sonst None."""
    try:
        with telescopius.Indigo() as ind:
            for g, n in FRAGEN:
                ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": g, "name": n}})
            ind._lies(0.1, 1.5, lambda: all(f in ind.werte for f in FRAGEN))
            busy = [f[0] for f in FRAGEN if ind.werte.get(f, {}).get("state") == "Busy"]
    except telescopius.Fehler:
        return None  # ohne INDIGO schreibt niemand, offene Dateien prüft der Helfer selbst
    if SKRIPT in busy:
        return "Eine Sequenz läuft noch. Erst die Sequenz beenden."
    if KAMERA in busy:
        return "Die Kamera arbeitet noch. Erst die Aufnahme beenden."
    return "Das Guiding läuft noch und schreibt sein Protokoll. Erst das Guiding beenden." if GUIDER in busy else None


def _starte(tat):
    try:
        e = subprocess.run(["systemctl", "--no-ask-password", "start", f"waid-speicher@{tat}.service"],
                           capture_output=True, text=True, timeout=130, check=False)
    except (OSError, subprocess.SubprocessError) as f:
        raise telescopius.Fehler(f"Das Speicherziel ließ sich nicht ansprechen ({f}).")
    if e.returncode:
        raise telescopius.Fehler("Das System hat abgelehnt: " + e.stderr.strip()[:200])


def kopiere():
    """Bringt die Protokolle sofort auf das Speicherziel, vor dem Herunterfahren. Sonst kommt der Dienst alle 5 min von selbst."""
    if system.ist_dienst():
        try:
            _starte("logs")
        except telescopius.Fehler as e:
            sys.stderr.write(f"Protokolle kopieren: {e}\n")


def tu(tat):
    if not isinstance(tat, str) or tat not in TATEN:
        raise ValueError("was")
    if not system.ist_dienst():
        raise telescopius.Fehler("Waid läuft hier nicht als Dienst.")
    if tat in ("sd", "usb", "intern", "auswerfen"):
        grund = sperre()
        if grund:
            raise telescopius.Fehler(grund)
    vorher = stand().get("ergebnis", {}).get("nr")
    _starte(tat)
    e = stand().get("ergebnis", {})
    if tat != "anwenden":
        if e.get("nr") == vorher:
            raise telescopius.Fehler("Das Speicherziel hat nicht geantwortet. Bitte noch einmal versuchen.")
        if e.get("tat") == tat and e.get("fehler"):
            raise telescopius.Fehler(e["fehler"])
    if tat == "protokolle-aus":
        GUIDINGLOG.aus = True


class Guidinglog:
    """Hält das Protokoll des Guider Agent eingeschaltet und im richtigen Ordner. Eine geladene Konfiguration kann beides zurückstellen.
    Hört über die Verbindung von autofokus.py mit."""

    def __init__(self):
        self.aus, self.zuletzt = False, 0.0

    def pruefe(self, ind):
        w = ind.werte
        if any(f not in w for f in BEOBACHTET) or w[BEOBACHTET[2]]["state"] == "Busy" or time.monotonic() - self.zuletzt < PAUSE:
            return
        s = stand()
        an = w[FEATURES]["items"].get("ENABLE_LOGGING") is True
        if not s["da"]:
            return
        if not s.get("protokolle"):
            if self.aus and an:
                self._sende(ind, "newSwitchVector", FEATURES, "ENABLE_LOGGING", False)
            self.aus = False
            return
        if s.get("guiding") and w[LOG]["items"].get("DIR") != s["guiding"]:
            self._sende(ind, "newTextVector", LOG, "DIR", s["guiding"])
        if not an:
            self._sende(ind, "newSwitchVector", FEATURES, "ENABLE_LOGGING", True)

    def _sende(self, ind, art, was, name, wert):
        self.zuletzt = time.monotonic()
        ind._sende({art: {"device": was[0], "name": was[1], "items": [{"name": name, "value": wert}]}})
        sys.stderr.write(f"Guiding-Protokoll: {name} = {wert}\n")


GUIDINGLOG = Guidinglog()
