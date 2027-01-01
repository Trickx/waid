# SPDX-License-Identifier: GPL-3.0-only
"""Meldet Home Assistant über MQTT, wie es der Anlage geht. Waid veröffentlicht nur und nimmt von dort nichts an.

Themen: waid/status (online/offline, auch als letzter Wille, wenn der Rechner ausfällt), waid/betrieb (an, neustart, heruntergefahren),
waid/zustand (alle Werte als JSON), waid/meldung (jede Mitteilung einzeln). Die Geräte in Home Assistant legen sich
über dessen MQTT-Erkennung selbst an. Unbekanntes ist null. Das Passwort liegt nur für Waid lesbar in STATE_DIRECTORY."""
import json
import math
import os
import socket
import struct
import sys
import threading
import time

import mitteilungen
import speicher
import telescopius
from mitteilungen import GUIDER, KAMERA, LAGE, MONTIERUNG, SEQUENZ, START, STATS, _zahl

THEMA, ERKENNUNG = "waid", "homeassistant"
TAKT, SPAETESTENS, WACH = 5.0, 60.0, 30   # Sekunden: höchstens so oft, mindestens so oft, Lebenszeichen für den Broker
MESSUNG = {"state_class": "measurement"}
# Schlüssel im Zustand, Art, Name, weitere Angaben für Home Assistant
WERTE = (
    ("indigo", "binary_sensor", "INDIGO verbunden", {"device_class": "connectivity"}),
    ("aufnahme", "binary_sensor", "Aufnahme", {"device_class": "running", "icon": "mdi:camera-iris"}),
    ("sequenz", "binary_sensor", "Sequenz", {"device_class": "running", "icon": "mdi:playlist-play"}),
    ("guiding", "binary_sensor", "Guiding", {"device_class": "running", "icon": "mdi:crosshairs-gps"}),
    ("nachfuehrung", "binary_sensor", "Nachführung", {"device_class": "running", "icon": "mdi:rotate-orbit"}),
    ("geparkt", "binary_sensor", "Montierung geparkt", {"icon": "mdi:parking"}),
    ("gestoert", "binary_sensor", "Störung", {"device_class": "problem"}),
    ("eigene_mitteilungen", "binary_sensor", "Eigene Mitteilungen", {"icon": "mdi:bell-ring-outline", "entity_category": "diagnostic"}),
    ("stoerung", "sensor", "Aktuelle Störung", {"icon": "mdi:alert-outline"}),
    ("objekt", "sensor", "Objekt", {"icon": "mdi:star-four-points-outline"}),
    ("bild", "sensor", "Bild", {"icon": "mdi:image-multiple-outline"}),
    ("rms", "sensor", "Guiding RMS", {"unit_of_measurement": "″", "suggested_display_precision": 2, "icon": "mdi:chart-bell-curve", **MESSUNG}),
    ("rms_ra", "sensor", "Guiding RMS RA", {"unit_of_measurement": "″", "suggested_display_precision": 2, "icon": "mdi:chart-bell-curve", **MESSUNG}),
    ("rms_dec", "sensor", "Guiding RMS Dec", {"unit_of_measurement": "″", "suggested_display_precision": 2, "icon": "mdi:chart-bell-curve", **MESSUNG}),
    ("pier", "sensor", "Pierseite", {"icon": "mdi:swap-horizontal"}),
    ("meridian", "sensor", "Meridian in", {"unit_of_measurement": "min", "device_class": "duration", "suggested_display_precision": 0, "icon": "mdi:timer-sand"}),
    ("sensor", "sensor", "Sensortemperatur", {"unit_of_measurement": "°C", "device_class": "temperature", "suggested_display_precision": 1, **MESSUNG}),
    ("kuehlleistung", "sensor", "Kühlleistung", {"unit_of_measurement": "%", "suggested_display_precision": 0, "icon": "mdi:snowflake", **MESSUNG}),
    ("fokus", "sensor", "Fokusposition", {"icon": "mdi:image-filter-center-focus", **MESSUNG}),
    ("fokustemperatur", "sensor", "Fokussierer Temperatur", {"unit_of_measurement": "°C", "device_class": "temperature", "suggested_display_precision": 1, **MESSUNG}),
    ("speicherziel", "sensor", "Speicherziel", {"icon": "mdi:sd"}),
    ("frei", "sensor", "Speicher frei", {"unit_of_measurement": "GB", "device_class": "data_size", "suggested_display_precision": 0, **MESSUNG}),
)
ZIELE = {"sd": "SD-Karte", "usb": "USB-Stick", "intern": "Intern"}


