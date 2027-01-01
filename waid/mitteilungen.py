# SPDX-License-Identifier: GPL-3.0-only
"""Schickt Mitteilungen über Pushover aufs Handy, auch wenn keine Seite von Waid offen ist.

Hört INDIGO nur zu und stellt nichts um. Schlüssel und Token liegen in STATE_DIRECTORY, nur für Waid lesbar,
und werden dem Browser nie wieder gezeigt."""
import json
import math
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import ereignisse
import kuehlung
import speicher
import telescopius

ADRESSE = "https://api.pushover.net/1"
KAMERA, GUIDER, MONTIERUNG, SKRIPT = "Imager Agent", "Guider Agent", "Mount Agent", "Scripting Agent"
START, ABBRUCH = "AGENT_START_PROCESS", "AGENT_ABORT_PROCESS"
SEQUENZ, STATS, LAGE = (SKRIPT, "SEQUENCE_STATE"), (GUIDER, "AGENT_GUIDER_STATS"), (MONTIERUNG, "AGENT_MOUNT_DISPLAY_COORDINATES_PROPERTY")
FRAGEN = (SEQUENZ, STATS, LAGE, (KAMERA, START), (GUIDER, START), (KAMERA, ABBRUCH), (SKRIPT, ABBRUCH), (KAMERA, "AGENT_IMAGER_STATS"),
          (KAMERA, "AGENT_IMAGER_BATCH"), (KAMERA, "CCD_FRAME_TYPE"), (KAMERA, "CCD_LOCAL_MODE"), (KAMERA, "CCD_TEMPERATURE"), (KAMERA, "CCD_COOLER"),
          (KAMERA, "CCD_COOLER_POWER"), (KAMERA, "CCD_X_CCD_FAN"),
          (KAMERA, "FILTER_CCD_LIST"), (KAMERA, "FILTER_FOCUSER_LIST"), (GUIDER, "FILTER_CCD_LIST"), (MONTIERUNG, "FILTER_MOUNT_LIST"),
          (GUIDER, "CCD_LENS_FOV"), (GUIDER, "AGENT_GUIDER_SETTINGS"), (MONTIERUNG, "MOUNT_TRACKING"), (MONTIERUNG, "MOUNT_SIDE_OF_PIER"), (MONTIERUNG, "MOUNT_PARK"), (KAMERA, "AGENT_PAUSE_PROCESS"),
          (KAMERA, "FOCUSER_POSITION"), (KAMERA, "FOCUSER_TEMPERATURE"))
GERAETE = (((KAMERA, "FILTER_CCD_LIST"), "Die Kamera"), ((MONTIERUNG, "FILTER_MOUNT_LIST"), "Die Montierung"),
           ((GUIDER, "FILTER_CCD_LIST"), "Die Guiding-Kamera"), ((KAMERA, "FILTER_FOCUSER_LIST"), "Der Fokussierer"))
BILDART = {"FLAT": "Flats", "DARKFLAT": "Flatdarks", "DARK": "Darks", "BIAS": "Biases"}
# Kennung: Name, Erklärung, Vorgabe
EREIGNISSE = {
    "stern": ("Leitstern verloren", "Das Guiding misst nicht mehr, oft Wolken oder Tau", "dringend"),
    "guiding": ("Guiding schlecht oder aus", "Während der Aufnahme, Fehler über 2″ im Mittel von 2 min", "wichtig"),
    "stockt": ("Aufnahme steht oder bricht ab", "Nicht, wenn du selbst abbrichst", "dringend"),
    "montierung": ("Montierung in Gefahr", "Nachführung aus, Flip fehlgeschlagen oder überfällig, auch ohne Aufnahme", "dringend"),
    "geraet": ("Gerät getrennt", "Kamera, Montierung oder Fokussierer während der Aufnahme", "dringend"),
    "speicher": ("Speicherziel ausgefallen oder voll", "SD-Karte oder USB-Stick fehlt, oder unter 2 GB frei", "dringend"),
    "indigo": ("INDIGO antwortet nicht", "Während einer Aufnahme länger als 1 min", "dringend"),
    "kamera": ("Kühlung hat ein Problem", "Mehr als 2 °C daneben, zu wenig Reserve, Lüfter oder Kühlung aus", "wichtig"),
    "fokus": ("Autofokus misslungen", "Während der Aufnahme, sie läuft mit dem alten Fokus weiter", "normal"),
    "meridian": ("Meridian und Flip", "15 min vorher und wenn der Flip geschafft ist", "still"),
    "fertig": ("Aufnahmen fertig", "Serie oder Sequenz ist durch", "normal"),
    "bericht": ("Zusammenfassung der Nacht", "Wenn die Nacht vorbei ist: geparkt, 30 min ohne Aufnahme oder beim Herunterfahren", "still"),
    "kuehlung": ("Kühlen oder Aufwärmen fertig", "Auch wenn die Sequenz oder eine Konfiguration kühlt", "still"),
}
TYPEN = {"aus": None, "still": -1, "normal": 0, "wichtig": 1, "dringend": 2}
WIEDERHOLE, HOECHSTENS = 60, 3600   # dringend: jede Minute, höchstens eine Stunde
GILT = 900.0                        # ohne Internet so lange weiter versuchen
RUHE = 60.0                         # so lange muss eine Störung weg sein, bevor sie wieder zählt
SCHLUESSEL = re.compile(r"[A-Za-z0-9]{30}")
MITHOERER = []                      # bekommt jede Mitteilung, auch wenn Pushover aus ist: Kennung, Titel, Text, Art
VERLOREN = re.compile(r"stars? to reappear|No guide stars found|No stars detected", re.I)


