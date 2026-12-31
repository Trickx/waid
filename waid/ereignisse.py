# SPDX-License-Identifier: GPL-3.0-only
"""Das Ereignisbuch: eine Datei je Nacht, eine Zeile JSON je Ereignis, zum Nachlesen und Auswerten.

Jede Zeile hat „zeit“ und „art“, der Rest hängt von der Art ab. Was unbekannt ist, fehlt. Geschrieben wird in STATE_DIRECTORY,
speicher_helfer.py legt daneben eine Kopie zu den anderen Protokollen auf das Speicherziel. Arten:
waid, indigo, aufnahme_start, objekt, bild, aufnahme_ende, autofokus, guiding, flip, platesolve, montierung, kuehlung, hinweis, stoerung, entwarnung."""
import datetime
import json
import os
import re
import sys
import threading

import speicher
import telescopius

KAMERA, GUIDER, MONTIERUNG, START = "Imager Agent", "Guider Agent", "Mount Agent", "AGENT_START_PROCESS"
BEHALTE = 30  # Nächte auf dem Rechner, die Kopien auf dem Speicherziel bleiben
NAME = re.compile(r"ereignisse_\d{4}-\d\d-\d\d\.jsonl")


class Buch:
    def __init__(self):
        self.schloss, self.geklagt = threading.Lock(), False
        self.vorher, self.fokus_fehl = {}, False
        self.mithoerer = []  # bekommt jedes Ereignis: Art und Angaben

    @staticmethod
    def ordner():
        return os.path.join(telescopius.SICHERUNG, "ereignisse")

    def schreibe(self, art, zeitpunkt=None, **was):
        """Hängt ein Ereignis an. Geht das nicht, läuft die Überwachung trotzdem weiter."""
        if speicher.stand().get("protokolle") is False:
            return
        zeit = (datetime.datetime.fromtimestamp(zeitpunkt) if zeitpunkt else datetime.datetime.now()).astimezone()
        name = f"ereignisse_{(zeit - datetime.timedelta(hours=12)):%Y-%m-%d}.jsonl"  # eine Nacht geht von Mittag bis Mittag
        zeile = json.dumps({"zeit": zeit.isoformat(timespec="seconds"), "art": art, **{k: v for k, v in was.items() if v is not None}}, ensure_ascii=False)
        try:
            with self.schloss:
                ordner = self.ordner()
                os.makedirs(ordner, exist_ok=True)
                neu = not os.path.exists(os.path.join(ordner, name))
                with open(os.path.join(ordner, name), "a", encoding="utf-8") as f:
                    f.write(zeile + "\n")
                if neu:
                    for alt in sorted(n for n in os.listdir(ordner) if NAME.fullmatch(n))[:-BEHALTE]:
                        os.remove(os.path.join(ordner, alt))
            self.geklagt = False
        except OSError as e:
            if not self.geklagt:  # nicht bei jedem Ereignis
                sys.stderr.write(f"Ereignisbuch: {e}\n")
            self.geklagt = True
        for f in self.mithoerer:
            f(art, was)

    def bild(self, d):
        """Ein fertiges Light mit dem, was die Bildkontrolle gemessen hat, und dem Stand der Anlage dabei."""
        hfd, masstab = d.get("groesse"), d.get("masstab")
        self.schreibe("bild", d["t"] / 1000, objekt=d.get("objekt"), belichtung=d.get("zeit"), filter=d.get("filtername") or d.get("filter") or None, gain=d.get("gain"),
                      hfd_px=hfd, hfd_bogensekunden=round(hfd * masstab, 2) if hfd and masstab else None, sterne=d.get("sterne"), himmel=d.get("himmel"),
                      drift_px=d.get("versatz"), rms=d.get("rms"), rms_ra=d.get("rms_ra"), rms_dec=d.get("rms_dec"), sensor=d.get("sensor"),
                      fokus=d.get("fokus"), fokustemperatur=d.get("fokustemperatur"), pier=d.get("pier"), datei=d.get("datei"), fehler=d.get("fehler"))

    def _anders(self, was, neu):
        """Hat sich etwas geändert? Beim ersten Mal nur, wenn es gerade läuft."""
        alt, self.vorher[was] = self.vorher.get(was), neu
        return neu if alt is None else neu != alt

    def wechsel(self, w, f):
        """Nach jeder Nachricht von INDIGO: Autofokus, Guiding, Parken und Nachführung."""
        if f not in w:
            return  # unbekannt, etwa weil die Verbindung gerade abriss
        busy, i = w[f].get("state") == "Busy", w[f].get("items", {})
        if f == (KAMERA, START):
            an = busy and i.get("FOCUSING") is True
            if self._anders("fokus", an):
                wert = lambda n, k: w.get((KAMERA, n), {}).get("items", {}).get(k)  # noqa: E731
                self.schreibe("autofokus", zustand="start" if an else "fehler" if self.fokus_fehl or w[f].get("state") == "Alert" else "fertig",
                              position=wert("FOCUSER_POSITION", "POSITION"), temperatur=wert("FOCUSER_TEMPERATURE", "TEMPERATURE"))
                self.fokus_fehl = False  # auch beim Start, eine späte Meldung gehört zum vorigen
        elif f == (GUIDER, START):
            if self._anders("guiding", busy):
                self.schreibe("guiding", zustand="start" if busy else "ende")
        elif f == (MONTIERUNG, "MOUNT_PARK"):
            if not busy and isinstance(i.get("PARKED"), bool) and self._anders("geparkt", i["PARKED"]):
                self.schreibe("montierung", zustand="geparkt" if i["PARKED"] else "entparkt")
        elif f == (MONTIERUNG, "MOUNT_TRACKING"):
            if not busy and isinstance(i.get("ON"), bool) and self._anders("folgt", i["ON"]):
                self.schreibe("montierung", zustand="Nachführung an" if i["ON"] else "Nachführung aus")


BUCH = Buch()
