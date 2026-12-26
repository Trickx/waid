# SPDX-License-Identifier: GPL-3.0-only
"""Kühlt die Kamera langsam ab oder wärmt sie langsam auf.

Die Rampe läuft hier und nicht im Browser, damit sie weitergeht, wenn das Tablet schläft. INDIGO bekommt alle
20 Sekunden eine um 1 °C geänderte Zieltemperatur. Ganze Grade, weil manche Kameras nur solche kennen.
Fällt Waid aus, hält die Kamera die zuletzt gesetzte Temperatur."""
import json
import math
import os
import threading
import time

import telescopius

KAMERA, SKRIPTE = "Imager Agent", "Scripting Agent"
TEMP, KUEHLER, LEISTUNG = "CCD_TEMPERATURE", "CCD_COOLER", "CCD_COOLER_POWER"
PROZESS, AUSSEN, SEQUENZ = "AGENT_START_PROCESS", "FOCUSER_TEMPERATURE", "SEQUENCE_STATE"
TAKT = 20.0        # Sekunden je Grad, also 3 °C pro Minute
STABIL = 120.0     # so lange muss der Sensor am Ziel bleiben
NACHLAUF = 300.0   # nach dem Ausschalten der Kühlung laufen Lüfter und Fensterheizung noch
GEDULD = 300.0     # so lange wartet die Rampe, wenn die Kamera nicht mitkommt
STILLSTAND = 120.0  # beim Aufwärmen: so lange nicht mehr wärmer geworden heißt Außentemperatur erreicht
AUSFALL = 60.0     # so lange darf INDIGO oder die Kamera fehlen
ANTWORT = 10.0     # so lange darf INDIGO für eine Änderung brauchen
MESSEN = 5.0       # Abstand der Punkte in der Kurve
FRAGEN = 1.0       # INDIGO trennt eine Verbindung, die 5 s lang nichts sendet
RUHE = 0.5         # Takt der Überwachung
VOLL = 85          # Kühlleistung in Prozent, darüber fehlt die Reserve
ZURUECK = 3.0      # so weit darf der Sensor hinterherhinken


class Ende(Exception):
    """Beendet die Rampe mit einem Satz für den Benutzer."""


def _grad(x):
    return f"{x:.1f}".rstrip("0").rstrip(".").replace(".", ",").replace("-", "−") + " °C"


def _merkdatei():
    return os.path.join(telescopius.SICHERUNG, "rampe.json")


