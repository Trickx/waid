# SPDX-License-Identifier: GPL-3.0-only
"""Waid neu starten, den Rechner neu starten oder herunterfahren, seine Uhr stellen.

Waid beendet sich zum Neustart selbst, systemd startet es wieder (RestartForceExitStatus in waid.service). Für den
Rechner fragt es logind. Das Recht dazu gibt die polkit-Regel waid.rules, sonst darf der Dienst nichts am System."""
import hashlib
import os
import pathlib
import subprocess
import threading
import time

import autofokus
import fahren
import kuehlung
import telescopius

START = str(time.time_ns())  # ändert sich mit jedem Start, daran erkennt der Browser den Neustart


def _version():
    h = hashlib.sha256()
    for p in sorted(pathlib.Path(__file__).parent.iterdir()):
        if p.suffix in (".js", ".css", ".html", ".py"):
            h.update(p.name.encode() + p.read_bytes())
    return h.hexdigest()[:12]


VERSION = _version()  # steht in jeder Antwort, daran merkt eine offene Seite, dass sie veraltet ist
NEU = 75  # Rückgabewert, bei dem systemd den Dienst wieder startet
RUFE = {"neustart": ("CanReboot", "Reboot"), "aus": ("CanPowerOff", "PowerOff")}
KAMERA, GUIDER, MONTIERUNG, SKRIPT = "Imager Agent", "Guider Agent", "Mount Agent", "Scripting Agent"
FRAGEN = ((KAMERA, "AGENT_START_PROCESS"), (KAMERA, "CCD_COOLER"), (KAMERA, "CCD_TEMPERATURE"), (GUIDER, "AGENT_START_PROCESS"),
          (MONTIERUNG, "MOUNT_PARK"), (SKRIPT, "SEQUENCE_STATE"))


def _bus(*was):
    try:
        e = subprocess.run(["busctl", *was],
                           capture_output=True, text=True, timeout=15, check=False)
    except (OSError, subprocess.SubprocessError) as f:
        raise telescopius.Fehler(f"Das System ließ sich nicht ansprechen ({f}).")
    if e.returncode:
        raise telescopius.Fehler("Das System hat abgelehnt: " + e.stderr.strip()[:200])
    return e.stdout


def _logind(ruf, *werte):
    return _bus("call", "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", ruf, *werte)


UHR = "org.freedesktop.timedate1", "/org/freedesktop/timedate1", "org.freedesktop.timedate1"


def _uhr(ruf, werte):
    """werte liefert die Angaben erst beim Absenden. Der Dienst braucht einen Moment, bis er den Abgleich angehalten hat."""
    for rest in range(12, -1, -1):
        try:
            return _bus("call", *UHR, ruf, *werte())
        except telescopius.Fehler as f:
            if not rest or not any(x in str(f) for x in ("synchronization is enabled", "not finished")):
                raise
            time.sleep(0.4)


def _beende():
    # Solange die Schlösser gehalten werden, kann keine neue Fahrt beginnen, die dann niemand mehr anhält.
    while True:
        with fahren.FAHRT.schloss:
            if fahren.FAHRT.nr is None:
                os._exit(NEU)
        time.sleep(0.2)


def ist_dienst():
    return os.environ.get("WAID_DIENST") == "1"


def darf(was):
    if not ist_dienst():
        return False
    try:
        return was == "waid" or '"yes"' in _logind(RUFE[was][0])
    except telescopius.Fehler:
        return False


def _taetig():
    fragen = [(g, "AGENT_START_PROCESS") for g in (KAMERA, GUIDER, MONTIERUNG)] + [(MONTIERUNG, "MOUNT_PARK"), (SKRIPT, "SEQUENCE_STATE")]
    try:
        with telescopius.Indigo() as ind:
            for g, n in fragen:
                ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": g, "name": n}})
            ind._lies(0.1, 1.5, lambda: all(f in ind.werte for f in fragen))
            return any(ind.werte.get(f, {}).get("state") == "Busy" for f in fragen)
    except telescopius.Fehler:
        return False  # ohne INDIGO läuft auch nichts


