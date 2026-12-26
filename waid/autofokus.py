# SPDX-License-Identifier: GPL-3.0-only
"""Schreibt jeden Autofokus mit, auch wenn keine Seite offen ist oder A1 ihn gestartet hat.

Waid hört INDIGO dafür nur zu. Geschrieben wird allein die Serie (Anzahl und Belichtung), die Waid für den Autofokus
verstellt hat, und nur, wenn sie seitdem niemand geändert hat."""
import json
import math
import os
import re
import sys
import threading
import time

import telescopius

KAMERA = "Imager Agent"
PROZESS, MESSUNG, SERIE = "AGENT_START_PROCESS", "AGENT_IMAGER_STATS", "AGENT_IMAGER_BATCH"
METHODE, POSITION, TEMPERATUR = "AGENT_IMAGER_FOCUS_ESTIMATOR", "FOCUSER_POSITION", "FOCUSER_TEMPERATURE"
NAMEN = (PROZESS, MESSUNG, SERIE, METHODE, POSITION, TEMPERATUR)
FRAGEN = 2.0      # INDIGO trennt eine Verbindung, die 5 s lang nichts sendet
PAUSE = 10.0      # so lange bis zum nächsten Verbindungsversuch
STARTFRIST = 30.0  # so lange darf der Autofokus nach der Ankündigung auf sich warten lassen
HOECHSTENS = 60   # Messpunkte je Lauf
ERGEBNIS = re.compile(r"best focus at position (-?[\d.]+)", re.I)


def _merkdatei():
    return os.path.join(telescopius.SICHERUNG, "autofokus.json")


def _zahl(x):
    try:
        x = float(x)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