def _rund(x, n=1):
    x = _zahl(x)
    return None if x is None else round(x, n or None)


def zustand(m):
    """Was die Beobachtung in mitteilungen.py gerade weiß. Ohne INDIGO bleibt fast alles unbekannt."""
    ind = m.ind
    w = ind.werte if ind else {}
    i = lambda *a: m._i(w, *a)  # noqa: E731
    busy = lambda f: w[f].get("state") == "Busy" if f in w else None  # noqa: E731
    aufnahme = i((KAMERA, START), "EXPOSURE") is True or i((KAMERA, START), "STREAMING") is True
    guidet = busy((GUIDER, START))
    ra, dec = (_zahl(i(STATS, n)) if guidet else None for n in ("RMSE_RA_S", "RMSE_DEC_S"))
    nr, von = (_zahl(i((KAMERA, "AGENT_IMAGER_STATS"), n)) for n in ("FRAME", "FRAMES"))
    folgt, transit = i((MONTIERUNG, "MOUNT_TRACKING"), "ON"), _zahl(i(LAGE, "TIME_TO_TRANSIT"))
    texte = m.offen()
    sp = speicher.stand()
    aktiv = sp.get("aktiv")
    frei = (sp.get("ziele", {}).get(aktiv) or {}).get("frei")
    laeuft = busy(SEQUENZ) or busy((KAMERA, START)) and aufnahme if ind else None
    return {
        "indigo": bool(ind), "aufnahme": bool(laeuft) if ind else None, "sequenz": bool(busy(SEQUENZ)) if ind else None, "guiding": guidet,
        "nachfuehrung": folgt, "geparkt": i((MONTIERUNG, "MOUNT_PARK"), "PARKED"),
        "gestoert": bool(texte), "stoerung": " ".join(texte)[:250] or "Keine", "eigene_mitteilungen": m.an,
        "objekt": i((KAMERA, "CCD_LOCAL_MODE"), "OBJECT") or None,
        "bild": (f"{nr:.0f} von {von:.0f}" if von and von > 0 else f"{nr:.0f}") if laeuft and nr is not None else None,
        "rms": None if None in (ra, dec) else round(math.hypot(ra, dec), 3), "rms_ra": _rund(ra, 3), "rms_dec": _rund(dec, 3),
        "pier": next((n for k, n in (("WEST", "West"), ("EAST", "Ost")) if i((MONTIERUNG, "MOUNT_SIDE_OF_PIER"), k) is True), None),
        "meridian": round(transit * 60) if folgt is True and transit is not None else None,
        "sensor": _rund(i((KAMERA, "CCD_TEMPERATURE"), "TEMPERATURE")), "kuehlleistung": _rund(i((KAMERA, "CCD_COOLER_POWER"), "POWER"), 0),
        "fokus": _rund(i((KAMERA, "FOCUSER_POSITION"), "POSITION"), 0), "fokustemperatur": _rund(i((KAMERA, "FOCUSER_TEMPERATURE"), "TEMPERATURE")),
        "speicherziel": ZIELE.get(aktiv), "frei": None if frei is None else round(frei / 1e9),
    }


