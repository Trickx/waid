# SPDX-License-Identifier: GPL-3.0-only
"""Übernimmt ein Ziel aus Telescopius (Custom URL) in INDIGO, ohne die Montierung zu bewegen.

Geschrieben werden nur zwei Dinge: das Ziel des Solvers und der Text einer gespeicherten Sequenz.
Beides löst keine Bewegung aus. Nur Python-Standardbibliothek.
"""
import json
import math
import os
import re
import socket
import sys
import time

INDIGO = (os.environ.get("INDIGO_HOST", "127.0.0.1"), int(os.environ.get("INDIGO_PORT", "7624")))
SICHERUNG = os.environ.get("STATE_DIRECTORY") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sicherung")
SCRIPTING = "Scripting Agent"
GUIDER = "Guider Agent"
SOLVER = ("Platesolver Agent", "Astrometry Agent", "ASTAP Agent")
ZIEL_EIGENSCHAFT = "AGENT_PLATESOLVER_GOTO_SETTINGS"
SKRIPT = re.compile(r"AGENT_SCRIPTING_SCRIPT_\d+$")
EIGEN = re.compile(r"(#SEQUENCE\s+)?Waid\b")  # andere Sequenzen gehen Waid nichts an
ZAHL = r"[+-]?\d+\.?\d*"
# Nur aktive Bausteine: Zeilen, die mit // beginnen, bleiben unberührt.
GOTO = re.compile(r"^(?P<vor>[^\S\n]*sequence\.(?:precise_goto\(\s*%s\s*,\s*|slew\(\s*))(?P<ra>%s)\s*,\s*(?P<dec>%s)(?P<nach>\s*\);)"
                  % (ZAHL, ZAHL, ZAHL), re.M)
# Warten auf die Zielhöhe und Abbruch darunter nennen das Ziel ein zweites Mal: Höhe, RA, Dec.
HOEHE = re.compile(r"^(?P<vor>[^\S\n]*sequence\.(?:wait_until_target_altitude_above|break_if_target_altitude_below)\(\s*%s\s*,\s*)"
                   r"(?P<ra>%s)\s*,\s*(?P<dec>%s)(?P<nach>\s*\);)" % (ZAHL, ZAHL, ZAHL), re.M)
DITHERN = re.compile(r"^[^\S\n]*sequence\.(?:en|dis)able_dithering\(", re.M)
GUIDING = re.compile(r"^[^\S\n]*sequence\.start_guiding\w*\(", re.M)
OBJEKT = re.compile(r'^([^\S\n]*sequence\.set_object_name\()"(?:[^"\\]|\\.)*"(\s*\);)', re.M)


KEINE_ZAHL = re.compile(r"[-+]?(?:nan|inf(?:inity)?)\b(?:\([^)]*\))?(?=\s*[,}\]])", re.I)  # so schreibt INDIGO einen ungültigen Messwert, JSON kennt das nicht
ANFANG = re.compile(r'\{\s*"(?:(?:def|set|new)[A-Za-z]+Vector|deleteProperty|message)"\s*:')
GEMELDET = set()  # jede unlesbare Eigenschaft steht nur einmal im Protokoll


class Fehler(Exception):
    pass


def _melde_unlesbar(text, was):
    """Hält fest, welche Eigenschaft INDIGO unlesbar geschickt hat."""
    wo = ".".join((re.findall(rf'"{k}"\s*:\s*"([^"]*)"', text) or ["?"])[0] for k in ("device", "name"))
    if wo not in GEMELDET and len(GEMELDET) < 100:
        GEMELDET.add(wo)
        sys.stderr.write(f"INDIGO: {wo} {was}\n")