class Mitschrift:
    def __init__(self):
        self.schloss = threading.RLock()
        self.verbunden, self.laeuft, self.unterbrochen, self.nr = False, False, False, 0
        self.proben, self.key, self.ziel, self.angekuendigt = [], None, None, 0.0
        self.merke, self.aus = None, threading.Event()
        self.mithoerer = None  # hört auf derselben Verbindung mit: Eigenschaften und Funktion
        try:
            with open(_merkdatei(), encoding="utf-8") as f:
                self.zurueck = {k: float(v) for k, v in json.load(f).items()}
        except (OSError, ValueError, AttributeError, TypeError):
            self.zurueck = None

    # ---------- Auskunft und Ankündigung ----------
    def stand(self):
        with self.schloss:
            return {"verbunden": self.verbunden, "laeuft": self.laeuft, "nr": self.nr,
                    "proben": [list(p) for p in self.proben], "ziel": self.ziel}

    def kuendige_an(self, d):
        """Der Browser stellt gleich ein Bild mit kurzer Belichtung ein. Merkt sich, was danach wieder gelten soll."""
        neu = {}
        for k, von, bis in (("COUNT", -1, 65535), ("EXPOSURE", 0, 36000), ("FOKUS", 0, 3600)):
            v = d.get(k)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not von <= v <= bis:
                raise ValueError(k)
            neu[k] = float(v)
        with self.schloss:
            if not self.verbunden:
                raise telescopius.Fehler("Waid hat gerade keine Verbindung zu INDIGO. Bitte gleich noch einmal versuchen.")
            alt = self.zurueck
            if alt and neu["COUNT"] == 1 and neu["EXPOSURE"] == alt["FOKUS"]:  # noch nicht zurückgestellt
                neu.update(COUNT=alt["COUNT"], EXPOSURE=alt["EXPOSURE"])
            os.makedirs(telescopius.SICHERUNG, exist_ok=True)
            with open(_merkdatei(), "w", encoding="utf-8") as f:
                json.dump(neu, f)
            self.zurueck, self.angekuendigt = neu, time.monotonic()

    # ---------- Zuhören ----------
    def starte(self, merke):
        self.merke = merke
        threading.Thread(target=self._lauf, daemon=True).start()

    def _lauf(self):
        while not self.aus.is_set():
            ind = None
            try:
                ind = telescopius.Indigo()
                ind.bei = lambda k: self._ereignis(ind, k)
                gefragt = -FRAGEN
                while not self.aus.is_set():
                    if time.monotonic() - gefragt >= FRAGEN:
                        gefragt = time.monotonic()
                        for name in NAMEN:  # was es noch nicht gab, kann inzwischen da sein
                            if name == PROZESS or (KAMERA, name) not in ind.werte:
                                ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": KAMERA, "name": name}})
                        for g, name in self.mithoerer[0] if self.mithoerer else ():
                            if (g, name) not in ind.werte:
                                ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": g, "name": name}})
                    ind._lies(FRAGEN / 4, FRAGEN / 4, lambda: False)
                    with self.schloss:
                        self.verbunden = (KAMERA, PROZESS) in ind.werte
                        self._stelle_zurueck(ind)
                    if self.mithoerer:
                        self.mithoerer[1](ind)
            except telescopius.Fehler:
                pass
            except Exception as e:  # noqa: BLE001  der Mitschreiber darf nicht für immer verstummen
                sys.stderr.write(f"Autofokus mitschreiben: {e!r}\n")
            with self.schloss:
                self.verbunden, self.unterbrochen = False, self.laeuft
            if ind is not None:
                ind.s.close()
            self.aus.wait(PAUSE)

    @staticmethod
    def _wert(ind, name, item):
        return _zahl(ind.werte.get((KAMERA, name), {}).get("items", {}).get(item))

    def _ereignis(self, ind, schluessel):
        with self.schloss:
            for m in ind.meldungen:
                t = ERGEBNIS.search(m)
                if t and self.laeuft:
                    self.ziel = _zahl(t.group(1))
            del ind.meldungen[:]
            if self.laeuft and schluessel[0] == KAMERA and (KAMERA, PROZESS) not in ind.werte:
                self.unterbrochen = True  # der Imager Agent ist weg
            if schluessel == (KAMERA, PROZESS) and schluessel in ind.werte:
                p = ind.werte[schluessel]
                fokussiert = p["state"] == "Busy" and p["items"].get("FOCUSING") is True
                if fokussiert and not self.laeuft:
                    self.laeuft, self.unterbrochen, self.nr = True, False, int(time.time() * 1000)
                    self.proben, self.key, self.ziel = [], None, None
                elif self.laeuft and not fokussiert:
                    self.laeuft = False
                    self.angekuendigt = 0.0
                    # Riss die Verbindung ab, ist unbekannt, wie der Lauf ausging.
                    if p["state"] == "Ok" and not self.unterbrochen:
                        self._halte_fest(ind)
                self.unterbrochen = self.unterbrochen and self.laeuft and not fokussiert
            elif schluessel == (KAMERA, MESSUNG) and self.laeuft and schluessel in ind.werte:
                self._messung(ind, ind.werte[schluessel]["items"])

    def _messung(self, ind, i):
        """Wie messung() in fokus.js: je Position zählt der bessere Wert."""
        methoden = ind.werte.get((KAMERA, METHODE), {}).get("items", {})
        name = "RMS_CONTRAST" if methoden.get("RMS_CONTRAST") is True else "BAHTINOV_ERROR" if methoden.get("BAHTINOV") is True else "HFD"
        key = (i.get("FRAME"), i.get(name), i.get("FOCUS_POSITION"))
        if key == self.key:
            return
        self.key = key
        if not _zahl(i.get("FRAME")):
            return
        wert = _zahl(i.get(name))
        if wert is not None and (wert < 0 or wert == 0 and name != "BAHTINOV_ERROR"):
            wert = None
        pos = _zahl(i.get("FOCUS_POSITION")) if wert is not None else None  # ohne Messwert ist sie veraltet
        if pos is None:
            pos = self._wert(ind, POSITION, "POSITION")
        if pos is None:
            return
        neu, alt = (pos, wert), next((p for p in self.proben if p[0] == pos), None)
        if alt and alt is self.proben[-1] and alt[1] is not None and (
                wert is None or (alt[1] > wert if name == "RMS_CONTRAST" else alt[1] < wert)):
            return
        if alt:
            self.proben.remove(alt)
        self.proben.append(neu)
        del self.proben[:-HOECHSTENS]

    def _halte_fest(self, ind):
        af = {"zeit": int(time.time() * 1000), "pos": self._wert(ind, POSITION, "POSITION"),
              "temp": self._wert(ind, TEMPERATUR, "TEMPERATURE"), "hfd": self._wert(ind, MESSUNG, "HFD"),
              "kurve": [[p, round(w, 3)] for p, w in self.proben if w is not None], "ziel": self.ziel}
        try:
            self.merke(af)
        except (OSError, ValueError) as e:
            sys.stderr.write(f"Autofokus ließ sich nicht speichern: {e}\n")

    def _stelle_zurueck(self, ind):
        z, serie = self.zurueck, ind.werte.get((KAMERA, SERIE))
        prozess = ind.werte.get((KAMERA, PROZESS))
        if not z or not serie or not prozess or self.laeuft or prozess["state"] == "Busy":
            return
        if self.angekuendigt and time.monotonic() - self.angekuendigt < STARTFRIST:
            return
        i = serie["items"]
        if _zahl(i.get("COUNT")) == 1 and abs((_zahl(i.get("EXPOSURE")) or 0) - z["FOKUS"]) < 1e-6:
            ind._sende({"newNumberVector": {"device": KAMERA, "name": SERIE, "items": [
                {"name": "COUNT", "value": z["COUNT"]}, {"name": "EXPOSURE", "value": z["EXPOSURE"]}]}})
        self.zurueck = None
        try:
            os.remove(_merkdatei())
        except OSError:
            pass


MITSCHRIFT = Mitschrift()
