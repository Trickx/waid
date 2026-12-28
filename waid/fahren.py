# SPDX-License-Identifier: GPL-3.0-only
"""Bewegt die Montierung, solange im Browser eine Taste gehalten wird.

Der Browser meldet sich beim Halten laufend. Bleibt das aus, etwa weil das WLAN abreißt, hält Waid die
Montierung von sich aus an. Deshalb läuft das über Waid und nicht direkt vom Browser zu INDIGO."""
import sys
import threading
import time
from collections import deque

import telescopius

MONTIERUNG = "Mount Agent"
RICHTUNG = {"N": ("MOUNT_MOTION_DEC", "NORTH"), "S": ("MOUNT_MOTION_DEC", "SOUTH"),
            "W": ("MOUNT_MOTION_RA", "WEST"), "O": ("MOUNT_MOTION_RA", "EAST")}
ITEMS = {"MOUNT_MOTION_DEC": ("NORTH", "SOUTH"), "MOUNT_MOTION_RA": ("WEST", "EAST")}
FRIST = 1.0  # so lange darf der Browser schweigen
LEBENSZEICHEN = 1.0  # INDIGO trennt eine Verbindung, die 5 s lang nichts sendet


def _frage(ind, name):
    ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": MONTIERUNG, "name": name}})


def _schalte(ind, name, item):
    """Setzt die Bewegung einer Achse, item None hält sie an. Wahr, wenn INDIGO es bestätigt hat."""
    schluessel = (MONTIERUNG, name)
    if schluessel not in ind.werte:
        _frage(ind, name)
        ind._lies(0.1, 2, lambda: schluessel in ind.werte)
        if schluessel not in ind.werte:
            raise telescopius.Fehler("Die Montierung ist nicht verbunden.")
    ind.werte[schluessel]["neu"] = False
    ind._sende({"newSwitchVector": {"device": MONTIERUNG, "name": name,
                                    "items": [{"name": i, "value": i == item} for i in ITEMS[name]]}})
    ind._lies(0.1, 1, lambda: ind.werte.get(schluessel, {}).get("neu")
              and ind.werte[schluessel]["items"].get(ITEMS[name][0]) == (ITEMS[name][0] == item)
              and ind.werte[schluessel]["items"].get(ITEMS[name][1]) == (ITEMS[name][1] == item))
    e = ind.werte.get(schluessel, {})
    richtig = all(bool(e.get("items", {}).get(i)) == (i == item) for i in ITEMS[name])
    return bool(e.get("neu")) and richtig and e.get("state") != "Alert"


class Fahrt:
    def __init__(self):
        self.schloss, self.nr, self.frist, self.halt = threading.Lock(), None, 0, None
        self.vorbei, self.fehler = deque(maxlen=50), {}

    def melde(self, nr, richtung, an):
        """Taste gedrückt oder weiter gehalten (an) oder losgelassen. Gibt zurück, ob die Fahrt läuft."""
        if richtung not in RICHTUNG or not isinstance(nr, int):
            raise ValueError("Richtung")
        with self.schloss:
            if not an:
                self.vorbei.append(nr)  # auch wenn das Loslassen das Drücken überholt
                if nr == self.nr:
                    self.halt.set()
                return False
            if nr in self.vorbei:
                if nr in self.fehler:
                    raise telescopius.Fehler(self.fehler.pop(nr))
                return False
            if self.nr is not None and nr != self.nr and self.halt.is_set():
                return True  # die vorige Taste ist schon los, die nächste Meldung des Browsers startet diese Fahrt
            if self.nr is not None and nr != self.nr:
                raise telescopius.Fehler("Die Montierung wird schon bewegt.")
            self.frist = time.monotonic() + FRIST
            if self.nr is None:
                self.nr, self.halt = nr, threading.Event()
                threading.Thread(target=self._fahre, args=(nr, richtung, self.halt)).start()
            return True

    def _fahre(self, nr, richtung, halt):
        name, item = RICHTUNG[richtung]
        fehler, ind = None, None
        try:
            ind = telescopius.Indigo()
            if not _schalte(ind, name, item):
                fehler = "INDIGO hat die Bewegung abgelehnt. " + " ".join(ind.meldungen[-1:])
            gemeldet = time.monotonic()
            while not fehler and not halt.is_set() and time.monotonic() < self.frist:
                ind._lies(0.05, 0.05)
                if time.monotonic() - gemeldet > LEBENSZEICHEN:
                    gemeldet = time.monotonic()
                    _frage(ind, name)
        except telescopius.Fehler as f:
            fehler = str(f)
        # Kannte INDIGO die Montierung gar nicht, wurde auch nichts bewegt.
        bewegt = ind is not None and (MONTIERUNG, name) in ind.werte
        for _ in range(20 if bewegt else 0):  # anhalten, bis INDIGO es bestätigt
            try:
                if ind is None:
                    ind = telescopius.Indigo()
                if _schalte(ind, name, None):
                    break
            except telescopius.Fehler as f:
                fehler = fehler or str(f)
                if ind is not None:
                    ind.s.close()
                ind = None
            time.sleep(0.3)
        else:
            if bewegt:
                fehler = "Die Montierung hat das Anhalten nicht bestätigt!"
                sys.stderr.write(fehler + "\n")
        if ind is not None:
            ind.s.close()
        with self.schloss:
            if fehler:
                self.fehler = {nr: fehler}
            self.vorbei.append(nr)
            self.nr = None


FAHRT = Fahrt()