class Rampe:
    def __init__(self):
        self.schloss, self.halt = threading.RLock(), threading.Event()
        self.laeuft, self.art, self.phase, self.text = False, None, None, ""
        self.ziel = self.soll = self.ist = self.leistung = None
        self.start = self.schritt = self.ende = self.seit = 0.0
        self.verlauf = []
        try:  # Waid wurde mitten in einer Rampe beendet
            with open(_merkdatei(), encoding="utf-8") as f:
                d = json.load(f)
            self.art, self.ziel, self.phase = d["art"], float(d["ziel"]), "fehler"
            self.text = "Waid wurde dabei neu gestartet. Die Kamera hält die zuletzt gesetzte Temperatur."
            self.start = self.ende = time.monotonic()
        except (OSError, ValueError, KeyError, TypeError):
            pass

    # ---------- Auskunft ----------
    def stand(self):
        with self.schloss:
            erg = {"takt": TAKT, "stabil": STABIL, "nachlauf": NACHLAUF, "laeuft": self.laeuft, "art": self.art}
            if not self.art:
                return erg
            jetzt = time.monotonic()
            t = (jetzt if self.laeuft else self.ende) - self.start
            vorschau, dauer = self._vorschau(jetzt) if self.laeuft else ([], t)
            erg.update(phase=self.phase, text=self.text, ziel=self.ziel, soll=self.soll, ist=self.ist,
                       leistung=self.leistung, t=round(t, 1), dauer=round(dauer, 1), vorschau=vorschau,
                       verlauf=list(self.verlauf), her=0 if self.laeuft else round(jetzt - self.ende))
            return erg

    def _vorschau(self, jetzt):
        """Die noch kommenden Zieltemperaturen und die erwartete Gesamtdauer, in Sekunden seit dem Start."""
        t = jetzt - self.start
        if self.phase == "nachlauf":
            return [], self.seit + NACHLAUF - self.start
        if self.soll is None:
            return [], t
        punkte, soll, wann = [[round(t, 1), self.soll]], self.soll, max(t, self.schritt + TAKT - self.start)
        while soll != self.ziel:
            soll = self._naechster(soll)
            punkte.append([round(wann, 1), soll])
            wann += TAKT
        if self.art == "waermen":
            punkte.append([round(wann, 1), soll])
            return punkte, wann + NACHLAUF
        am_ziel = self.seit if self.phase == "stabil" and self.seit else None
        ende = max(t, am_ziel + STABIL - self.start) if am_ziel else wann - (TAKT if len(punkte) > 1 else 0) + STABIL
        punkte.append([round(ende, 1), soll])
        return punkte, ende

    def _naechster(self, soll):
        weg = self.ziel - soll
        return self.ziel if abs(weg) <= 1 else soll + math.copysign(1, weg)

    # ---------- Bedienung ----------
    def starte(self, art, ziel=None):
        if art == "kuehlen" and (isinstance(ziel, bool) or not isinstance(ziel, (int, float)) or not -50 <= ziel <= 40):
            raise ValueError("ziel")
        with self.schloss:
            if self.laeuft:
                raise telescopius.Fehler("Die Temperatur wird schon geändert. Erst anhalten.")
            ind = telescopius.Indigo()
            try:
                self._frage(ind, alles=True)
                ind._lies(0.1, 3, lambda: all((KAMERA, n) in ind.werte for n in (TEMP, KUEHLER, PROZESS)))
                ind._lies(0.3, 1)  # was nicht jede Anlage hat
                ist = self._wert(ind, TEMP, "TEMPERATURE")
                if ist is None or (KAMERA, KUEHLER) not in ind.werte:
                    raise telescopius.Fehler("Es ist keine Kamera mit Kühlung verbunden.")
                if self._belichtet(ind):
                    raise telescopius.Fehler("Während einer Aufnahme wird die Temperatur nicht geändert.")
                if art == "waermen":
                    if not self._wert(ind, KUEHLER, "ON"):
                        raise telescopius.Fehler("Die Kühlung ist schon aus.")
                    aussen = self._wert(ind, AUSSEN, "TEMPERATURE")
                    ziel = 20 if aussen is None or not -40 < aussen < 45 else round(aussen)
                    ziel = max(ziel, round(ist))
                self.art, self.ziel, self.phase, self.text = art, ziel, art, ""
                self.soll, self.ist, self.leistung = None, ist, self._wert(ind, LEISTUNG, "POWER")
                self.start, self.schritt, self.seit, self.verlauf = time.monotonic(), 0.0, 0.0, []
                self.halt.clear()
                os.makedirs(telescopius.SICHERUNG, exist_ok=True)
                with open(_merkdatei(), "w", encoding="utf-8") as f:
                    json.dump({"art": art, "ziel": ziel}, f)
                self.laeuft = True
            except BaseException:
                ind.s.close()
                raise
            threading.Thread(target=self._lauf, args=(ind,), daemon=True).start()

    def halte(self):
        self.halt.set()

    # ---------- Verkehr mit INDIGO ----------
    @staticmethod
    def _frage(ind, alles=False):
        for geraet, name in [(KAMERA, TEMP), (KAMERA, KUEHLER), (KAMERA, LEISTUNG), (KAMERA, PROZESS),
                             (SKRIPTE, SEQUENZ)] + ([(KAMERA, AUSSEN)] if alles else []):
            ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": geraet, "name": name}})

    @staticmethod
    def _wert(ind, name, item, art="items"):
        v = ind.werte.get((KAMERA, name), {}).get(art, {}).get(item)
        return v if isinstance(v, bool) or v is None else float(v)

    @staticmethod
    def _belichtet(ind):
        p = ind.werte.get((KAMERA, PROZESS), {})
        nimmt = p.get("state") == "Busy" and any(p["items"].get(i) is True for i in ("EXPOSURE", "STREAMING"))
        return nimmt or ind.werte.get((SKRIPTE, SEQUENZ), {}).get("state") == "Busy"

    def _setze(self, soll):
        self.soll, self.schritt, self.angenommen = soll, time.monotonic(), False
        self.ind._sende({"newNumberVector": {"device": KAMERA, "name": TEMP,
                                             "items": [{"name": "TEMPERATURE", "value": soll}]}})

    def _schalte(self, an):
        self.kuehlt, self.geschaltet, self.kuehler_ok = an, time.monotonic(), False
        self.ind._sende({"newSwitchVector": {"device": KAMERA, "name": KUEHLER,
                                             "items": [{"name": "ON", "value": an}, {"name": "OFF", "value": not an}]}})

    def _pruefe(self, jetzt):
        """Bricht ab, wenn jemand anderes die Temperatur oder die Kühlung verstellt hat."""
        soll, an = self._wert(self.ind, TEMP, "TEMPERATURE", "soll"), self._wert(self.ind, KUEHLER, "ON")
        if soll is not None and self.kuehlt:  # ausgeschaltet ist das Ziel egal
            if abs(soll - self.soll) <= 0.6:
                self.angenommen = True
            elif self.angenommen:
                raise Ende(f"Die Zieltemperatur wurde woanders auf {_grad(soll)} gestellt. Waid greift nicht mehr ein.")
            elif jetzt - self.schritt > ANTWORT:
                raise Ende("Die Kamera hat die neue Zieltemperatur nicht angenommen.")
        if an is self.kuehlt:
            self.kuehler_ok = True
        elif an is not None and self.kuehler_ok:
            raise Ende("Die Kühlung wurde woanders " + ("ein" if an else "aus") + "geschaltet. Waid greift nicht mehr ein.")
        elif an is not None and jetzt - self.geschaltet > ANTWORT:
            raise Ende("Die Kühlung ließ sich nicht " + ("ein" if self.kuehlt else "aus") + "schalten.")

    # ---------- Ablauf ----------
    def _lauf(self, ind):
        self.ind, phase, text = ind, "fehler", ""
        weg = letzte = None
        gemessen = gefragt = 0.0
        self.wartet = None
        try:
            with self.schloss:
                self._setze(round(self.ist))  # erst das Ziel, sonst kühlt die Kamera sofort auf das alte
                self._schalte(True)
            while True:
                jetzt = time.monotonic()
                try:
                    if self.ind is None:
                        self.ind = telescopius.Indigo()
                        gefragt = 0.0
                    if self.halt.is_set():
                        if self.kuehlt and self.ist is not None:
                            self._setze(round(self.ist))
                            self.ind._lies(0.2, 1)
                        phase, text = "angehalten", f"Angehalten. Die Kamera hält {_grad(self.soll)}." if self.kuehlt else "Beendet."
                        break
                    if jetzt - gefragt >= FRAGEN:
                        gefragt = jetzt
                        self._frage(self.ind)
                    self.ind._lies(RUHE, RUHE, lambda: False)
                    ist = self._wert(self.ind, TEMP, "TEMPERATURE")
                    if ist is None:
                        raise telescopius.Fehler("Die Kamera antwortet nicht mehr.")
                    weg = None
                except telescopius.Fehler as f:
                    weg = weg or jetzt
                    if self.phase == "nachlauf" and jetzt - weg > ANTWORT:  # schon vom Strom getrennt
                        phase, text = "fertig", "Die Kühlung ist aus, die Kamera ist nicht mehr verbunden."
                        break
                    if jetzt - weg > AUSFALL:
                        raise Ende(f"{f} Die Kamera hält vermutlich {_grad(self.soll)}.")
                    if self.ind is not None and "Kamera" not in str(f):
                        self.ind.s.close()
                        self.ind = None
                    time.sleep(RUHE)
                    continue
                with self.schloss:
                    jetzt = time.monotonic()
                    self.ist, self.leistung = ist, self._wert(self.ind, LEISTUNG, "POWER")
                    if jetzt - gemessen >= MESSEN or self.soll != letzte:
                        gemessen, letzte = jetzt, self.soll
                        self.verlauf.append([round(jetzt - self.start, 1), self.soll if self.kuehlt else None,
                                             round(ist, 2), self.leistung])
                    self._pruefe(jetzt)
                    if self.art == "waermen" and self.kuehlt and self._belichtet(self.ind):
                        raise Ende(f"Eine Aufnahme wurde gestartet. Die Kamera hält {_grad(self.soll)}.")
                    text = self._kuehle(jetzt) if self.art == "kuehlen" else self._waerme(jetzt)
                    if text:
                        phase = "fertig"
                        break
        except Ende as e:
            text = str(e)
        except Exception as e:  # noqa: BLE001  die Anzeige darf nicht ewig „läuft“ melden
            text = f"Unerwarteter Fehler: {e}"
        with self.schloss:
            self.phase, self.text, self.laeuft, self.ende = phase, text, False, time.monotonic()
            try:
                os.remove(_merkdatei())
            except OSError:
                pass
        if self.ind is not None:
            self.ind.s.close()

    def _hinkt(self):
        """Der Sensor liegt noch weit auf der Seite, von der die Rampe kommt."""
        rueck = self.ist - self.soll if self.art == "kuehlen" else self.soll - self.ist
        return rueck > ZURUECK

    def _kuehle(self, jetzt):
        if self.soll != self.ziel:
            if jetzt - self.schritt < TAKT:
                return None
            if self._hinkt() or (self.leistung or 0) > VOLL and self.ziel < self.ist:
                self.wartet, self.phase = self.wartet or jetzt, "wartet"
                if jetzt - self.wartet > GEDULD:
                    voll = "" if self.leistung is None else f" bei {self.leistung:.0f} % Kühlleistung"
                    raise Ende(f"{_grad(self.ziel)} ist für heute zu kalt. Die Kamera bleibt auf {_grad(self.soll)} gestellt{voll}.")
                return None
            self.wartet, self.phase = None, "kuehlen"
            self._setze(self._naechster(self.soll))
            return None
        self.phase, self.wartet = "stabil", self.wartet or jetzt
        if abs(self.ist - self.ziel) > 0.5:
            self.seit = 0.0
            if jetzt - self.wartet > GEDULD + STABIL:
                raise Ende(f"Der Sensor erreicht {_grad(self.ziel)} nicht und steht bei {_grad(self.ist)}.")
            return None
        self.seit = self.seit or jetzt
        if jetzt - self.seit < STABIL:
            return None
        knapp = (self.leistung or 0) > VOLL
        return f"Der Sensor steht stabil bei {_grad(self.ziel)}." + (
            f" Die Kühlleistung liegt aber bei {self.leistung:.0f} %, das lässt wenig Reserve." if knapp else "")

    def _waerme(self, jetzt):
        if self.phase == "nachlauf":
            return "Die Kamera kann vom Strom." if jetzt - self.seit >= NACHLAUF else None
        if jetzt - self.schritt < TAKT:
            return None
        am_ziel = self.soll == self.ziel
        if self._hinkt() or am_ziel and self.soll - self.ist > 1.5:
            self.wartet, self.phase = self.wartet or jetzt, "wartet"
            grenze = jetzt - self.start - STILLSTAND
            vorher = [p[2] for p in self.verlauf if p[0] <= grenze]
            if jetzt - self.wartet < STILLSTAND or vorher and self.ist - vorher[-1] >= 0.5:
                return None
            am_ziel = True  # wärmer wird es von selbst nicht mehr
        if am_ziel:
            self._schalte(False)
            self.phase, self.seit = "nachlauf", jetzt
            return None
        self.wartet, self.phase = None, "waermen"
        self._setze(self._naechster(self.soll))
        return None


RAMPE = Rampe()
