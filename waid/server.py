#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Waid: einfache Webseiten für einen INDIGO-Server. Nur Python-Standardbibliothek.

  /                 die Seite von Waid, ihr Stand liegt in STATE_DIRECTORY. „/session“ führt dorthin.
  /status           Statusseite fürs Handy, zeigt nur an
  /pa, /kalibrierung, /telescopius
                    alte Adressen, öffnen den Schritt oder das Fenster in der Session
  /telescopius/ziel ruft Telescopius auf, öffnet das Fenster mit dem Ziel
"""
import glob
import gzip
import hashlib
import html
import ipaddress
import json
import os
import re
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable, NamedTuple, Optional
from urllib.parse import parse_qs, urlencode, urlsplit

# „python3 -I“ nimmt den eigenen Ordner nicht in den Suchpfad auf.
ORDNER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ORDNER)
import abweichung  # noqa: E402
import autofokus  # noqa: E402
import bahtinov  # noqa: E402
import bildkontrolle  # noqa: E402
import fahren  # noqa: E402
import handfokus  # noqa: E402
import helligkeit  # noqa: E402
import kalibrierung  # noqa: E402
import kuehlung  # noqa: E402
import ereignisse  # noqa: E402
import hausmelder  # noqa: E402
import mitteilungen  # noqa: E402
import nachtbericht  # noqa: E402
import panorama  # noqa: E402
import speicher  # noqa: E402
import status  # noqa: E402
import system  # noqa: E402
import telescopius  # noqa: E402
import wlan  # noqa: E402
import zielliste  # noqa: E402
import zugang  # noqa: E402
from seite import seite  # noqa: E402

PORT = int(os.environ.get("WAID_PORT", "8095"))
WURZEL = ""  # die Tests setzen hier einen eigenen Ordner ein
STAND_FELDER = {"plan": dict, "haken": dict, "af": dict, "pa": dict, "fertig": (int, float), "afzeit": (int, float), "testzeit": (int, float),
                "kal": dict, "kalende": dict, "kalwahl": dict, "bilder": dict, "flats": dict, "home": str, "parkpos": dict, "maske": dict, "handfokus": dict, "geraete": dict, "boxnamen": dict, "kurven": dict,
                "nullen": dict, "abw": dict, "genullt": (int, float), "flip": dict, "nacht": dict, "sequenzen": dict, "gesehen": dict, "aus": dict, "kacheln": dict, "felder": dict, "orte": dict}
SCHLOSS = threading.Lock()


def datei(name):
    with open(os.path.join(ORDNER, name), encoding="utf-8") as f:
        return f.read()


def profile():
    """Geräteprofile aus dem Ordner profile. Eine kaputte Datei fällt weg und wird gemeldet, die anderen gelten weiter."""
    ordner, erg = os.path.join(ORDNER, "profile"), {"dateien": [], "weitere": {"erlaubt": [], "nie": []}, "fehler": []}
    for name in sorted(os.listdir(ordner)) if os.path.isdir(ordner) else []:
        if not name.endswith(".json"):
            continue
        try:
            d = json.loads(datei(os.path.join("profile", name)))
            if name == "weitere.json":
                erg["weitere"] = {k: [re.compile(x).pattern for x in d[k]] for k in ("erlaubt", "nie")}
                continue
            if not all(isinstance(f[k], str) for g in d["gruppen"] for f in g["felder"] for k in ("name", "eigenschaft")) or not all(
                    isinstance(x, str) for x in (d["geraet"], *d.get("treiber", []), *(g["gruppe"] for g in d["gruppen"]))):
                raise ValueError("Name oder Eigenschaft fehlt")
            erg["dateien"].append(d)
        except (OSError, ValueError, KeyError, TypeError, AttributeError, re.error) as f:
            erg["fehler"].append(f"{name}: {f}")
    erg["dateien"].sort(key=lambda d: bool(d.get("treiber")))  # erst was für alle gilt, dann der Hersteller
    return erg


def rechner():
    """CPU, Temperatur und Arbeitsspeicher des Rechners. Was er nicht verrät, fehlt in der Antwort."""
    erg = {}
    try:  # Rechenzeit seit dem Start, die Last ergibt sich im Browser aus zwei Abfragen
        with open(WURZEL + "/proc/stat", encoding="ascii") as f:
            z = [int(x) for x in f.readline().split()[1:9]]
        erg.update(frei=z[3] + z[4], gesamt=sum(z))
    except (OSError, ValueError, IndexError):
        pass
    try:  # in MB
        with open(WURZEL + "/proc/meminfo", encoding="ascii") as f:
            m = {k: int(v.split()[0]) // 1024 for k, v in (z.split(":", 1) for z in f)}
        erg.update(ram=m["MemAvailable"], ram_gesamt=m["MemTotal"])
    except (OSError, ValueError, IndexError, KeyError):
        pass
    grad = {}
    for zone in glob.glob(WURZEL + "/sys/class/thermal/thermal_zone*"):
        try:
            with open(zone + "/type", encoding="ascii") as f, open(zone + "/temp", encoding="ascii") as t:
                grad[f.read().strip()] = int(t.read()) / 1000
        except (OSError, ValueError):
            pass
    for art in ("x86_pkg_temp", "cpu-thermal", "cpu_thermal", "acpitz"):
        if art in grad:
            erg["grad"] = grad[art]
            break
    return {**erg, **wlan.zustand()}


def app_seite(name):
    """Der Browser spricht selbst mit INDIGO und braucht dafür dessen Adresse aus Sicht des Netzes."""
    host, port = telescopius.INDIGO
    host = "" if host in ("127.0.0.1", "localhost", "::1") else host
    return datei(name).replace('data-host="" data-port="7624"', f'data-host="{html.escape(host)}" data-port="{port}"', 1)


def lies_stand():
    try:
        with open(os.path.join(telescopius.SICHERUNG, "session.json"), encoding="utf-8") as f:
            stand = json.load(f)
        return stand if isinstance(stand, dict) else {}
    except (OSError, ValueError):
        return {}


def aendere_stand(teil):
    """Übernimmt einzelne Felder, None löscht ein Feld. So stören sich iPad und Mac nicht."""
    pruefe_felder(teil)
    with SCHLOSS:
        _uebernimm(teil)


def pruefe_felder(teil):
    if not isinstance(teil, dict) or any(k not in STAND_FELDER or not (v is None or isinstance(v, STAND_FELDER[k]))
                                         for k, v in teil.items()):
        raise ValueError("unbekanntes Feld")


def _uebernimm(teil):
    """Nur mit SCHLOSS."""
    stand = {k: v for k, v in {**lies_stand(), **teil}.items() if v is not None}
    os.makedirs(telescopius.SICHERUNG, exist_ok=True)
    pfad = os.path.join(telescopius.SICHERUNG, "session.json")
    with open(pfad + ".neu", "w", encoding="utf-8") as f:
        json.dump(stand, f, ensure_ascii=False)
    os.replace(pfad + ".neu", pfad)


def beende_kal(um, erg):
    """Schließt eine Serie von Kalibrierbildern ab, wenn nicht inzwischen eine neue begonnen hat."""
    with SCHLOSS:
        stand = lies_stand()
        k = stand.get("kal")
        if not isinstance(k, dict) or k.get("um") != um:
            return
        jetzt, teil = int(time.time() * 1000), {"kal": None}
        if erg and erg["ok"]:
            bilder = stand.get("bilder")
            teil["bilder"] = {**(bilder if isinstance(bilder, dict) else {}),
                              str(k.get("fach") or k.get("art")): {"anzahl": k.get("anzahl"), "zeit": k.get("zeit"), "um": jetzt, "temp": erg["temp"]}}
        elif erg:
            teil["kalende"] = {"um": jetzt, "art": k.get("art"), "da": erg["da"], "anzahl": k.get("anzahl")}
        _uebernimm(teil)


def plan_dither():
    """Nach jedem wievielten Bild laut Plan gedithert wird, 0 heißt nie."""
    plan = lies_stand().get("plan")
    wert = plan.get("dither", 1) if isinstance(plan, dict) else 1
    return int(wert) if isinstance(wert, (int, float)) and 0 <= wert <= 100 else 1


def plane_ziel(ziel):
    """Trägt ein Ziel aus Telescopius in den Plan der Session ein. Lights und Kamerawerte bleiben."""
    with SCHLOSS:  # schon beim Lesen, sonst ginge verloren, was ein anderes Gerät dazwischen speichert
        plan = {"anzahl": 60, "zeit": 120, "dither": 1, "weg": "serie", **lies_stand().get("plan", {})}
        if all(isinstance(plan.get(k), (int, float)) for k in ("ra", "dec")) and zielliste.abstand(plan["ra"], plan["dec"], ziel["ra"], ziel["dec"]) >= zielliste.NAH:
            plan.update(dict.fromkeys(("ziel", "mag", "groesse", "notiz")))  # gehören zum alten Ziel
        _uebernimm({"plan": {**plan, **ziel}})


def hierher(ziel):
    """Nach dem Anmelden geht es nur auf eine eigene Seite weiter, nie woandershin."""
    return ziel if re.fullmatch(r"/(?![/\\])[\x21-\x7e]*", ziel) else "/"


# ---------- Was ein Browser schickt ----------

def einzeln(text, leere=False):
    """Felder einer Adresse oder eines Formulars, von mehrfachen das erste."""
    return {k: v[0] for k, v in parse_qs(text, keep_blank_values=leere).items()}


def lies_json(anfrage, laenge):
    """Ein JSON-Objekt. Alles andere ist ein ValueError und damit eine ungültige Anfrage."""
    d = json.loads(anfrage.rfile.read(laenge))
    if not isinstance(d, dict):
        raise ValueError("kein Objekt")
    return d


def lies_formular(anfrage, laenge):
    return einzeln(anfrage.rfile.read(laenge).decode())


def lies_formular_grob(anfrage, laenge):
    """Ein Name von außen darf falsch kodierte Zeichen enthalten."""
    return einzeln(anfrage.rfile.read(laenge).decode("utf-8", "replace"))


def lies_nichts(anfrage, laenge):
    """Der Handler liest den Körper selbst."""
    return laenge


# ---------- Routen ----------
# Ein Handler bekommt die Anfrage und ihre Felder. Was er zurückgibt, geht als JSON hinaus.

class Route(NamedTuple):
    tun: Callable
    fehler: Optional[int] = None  # Code für telescopius.Fehler als JSON, None: als Seite
    dazu: Callable = dict         # was neben dem Fehler in der Antwort steht
    grenze: int = 0               # so viele Bytes darf der Körper haben
    lies: Callable = lies_json
    mit_frage: bool = False       # erlaubt Felder in der Adresse


GET, POST = {}, {}
SEITEN = ("/", "/session", "/pa", "/kalibrierung", "/telescopius", "/telescopius/ziel", "/nachtbericht", "/status")  # ohne Anmeldung geht es von hier zur Anmeldung
JS = (
    "gemeinsam.js", "rampe.js", "session.js", "aufnahme.js", "fokus.js", "kalibrierung.js", "ziel.js", "zielliste.js",
    "ort.js", "zugang.js", "speicher.js", "geraete.js", "einstellungen.js", "powerbox.js", "filter.js",
    "filterkurven.js", "montierung.js", "neustart.js", "abweichung.js", "maske.js", "fokusstern.js", "sequenz.js", "flip.js",
    "nachtsequenz.js", "testbild.js", "mitteilungen.js", "probe.js", "nacht.js", "menue.js", "kuehlung.js",
    "bildkontrolle.js", "winkel.js", "polar.js", "ablauf.js", "gesten.js", "tasten.js", "panorama.js", "himmel3d.js",
    "mount3d.js", "OrbitControls.js", "status.js",
)
# „no-cache“ heißt: behalten, aber jedes Mal fragen, ob es noch gilt. Nach einer Installation kommt so gleich die neue Fassung.
STATISCH = {**{"/" + n: ("text/javascript", "no-cache") for n in JS},
            "/three-0.160.0.js": ("text/javascript", "max-age=2592000"),  # groß, und der Name ändert sich mit der Fassung
            **{"/" + n: ("text/css", "no-cache") for n in ("app.css", "tablet.css", "rahmen.css")},
            "/logo.svg": ("image/svg+xml", "max-age=86400"), "/logo-180.png": ("image/png", "max-age=86400"),
            **{"/" + n: ("application/manifest+json", "no-cache") for n in ("app.webmanifest", "status.webmanifest")}}
FERTIG = {}  # Name: Stand der Datei, Inhalt, gepackter Inhalt, ETag


def get(pfad, **mehr):
    def merke(f):
        GET[pfad] = Route(f, **mehr)
        return f
    return merke


def post(pfad, grenze, fehler=409, **mehr):
    def merke(f):
        POST[pfad] = Route(f, fehler, grenze=grenze, **mehr)
        return f
    return merke


# Seiten und alte Adressen

@get("/")
def startseite(a, q):
    a.antwort(app_seite("session.html"))


@get("/session")
def alte_session(a, q):
    """So hieß die Seite früher, Lesezeichen führen weiter hierher."""
    frage = urlsplit(a.path).query
    a.umleiten("/" + ("?" + frage if frage else ""))


def weiter(q, **ziel):
    return "/?" + urlencode({**ziel, **{k: q[k] for k in ("probe", "tempo", "indigo") if k in q}})


@get("/pa")
def alte_polar(a, q):
    a.umleiten(weiter(q, schritt="polar"))


@get("/kalibrierung")
def alte_kalibrierung(a, q):
    a.umleiten(weiter(q, kalibrierung=""))


@get("/telescopius")
def alte_telescopius(a, q):
    a.umleiten("/?" + urlencode({"telescopius": ""}))


@get("/telescopius/ziel")
def ziel_von_telescopius(a, q):
    """Diese Adresse steht in Telescopius."""
    z = telescopius.lies_ziel(q)
    a.umleiten("/?" + urlencode({"telescopius": "", **{k: w for k, w in z.items() if w is not None}}))


# Anmeldung und Passwortschutz

@get("/anmelden")
def anmeldeseite(a, q):
    a.umleiten("/") if a.erlaubt() else a.anmeldung(hierher(q.get("zu", "/")))


@post("/anmelden", 4096, lies=lies_formular)
def melde_an(a, d):
    zu = hierher(d.get("zu", "/"))
    try:
        a.umleiten(zu, zugang.melde_an(d.get("passwort", "")))
    except telescopius.Fehler as f:
        a.anmeldung(zu, str(f), 403)


@get("/zugang")
def zugang_stand(a, q):
    return {"an": zugang.an()}


@post("/zugang", 2048)
def zugang_stellen(a, d):
    if "neu" not in d:
        raise ValueError("neu")
    marke = zugang.stelle(d.get("alt"), d["neu"]) or ""
    a.json({"an": zugang.an()}, marke=marke)


# Session

@get("/session/stand")
def stand_lesen(a, q):
    return lies_stand()


@post("/session/stand", 65536)
def stand_aendern(a, d):
    aendere_stand(d)
    return {}


@get("/profile")
def profile_lesen(a, q):
    return profile()


# Ziel und Zielliste

@get("/telescopius/lage", fehler=502)
def ziel_lage(a, q):
    return telescopius.ziel_daten(q.get("name", ""), plan_dither())


@post("/telescopius/uebernehmen", 8192, fehler=400, lies=lies_formular_grob)
def ziel_uebernehmen(a, d):
    ziel = telescopius.lies_ziel(d)
    getan = telescopius.uebernimm(ziel, d.get("wahl", ""), d.get("objekt") == "1", max(1, plan_dither()) if d.get("dithern") == "1" else 0)
    plane_ziel(ziel)
    return {"getan": getan + ["Plan der Session"]}


@get("/ziele")
def ziele_lesen(a, q):
    try:
        zielliste.LISTE.hole_karten(float(q.get("feld", "nan")))
    except ValueError:
        pass
    return zielliste.LISTE.stand()


@post("/ziele", 262144)
def ziele_aendern(a, d):
    neu, ergaenzt = zielliste.LISTE.tu(d)
    if neu:
        zielliste.LISTE.hole_karten()
    return {**zielliste.LISTE.stand(), "neu": neu, "ergaenzt": ergaenzt}


@get("/ziele/bild")
def ziele_bild(a, q):
    """Die Adresse enthält die Zeit des Bildes, darum darf der Browser es behalten."""
    b = zielliste.LISTE.hole_bild(q.get("id", ""), q.get("art", ""))
    a.antwort(b[0], art=b[1], merken="max-age=2592000") if b else a.fehler("Dieses Bild gibt es nicht.", 404)


# Panorama

@get("/panorama")
def panorama_stand(a, q):
    return panorama.stand()


@post("/panorama", 200, mit_frage=True)
def panorama_aendern(a, d):
    panorama.tu(d)
    return panorama.stand()


@get("/panorama/bild")
def panorama_bild(a, q):
    """Die Adresse enthält die Fassung, darum darf der Browser es behalten."""
    b = panorama.bild()
    a.antwort(b[0], art=b[1], merken="private, max-age=2592000") if b else a.fehler("Es gibt noch kein Panorama.", 404)


@post("/panorama/bild", sys.maxsize, lies=lies_nichts, mit_frage=True)
def panorama_nehmen(a, laenge):
    if laenge > panorama.GRENZE:
        raise telescopius.Fehler("Das Panorama ist zu groß.")
    daten = a.rfile.read(laenge)
    if len(daten) < laenge:
        raise telescopius.Fehler("Das Panorama kam unvollständig an.")
    panorama.nimm(daten, einzeln(urlsplit(a.path).query))
    return panorama.stand()


# Bilder auswerten

@get("/kalibrierung/helligkeit", fehler=400)
def bild_helligkeit(a, q):
    return helligkeit.miss(helligkeit.hole(q.get("bild", "")))


@get("/bildwerte", fehler=400)
def bild_werte(a, q):
    return helligkeit.bildwerte(q.get("bild", ""))


@get("/vorschau", fehler=400)
def bild_vorschau(a, q):
    a.antwort(helligkeit.vorschau(q.get("bild", "")), art="image/jpeg")


@get("/bahtinov", fehler=400)
def bild_maske(a, q):
    return bahtinov.pruefe(q.get("bild", ""))


@get("/sterne", fehler=400)
def bild_sterne(a, q):
    try:
        ort = tuple(float(q[k]) for k in ("x", "y")) if "x" in q and "y" in q else None
        if ort and not all(0 <= v < 1e5 for v in ort):
            raise ValueError
        return handfokus.pruefe(q.get("bild", ""), ort)
    except ValueError:
        raise telescopius.Fehler("Ungültiger Ort.")


# Laufende Dienste

@get("/bildkontrolle")
def bildkontrolle_stand(a, q):
    ab = q.get("ab", "")
    return bildkontrolle.KONTROLLE.stand(int(ab) if re.fullmatch(r"[0-9]{1,15}", ab) else None)


@get("/kuehlung")
def kuehlung_stand(a, q):
    return kuehlung.RAMPE.stand()


@get("/autofokus")
def autofokus_stand(a, q):
    return autofokus.MITSCHRIFT.stand()


@post("/autofokus", 200)
def autofokus_ankuendigen(a, d):
    autofokus.MITSCHRIFT.kuendige_an(d)
    return {}


@post("/guidebelichtung", 200)
def guidebelichtung_ankuendigen(a, d):
    handfokus.RUECK.kuendige_an(d)
    return {}


@post("/montierung/fahren", 200)
def montierung_fahren(a, d):
    return {"faehrt": fahren.FAHRT.melde(d.get("nr"), d.get("richtung"), d.get("an") is True)}


@get("/mitteilungen")
def mitteilungen_stand(a, q):
    return {**mitteilungen.MITTEILUNGEN.stand(), "ha": hausmelder.MELDER.stand()}


@post("/mitteilungen", 4096, dazu=lambda: mitteilungen_stand(None, None))
def mitteilungen_stellen(a, d):
    m = mitteilungen.MITTEILUNGEN
    m.teste() if d.get("test") is True else m.stelle(d)
    if "ha" in d:
        hausmelder.MELDER.stelle(d["ha"])
    return mitteilungen_stand(a, None)


@get("/nachtbericht")
def nachtbericht_zeigen(a, q):
    a.antwort(nachtbericht.BERICHT.zeige(q.get("nacht")))


# Statusseite fürs Handy

@get("/status")
def status_seite(a, q):
    a.antwort(datei("status.html"))


@get("/status/daten")
def status_daten(a, q):
    return status.stand()


# Rechner

@get("/rechner")
def rechner_stand(a, q):
    return rechner()


@get("/zeit")
def zeit_lesen(a, q):
    return system.uhr()


@post("/zeit", 2048)
def zeit_stellen(a, d):
    system.stelle_uhr(d.get("jetzt"))
    return system.uhr()


@get("/speicher")
def speicher_stand(a, q):
    return speicher.oeffentlich()


@post("/speicher", 200, dazu=lambda: speicher.oeffentlich())
def speicher_tun(a, d):
    speicher.tu(d.get("was"))
    return speicher.oeffentlich()


@get("/system")
def system_stand(a, q):
    return {"start": system.START} if "kurz" in q else system.stand()


@post("/system", 200)
def system_tun(a, d):
    was = d.get("was")

    def vorher():
        ereignisse.BUCH.schreibe("waid", zustand="Rechner aus" if was == "aus" else "Neustart des Rechners")
        nachtbericht.BERICHT.schliesse_ab(was == "aus")
    system.tu(was, vorher)
    if was == "waid":
        ereignisse.BUCH.schreibe("waid", zustand="Neustart von Waid")
    hausmelder.MELDER.melde_ab("heruntergefahren" if d.get("was") == "aus" else "neustart")
    return {"start": system.START}


class Anfrage(BaseHTTPRequestHandler):
    timeout = 15

    def umleiten(self, ziel, marke=None):
        self.send_response(302)
        if marke is not None:
            self.keks(marke)
        self.send_header("Location", ziel)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def packt(self):
        """Ob der Browser gepackte Antworten annimmt."""
        return any(re.fullmatch(r"\s*gzip\s*(;\s*q=(1(\.0*)?|0?\.\d*[1-9]\d*)\s*)?", x) for x in self.headers.get("Accept-Encoding", "").split(","))

    def antwort(self, text, code=200, art="text/html", merken="no-store", marke=None, gepackt=None, etag=None):
        """Text geht gepackt hinaus, wenn es sich lohnt. „gepackt“ ist er schon, „etag“ steht für seine Fassung."""
        daten = text if isinstance(text, bytes) else text.encode()
        lohnt = not isinstance(text, bytes) and len(daten) > 1400  # darunter passt es ohnehin in ein Paket
        packt = lohnt and self.packt()
        if packt:
            daten = gepackt or gzip.compress(daten, 5)
        self.send_response(code)
        self.send_header("Content-Type", art if isinstance(text, bytes) else f"{art}; charset=utf-8")
        self.send_header("Content-Length", str(len(daten)))
        if lohnt:
            self.send_header("Vary", "Accept-Encoding")
        if packt:
            self.send_header("Content-Encoding", "gzip")
        if etag:
            self.send_header("ETag", etag)
        self.send_header("Cache-Control", merken)
        self.send_header("X-Waid", system.VERSION)
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        if marke is not None:
            self.keks(marke)
        self.end_headers()
        self.wfile.write(daten)

    def json(self, erg, code=200, marke=None):
        text = json.dumps(erg, ensure_ascii=False)
        try:
            text.encode()
        except UnicodeEncodeError:  # etwa ein Dateiname, der kein UTF-8 ist
            text = json.dumps(erg)
        self.antwort(text, code, "application/json", marke=marke)

    def fehler(self, text, code=400):
        self.antwort(seite("Nicht übernommen", f'<h1>Nicht übernommen</h1><p class="hinweis">{html.escape(text)}</p>'
                           '<p><a href="/">Zurück zu Waid</a></p>'), code)

    def keks(self, marke):
        """Merkt sich die Anmeldung im Browser, eine leere Marke löscht sie."""
        self.send_header("Set-Cookie", f"{zugang.NAME}={marke}; Path=/; HttpOnly; SameSite=Lax; Max-Age={31536000 if marke else 0}")

    def erlaubt(self):
        weitergereicht = any(k in self.headers for k in ("X-Forwarded-For", "Forwarded", "Via"))  # von einem Proxy, also nicht vom Rechner selbst
        return zugang.erlaubt("" if weitergereicht else self.client_address[0], self.headers.get("Cookie"))

    def darf_hinein(self):
        return urlsplit(self.path).path in zugang.OFFEN or self.erlaubt()

    def anmeldung(self, zu, fehler="", code=200):
        self.antwort(datei("anmelden.html").replace("ZIEL", html.escape(zu)).replace("FEHLER", html.escape(fehler)), code)

    def host_ok(self):
        """Nur Namen aus dem Heimnetz, damit keine fremde Webseite über einen eigenen Namen hierher zeigt."""
        host = (urlsplit("//" + self.headers.get("Host", "")).hostname or "").rstrip(".")
        try:
            ipaddress.ip_address(host)
            return True
        except ValueError:
            return bool(host) and ("." not in host or host.endswith((".local", ".fritz.box")))

    def do_GET(self):
        try:
            if not self.host_ok():
                return self.fehler("Unbekannter Servername.", 403)
            u = urlsplit(self.path)
            if not self.darf_hinein():
                if u.path in SEITEN:
                    return self.umleiten("/anmelden?" + urlencode({"zu": self.path}))
                return self.json({"fehler": "Bitte anmelden."}, 401)
            if u.path in STATISCH:
                return self.statisch(u.path[1:], *STATISCH[u.path])
            route = GET.get(u.path)
            if not route:
                return self.fehler("Diese Seite gibt es nicht.", 404)
            self.fuehre_aus(route, einzeln(u.query, leere=True))
        except telescopius.Fehler as f:
            self.fehler(str(f))

    def do_POST(self):
        try:
            herkunft = self.headers.get("Origin")
            if not self.host_ok() or herkunft is None or urlsplit(herkunft).netloc != self.headers.get("Host"):
                return self.fehler("Die Anfrage kam nicht von dieser Seite.", 403)
            laenge = int(self.headers.get("Content-Length") or 0)
            if not self.darf_hinein():
                return self.json({"fehler": "Bitte anmelden."}, 401)
            u = urlsplit(self.path)
            route = POST.get(u.path)
            if not route or not 0 < laenge <= route.grenze or self.path != u.path and not route.mit_frage:
                raise ValueError
            self.fuehre_aus(route, route.lies(self, laenge))
        except telescopius.Fehler as f:
            self.fehler(str(f))
        except ValueError:
            self.fehler("Ungültige Anfrage.")

    def fuehre_aus(self, route, d):
        """Was der Handler zurückgibt, geht als JSON hinaus. Bei None hat er selbst geantwortet."""
        try:
            erg = route.tun(self, d)
        except telescopius.Fehler as f:
            if route.fehler is None:
                raise  # als Seite, siehe do_GET und do_POST
            return self.json({**route.dazu(), "fehler": str(f), **getattr(f, "zusatz", {})}, route.fehler)
        if erg is not None:
            self.json(erg)

    def statisch(self, name, art, merken):
        pfad = os.path.join(ORDNER, name)
        s = os.stat(pfad)
        stand = s.st_mtime_ns, s.st_size
        f = FERTIG.get(name)
        if not f or f[0] != stand:
            with open(pfad, "rb") as d:
                daten = d.read()
            bild = art.startswith("image/png")
            # Die schwache Form, denn gepackt und ungepackt ist es dieselbe Fassung.
            f = FERTIG[name] = stand, daten if bild else daten.decode(), None if bild else gzip.compress(daten, 9), f'W/"{hashlib.sha256(daten).hexdigest()[:20]}"'
        _, text, gepackt, etag = f
        if etag[2:] in re.findall(r'"[^"]*"', self.headers.get("If-None-Match", "")):
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", merken)
            self.send_header("Vary", "Accept-Encoding")
            self.send_header("X-Waid", system.VERSION)
            return self.end_headers()
        self.antwort(text, art=art, merken=merken, gepackt=gepackt, etag=etag)

    def log_message(self, muster, *werte):
        pfad = getattr(self, "path", None)  # fehlt, wenn eine Verbindung ohne Anfrage abläuft
        if pfad and pfad not in ("/session/stand", "/status/daten", "/rechner", "/zeit", "/montierung/fahren", "/kuehlung", "/autofokus", "/speicher", "/system?kurz") and not pfad.startswith("/bildkontrolle?") and pfad != "/bildkontrolle":
            sys.stderr.write(muster % werte + "\n")


class Dienst(ThreadingHTTPServer):
    request_queue_size = 64  # eine Seite holt viele Dateien zugleich, mit den üblichen 5 Plätzen gingen welche verloren


if __name__ == "__main__":
    print(f"Waid auf Port {PORT}, INDIGO {telescopius.INDIGO[0]}:{telescopius.INDIGO[1]}", flush=True)
    kal = kalibrierung.Aufraeumer(lies_stand, beende_kal)
    autofokus.MITSCHRIFT.mithoerer = (speicher.BEOBACHTET + handfokus.BEOBACHTET + kalibrierung.BEOBACHTET,
                                      lambda ind: (handfokus.RUECK.pruefe(ind), speicher.GUIDINGLOG.pruefe(ind), kal.pruefe(ind)))
    nachtbericht.BERICHT.adresse = f"http://{socket.gethostname().split('.')[0]}.local:{PORT}"
    nachtbericht.BERICHT.starte()
    ereignisse.BUCH.schreibe("waid", zustand="gestartet")
    mitteilungen.MITTEILUNGEN.starte()
    hausmelder.MELDER.starte()
    zielliste.LISTE.starte()
    bildkontrolle.KONTROLLE.bei_light = lambda pfad, zeit, ort: zielliste.LISTE.zaehle(pfad, zeit, ort, lies_stand().get("plan"))
    bildkontrolle.KONTROLLE.umstand = lambda: hausmelder.zustand(mitteilungen.MITTEILUNGEN)
    bildkontrolle.KONTROLLE.bei_bild = ereignisse.BUCH.bild
    bildkontrolle.KONTROLLE.abweichung = abweichung.Abweichung(lies_stand, aendere_stand, ereignisse.BUCH.schreibe)
    bildkontrolle.KONTROLLE.starte()
    kuehlung.RAMPE.starte()
    autofokus.MITSCHRIFT.starte(lambda af: aendere_stand({"af": af}))
    Dienst(("", PORT), Anfrage).serve_forever()