def _zahl(x):
    try:
        x = float(x)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def _komma(x, n=1):
    return f"{x:z.{n}f}".replace(".", ",").replace("-", "−")


class Unerreichbar(Exception):
    """Kein Internet oder Pushover gestört, später noch einmal versuchen."""


def rufe(pfad, felder):
    """Schickt etwas an Pushover. Die Antwort nennt bei Fehlern den Grund, nie den Schlüssel."""
    try:
        with urllib.request.urlopen(urllib.request.Request(ADRESSE + pfad, urllib.parse.urlencode(felder).encode()), timeout=15) as r:
            return json.loads(r.read(20000))
    except urllib.error.HTTPError as e:
        with e:
            if e.code >= 500:
                raise Unerreichbar(f"Pushover ist gestört ({e.code}).")
            try:
                f = json.loads(e.read(20000)).get("errors") or []
            except (ValueError, AttributeError):
                f = []
        t = " ".join(map(str, f))[:200]
        if e.code == 429:
            t = "Das Monatskontingent ist aufgebraucht."
        elif "token" in t:
            t = "Das App-Token stimmt nicht."
        elif "user" in t:
            t = "Der Benutzerschlüssel stimmt nicht."
        raise telescopius.Fehler("Pushover hat abgelehnt: " + (t or str(e.code)))
    except (OSError, ValueError) as e:
        raise Unerreichbar(f"Pushover ist nicht erreichbar ({getattr(e, 'reason', e)}).")