class Indigo:
    """Kurze Verbindung zum INDIGO-Server über das JSON-Protokoll."""

    def __init__(self):
        try:
            self.s = socket.create_connection(INDIGO, 4)
        except OSError as e:
            raise Fehler(f"Der INDIGO-Server antwortet nicht ({e}).")
        self.puffer, self.werte, self.meldungen = "", {}, []
        self.rest = b""
        self.bei = None  # wird nach jeder Nachricht mit (Gerät, Eigenschaft) gerufen

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.s.close()

    def _sende(self, nachricht):
        try:
            # Umlaute im Klartext: INDIGO liest „\u00f6“ nicht als ö, sondern speichert „u00f6“.
            self.s.sendall(json.dumps(nachricht, ensure_ascii=False).encode() + b"\n")
        except OSError as e:
            raise Fehler(f"Die Verbindung zum INDIGO-Server ist abgebrochen ({e}).")

    def _lies(self, ruhe, hoechstens, fertig=None):
        ende = time.monotonic() + hoechstens
        while time.monotonic() < ende:
            self.s.settimeout(max(0.05, min(ruhe, ende - time.monotonic())))
            try:
                daten = self.s.recv(65536)
            except (socket.timeout, TimeoutError):
                if fertig is None:
                    return
                continue
            except OSError as e:
                raise Fehler(f"Die Verbindung zum INDIGO-Server ist abgebrochen ({e}).")
            if not daten:
                raise Fehler("Der INDIGO-Server hat die Verbindung beendet.")
            self._nimm(daten)
            if fertig and fertig():
                return

    def _nimm(self, daten):
        daten = self.rest + daten
        # Ein Umlaut kann auf zwei Pakete verteilt sein.
        text = daten.decode("utf-8", "ignore") if len(daten) < 4 else None
        if text is None:
            for ab in range(4):
                try:
                    text, self.rest = daten[:len(daten) - ab].decode(), daten[len(daten) - ab:]
                    break
                except UnicodeDecodeError:
                    continue
            else:
                text, self.rest = daten.decode("utf-8", "replace"), b""
        else:
            self.rest = b""
        self.puffer += text
        dekoder = json.JSONDecoder(strict=False)
        while True:
            self.puffer = self.puffer.lstrip(" \r\n\t\0")
            try:
                objekt, ende = dekoder.raw_decode(self.puffer)
            except json.JSONDecodeError as e:
                if self._repariere(e):
                    continue
                return
            self.puffer = self.puffer[ende:]
            for art, v in objekt.items():
                if not isinstance(v, dict):
                    if art == "message":
                        self.meldungen.append(str(v))
                        if self.bei:
                            self.bei((None, None))
                    continue
                if v.get("message"):
                    self.meldungen.append(str(v["message"]))
                schluessel = (v.get("device"), v.get("name"))
                if art.startswith("def"):
                    self.werte[schluessel] = {"state": v.get("state"),
                                              "items": {i["name"]: i.get("value") for i in v.get("items", [])},
                                              "soll": {i["name"]: i["target"] for i in v.get("items", []) if "target" in i}}
                elif art.startswith("set") and schluessel in self.werte:
                    alt = self.werte[schluessel]
                    alt["state"] = v.get("state", alt["state"])
                    alt["neu"] = True
                    for i in v.get("items", []):
                        if "value" in i:
                            alt["items"][i["name"]] = i["value"]
                        if "target" in i:
                            alt["soll"][i["name"]] = i["target"]
                elif art == "deleteProperty":
                    for k in [k for k in self.werte if k[0] == schluessel[0] and schluessel[1] in (None, k[1])]:
                        del self.werte[k]
                if self.bei:
                    self.bei(schluessel)

    def _repariere(self, e):
        """Ist die Nachricht unlesbar und nicht nur unvollständig, geht es ohne sie weiter. Sonst hinge alles Folgende dahinter fest."""
        p = self.puffer
        m = KEINE_ZAHL.match(p, e.pos)
        if m:
            _melde_unlesbar(p[:e.pos], "hat einen ungültigen Zahlenwert, er gilt als unbekannt.")
            self.puffer = p[:e.pos] + "null" + p[m.end():]
            return True
        if e.msg.startswith("Unterminated") or len(p) - e.pos < 16:
            return False  # der Rest kommt noch
        m = ANFANG.search(p, 1)
        if m:
            _melde_unlesbar(p[:m.start()], "war unlesbar und wird übergangen.")
            self.puffer = p[m.start():]
        return bool(m)

    def lade(self):
        for geraet in (SCRIPTING,) + SOLVER:
            self._sende({"getProperties": {"version": 512, "client": "Waid", "device": geraet}})
        self._sende({"getProperties": {"version": 512, "client": "Waid", "device": GUIDER, "name": "AGENT_GUIDER_SETTINGS"}})
        self._lies(0.5, 5)

    def schreibe(self, art, geraet, name, items):
        # Sicherheitsnetz: alles andere, vor allem jede Mount-Eigenschaft, ist hier verboten.
        if not (name == ZIEL_EIGENSCHAFT and geraet in SOLVER or geraet == SCRIPTING and SKRIPT.match(name)):
            raise Fehler(f"Schreiben auf {geraet}.{name} ist nicht erlaubt.")
        eintrag = self.werte.get((geraet, name))
        if eintrag is None:
            raise Fehler(f"{geraet}.{name} gibt es nicht mehr.")
        eintrag["neu"] = False
        self.meldungen.clear()
        self._sende({f"new{art}Vector": {"device": geraet, "name": name,
                                         "items": [{"name": n, "value": w} for n, w in items.items()]}})
        self._lies(0.2, 5, lambda: self.werte.get((geraet, name), {}).get("neu")
                   and self.werte[(geraet, name)]["state"] != "Busy")
        eintrag = self.werte.get((geraet, name), {})
        # INDIGO meldet nur Änderungen: Steht der Wert schon so da, bleibt die Antwort aus.
        schon = eintrag.get("state") == "Ok" and all(
            abs(eintrag["items"].get(n, math.inf) - w) < 1e-6 if art == "Number" else eintrag["items"].get(n) == w for n, w in items.items())
        if not (eintrag.get("neu") or schon) or eintrag.get("state") == "Alert":
            raise Fehler("INDIGO hat die Änderung nicht bestätigt. " + " ".join(self.meldungen[-2:]))
        return eintrag["items"]