def _indigo():
    """Was am Teleskop gerade gegen einen Neustart des Rechners spricht."""
    try:
        with telescopius.Indigo() as ind:
            for g, n in FRAGEN:
                ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": g, "name": n}})
            ind._lies(0.1, 1.5, lambda: all(f in ind.werte for f in FRAGEN))
            w = ind.werte
    except telescopius.Fehler:
        return []
    busy = lambda *f: w.get(f, {}).get("state") == "Busy"  # noqa: E731
    items = lambda *f: w.get(f, {}).get("items", {})  # noqa: E731
    l = []
    if busy(SKRIPT, "SEQUENCE_STATE"):
        l.append("Eine Sequenz läuft und wird abgebrochen.")
    if busy(KAMERA, "AGENT_START_PROCESS"):
        l.append("Die Kamera nimmt gerade auf oder fokussiert. Das wird abgebrochen.")
    if busy(GUIDER, "AGENT_START_PROCESS"):
        l.append("Das Guiding läuft und wird abgebrochen.")
    if items(KAMERA, "CCD_COOLER").get("ON") is True:
        t = items(KAMERA, "CCD_TEMPERATURE").get("TEMPERATURE")
        grad = f" ({t:z.0f} °C)".replace("-", "−") if isinstance(t, (int, float)) else ""
        l.append(f"Die Kamera wird noch gekühlt{grad}. Besser vorher langsam aufwärmen.")
    if busy(MONTIERUNG, "MOUNT_PARK"):  # PARKED steht dabei schon auf wahr
        l.append("Die Montierung fährt noch zur Parkposition.")
    elif items(MONTIERUNG, "MOUNT_PARK").get("PARKED") is False:
        l.append("Die Montierung ist nicht geparkt.")
    return l


def stand():
    waid = []
    if autofokus.MITSCHRIFT.laeuft:
        waid.append("Ein Autofokus läuft. Er geht in INDIGO weiter, Waid schreibt ihn aber nicht mehr mit.")
    return {"start": START, "dienst": ist_dienst(), "neustart": darf("neustart"), "aus": darf("aus"), "hinweise": {"waid": waid, "system": _indigo()}}


def uhr():
    try:
        gleich = "true" in _bus("get-property", *UHR, "NTPSynchronized")
    except telescopius.Fehler:
        gleich = None
    return {"abgeglichen": gleich, "stellbar": ist_dienst() and gleich is False, "jetzt": round(time.time() * 1000)}


def stelle_uhr(jetzt):
    """Übernimmt die Uhrzeit des Browsers in Millisekunden. Nur ohne Abgleich und wenn nichts läuft: Ein Sprung bringt jede Aufnahme durcheinander."""
    seit = time.monotonic()
    if isinstance(jetzt, bool) or not isinstance(jetzt, (int, float)) or not 1.7e12 < jetzt < 4.1e12:
        raise ValueError("jetzt")
    if not ist_dienst():
        raise telescopius.Fehler("Waid läuft hier nicht als Dienst.")
    if uhr()["abgeglichen"] is not False:
        raise telescopius.Fehler("Die Uhr wird schon über das Internet gestellt.")
    if fahren.FAHRT.nr is not None or autofokus.MITSCHRIFT.laeuft or kuehlung.RAMPE.laeuft or _taetig():
        raise telescopius.Fehler("Es läuft gerade etwas. Die Uhr lässt sich nur stellen, wenn Kamera, Guiding, Montierung und Kühlung ruhen.")
    try:
        _uhr("SetNTP", lambda: ("bb", "false", "false"))
        _uhr("SetTime", lambda: ("xbb", str(round((jetzt + (time.monotonic() - seit) * 1000) * 1000)), "false", "false"))
    finally:
        _uhr("SetNTP", lambda: ("bb", "true", "false"))  # sonst käme der Abgleich auch zu Hause nicht wieder


def tu(was, vorher=None):
    """vorher läuft, wenn feststeht, dass der Rechner gleich ausgeht oder neu startet."""
    if not isinstance(was, str) or was != "waid" and was not in RUFE:
        raise ValueError("was")
    if not ist_dienst():
        raise telescopius.Fehler("Waid läuft hier nicht als Dienst.")
    if fahren.FAHRT.nr is not None:
        raise telescopius.Fehler("Die Montierung wird gerade bewegt. Erst die Fahrtaste loslassen.")
    if was == "waid":
        threading.Timer(0.5, _beende).start()  # vorher geht noch die Antwort hinaus
    elif not darf(was):
        raise telescopius.Fehler("Waid hat das Recht dazu nicht. Bitte Waid neu installieren.")
    else:
        if vorher:
            vorher()
        _logind(RUFE[was][1], "b", "false")