class Mitteilungen:
    def __init__(self):
        self.schloss, self.neu, self.aus = threading.RLock(), threading.Event(), threading.Event()
        self.schlange, self.letzte, self.belege, self.ind = [], None, {}, None
        self.vergiss()
        d = self._lies()
        arten = d.get("arten") if isinstance(d.get("arten"), dict) else {}
        self.an, self.nutzer, self.token = d.get("an") is True, str(d.get("nutzer") or ""), str(d.get("token") or "")
        self.arten = {k: arten[k] if arten.get(k) in TYPEN else v[2] for k, v in EREIGNISSE.items()}

    # ---------- Einstellungen ----------
    @staticmethod
    def _datei():
        return os.path.join(telescopius.SICHERUNG, "mitteilungen.json")

    def _lies(self):
        try:
            with open(self._datei(), encoding="utf-8") as f:
                d = json.load(f)
            return d if isinstance(d, dict) else {}
        except (OSError, ValueError):
            return {}

    def stand(self):
        with self.schloss:
            return {"an": self.an, "nutzer": bool(self.nutzer), "token": bool(self.token), "letzte": self.letzte, "wartet": len(self.schlange),
                    "ereignisse": [{"id": k, "name": n, "hilfe": h, "typ": self.arten[k]} for k, (n, h, _) in EREIGNISSE.items()]}

    def stelle(self, d):
        """Übernimmt, was genannt ist. Leere Schlüssel lassen die gespeicherten stehen."""
        arten = d.get("arten", {})
        if not isinstance(arten, dict) or any(k not in EREIGNISSE or not isinstance(v, str) or v not in TYPEN for k, v in arten.items()):
            raise ValueError("arten")
        neu = {}
        for k, name in (("nutzer", "Der Benutzerschlüssel"), ("token", "Das App-Token")):
            v = d.get(k, "")
            if not isinstance(v, str):
                raise ValueError(k)
            if v.strip():
                if not SCHLUESSEL.fullmatch(v.strip()):
                    raise telescopius.Fehler(name + " hat 30 Buchstaben und Ziffern. Bitte noch einmal aus Pushover kopieren.")
                neu[k] = v.strip()
        with self.schloss:
            nutzer, token = neu.get("nutzer", self.nutzer), neu.get("token", self.token)
            an = d.get("an", self.an) is True
            if an and not (nutzer and token):
                raise telescopius.Fehler("Zum Einschalten fehlen noch Benutzerschlüssel und App-Token.")
            alle = {**self.arten, **arten}
            os.makedirs(telescopius.SICHERUNG, exist_ok=True)
            pfad = self._datei()
            with open(os.open(pfad + ".neu", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
                json.dump({"an": an, "nutzer": nutzer, "token": token, "arten": alle}, f)
            os.replace(pfad + ".neu", pfad)
            self.an, self.nutzer, self.token, self.arten = an, nutzer, token, alle
            if not an:
                self.schlange.clear()

    # ---------- Versand ----------
    def _felder(self, typ, titel, text):
        p = TYPEN[typ]
        return {"token": self.token, "user": self.nutzer, "title": titel, "message": text, "priority": p, "timestamp": int(time.time()),
                **({"retry": WIEDERHOLE, "expire": HOECHSTENS} if p == 2 else {})}

    def teste(self):
        with self.schloss:
            if not (self.nutzer and self.token):
                raise telescopius.Fehler("Erst Benutzerschlüssel und App-Token speichern.")
            f = self._felder("normal", "Waid", "Testnachricht. So melden sich die Mitteilungen von Waid.")
        try:
            rufe("/messages.json", f)
        except Unerreichbar as e:
            self._merke(str(e), False)
            raise telescopius.Fehler(str(e) + " Hat der Rechner Internet?")
        except telescopius.Fehler as e:
            self._merke(str(e), False)
            raise
        self._merke("Testnachricht", True)

    def _merke(self, text, gut):
        with self.schloss:
            self.letzte = {"zeit": int(time.time() * 1000), "text": text, "gut": gut}

    def melde(self, k, text, typ=None, dazu=None):
        with self.schloss:
            typ = typ or self.arten[k]
        if TYPEN[typ] is not None:
            for f in MITHOERER:
                f(k, EREIGNISSE[k][0], text, typ)
        with self.schloss:
            if not self.an or TYPEN[typ] is None:
                return
            self.schlange.append({"k": k, "felder": {**self._felder(typ, EREIGNISSE[k][0], text), **(dazu or {})}, "bis": time.monotonic() + GILT, "ab": 0.0})
            del self.schlange[:-20]
        self.neu.set()

    def _entwarne(self, k):
        """Die Störung ist vorbei: nicht weiter klingeln und kurz Bescheid geben."""
        with self.schloss:
            offen = [m for m in self.schlange if m["k"] == k]
            for m in offen:
                m["weg"] = True  # falls sie gerade unterwegs ist
            self.schlange = [m for m in self.schlange if m["k"] != k]
            self._stoppe(self.belege.pop(k, None))
            if offen or self.arten[k] == "aus":
                return
        self.melde(k, "Wieder in Ordnung.", "still")

    def _stoppe(self, beleg):
        """Eine dringende Nachricht nicht länger wiederholen. Verschickt wird das vom Versand, damit das Zuhören nicht stockt."""
        if beleg:
            self.schlange.append({"k": None, "pfad": f"/receipts/{urllib.parse.quote(beleg, safe='')}/cancel.json",
                                  "felder": {"token": self.token}, "bis": time.monotonic() + GILT, "ab": 0.0})
            self.neu.set()

    def verschicke(self):
        """Verschickt, was fällig ist. Ohne Internet bleibt es liegen, bis es nicht mehr gilt."""
        jetzt = time.monotonic()
        with self.schloss:
            self.schlange = [m for m in self.schlange if m["bis"] > jetzt]
            faellig = [m for m in self.schlange if m["ab"] <= jetzt]
        for m in faellig:
            try:
                a = rufe(m.get("pfad", "/messages.json"), m["felder"])
            except Unerreichbar as e:
                m["ab"] = time.monotonic() + 30
                self._merke(str(e), False)
                continue
            except telescopius.Fehler as e:
                self._merke(str(e), False)
                sys.stderr.write(f"Mitteilung: {e}\n")
            else:
                if m["k"]:
                    self._merke(m["felder"]["title"], True)
                if m["k"] and a.get("receipt"):
                    with self.schloss:
                        self._stoppe(str(a["receipt"])) if m.get("weg") else self.belege.update({m["k"]: str(a["receipt"])})
            with self.schloss:
                self.schlange = [x for x in self.schlange if x is not m]

    # ---------- Beobachten ----------
    def vergiss(self):
        self.akt = {}           # Kennung: seit wann, gemeldet, zuletzt gestört
        self.guide, self.weg, self.guidet = [], 0.0, 0.0
        self.auf = self.auf_ende = 0.0
        self.was, self.bild, self.bild_nr, self.sequenz = "", 0.0, None, False
        self.gesehen, self.hatte, self.abbruch = 0.0, set(), {}
        self.flip, self.rampe, self.riss, self.panne, self.ruht = 0.0, None, False, "", 0.0
        self.takt, self.ausgang = 0.0, None  # letzte Prüfung, und wie die letzte Aufnahme ausging

    @staticmethod
    def _busy(w, f):
        return w.get(f, {}).get("state") == "Busy"

    @staticmethod
    def _i(w, f, i):
        return w.get(f, {}).get("items", {}).get(i)

    def ereignis(self, ind, f):
        """Nach jeder Nachricht von INDIGO."""
        w, jetzt, buch = ind.werte, time.monotonic(), ereignisse.BUCH
        for t in ind.meldungen:
            if flip := re.search(r"Meridian flip (failed|started|finished)", t, re.I):
                buch.schreibe("flip", zustand={"failed": "fehler", "started": "start", "finished": "fertig"}[flip[1].lower()])
            buch.fokus_fehl = buch.fokus_fehl or bool(re.search("Focusing failed", t, re.I))
            if re.search(r"Meridian flip (failed|started)", t, re.I):
                self.flip = jetzt if "failed" in t.lower() else 0.0
            if self.auf and re.search("Meridian flip finished", t, re.I):
                self.melde("meridian", "Der Meridian-Flip ist geschafft, es geht auf der anderen Seite weiter.")
            elif self.auf and re.search("Focusing failed", t, re.I):
                self.melde("fokus", "Der Autofokus ist misslungen. Die Aufnahme läuft mit dem alten Fokus weiter.")
            elif self.auf and self.sequenz and re.search("Recovered from failure at recovery point", t, re.I):
                self.panne = self.zuletzt or "unbekannt"
                text = f"Die Sequenz hört nach einem Fehler vorzeitig auf: {self.panne}"
                buch.schreibe("stoerung", kennung="stockt", text=text)
                self.melde("stockt", text)
            self.zuletzt = t.strip()[:150]
            if re.search("Guiding recovered", t, re.I):
                self.weg = 0.0
            elif self._busy(w, (GUIDER, START)) and VERLOREN.search(t) and self._i(w, (KAMERA, START), "FOCUSING") is not True:
                self.weg = self.weg or jetzt
        del ind.meldungen[:]
        buch.wechsel(w, f)
        if f in ((KAMERA, ABBRUCH), (SKRIPT, ABBRUCH)) and w.get(f, {}).get("neu"):
            self.abbruch[f[0]] = jetzt
        elif f == STATS and f in w and self._busy(w, (GUIDER, START)):
            i = w[f]["items"]
            nr = _zahl(i.get("FRAME"))
            if _zahl(i.get("PHASE")) != 0 or not nr or self.guide and self.guide[-1][3] == nr:
                return
            bogen = (_zahl(self._i(w, (GUIDER, "CCD_LENS_FOV"), "PIXEL_SCALE_WIDTH")) or 0) > 0
            ra, dec = _zahl(i.get("DRIFT_RA_S")), _zahl(i.get("DRIFT_DEC_S"))
            wert = math.hypot(ra, dec) if bogen and None not in (ra, dec) and not _zahl(i.get("DITHERING")) else None
            self.guide, self.weg = [g for g in self.guide if jetzt - g[0] < 130] + [(jetzt, wert, 0, nr)], 0.0
        elif f == (KAMERA, "AGENT_IMAGER_STATS") and f in w:
            nr = self._i(w, f, "FRAME"), self._i(w, f, "PHASE")
            if nr != self.bild_nr:
                self.bild_nr, self.bild = nr, jetzt

    def _aufnahme(self, w, jetzt):
        """Verfolgt Beginn und Ende einer Aufnahme und meldet, wie sie ausging."""
        seq = self._busy(w, SEQUENZ)
        an = seq or self._busy(w, (KAMERA, START)) and any(self._i(w, (KAMERA, START), i) is True for i in ("EXPOSURE", "STREAMING"))
        if an:
            neu, vorher = not self.auf, self.was
            if neu:
                self.auf, self.sequenz, self.bild, self.abbruch, self.panne, self.ausgang = jetzt, seq, jetzt, {}, "", None
            self.sequenz, self.auf_ende, self.riss = self.sequenz or seq, 0.0, False
            art = next((n for k, n in BILDART.items() if self._i(w, (KAMERA, "CCD_FRAME_TYPE"), k) is True), None)
            self.was = art or str(self._i(w, (KAMERA, "CCD_LOCAL_MODE"), "OBJECT") or "")
            if neu:
                serie = {} if seq else {k: _zahl(self._i(w, (KAMERA, "AGENT_IMAGER_BATCH"), n)) for k, n in (("belichtung", "EXPOSURE"), ("anzahl", "COUNT"))}
                ereignisse.BUCH.schreibe("aufnahme_start", was="Sequenz" if seq else "Serie", objekt=self.was or None, **serie)
            elif self.was != vorher and self.was:
                ereignisse.BUCH.schreibe("objekt", objekt=self.was)
            return True
        if not self.auf:
            return False
        self.auf_ende = self.auf_ende or jetzt
        if jetzt - self.auf_ende < 5:
            return True
        quelle = SKRIPT if self.sequenz else KAMERA
        zustand = w.get(SEQUENZ if self.sequenz else (KAMERA, START), {}).get("state")
        lang, was = self.auf_ende - self.auf, f" ({self.was})" if self.was else ""
        ende = "unbekannt" if self.riss else "abgebrochen" if quelle in self.abbruch else "fehler" if zustand == "Alert" else "vorzeitig" if self.panne else "fertig"
        self.ausgang = None if ende == "fertig" and lang <= 60 else {"ergebnis": ende, "um": int(time.time() * 1000), "was": self.was, "sequenz": bool(self.sequenz)}
        ereignisse.BUCH.schreibe("aufnahme_ende", was="Sequenz" if self.sequenz else "Serie", objekt=self.was or None, ergebnis=ende, minuten=round(lang / 60, 1),
                                 bilder=None if self.sequenz else _zahl(self._i(w, (KAMERA, "AGENT_IMAGER_STATS"), "FRAME")))
        if self.riss:  # INDIGO war weg, wie es ausging, weiß niemand
            self.melde("stockt", "INDIGO ist wieder da, aber es läuft keine Aufnahme mehr." + self._parkstand(w))
            self.riss = False
        elif zustand == "Alert" and quelle not in self.abbruch:
            self.melde("stockt", ("Die Sequenz" if self.sequenz else "Die Aufnahme") + was + " ist mit einem Fehler abgebrochen." + self._parkstand(w))
        elif zustand == "Ok" and quelle not in self.abbruch and lang > 60:
            n = _zahl(self._i(w, (KAMERA, "AGENT_IMAGER_STATS"), "FRAME"))
            self.melde("fertig", ("Die Sequenz" + was + (" ist nach einem Fehler vorzeitig beendet." if self.panne else " ist durch.") + self._parkstand(w) if self.sequenz else f"{int(n or 0)} Bilder{was} sind aufgenommen."))
        self.auf = 0.0
        return False

    def _parkstand(self, w):
        x = self._i(w, (MONTIERUNG, "MOUNT_PARK"), "PARKED")
        folgt = " und führt weiter nach" if self._i(w, (MONTIERUNG, "MOUNT_TRACKING"), "ON") is True else ""
        return "" if x is None else " Die Montierung ist geparkt." if x is True else f" Die Montierung ist nicht geparkt{folgt}."

    def _meridian(self, w, zeit):
        """Führt die Montierung über den Meridian nach? Das zählt auch ohne Aufnahme, etwa nach einem Abbruch: Dann flippt und parkt niemand mehr."""
        i, l = lambda *a: self._i(w, *a), []  # noqa: E731
        dec, ha, bis = (_zahl(i(LAGE, n)) for n in ("DEC_JNOW", "HA", "TIME_TO_TRANSIT"))
        west = i((MONTIERUNG, "MOUNT_SIDE_OF_PIER"), "WEST") is True
        if dec is None or abs(dec) >= 85 or i((MONTIERUNG, "MOUNT_TRACKING"), "ON") is not True:
            return l
        if bis is not None and 0 < bis < .25 and (self.auf or west):
            l.append(("meridian", 0, f"Das Ziel geht in {max(1, round(bis * 60))} min durch den Meridian."))
        if ha is not None and west and .5 + zeit / 3600 < ha < 8:
            l.append(("montierung", 60, f"Seit {round(ha * 60)} min hinter dem Meridian, aber kein Flip."))
        return l

    def stoerungen(self, w, jetzt):
        """Was gerade nicht stimmt: Kennung, Wartezeit in Sekunden, Text."""
        i = lambda *a: self._i(w, *a)  # noqa: E731
        auf, l = self._aufnahme(w, jetzt), []
        sp = speicher.stand()
        if sp.get("verloren"):
            l.append(("speicher", 0, f"{ {'sd': 'Die SD-Karte', 'usb': 'Der USB-Stick'}.get(sp['verloren'].get('medium'), 'Das Medium')} fehlt. INDIGO speichert intern weiter."))
        elif auf and sp["da"]:
            z = sp.get("ziele", {}).get(sp.get("aktiv"), {})
            if z.get("problem"):
                l.append(("speicher", 0, z["problem"]))
            elif z.get("frei") is not None and z["frei"] < 2e9:
                l.append(("speicher", 0, "Auf dem Speicherziel sind weniger als 2 GB frei."))
        if self.flip and jetzt - self.flip < 1800:
            l.append(("montierung", 0, "Der Meridian-Flip ist fehlgeschlagen."))
        guidet = self._busy(w, (GUIDER, START))
        self.guidet = (self.guidet or jetzt) if guidet else 0.0
        if not guidet:
            self.guide, self.weg = [], 0.0
        if not auf:
            self.hatte.clear()
            return l + self._meridian(w, 0)
        for f, name in GERAETE:
            if any(v is True for k, v in w.get(f, {}).get("items", {}).items() if k != "NONE"):
                self.hatte.add(f)
            elif f in self.hatte:
                l.append(("geraet", 5, name + " ist nicht mehr verbunden."))
        licht = i((KAMERA, "CCD_FRAME_TYPE"), "LIGHT") is not False or self.sequenz
        phase, zeit = _zahl(i((KAMERA, "AGENT_IMAGER_STATS"), "PHASE")), _zahl(i((KAMERA, "AGENT_IMAGER_BATCH"), "EXPOSURE")) or 0
        # Während des Flips ruht die Serie, und das Guiding ist aus. Zu lang ist er, wenn er 10 min hinter dem Meridian nicht zum Ende kommt.
        flippt = self._busy(w, (KAMERA, "AGENT_PAUSE_PROCESS")) and i((KAMERA, "AGENT_PAUSE_PROCESS"), "PAUSE_AFTER_TRANSIT") is True
        if flippt:
            self.bild, stunde = jetzt, _zahl(i(LAGE, "HA"))
            if stunde is None or not 0 <= stunde < 12:
                self.ruht = 0.0
            self.ruht = self.ruht or (jetzt if stunde is not None and 0 <= stunde < 12 else 0.0)
            if self.ruht and jetzt - self.ruht > 600:
                l.append(("stockt", 60, "Der Meridian-Flip kommt nicht zum Ende."))
        else:
            self.ruht = 0.0
        if phase == 3 and jetzt - self.bild > zeit * 1.5 + 120:
            l.append(("stockt", 0, f"Seit {int((jetzt - self.bild) / 60)} min kein neues Bild."))
        k, t, soll = i((KAMERA, "CCD_COOLER"), "ON"), _zahl(i((KAMERA, "CCD_TEMPERATURE"), "TEMPERATURE")), _zahl(w.get((KAMERA, "CCD_TEMPERATURE"), {}).get("soll", {}).get("TEMPERATURE"))
        if k is True and None not in (t, soll) and abs(t - soll) > 2 and not kuehlung.RAMPE.stand()["laeuft"]:
            l.append(("kamera", 300, f"Der Sensor steht bei {_komma(t)} °C, Ziel sind {_komma(soll, 0)} °C."))
        voll = _zahl(i((KAMERA, "CCD_COOLER_POWER"), "POWER"))
        if k is True and voll is not None and voll > kuehlung.VOLL and not kuehlung.RAMPE.stand()["laeuft"]:
            l.append(("kamera", 600, f"Die Kühlleistung liegt bei {voll:.0f} %, das lässt wenig Reserve."))
        if k is True and _zahl(i((KAMERA, "CCD_X_CCD_FAN"), "FAN_SPEED")) == 0:
            l.append(("kamera", 60, "Der Kameralüfter ist aus, obwohl gekühlt wird."))
        if not self.auf:
            self.gekuehlt = False
        self.gekuehlt = self.gekuehlt or k is True
        if self.auf and self.gekuehlt and k is False and not kuehlung.RAMPE.stand()["laeuft"]:  # Aufwärmen am Ende ist gewollt
            l.append(("kamera", 60, "Die Kühlung ist während der Aufnahme ausgegangen."))
        if not licht:
            return l
        nimmt = i((KAMERA, START), "EXPOSURE") is True and self._busy(w, (KAMERA, START)) and phase == 3 and not flippt
        if guidet:
            s = GUIDER, "AGENT_GUIDER_SETTINGS"
            takt = (_zahl(i(s, "EXPOSURE")) or 1) + (_zahl(i(s, "DELAY")) or 0)
            letzt = self.guide[-1][0] if self.guide else self.weg or jetzt
            if self.weg and jetzt - self.weg > 20 or self.guide and _zahl(i(STATS, "PHASE")) == 0 and jetzt - letzt > 30 + 3 * takt:
                l.append(("stern", 0, f"Seit {int(jetzt - min(letzt, self.weg or letzt))} s keine Messung. Wolken oder Tau?"))
            else:
                g = [x for z, x, *_ in self.guide if x is not None and jetzt - z < 120]
                if len(g) > 20 and jetzt - self.guidet > 180:
                    rms = math.sqrt(sum(x * x for x in g) / len(g))
                    if rms > 2:
                        l.append(("guiding", 30, f"Guiding-Fehler {_komma(rms)}″ im Mittel der letzten 2 min."))
        elif nimmt and self.hat_guidet:
            l.append(("guiding", 60, "Das Guiding läuft nicht mehr, die Aufnahme schon."))
        if nimmt and i((MONTIERUNG, "MOUNT_TRACKING"), "OFF") is True:
            l.append(("montierung", 15, "Die Nachführung ist aus, die Aufnahme läuft."))
        return l + self._meridian(w, zeit)

    @property
    def hat_guidet(self):
        """Ohne Guiding aufzunehmen ist erlaubt. Eine Störung ist erst, wenn es während der Aufnahme lief und dann ausging."""
        return bool(self.auf) and self.lief

    def pruefe(self, w, jetzt=None):
        jetzt = jetzt or time.monotonic()
        if not self.auf:
            self.lief = False
        l = self.stoerungen(w, jetzt)
        self.lief = self.lief or bool(self.auf) and bool(self.guidet)
        self.gesehen = jetzt if self.auf else 0.0
        self._werte(l, jetzt)
        r = kuehlung.RAMPE.stand()
        if r["laeuft"] and not self.rampe:
            ereignisse.BUCH.schreibe("kuehlung", zustand="start", text=r.get("text"))
        elif self.rampe and not r["laeuft"]:
            ereignisse.BUCH.schreibe("kuehlung", zustand={"fertig": "fertig", "fehler": "fehler"}.get(r.get("phase"), "ende"), text=r.get("text"))
        if self.rampe and self.rampe != r.get("phase") and not r["laeuft"]:
            if r.get("phase") == "fertig":
                self.melde("kuehlung", r["text"])
            elif r.get("phase") == "fehler":
                self.melde("kamera", r["text"])
        self.rampe = r.get("phase") if r["laeuft"] else None

    def _werte(self, l, jetzt):
        """Jede Störung meldet sich einmal, erst nach ihrer Wartezeit und danach erst wieder, wenn sie RUHE Sekunden weg war."""
        da = {}
        for k, warte, text in l:
            da.setdefault((k, re.sub(r"[\d,−]+", "", text)), (warte, text))  # die Zahlen darin laufen mit
        for s, (warte, text) in da.items():
            a = self.akt.setdefault(s, {"seit": jetzt, "gemeldet": False})
            a["zuletzt"], a["text"] = jetzt, text
            if not a["gemeldet"] and jetzt - a["seit"] >= warte:
                a["gemeldet"] = True
                ereignisse.BUCH.schreibe("hinweis" if s[0] == "meridian" else "stoerung", kennung=s[0], text=text)
                self.melde(s[0], text)
        for s in [s for s, a in self.akt.items() if s not in da and (not a["gemeldet"] or jetzt - a["zuletzt"] > RUHE)]:
            if self.akt.pop(s)["gemeldet"] and s[0] != "meridian" and not any(x[0] == s[0] for x in self.akt):
                ereignisse.BUCH.schreibe("entwarnung", kennung=s[0])
                self._entwarne(s[0])

    def offen(self):
        """Die Störungen, die gerade gemeldet sind."""
        return list(dict.fromkeys(a["text"] for a in list(self.akt.values()) if a.get("gemeldet") and a.get("text")))

    lief, gekuehlt, zuletzt = False, False, ""

    def starte(self):
        for ziel in (self._lauf, self._versand):
            threading.Thread(target=ziel, daemon=True).start()

    def _versand(self):
        while not self.aus.is_set():
            self.neu.wait(30)
            self.neu.clear()
            try:
                self.verschicke()
            except Exception as e:  # noqa: BLE001  der Versand darf nicht für immer verstummen
                sys.stderr.write(f"Mitteilungen verschicken: {type(e).__name__}\n")

    def _lauf(self):
        while not self.aus.is_set():
            ind = None
            try:
                ind = telescopius.Indigo()
                ind.bei = lambda f: self.ereignis(ind, f)
                gefragt = 0.0
                while not self.aus.is_set():
                    if time.monotonic() - gefragt >= 2:  # INDIGO trennt, wer 5 s lang nichts sendet
                        gefragt = time.monotonic()
                        for f in FRAGEN:
                            if f == (KAMERA, START) or f not in ind.werte:
                                ind._sende({"getProperties": {"version": 512, "client": "Waid", "device": f[0], "name": f[1]}})
                    ind._lies(1, 1, lambda: False)
                    if (KAMERA, START) in ind.werte:
                        self._werte_weg()
                        if self.ind is None:
                            ereignisse.BUCH.schreibe("indigo", zustand="verbunden")
                        self.ind, self.takt = ind, time.monotonic()
                        self.pruefe(ind.werte)
            except telescopius.Fehler:
                pass
            except Exception as e:  # noqa: BLE001
                sys.stderr.write(f"Mitteilungen: {e!r}\n")
            if self.ind is not None:
                ereignisse.BUCH.schreibe("indigo", zustand="getrennt")
            self.ind = None
            if ind is not None:
                ind.s.close()
            self.riss = bool(self.auf)
            if self.gesehen and time.monotonic() - self.gesehen > 60 and "indigo" not in self.akt:
                text = "Seit über 1 min keine Verbindung. Ob die Aufnahme weiterläuft, ist unklar."
                self.akt["indigo"] = {"gemeldet": True, "text": text}
                ereignisse.BUCH.schreibe("stoerung", kennung="indigo", text=text)
                self.melde("indigo", text)
            self.aus.wait(5)

    def _werte_weg(self):
        if self.akt.pop("indigo", None) is not None:
            ereignisse.BUCH.schreibe("entwarnung", kennung="indigo")
            self._entwarne("indigo")


MITTEILUNGEN = Mitteilungen()