def erkennung():
    """Beschreibt jedes Gerät einmal, so wie es die MQTT-Erkennung von Home Assistant erwartet."""
    geraet = {"identifiers": ["waid"], "name": "Waid", "manufacturer": "Waid", "model": "INDIGO-Überwachung"}
    l = [("binary_sensor", "verbunden", {"name": "Verbunden", "device_class": "connectivity", "state_topic": THEMA + "/status", "payload_on": "online", "payload_off": "offline"}),
         ("sensor", "betrieb", {"name": "Betrieb", "icon": "mdi:power", "state_topic": THEMA + "/betrieb"})]
    da = {"availability_topic": THEMA + "/status"}
    for k, art, name, dazu in WERTE:
        muster = "{{ none if value_json.%s is none else ('ON' if value_json.%s else 'OFF') }}" % (k, k) if art == "binary_sensor" else "{{ value_json.%s }}" % k
        l.append((art, k, {**da, "name": name, "state_topic": THEMA + "/zustand", "value_template": muster, **dazu}))
    l.append(("event", "meldung", {**da, "name": "Meldung", "icon": "mdi:bell-outline", "state_topic": THEMA + "/meldung", "event_types": list(mitteilungen.EREIGNISSE)}))
    return [(f"{ERKENNUNG}/{art}/waid/{k}/config", {**d, "unique_id": "waid_" + k, "default_entity_id": f"{art}.waid_{k}", "device": geraet}) for art, k, d in l]


def _text(t):
    b = t.encode()
    return struct.pack("!H", len(b)) + b


def _paket(kopf, rumpf=b""):
    n, laenge = len(rumpf), b""
    while True:
        n, rest = divmod(n, 128)
        laenge += bytes([rest | (128 if n else 0)])
        if not n:
            return bytes([kopf]) + laenge + rumpf


class Leitung:
    """Das Wenige von MQTT 3.1.1, das zum Veröffentlichen nötig ist."""

    def __init__(self, d):
        try:
            self.s = socket.create_connection((d["host"], d["port"]), 5)
        except (OSError, UnicodeError) as e:
            raise telescopius.Fehler(f"Der MQTT-Broker antwortet nicht ({e}).")
        try:
            merker = 0x02 | 0x04 | 0x20 | (0x80 if d["nutzer"] else 0) | (0x40 if d["nutzer"] and d["passwort"] else 0)  # letzter Wille, der stehen bleibt
            rumpf = _text("MQTT") + bytes([4, merker]) + struct.pack("!H", WACH) + _text(d.get("name", "waid")) + _text(THEMA + "/status") + _text("offline")
            if d["nutzer"]:
                rumpf += _text(d["nutzer"]) + (_text(d["passwort"]) if d["passwort"] else b"")
            self.s.sendall(_paket(0x10, rumpf))
            a = b""
            while len(a) < 4:
                x = self.s.recv(4 - len(a))
                if not x:
                    raise telescopius.Fehler("Der MQTT-Broker hat die Verbindung beendet.")
                a += x
        except OSError as e:
            self.s.close()
            raise telescopius.Fehler(f"Der MQTT-Broker antwortet nicht ({e}).")
        except telescopius.Fehler:
            self.s.close()
            raise
        if a[0] != 0x20 or a[3]:
            self.s.close()
            raise telescopius.Fehler("Benutzer oder Passwort stimmen nicht." if a[0] == 0x20 and a[3] in (4, 5) else "Der MQTT-Broker hat die Verbindung abgelehnt.")
        self.gehoert, self.rest, self.bestaetigt = time.monotonic(), b"", set()

    def sage(self, thema, inhalt, bleibt=True, nr=None):
        """Mit einer Nummer bestätigt der Broker den Empfang, siehe „bestaetigt“."""
        if not isinstance(inhalt, str):
            inhalt = json.dumps(inhalt, ensure_ascii=False)
        self.s.sendall(_paket((0x31 if bleibt else 0x30) | (0x02 if nr else 0), _text(thema) + (struct.pack("!H", nr) if nr else b"") + inhalt.encode()))

    def ping(self):
        self.s.sendall(_paket(0xC0))

    def hoere(self, sekunden):
        """Wartet und nimmt dabei Lebenszeichen und Empfangsbestätigungen des Brokers entgegen. Etwas anderes schickt er nicht."""
        self.s.settimeout(max(0.01, sekunden))
        try:
            daten = self.s.recv(256)
            if not daten:
                raise OSError("Verbindung beendet")
            self.gehoert = time.monotonic()
            self.rest += daten
            while len(self.rest) >= 2 and len(self.rest) >= 2 + self.rest[1]:  # beide sind nur wenige Bytes lang
                art, inhalt, self.rest = self.rest[0], self.rest[2:2 + self.rest[1]], self.rest[2 + self.rest[1]:]
                if art == 0x40 and len(inhalt) == 2:
                    self.bestaetigt.add(struct.unpack("!H", inhalt)[0])
        except (socket.timeout, TimeoutError):
            pass
        finally:
            self.s.settimeout(5)

    def tschuess(self):
        try:
            self.s.sendall(_paket(0xE0))
        except OSError:
            pass
        self.s.close()


