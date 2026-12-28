# SPDX-License-Identifier: GPL-3.0-only
"""Sieht INDIGO beim langsamen Kühlen und Aufwärmen zu.

Geregelt wird in INDIGO: durch das Skript aus kuehlung.js (Knöpfe und Nachtsequenz) oder das Kameraskript beim Laden einer
Konfiguration. Waid stellt hier nichts um. Es erkennt die Rampe an der Meldung des Skripts oder daran, dass die
Zieltemperatur wandert, schreibt die Kurve mit und sagt, ob der Sensor ankommt."""
import collections
import json
import math
import os
import re
import sys
import threading
import time

import telescopius

KAMERA = "Imager Agent"
TEMP, KUEHLER, LEISTUNG = "CCD_TEMPERATURE", "CCD_COOLER", "CCD_COOLER_POWER"
TAKT = 20.0        # Sekunden je Grad im Skript von Waid, also 3 °C pro Minute
STABIL = 120.0     # so lange muss der Sensor am Ziel bleiben
NACHLAUF = 300.0   # nach dem Ausschalten der Kühlung laufen Lüfter und Fensterheizung noch
PAUSE = 100.0      # wandert das Ziel so lange nicht, wartet die Rampe. Die Nachtsequenz ändert es jede Minute
GEDULD = 360.0     # so lange darf sie warten, das Skript gibt nach 5 min auf
AUSFALL = 60.0     # so lange darf INDIGO oder die Kamera fehlen
ANTWORT = 10.0     # so lange darf INDIGO für eine Änderung brauchen
MESSEN = 5.0       # Abstand der Punkte in der Kurve
LANG = 30.0        # Abstand der Punkte, die auch ohne Rampe bleiben, für die Anzeige während der Aufnahme
FRAGEN = 2.0       # INDIGO trennt eine Verbindung, die 5 s lang nichts sendet
RUHE = 0.5         # Takt der Überwachung
NEU = 5.0          # Pause vor einer neuen Verbindung
VOLL = 85          # Kühlleistung in Prozent, darüber fehlt die Reserve
SPRUNG = 6.0       # größere Schritte sind keine Rampe
BEGINN = re.compile(r"Waid: (kuehlen|waermen) auf (-?\d+(?:\.\d+)?) Grad")
HALT = re.compile(r"Waid: Rampe angehalten")
KONFIG = re.compile(r"Kamera nach '.*': K(?:ue|ü)hlung (aus|-?\d+(?:\.\d+)?)")


def _grad(x):
    return f"{x:z.1f}".rstrip("0").rstrip(".").replace(".", ",").replace("-", "−") + " °C"


def _merkdatei():
    return os.path.join(telescopius.SICHERUNG, "rampe.json")