def dezimal(wert, stellen=6):
    # A1 liest nur schlichte Dezimalzahlen, keine Exponenten.
    t = f"{wert:.{stellen}f}".rstrip("0").rstrip(".")
    return "0" if t in ("-0", "") else t


def lies_ziel(q):
    def zahl(name, von, bis, pflicht=True):
        roh = q.get(name, "").strip()
        if not roh and not pflicht:
            return None
        try:
            w = float(roh)
        except ValueError:
            raise Fehler(f"„{name}“ fehlt oder ist keine Zahl. Bitte die Custom URL in Telescopius prüfen.")
        if not math.isfinite(w) or not von <= w <= bis:
            raise Fehler(f"„{name}“ liegt außerhalb von {von} bis {bis}.")
        return w
    name = re.sub(r"[\x00-\x1f\x7f]", " ", q.get("name", "")).strip()[:80]
    return {"name": name or "Ohne Namen", "ra": zahl("ra", 0, 24) % 24, "dec": zahl("dec", -90, 90),
            "pa": zahl("pa", -360, 360, pflicht=False)}


def dateiname(name):
    """Objektname für Dateinamen: ohne Zeichen, die in Pfaden stören."""
    return re.sub(r"\s+", "_", re.sub(r'[\\/:*?"<>|%\']', " ", name).strip()) or "Ziel"


def lage(ind):
    """Fasst zusammen, was die Seite über INDIGO wissen muss."""
    w = ind.werte
    solver = next((s for s in SOLVER if (s, ZIEL_EIGENSCHAFT) in w), None)
    erg = {"solver": solver, "stellen": [], "sperre": None}
    guiding = w.get((GUIDER, "AGENT_GUIDER_SETTINGS"), {}).get("items", {})
    erg["dithern"] = (float(guiding.get("DITHERING_MAX_AMOUNT") or 1), float(guiding.get("DITHERING_SETTLE_TIME_LIMIT") or 60))
    if (SCRIPTING, "AGENT_SCRIPTING_ADD_SCRIPT") not in w:
        erg["sperre"] = "Der Scripting Agent ist auf dem INDIGO-Server nicht geladen."
    if w.get((SCRIPTING, "SEQUENCE_STATE"), {}).get("state") == "Busy":
        erg["sperre"] = "Gerade läuft eine Sequenz. Das Ziel lässt sich erst danach ändern."
    if solver:
        if w.get((solver, "AGENT_START_PROCESS"), {}).get("state") == "Busy":
            erg["sperre"] = erg["sperre"] or "Der Solver arbeitet gerade. Bitte kurz warten."
        epoche = w.get((solver, "AGENT_PLATESOLVER_HINTS"), {}).get("items", {}).get("EPOCH")
        if epoche is not None and float(epoche) != 2000:
            erg["sperre"] = f"Der {solver} rechnet nicht in J2000. Bitte dort bei den Hints die Epoche auf 2000 stellen."
    for (geraet, name), p in sorted(w.items(), key=lambda x: str(x[0])):
        if geraet != SCRIPTING or not SKRIPT.match(name or ""):
            continue
        text = p["items"].get("SCRIPT") or ""
        if "new Sequence(" not in text or not EIGEN.match(p["items"].get("NAME") or ""):
            continue
        # Bausteine mit denselben Koordinaten gehören zusammen (Slew und danach Precise goto).
        gruppen = {}
        for m in GOTO.finditer(text):
            gruppen.setdefault((float(m["ra"]), float(m["dec"])), []).append(m)
        titel = re.sub(r"^#SEQUENCE\s+", "", p["items"].get("NAME") or name)
        for nr, (koord, treffer) in enumerate(gruppen.items(), 1):
            erg["stellen"].append({"id": f"{name}|{dezimal(koord[0], 9)}|{dezimal(koord[1], 9)}", "skript": name,
                                   "titel": titel, "nr": nr, "anzahl": len(gruppen), "koord": koord,
                                   "bausteine": len(treffer), "objekt": bool(OBJEKT.search(text)),
                                   "hoehe": len(gruppen) == 1 and bool(HOEHE.search(text)),
                                   "dithern": bool(GUIDING.search(text)) and not DITHERN.search(text), "text": text})
    return erg