class Melder:
    def __init__(self):
        self.schloss, self.neu, self.aus = threading.RLock(), threading.Event(), threading.Event()
        self.leitung, self.fehler, self.betrieb, self.schlange = None, None, "an", []
        d = self._lies()
        self.d = {"an": d.get("an") is True, "host": str(d.get("host") or ""), "port": d.get("port") if isinstance(d.get("port"), int) else 1883,
                  "nutzer": str(d.get("nutzer") or ""), "passwort": str(d.get("passwort") or "")}

    # ---------- Einstellungen ----------
    @staticmethod
    def _datei():
        return os.path.join(telescopius.SICHERUNG, "hausmelder.json")

    def _lies(self):
        try:
            with open(self._datei(), encoding="utf-8") as f:
                d = json.load(f)
            return d if isinstance(d, dict) else {}
        except (OSError, ValueError):
            return {}

    def stand(self):
        with self.schloss:
            return {"an": self.d["an"], "host": self.d["host"], "port": self.d["port"], "nutzer": self.d["nutzer"], "passwort": bool(self.d["passwort"]),
                    "verbunden": self.leitung is not None, "fehler": self.fehler}

    def stelle(self, d):
        """Übernimmt, was genannt ist. Ein leeres Passwort lässt das gespeicherte stehen, solange Broker und Benutzer gleich bleiben."""
        if not isinstance(d, dict) or any(not isinstance(d.get(k, ""), str) or len(d.get(k, "")) > 200 for k in ("host", "nutzer", "passwort")):
            raise ValueError("ha")
        port = d.get("port", self.d["port"])
        if type(port) is not int or not 0 < port < 65536:
            raise telescopius.Fehler("Der Port ist eine Zahl von 1 bis 65535, üblich ist 1883.")
        with self.schloss:
            neu = {"an": d.get("an", self.d["an"]) is True, "port": port, "host": d.get("host", self.d["host"]).strip(), "nutzer": d.get("nutzer", self.d["nutzer"]).strip()}
            gleich = all(neu[k] == self.d[k] for k in ("host", "port", "nutzer"))
            neu["passwort"] = d.get("passwort") or (self.d["passwort"] if gleich else "")
            if neu["an"] and not neu["host"]:
                raise telescopius.Fehler("Für Home Assistant fehlt noch die Adresse des MQTT-Brokers.")
            if neu == self.d:
                return
        if neu["an"]:
            Leitung({**neu, "name": "waid-probe"}).tschuess()  # stimmt etwas nicht, bleibt alles beim Alten
        with self.schloss:
            os.makedirs(telescopius.SICHERUNG, exist_ok=True)
            pfad = self._datei()
            with open(os.open(pfad + ".neu", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
                json.dump(neu, f)
            os.replace(pfad + ".neu", pfad)
            self.d, self.fehler = neu, None
            self._trenne()
        self.neu.set()

    # ---------- Senden ----------
    def melde(self, k, titel, text, typ):
        """Eine Mitteilung von Waid, auch wenn Pushover aus ist."""
        with self.schloss:
            if self.d["an"]:
                self.schlange.append((time.monotonic(), {"event_type": k, "titel": titel, "text": text, "typ": typ}))
                del self.schlange[:-20]
        self.neu.set()

    def melde_ab(self, betrieb):
        """Der Rechner geht gewollt aus: Home Assistant soll deshalb keinen Alarm schlagen."""
        with self.schloss:
            self.betrieb = betrieb
            if self.leitung:
                try:
                    self.leitung.sage(THEMA + "/betrieb", betrieb)
                except OSError:
                    pass

    def _trenne(self):
        with self.schloss:
            if self.leitung:
                try:
                    self.leitung.sage(THEMA + "/status", "offline")
                except OSError:
                    pass
                self.leitung.tschuess()
                self.leitung = None

    def _sitzung(self, d):
        l = Leitung(d)
        with self.schloss:
            if d is not self.d:
                return l.tschuess()
            self.leitung, self.fehler = l, None
        for thema, inhalt in erkennung():
            l.sage(thema, inhalt)
        l.sage(THEMA + "/betrieb", self.betrieb)
        zuletzt, wann, ping, erst = None, 0.0, time.monotonic(), True
        unterwegs, nr = {}, 0  # Nummer: Meldung, die der Broker noch nicht bestätigt hat
        while d is self.d and not self.aus.is_set():
            jetzt, z = time.monotonic(), zustand(mitteilungen.MITTEILUNGEN)
            if z != zuletzt or jetzt - wann >= SPAETESTENS:
                l.sage(THEMA + "/zustand", z)
                zuletzt, wann = z, jetzt
            if erst:  # erst mit den Werten verfügbar, sonst stünde kurz der alte Zustand da
                l.sage(THEMA + "/status", "online")
                erst = False
            # Eine Meldung bleibt in der Schlange, bis der Broker sie bestätigt. Reißt die Leitung vorher ab, geht sie über die nächste noch einmal hinaus.
            da = [unterwegs.pop(n) for n in list(unterwegs) if n in l.bestaetigt]
            l.bestaetigt.clear()
            with self.schloss:
                self.schlange = [x for x in self.schlange if jetzt - x[0] < mitteilungen.GILT and not any(x is y for y in da)]
                offen = [x for x in self.schlange if not any(x is y for y in unterwegs.values())]
            for x in offen:
                nr = nr % 65535 + 1
                unterwegs[nr] = x
                l.sage(THEMA + "/meldung", x[1], False, nr)
            if jetzt - ping >= WACH / 2:
                l.ping()
                ping = jetzt
            if jetzt - l.gehoert > WACH * 2:
                raise OSError("Der MQTT-Broker antwortet nicht mehr.")
            self.neu.clear()
            ende = jetzt + TAKT
            while d is self.d and not self.neu.is_set() and (rest := ende - time.monotonic()) > 0:
                l.hoere(min(rest, 1))

    def _lauf(self):
        while not self.aus.is_set():
            d = self.d
            if d["an"]:
                try:
                    self._sitzung(d)
                except (OSError, telescopius.Fehler) as e:
                    if d is self.d:
                        self.fehler = str(e)
                except Exception as e:  # noqa: BLE001  der Melder darf nicht für immer verstummen
                    self.fehler = "Interner Fehler, siehe Protokoll."
                    sys.stderr.write(f"Home Assistant: {e!r}\n")
                with self.schloss:
                    if self.leitung:
                        self.leitung.s.close()  # ohne Abschied, dann meldet der Broker den Ausfall
                        self.leitung = None
            if d is self.d:
                self.neu.wait(10 if d["an"] else 60)
            self.neu.clear()

    def starte(self):
        threading.Thread(target=self._lauf, daemon=True).start()


MELDER = Melder()
mitteilungen.MITHOERER.append(lambda *a: MELDER.melde(*a))