class Rampe:
    def __init__(self):
        self.schloss, self.aus = threading.RLock(), threading.Event()
        self.laeuft, self.art, self.phase, self.text, self.eigen = False, None, None, "", False
        self.ziel = self.soll = self.ist = self.leistung = None
        self.start = self.ende = self.seit = self.wartet = 0.0
        self.verlauf = []
        self.vorher = collections.deque(maxlen=60)    # Messpunkte vor dem Erkennen einer Rampe
        self.lang = collections.deque(maxlen=240)     # die letzten 2 h, mit und ohne Rampe
        self.schritte = collections.deque(maxlen=3)   # wann das Ziel gewandert ist und um wie viel
        self.gemessen = self.weg = 0.0
        self.offen = None  # lief beim Beenden von Waid noch
        try:
            with open(_merkdatei(), encoding="utf-8") as f:
                d = json.load(f)
            if d["art"] in ("kuehlen", "waermen") and 0 <= time.time() - d["zeit"] < 7200:
                self.offen = d["art"], None if d["ziel"] is None else float(d["ziel"]), bool(d["eigen"])
        except (OSError, ValueError, KeyError, TypeError):
            pass

    # ---------- Auskunft ----------
    def stand(self):
        with self.schloss:
            erg = {"takt": TAKT, "stabil": STABIL, "nachlauf": NACHLAUF, "laeuft": self.laeuft, "art": self.art}
            jetzt = time.monotonic()
            erg["messung"] = [[round(jetzt - p[0]), *p[1:]] for p in self.lang]  # vor wie vielen Sekunden
            if not self.art:
                return erg
            t = (jetzt if self.laeuft else self.ende) - self.start
            vorschau, dauer = self._vorschau(jetzt) if self.laeuft else ([], t)
            erg.update(phase=self.phase, text=self.text, ziel=self.ziel, soll=self.soll, ist=self.ist, eigen=self.eigen,
                       leistung=self.leistung, t=round(t, 1), dauer=round(dauer, 1), vorschau=vorschau,
                       verlauf=list(self.verlauf), her=0 if self.laeuft else round(jetzt - self.ende))
            return erg

    def _tempo(self):
        """Schrittweite in °C und Abstand in Sekunden, wie zuletzt gesehen."""
        s = list(self.schritte)
        if self.eigen or len(s) < 2:
            return 1.0, TAKT
        return max(0.1, abs(s[-1][1])), max(TAKT / 4, s[-1][0] - s[-2][0])

    def _vorschau(self, jetzt):
        """Die noch kommenden Zieltemperaturen und die erwartete Gesamtdauer, in Sekunden seit dem Start."""
        t = jetzt - self.start
        if self.phase == "nachlauf":
            return [], self.seit + NACHLAUF - self.start
        if self.soll is None or self.ziel is None:
            return [], t
        stufe, takt = self._tempo()
        letzter = self.schritte[-1][0] - self.start if self.schritte else 0
        punkte, soll, wann = [[round(t, 1), self.soll]], self.soll, max(t, letzter + takt)
        while abs(soll - self.ziel) > 0.01 and len(punkte) < 500:
            rest = self.ziel - soll
            soll = self.ziel if abs(rest) <= stufe else round(soll + math.copysign(stufe, rest), 2)
            punkte.append([round(wann, 1), soll])
            wann += takt
        if self.art == "waermen":
            punkte.append([round(wann, 1), soll])
            return punkte, wann + NACHLAUF
        am_ziel = self.seit if self.phase == "stabil" and self.seit else None
        ende = max(t, am_ziel + STABIL - self.start) if am_ziel else wann - (takt if len(punkte) > 1 else 0) + STABIL
        punkte.append([round(ende, 1), soll])
        return punkte, ende

    # ---------- Beobachten ----------
    def _beginne(self, art, ziel, eigen, jetzt, seit=None):
        alt = [p for p in self.vorher if seit is not None and p[0] >= seit - MESSEN]
        self.start = alt[0][0] if alt else jetzt
        self.verlauf = [[round(p[0] - self.start, 1), *p[1:]] for p in alt]
        self.art, self.ziel, self.eigen, self.phase, self.text = art, ziel, eigen, art, ""
        self.laeuft, self.seit, self.wartet, self.erkannt, self.an = True, 0.0, jetzt, jetzt, seit is not None
        if seit is None:
            self.schritte.clear()
        try:
            os.makedirs(telescopius.SICHERUNG, exist_ok=True)
            with open(_merkdatei(), "w", encoding="utf-8") as f:
                json.dump({"art": art, "ziel": ziel, "eigen": eigen, "zeit": time.time()}, f)
        except OSError:
            pass  # nur für die Anzeige nach einem Neustart

    def _beende(self, phase, text, jetzt):
        self.phase, self.text, self.laeuft, self.ende = phase, text, False, jetzt
        self.schritte.clear()
        try:
            os.remove(_merkdatei())
        except OSError:
            pass

    def _meldung(self, text, jetzt):
        m = BEGINN.search(text)
        if m:
            return self._beginne(m[1], float(m[2]), True, jetzt)
        if HALT.search(text) and self.art and (self.laeuft or jetzt - self.ende < ANTWORT):
            return self._beende("angehalten", f"Angehalten. Die Kamera hält {_grad(round(self.ist if self.ist is not None else 0))}.", jetzt)
        m = KONFIG.search(text)
        if m and m[1] != "aus":
            self._beginne("kuehlen", float(m[1]), False, jetzt)
        elif m and self.laeuft and self.phase != "nachlauf":
            self._beende("angehalten", "Eine Konfiguration hat die Kühlung ausgeschaltet.", jetzt)

    def sieh(self, w, meldungen, jetzt):
        """Ein Blick auf die Werte von INDIGO."""
        with self.schloss:
            def wert(name, item, art="items"):
                v = w.get((KAMERA, name), {}).get(art, {}).get(item)
                return v if isinstance(v, bool) or v is None else float(v)
            ist, soll, an, leistung = wert(TEMP, "TEMPERATURE"), wert(TEMP, "TEMPERATURE", "soll"), wert(KUEHLER, "ON"), wert(LEISTUNG, "POWER")
            for t in meldungen:
                self._meldung(t, jetzt)
            if ist is None or an is None:
                self.weg = self.weg or jetzt
                if self.laeuft and self.phase == "nachlauf" and jetzt - self.weg > ANTWORT:  # schon vom Strom getrennt
                    self._beende("fertig", "Die Kühlung ist aus, die Kamera ist nicht mehr verbunden.", jetzt)
                elif self.laeuft and jetzt - self.weg > AUSFALL:
                    self._beende("fehler", "Die Kamera antwortet nicht mehr.", jetzt)
                self.soll = None
                return
            self.weg, alt, self.ist, self.leistung = 0.0, self.soll, ist, leistung
            self.soll = soll if an and soll is not None else None
            wandert = 0.0 if None in (alt, self.soll) else self.soll - alt
            if self.offen:
                art, ziel, eigen = self.offen
                self.offen = None
                if not self.laeuft and an and (ziel is None or self.soll is None or abs(self.soll - ziel) > 0.3):
                    self._beginne(art, ziel, eigen, jetzt)
                    self.an = True
                elif not self.laeuft:
                    self._beende(None, "", jetzt)
                    self.art = None
            if wandert:
                self.wartet = jetzt
                self.schritte.append((jetzt, wandert))
                if not self.laeuft:
                    self._erkenne(jetzt)
            if jetzt - self.gemessen >= MESSEN or wandert:
                self.gemessen = jetzt
                punkt = [self.soll, round(ist, 2), leistung]
                self.vorher.append([jetzt, *punkt])
                if not self.lang or jetzt - self.lang[-1][0] >= LANG - MESSEN / 2:
                    self.lang.append([jetzt, *punkt])
                if self.laeuft:
                    self.verlauf.append([round(jetzt - self.start, 1), *punkt])
            if self.laeuft:
                (self._kuehlt if self.art == "kuehlen" else self._waermt)(an, wandert, jetzt)

    def _erkenne(self, jetzt):
        """Zwei kleine Schritte in dieselbe Richtung, das ist eine Rampe, auch wenn niemand sie angekündigt hat."""
        s = list(self.schritte)[-2:]
        if len(s) == 2 and s[1][0] - s[0][0] <= PAUSE and s[0][1] * s[1][1] > 0 and max(abs(x[1]) for x in s) <= SPRUNG:
            self._beginne("kuehlen" if s[1][1] < 0 else "waermen", None, False, jetzt, s[0][0])

    def _kuehlt(self, an, wandert, jetzt):
        if not an:
            if self.an:
                return self._beende("fehler", "Die Kühlung wurde beim Abkühlen ausgeschaltet.", jetzt)
            if jetzt - self.erkannt > ANTWORT:
                self._beende("fehler", "Die Kühlung ließ sich nicht einschalten.", jetzt)
            return None
        self.an = True
        if self.soll is None:
            return None
        ab = self.ziel is not None and self.soll < self.ziel - 0.6
        if jetzt - self.erkannt > ANTWORT and (wandert > 0.6 or ab):  # zu Beginn springt das alte Ziel auf den Sensorwert
            return self._beende("angehalten", f"Die Zieltemperatur wurde auf {_grad(self.soll)} gestellt.", jetzt)
        steht = jetzt - self.wartet
        if self.ziel is None and steht > PAUSE:
            self.ziel = self.soll
        if self.ziel is None or abs(self.soll - self.ziel) > 0.05:
            self.phase = "wartet" if steht > PAUSE else "kuehlen"
            if steht > GEDULD:
                voll = "" if self.leistung is None else f" bei {self.leistung:.0f} % Kühlleistung"
                self._beende("fehler", f"{_grad(self.ziel)} ist für heute zu kalt. Die Kamera bleibt auf {_grad(self.soll)} gestellt{voll}.", jetzt)
            return None
        self.phase = "stabil"
        if abs(self.ist - self.ziel) > 0.5:
            self.seit = 0.0
            if steht > GEDULD + STABIL:
                self._beende("fehler", f"Der Sensor erreicht {_grad(self.ziel)} nicht und steht bei {_grad(self.ist)}.", jetzt)
            return None
        self.seit = self.seit or jetzt
        if jetzt - self.seit >= STABIL:
            knapp = (self.leistung or 0) > VOLL
            self._beende("fertig", f"Der Sensor steht stabil bei {_grad(self.ziel)}." + (
                f" Die Kühlleistung liegt aber bei {self.leistung:.0f} %, das lässt wenig Reserve." if knapp else ""), jetzt)
        return None

    def _waermt(self, an, wandert, jetzt):
        if self.phase == "nachlauf":
            if an:
                self._beende("angehalten", "Die Kühlung wurde wieder eingeschaltet.", jetzt)
            elif jetzt - self.seit >= NACHLAUF:
                self._beende("fertig", "Die Kamera kann vom Strom.", jetzt)
            return None
        if not an:
            self.phase, self.seit = "nachlauf", jetzt
            return None
        if wandert < -0.6 and jetzt - self.erkannt > ANTWORT:
            return self._beende("angehalten", f"Die Zieltemperatur wurde auf {_grad(self.soll)} gestellt.", jetzt)
        steht = jetzt - self.wartet
        self.phase = "wartet" if steht > PAUSE else "waermen"
        if steht > 2 * GEDULD:
            self._beende("fehler", f"Das Aufwärmen steht bei {_grad(self.ist)}, die Kühlung ist noch an.", jetzt)
        return None

    # ---------- Verbindung ----------
    def starte(self):
        threading.Thread(target=self._lauf, daemon=True).start()

    def _lauf(self):
        while not self.aus.is_set():
            ind = None
            try:
                ind = telescopius.Indigo()
                gefragt, bereit = 0.0, time.monotonic() + RUHE  # erst alles hören, dann urteilen
                while not self.aus.is_set():
                    if time.monotonic() - gefragt >= FRAGEN:
                        gefragt = time.monotonic()
                        for name in (TEMP, KUEHLER, LEISTUNG):
                            ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": KAMERA, "name": name}})
                    ind._lies(RUHE, RUHE, lambda: False)
                    if time.monotonic() >= bereit or (KAMERA, KUEHLER) in ind.werte:
                        meldungen, ind.meldungen = ind.meldungen, []
                        self.sieh(ind.werte, meldungen, time.monotonic())
            except telescopius.Fehler:
                self.sieh({}, [], time.monotonic())
            except Exception as e:  # noqa: BLE001  der Beobachter darf nicht für immer verstummen
                sys.stderr.write(f"Kühlung: {e!r}\n")
            if ind is not None:
                ind.s.close()
            self.aus.wait(NEU)


RAMPE = Rampe()