def neuer_text(stelle, ziel, mit_name, dithern=None):
    def koord(m, alle=False):
        if not alle and (float(m["ra"]), float(m["dec"])) != stelle["koord"]:
            return m[0]
        return f"{m['vor']}{dezimal(ziel['ra'])}, {dezimal(ziel['dec'])}{m['nach']}"
    text = stelle["text"]
    if dithern and stelle["dithern"]:
        # Vor das Anfahren, damit es außerhalb der Aufnahmeschleife steht.
        erstes = GOTO.search(text)
        einzug = re.match(r"[^\S\n]*", erstes[0])[0]
        werte = ", ".join(dezimal(x) for x in dithern)
        text = f"{text[:erstes.start()]}{einzug}sequence.enable_dithering({werte});\n{text[erstes.start():]}"
    text = GOTO.sub(koord, text)
    # Gibt es nur ein Ziel, gelten auch abweichende Höhenprüfungen ihm, etwa Platzhalter.
    text = HOEHE.sub(lambda m: koord(m, stelle["anzahl"] == 1), text)
    # Bei mehreren Zielen in einer Sequenz ist unklar, welcher Name gemeint ist.
    if mit_name and stelle["anzahl"] == 1:
        neu = json.dumps(dateiname(ziel["name"]), ensure_ascii=False)
        text = OBJEKT.sub(lambda m: m[1] + neu + m[2], text)
    return text


def sichere(stelle):
    os.makedirs(SICHERUNG, exist_ok=True)
    titel = re.sub(r"[^\w-]+", "_", stelle["titel"])[:40]
    pfad = os.path.join(SICHERUNG, f"{time.strftime('%Y%m%d-%H%M%S')}-{time.time_ns() % 10**6:06d}-{titel}.js")
    with open(pfad, "w", encoding="utf-8") as f:
        f.write(stelle["text"])


def uebernimm(ziel, wahl, mit_name, dither=0):
    """dither: nach jedem wievielten Bild gedithert wird, 0 lässt die Sequenz in diesem Punkt, wie sie ist."""
    with Indigo() as ind:
        ind.lade()
        l = lage(ind)
        if l["sperre"]:
            raise Fehler(l["sperre"])
        stelle = None
        if wahl != "nur-solver":
            stelle = next((s for s in l["stellen"] if s["id"] == wahl), None)
            if stelle is None:
                raise Fehler("Die Sequenz wurde inzwischen geändert. Bitte neu laden.")
        elif not l["solver"]:
            raise Fehler("Auf dem INDIGO-Server ist kein Solver geladen.")
        getan = []
        if stelle:
            text = neuer_text(stelle, ziel, mit_name, (*l["dithern"], dither - 1) if dither > 0 else None)
            if text != stelle["text"]:
                sichere(stelle)
                if ind.schreibe("Text", SCRIPTING, stelle["skript"], {"SCRIPT": text}).get("SCRIPT") != text:
                    raise Fehler("INDIGO hat die Sequenz anders gespeichert als gesendet. "
                                 f"Die alte Fassung liegt auf dem Server in {SICHERUNG}.")
            getan.append(f"Sequenz „{stelle['titel']}“")
        if l["solver"]:
            neu = ind.schreibe("Number", l["solver"], ZIEL_EIGENSCHAFT,
                               {"RA": round(ziel["ra"], 6), "DEC": round(ziel["dec"], 6)})
            if abs(float(neu["RA"]) - ziel["ra"]) > 1e-4 or abs(float(neu["DEC"]) - ziel["dec"]) > 1e-3:
                raise Fehler("Der Solver hat andere Koordinaten gemeldet als gesendet.")
            getan.append(f"Solver-Ziel ({l['solver']})")
        return getan


def ziel_daten(ziel, dither=1):
    """Was das Fenster in der Session zeigt: wohin sich das Ziel übernehmen lässt. Schreibt nichts."""
    with Indigo() as ind:
        ind.lade()
        l = lage(ind)
    felder = ("id", "titel", "nr", "anzahl", "objekt", "hoehe", "dithern")
    return {"solver": l["solver"], "sperre": l["sperre"], "dither": dither, "datei": dateiname(ziel),
            "stellen": [{**{k: s[k] for k in felder}, "ra": s["koord"][0], "dec": s["koord"][1]} for s in l["stellen"]]}
