# SPDX-License-Identifier: GPL-3.0-only
"""Prüft die Seite gegen einen nachgebauten INDIGO-Server. Aufruf: python3 tests/test_waid.py [--demo]"""
import array, contextlib, io, json, os, socket, socketserver, struct, sys, tempfile, threading, time, unittest, urllib.error, urllib.parse, urllib.request
os.environ["STATE_DIRECTORY"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "waid"))
import helligkeit
import server
import telescopius as z

SEQ = ('var sequence = new Sequence("#SEQUENCE Nacht");\nsequence.load_config("Aufnahmen");\n'
       'sequence.set_object_name("alt \\" x");\n//sequence.precise_goto(5, 1.5, 2);\nsequence.slew(1.5, 2);\n'
       'sequence.precise_goto(5, 1.5, 2);\nsequence.set_file_template("%o_Ü");\nsequence.start();\n')
ZWEI = 'var sequence = new Sequence("#SEQUENCE Zwei");\nsequence.set_object_name("A");\nsequence.slew(1, -2.5);\nsequence.slew(3, 4);\nsequence.start();\n'

# Vorlage für die ganze Nacht mit abweichenden Platzhaltern in Warten und Anfahren
NACHT = ('var sequence = new Sequence("#SEQUENCE Lang");\nsequence.set_object_name("ZIEL");\n'
         '//sequence.wait_until_target_altitude_above(30, 0, -90);\nsequence.wait_until_target_altitude_above(30, 0, -90);\n'
         'sequence.precise_goto(5, 0, 90);\nsequence.start_guiding();\nsequence.repeat(20, function() {\n'
         '\tsequence.break_if_target_altitude_below(25, 0, -90);\n\tsequence.capture_batch(10, 120);\n});\nsequence.start();\n')

def frisch():
    S, P = z.SCRIPTING, "Platesolver Agent"
    return {(S, "AGENT_SCRIPTING_ADD_SCRIPT"): ["Text", "Ok", {"NAME": "", "SCRIPT": ""}],
            (S, "AGENT_SCRIPTING_SCRIPT_0"): ["Text", "Ok", {"NAME": "#SEQUENCE Nacht", "SCRIPT": SEQ}],
            (S, "AGENT_SCRIPTING_SCRIPT_1"): ["Text", "Ok", {"NAME": "#SEQUENCE Zwei", "SCRIPT": ZWEI}],
            (S, "AGENT_SCRIPTING_SCRIPT_2"): ["Text", "Ok", {"NAME": "Kamera", "SCRIPT": "slew(1, 2);" + "ä" * 90000}],
            (P, z.ZIEL_EIGENSCHAFT): ["Number", "Ok", {"RA": 0, "DEC": 0}],
            (P, "AGENT_START_PROCESS"): ["Switch", "Ok", {"PRECISE_GOTO": False}],
            (P, "AGENT_PLATESOLVER_HINTS"): ["Number", "Ok", {"EPOCH": 2000}],
            (P, "AGENT_PLATESOLVER_WCS"): ["Number", "Ok", {"ANGLE": 200, "WIDTH": 2}]}

class Kamera:
    """Gekühlte Kamera: folgt dem Ziel, kommt aber nicht unter kalt und ohne Kühlung nur bis zur Außentemperatur."""
    I = "Imager Agent"
    da, ziel, ziele, kalt, aussen = False, 0, [], -30, 10
    @classmethod
    def stecke_an(k, grad, an, aussen=10, kalt=-30, fuehler=None):
        k.da, k.ziel, k.ziele, k.kalt, k.aussen = True, -10 if an else 0, [], kalt, aussen
        welt[k.I, "CCD_TEMPERATURE"] = ["Number", "Ok", {"TEMPERATURE": grad}]; welt[k.I, "CCD_COOLER"] = ["Switch", "Ok", {"ON": an, "OFF": not an}]
        welt[k.I, "CCD_COOLER_POWER"] = ["Number", "Ok", {"POWER": 0}]; welt[k.I, "AGENT_START_PROCESS"] = ["Switch", "Ok", {"EXPOSURE": False}]
        if fuehler is not None: welt[k.I, "FOCUSER_TEMPERATURE"] = ["Number", "Ok", {"TEMPERATURE": fuehler}]
    @classmethod
    def folge(k):
        try: t, an, p = welt[k.I, "CCD_TEMPERATURE"][2], welt[k.I, "CCD_COOLER"][2]["ON"], welt[k.I, "CCD_COOLER_POWER"][2]
        except KeyError: return
        soll = min(k.aussen, max(k.kalt, k.ziel)) if an else k.aussen
        t["TEMPERATURE"] += max(-2, min(2, soll - t["TEMPERATURE"])); p["POWER"] = 100 if an and k.ziel < k.kalt else 40 if an else 0

welt, geschrieben = frisch(), []
class Falsch(socketserver.StreamRequestHandler):
    leitungen = []
    def handle(self):
        self.leitungen.append(self)
        while True:
            try: zeile = self.rfile.readline()
            except OSError: return  # wie INDIGO: zu lange still, also getrennt
            if not zeile: return
            (art, v), = json.loads(zeile).items()
            if art == "getProperties":
                if v.get("name") == "CCD_TEMPERATURE" and Kamera.da: Kamera.folge()
                for (g, n), (t, s, i) in list(welt.items()):
                    if g == v["device"] and n == v.get("name", n): self.sende("def", g, n, t, s, i)
            else:
                k = (v["device"], v["name"]); geschrieben.append(k)
                if k[1] == "CCD_TEMPERATURE": Kamera.ziel = v["items"][0]["value"]; Kamera.ziele.append(Kamera.ziel)
                else: welt[k][2].update({i["name"]: i["value"] for i in v["items"]})
                self.sende("set", *k, *welt[k])
    def sende(self, art, g, n, t, s, i):
        self.wfile.write(json.dumps({f"{art}{t}Vector": {"device": g, "name": n, "state": s,
            "items": [{"name": a, "value": b, **({"target": Kamera.ziel} if n == "CCD_TEMPERATURE" else {})} for a, b in i.items()]}}, ensure_ascii=False).encode())
def rundruf(n, state=None, text=None, g="Imager Agent", **items):
    """INDIGO meldet eine Änderung an alle, wie im echten Betrieb ohne Anfrage."""
    k = (g, n); welt[k][2].update(items); welt[k][1] = state or welt[k][1]
    for l in list(Falsch.leitungen):
        try:
            if text: l.wfile.write(json.dumps({"message": text}).encode())
            l.sende("set", *k, *welt[k])
        except (OSError, ValueError): Falsch.leitungen.remove(l)
class Srv(socketserver.ThreadingTCPServer): daemon_threads = True; allow_reuse_address = True

ind = Srv(("127.0.0.1", 0), Falsch); threading.Thread(target=ind.serve_forever, daemon=True).start()
z.INDIGO = ind.server_address
PROTOKOLL = server.Anfrage.log_message
server.Anfrage.log_message = lambda *a: None
web = server.Dienst(("127.0.0.1", 8095 if "--demo" in sys.argv else 0), server.Anfrage); threading.Thread(target=web.serve_forever, daemon=True).start()
BASIS = f"http://127.0.0.1:{web.server_port}"
M31 = {"name": "M 31", "ra": "0.7123", "dec": "41.26875", "pa": "35"}

def ruf(pfad, daten=None, **kopf):
    if daten is not None: kopf.setdefault("Origin", BASIS); daten = urllib.parse.urlencode(daten).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, daten, kopf)) as r: return r.status, r.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()

def m_werte(m): return {k for l in Falsch.leitungen for k in welt}

def ruf_json(pfad, d, **kopf):
    try:
        with urllib.request.urlopen(urllib.request.Request(BASIS + pfad, json.dumps(d).encode(), {"Origin": BASIS, **kopf})) as r: return r.status, r.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()

class Bleib(urllib.request.HTTPRedirectHandler):  # folgt keiner Umleitung
    def redirect_request(self, *a): return None

class T(unittest.TestCase):
    def setUp(self): welt.clear(); welt.update(frisch()); geschrieben.clear()
    def seite(self, **k): return ruf("/telescopius/ziel?" + urllib.parse.urlencode({**M31, **k}))
    def test_anzeigen_schreibt_nichts(self):
        c, t = self.seite(); self.assertEqual(c, 200); self.assertEqual(geschrieben, [])
        for s in ("00h 42m 44s", "+41° 16′ 08″", "„Nacht“", "Ziel 2 von 2", "Noch 15,0° drehen", "größer"): self.assertIn(s, t)
        self.assertNotIn("„Kamera“", t)
    def test_uebernehmen(self):
        c, t = ruf("/telescopius/uebernehmen", {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_0|1.5|2", "objekt": "1"}); self.assertEqual(c, 200, t)
        neu = welt[(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_0")][2]
        self.assertEqual(neu["SCRIPT"], SEQ.replace('\nsequence.slew(1.5, 2)', '\nsequence.slew(0.7123, 41.26875)')
            .replace('\nsequence.precise_goto(5, 1.5, 2)', '\nsequence.precise_goto(5, 0.7123, 41.26875)').replace('"alt \\" x"', '"M_31"'))
        self.assertEqual(neu["NAME"], "#SEQUENCE Nacht")
        self.assertEqual(welt[("Platesolver Agent", z.ZIEL_EIGENSCHAFT)][2], {"RA": .7123, "DEC": 41.26875})
        self.assertEqual(set(geschrieben), {(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_0"), ("Platesolver Agent", z.ZIEL_EIGENSCHAFT)})
        self.assertIn(SEQ, [open(os.path.join(z.SICHERUNG, f)).read() for f in os.listdir(z.SICHERUNG)])
    def test_eins_von_zwei(self):
        ruf("/telescopius/uebernehmen", {**M31, "dec": "-5.5", "wahl": "AGENT_SCRIPTING_SCRIPT_1|1|-2.5", "objekt": "1"})
        self.assertEqual(welt[(z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_1")][2]["SCRIPT"], ZWEI.replace("1, -2.5", "0.7123, -5.5"))
    def test_lange_nacht(self):
        k, g = (z.SCRIPTING, "AGENT_SCRIPTING_SCRIPT_3"), ("Guider Agent", "AGENT_GUIDER_SETTINGS")
        d = {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_3|0|90", "objekt": "1"}
        fertig = (NACHT.replace("\nsequence.wait_until_target_altitude_above(30, 0, -90)", "\nsequence.wait_until_target_altitude_above(30, 0.7123, 41.26875)")
                  .replace("(25, 0, -90)", "(25, 0.7123, 41.26875)").replace("(5, 0, 90)", "(5, 0.7123, 41.26875)").replace('"ZIEL"', '"M_31"'))
        for extra, plan, dith in (({}, 1, None), ({"dithern": "1"}, 1, "1.5, 40, 0"), ({"dithern": "1"}, 3, "1.5, 40, 2")):
            welt.clear(); welt.update(frisch()); welt[k] = ["Text", "Ok", {"NAME": "#SEQUENCE Lang", "SCRIPT": NACHT}]
            welt[g] = ["Number", "Ok", {"DITHERING_MAX_AMOUNT": 1.5, "DITHERING_SETTLE_TIME_LIMIT": 40}]
            self.stand(json.dumps({"plan": {"dither": plan}})); geschrieben.clear()
            t = self.seite()[1]; self.assertIn('name="dithern" value="1" checked', t); self.assertIn("auch in der Höhenprüfung", t)
            c, t = ruf("/telescopius/uebernehmen", {**d, **extra}); self.assertEqual(c, 200, t)
            soll = fertig.replace("\nsequence.precise_goto", f"\nsequence.enable_dithering({dith});\nsequence.precise_goto") if dith else fertig
            self.assertEqual(welt[k][2]["SCRIPT"], soll); self.assertNotIn(g, geschrieben)
        self.assertNotIn('name="dithern"', self.seite()[1])  # steht jetzt drin, also kein zweites Mal
        # Nochmal mit anderem Ziel: alle Stellen wandern mit, das Dithering bleibt einmal.
        ruf("/telescopius/uebernehmen", {**d, "dec": "10", "wahl": "AGENT_SCRIPTING_SCRIPT_3|0.7123|41.26875", "dithern": "1"})
        self.assertEqual(welt[k][2]["SCRIPT"], soll.replace("41.26875", "10"))
        self.stand('{"plan": {"dither": 0}}'); welt[k][2]["SCRIPT"] = NACHT
        self.assertIn('name="dithern" value="1">', self.seite()[1])
    def test_nur_solver(self):
        ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"}); self.assertEqual(geschrieben, [("Platesolver Agent", z.ZIEL_EIGENSCHAFT)])
    def test_sperren(self):
        for k, w in (((z.SCRIPTING, "SEQUENCE_STATE"), ["Number", "Busy", {}]), (("Platesolver Agent", "AGENT_START_PROCESS"), ["Switch", "Busy", {}]),
                     (("Platesolver Agent", "AGENT_PLATESOLVER_HINTS"), ["Number", "Ok", {"EPOCH": 0}])):
            welt.clear(); welt.update(frisch()); welt[k] = w
            self.assertNotIn("<button", self.seite()[1]); self.assertEqual(ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"})[0], 400)
        self.assertEqual(geschrieben, [])
    def test_fremde_herkunft(self):
        d = {**M31, "wahl": "nur-solver"}
        self.assertEqual(ruf("/telescopius/uebernehmen", d, Origin="https://boese.example")[0], 403)
        self.assertEqual(ruf("/telescopius/uebernehmen", d, Origin="http://boese.example", Host="boese.example")[0], 403); self.assertEqual(geschrieben, [])
    def test_unsinn(self):
        for k in ({"ra": "{ra_hours}"}, {"ra": "25"}, {"dec": "nan"}, {"dec": ""}, {"pa": "x"}): self.assertEqual(self.seite(**k)[0], 400, k)
        self.assertNotIn("<b>", self.seite(name="<b>x</b>")[1])
        self.assertEqual(ruf("/telescopius/uebernehmen", {**M31, "wahl": "AGENT_SCRIPTING_SCRIPT_0|9|9"})[0], 400)
    def test_mount_verboten(self):
        with z.Indigo() as i:
            i.lade()
            for g, n in (("Mount Agent", "AGENT_START_PROCESS"), ("Platesolver Agent", "AGENT_START_PROCESS"), (z.SCRIPTING, "AGENT_SCRIPTING_EXECUTE_SCRIPT")):
                with self.assertRaises(z.Fehler): i.schreibe("Switch", g, n, {})
    def test_winkel(self):
        for soll, ist, r in ((35, 35, 0), (35, 215, 0), (10, 170, 20), (170, 10, -20), (0, 359, 1)): self.assertAlmostEqual(z.restwinkel(soll, ist), r)
        self.assertIn("Noch kein", z.winkel_text(35, None)); self.assertIn("Passt", ruf("/telescopius/winkel?soll=20")[1])
    def test_zahlen(self):
        self.assertEqual([z.dezimal(x) for x in (0.0000001, -0.0000001, 5, -5.389700, 1e-5)], ["0", "0", "5", "-5.3897", "0.00001"])
        self.assertEqual(z.grad(-0.5, "°", True), "−00° 30′ 00″"); self.assertEqual(z.grad(0.9999999, "h"), "01h 00m 00s")
    def test_seiten(self):
        self.assertIn('href="/session?schritt=polar"', ruf("/")[1]); self.assertIn("/telescopius/ziel?name={name}", ruf("/telescopius")[1])
        c, t = ruf("/session"); self.assertEqual(c, 200); self.assertIn(f'data-host="" data-port="{z.INDIGO[1]}"', t)
        c, t = ruf("/pa?probe"); self.assertEqual(c, 200)  # alte Adresse, führt in die Session
        for i in ("polar", "palage", "pascheibe", "paaz", "paalt", "pawahl", "paverlauf"): self.assertEqual(t.count(f'id="{i}"'), 1, i)
        with self.assertRaises(urllib.error.HTTPError) as f: urllib.request.build_opener(Bleib).open(BASIS + "/pa?probe&tempo=8&fremd=1")
        self.assertEqual((f.exception.code, f.exception.headers["Location"]), (302, "/session?schritt=polar&probe=&tempo=8")); f.exception.close()
        self.assertIn("/session?schritt=polar", ruf("/menue.js")[1]); self.assertIn("RECALCULATE_PA_ERROR", ruf("/polar.js")[1])
        alt = z.INDIGO; z.INDIGO = ("astro.local", 7624)
        try: self.assertIn('data-host="astro.local"', ruf("/session")[1])
        finally: z.INDIGO = alt
        self.assertEqual(ruf("/../server.py")[0], 404); self.assertEqual(ruf("/pa", Host="boese.example")[0], 403); self.assertEqual(geschrieben, [])
    def stand(self, daten=None, **kopf):
        if daten is None: return json.loads(ruf("/session/stand")[1])
        kopf.setdefault("Origin", BASIS)
        try:
            with urllib.request.urlopen(urllib.request.Request(BASIS + "/session/stand", daten.encode(), kopf)) as r: return r.status
        except urllib.error.HTTPError as e: return e.code
    def test_session(self):
        for pfad, art in (("/session", "session.js"), ("/session.js", "pruefGeraete"), ("/probe.js", "class Probe")): self.assertIn(art, ruf(pfad)[1])
        self.assertEqual(self.stand('{"plan": null, "pa": {"fehler": 2}, "afzeit": 4}'), 200)
        self.assertEqual(self.stand('{"afzeit": null, "haken": {"1": 5}}'), 200)
        self.assertEqual(self.stand(), {"pa": {"fehler": 2}, "haken": {"1": 5}})
        for d in ('{"x": 1}', '{"plan": 3}', '[1]', 'kaputt', '{"plan": {"name": "' + "x" * 20000 + '"}}'): self.assertEqual(self.stand(d), 400, d[:20])
        self.assertEqual(self.stand('{"pa": null}', Origin="https://boese.example"), 403)
        self.assertEqual(self.stand(), {"pa": {"fehler": 2}, "haken": {"1": 5}}); self.assertEqual(geschrieben, [])
    def test_bildwerte(self):
        def fits(muster, zeilen, bit=16):
            k = [("SIMPLE", "T"), ("BITPIX", bit), ("NAXIS", 2), ("NAXIS1", len(zeilen[0])), ("NAXIS2", len(zeilen)), ("BZERO", 32768)] + ([("BAYERPAT", f"'{muster}    '")] if muster else [])
            kopf = "".join(f"{a:<8}= {b:>20} / x".ljust(80) for a, b in k) + "END".ljust(80)
            return kopf.ljust(2880).encode() + b"".join(struct.pack(f">{len(r)}h", *[w - 32768 for w in r]) for r in zeilen)
        zeilen = [[10, 20] * 8, [30, 65535] * 8] * 8
        def farben(d): return {k["n"]: (k["min"], k["max"]) for k in helligkeit.statistik(d)["kanaele"]}
        self.assertEqual(farben(fits("RGGB", zeilen)), {"R": (10, 10), "G": (20, 30), "B": (65535, 65535)})
        self.assertEqual(farben(fits("GBRG", zeilen)), {"R": (30, 30), "G": (10, 65535), "B": (20, 20)})
        self.assertEqual(farben(fits("", zeilen)), {"": (10, 65535)})
        roh = b"RAW2" + struct.pack("<II", 16, 16) + b"".join(struct.pack("<16H", *r) for r in zeilen); self.assertEqual(farben(roh), {"": (10, 65535)})
        r = helligkeit.statistik(fits("RGGB", [[700, 800] * 8, [800, 900] * 8] * 8))
        self.assertEqual((r["breite"], r["hoehe"], r["bit"], r["kanaele"][0]["mittel"], r["kanaele"][2]["median"]), (16, 16, 16, 700, 900))
        self.assertEqual([k["satt"] for k in helligkeit.statistik(fits("RGGB", zeilen))["kanaele"]], [0, 0, 100])
        self.assertEqual(helligkeit.statistik(roh)["kanaele"][0]["satt"], 25)
        for d in (b"", b"SIMPLE", fits("RGGB", zeilen)[:-5], fits("", zeilen, -32)):
            with self.assertRaises(z.Fehler): helligkeit.statistik(d)
        self.assertEqual(ruf("/bildwerte?bild=/etc/passwd")[0], 400)
    def fahre(self, nr, richtung, an, **kopf):
        kopf.setdefault("Origin", BASIS)
        try:
            with urllib.request.urlopen(urllib.request.Request(BASIS + "/montierung/fahren", json.dumps({"nr": nr, "richtung": richtung, "an": an}).encode(), kopf)) as r: return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e: return e.code, None
    def warte(self, was, sek=3):
        ende = time.monotonic() + sek
        while time.monotonic() < ende:
            if was(): return True
            time.sleep(.02)
        return False
    def test_fahren(self):
        dec, ra = ("Mount Agent", "MOUNT_MOTION_DEC"), ("Mount Agent", "MOUNT_MOTION_RA")
        Falsch.timeout, server.fahren.LEBENSZEICHEN = .6, .2
        self.assertEqual(self.fahre(1, "N", True)[0], 200)  # ohne Montierung: Fehler bei der nächsten Meldung
        self.assertTrue(self.warte(lambda: 1 in server.fahren.FAHRT.fehler, 5)); self.assertEqual(self.fahre(1, "N", True)[0], 409)
        welt[dec], welt[ra] = ["Switch", "Ok", {"NORTH": False, "SOUTH": False}], ["Switch", "Ok", {"WEST": False, "EAST": False}]
        try:
            self.assertEqual(self.fahre(2, "N", True), (200, {"faehrt": True})); self.assertTrue(self.warte(lambda: welt[dec][2]["NORTH"]))
            for _ in range(6): time.sleep(.25); self.assertEqual(self.fahre(2, "N", True)[1], {"faehrt": True})
            self.assertTrue(welt[dec][2]["NORTH"]); self.assertEqual(self.fahre(3, "W", True)[0], 409)  # nur einer zugleich
            self.fahre(2, "N", False); self.assertTrue(self.warte(lambda: not welt[dec][2]["NORTH"], .5)); self.assertEqual(self.fahre(2, "N", True)[1], {"faehrt": False})
            self.assertTrue(self.warte(lambda: server.fahren.FAHRT.nr is None))
            self.fahre(4, "O", True); self.assertTrue(self.warte(lambda: welt[ra][2]["EAST"]))  # der Browser verstummt
            t = time.monotonic(); self.assertTrue(self.warte(lambda: not welt[ra][2]["EAST"])); self.assertLess(time.monotonic() - t, 1.5)
            self.assertTrue(self.warte(lambda: server.fahren.FAHRT.nr is None))
            self.fahre(5, "S", False); self.assertEqual(self.fahre(5, "S", True)[1], {"faehrt": False})  # Loslassen kam zuerst
            self.assertEqual(self.fahre(6, "X", True)[0], 400); self.assertEqual(self.fahre(7, "N", True, Origin="https://boese.example")[0], 403)
            self.assertEqual(welt[dec][2], {"NORTH": False, "SOUTH": False}); self.assertEqual({k for k in geschrieben}, {dec, ra})
        finally: del welt[dec], welt[ra]; geschrieben.clear(); Falsch.timeout = None
    def kuehle(self, **d):
        c, t = ruf_json("/kuehlung", d) if d else ruf("/kuehlung"); return c, (json.loads(t) if t.startswith("{") else t)
    @contextlib.contextmanager
    def schnell(self, **k):
        """Zeitraffer: 1 Grad je 0,1 s statt je 20 s. Waid fragt entsprechend öfter."""
        neu = {"TAKT": .1, "STABIL": .4, "NACHLAUF": .4, "GEDULD": .8, "STILLSTAND": .6, "AUSFALL": 1.2, "ANTWORT": 1, "MESSEN": .05, "RUHE": .02, "FRAGEN": .03}
        K = server.kuehlung; alt = {n: getattr(K, n) for n in neu}
        for n, v in {**neu, **k}.items(): setattr(K, n, v)
        K.RAMPE = K.Rampe()
        try: yield K
        finally:
            K.RAMPE.halte(); self.warte(lambda: not K.RAMPE.laeuft, 5); Kamera.da = False
            for n, v in alt.items(): setattr(K, n, v)
    def fertig(self, K, sek=12): self.assertTrue(self.warte(lambda: not K.RAMPE.laeuft, sek), K.RAMPE.stand()); return self.kuehle()[1]
    def test_kuehlen(self):
        with self.schnell() as K:
            self.assertEqual(self.kuehle(art="kuehlen", ziel=-10)[0], 409); self.assertFalse(self.kuehle()[1]["laeuft"])  # ohne Kamera
            Kamera.stecke_an(10.3, False); c, s = self.kuehle(art="kuehlen", ziel=-10); self.assertEqual(c, 200, s)
            self.assertTrue(self.warte(lambda: K.RAMPE.soll is not None)); s = self.kuehle()[1]
            self.assertEqual(s["vorschau"][-1][1], -10); self.assertAlmostEqual(s["dauer"], 20 * .1 + .4, delta=.4); self.assertTrue(os.path.exists(K._merkdatei()))
            self.assertEqual(self.kuehle(art="waermen")[0], 409)  # nur eine Rampe zugleich
            s = self.fertig(K); self.assertEqual((s["phase"], s["ist"], s["vorschau"]), ("fertig", -10, []), s)
            self.assertEqual(Kamera.ziele, list(range(10, -11, -1)))  # Grad für Grad, ohne Sprung
            self.assertGreater(len(s["verlauf"]), 20); self.assertFalse(os.path.exists(K._merkdatei()))
            self.assertEqual({k for k in geschrieben}, {(Kamera.I, "CCD_TEMPERATURE"), (Kamera.I, "CCD_COOLER")})
            for d in ({"art": "kuehlen"}, {"art": "kuehlen", "ziel": True}, {"art": "kuehlen", "ziel": -99}, {"art": "kuehlen", "ziel": "x"}, {"art": "x"}): self.assertEqual(self.kuehle(**d)[0], 400, d)
            self.assertEqual(ruf_json("/kuehlung", {"art": "halt"}, Origin="https://boese.example")[0], 403)
    def test_kuehlen_zu_kalt(self):
        with self.schnell() as K:
            Kamera.stecke_an(5, False, kalt=-3); self.kuehle(art="kuehlen", ziel=-10); s = self.fertig(K)
            self.assertEqual(s["phase"], "fehler"); self.assertIn("zu kalt", s["text"]); self.assertIn("100 %", s["text"]); self.assertGreaterEqual(min(Kamera.ziele), -5); self.assertTrue(welt[Kamera.I, "CCD_COOLER"][2]["ON"])
    def test_aufwaermen(self):
        for aussen, fuehler, ende in ((10, 10.2, 10), (10, 14, 10), (10, None, 10), (-12, -12, -12)):  # Fühler richtig, zu warm, fehlt; Frost
            with self.subTest(fuehler=fuehler), self.schnell() as K:
                welt.pop((Kamera.I, "FOCUSER_TEMPERATURE"), None); Kamera.stecke_an(-10, True, aussen=aussen, fuehler=fuehler)
                c, s = self.kuehle(art="waermen"); self.assertEqual(c, 200, s); s = self.fertig(K)
                self.assertEqual((s["phase"], s["text"]), ("fertig", "Die Kamera kann vom Strom."), s); self.assertFalse(welt[Kamera.I, "CCD_COOLER"][2]["ON"])
                self.assertEqual(Kamera.ziele, sorted(Kamera.ziele)); self.assertEqual(Kamera.ziele[0], min(-10, aussen)); self.assertLessEqual(max(Kamera.ziele), ende + 5); self.assertGreaterEqual(max(Kamera.ziele), ende)
                aus = [p for p in s["verlauf"] if p[1] is None]; self.assertGreaterEqual(aus[-1][0] - aus[0][0], .3)
                self.assertEqual(self.kuehle(art="waermen")[0], 409)  # Kühlung ist schon aus
    def test_kuehlung_stoerungen(self):
        def los(art="kuehlen"): K.RAMPE = K.Rampe(); Kamera.stecke_an(10 if art == "kuehlen" else -10, art != "kuehlen"); c, s = self.kuehle(**{"art": art, **({"ziel": -10} if art == "kuehlen" else {})}); self.assertEqual(c, 200, s); self.assertTrue(self.warte(lambda: len(Kamera.ziele) > 4))
        with self.schnell() as K:
            los(); Kamera.ziel = -25; s = self.fertig(K); self.assertIn("woanders auf −25 °C", s["text"]); self.assertEqual(Kamera.ziel, -25)
            los(); welt[Kamera.I, "CCD_COOLER"][2].update(ON=False, OFF=True); self.assertIn("woanders ausgeschaltet", self.fertig(K)["text"])
            los(); self.kuehle(art="halt"); s = self.fertig(K); self.assertEqual(s["phase"], "angehalten"); self.assertEqual(Kamera.ziel, round(s["ist"])); self.assertTrue(welt[Kamera.I, "CCD_COOLER"][2]["ON"])
            los("waermen"); welt[Kamera.I, "AGENT_START_PROCESS"] = ["Switch", "Busy", {"EXPOSURE": True}]; self.assertIn("Aufnahme", self.fertig(K)["text"]); self.assertTrue(welt[Kamera.I, "CCD_COOLER"][2]["ON"])
            self.assertEqual(self.kuehle(art="kuehlen", ziel=-10)[0], 409)  # während der Aufnahme
            los(); t = welt.pop((Kamera.I, "CCD_TEMPERATURE")); K.RAMPE.ind.werte.pop((Kamera.I, "CCD_TEMPERATURE"), None); s = self.fertig(K); self.assertEqual(s["phase"], "fehler"); self.assertIn("antwortet nicht", s["text"]); welt[Kamera.I, "CCD_TEMPERATURE"] = t
            los(); K.RAMPE.ind.s.shutdown(socket.SHUT_RDWR); self.assertEqual(self.fertig(K)["phase"], "fertig")  # Verbindung bricht ab, Waid verbindet neu
            with open(K._merkdatei(), "w") as f: json.dump({"art": "kuehlen", "ziel": -10}, f)
            K.RAMPE = K.Rampe(); s = self.kuehle()[1]; self.assertEqual((s["laeuft"], s["phase"]), (False, "fehler")); self.assertIn("neu gestartet", s["text"]); os.remove(K._merkdatei())
    @contextlib.contextmanager
    def fokus(self):
        A, I = server.autofokus, "Imager Agent"; alt = A.FRAGEN, A.PAUSE, A.STARTFRIST; A.FRAGEN, A.PAUSE, A.STARTFRIST = .1, .1, .6
        welt[I, "AGENT_START_PROCESS"] = ["Switch", "Ok", {"FOCUSING": False, "EXPOSURE": False}]; welt[I, "AGENT_IMAGER_STATS"] = ["Number", "Ok", {"FRAME": 0, "HFD": 0, "FOCUS_POSITION": 0, "RMS_CONTRAST": 0}]
        welt[I, "AGENT_IMAGER_BATCH"] = ["Number", "Ok", {"COUNT": 20, "EXPOSURE": 300}]; welt[I, "FOCUSER_POSITION"] = ["Number", "Ok", {"POSITION": 1000}]; welt[I, "FOCUSER_TEMPERATURE"] = ["Number", "Ok", {"TEMPERATURE": 4.5}]
        A.MITSCHRIFT = m = A.Mitschrift(); m.starte(lambda af: server.aendere_stand({"af": af})); server.aendere_stand({"af": None})
        try: self.assertTrue(self.warte(lambda: m.verbunden and (I, "FOCUSER_TEMPERATURE") in m_werte(m))); yield m
        finally: m.aus.set(); time.sleep(.3); A.FRAGEN, A.PAUSE, A.STARTFRIST = alt; server.aendere_stand({"af": None})
    def messe(self, *punkte, ab=1):
        for f, (pos, hfd) in enumerate(punkte, ab):
            rundruf("FOCUSER_POSITION", POSITION=pos); rundruf("AGENT_IMAGER_STATS", FRAME=f, HFD=hfd, **({"FOCUS_POSITION": pos} if hfd else {})); time.sleep(.03)
    def test_autofokus_mitschreiben(self):
        kurve = [[900, 5.0], [950, 3.0], [1000, 2.1], [1050, 3.2]]
        with self.fokus() as m:
            self.assertEqual(ruf_json("/autofokus", {"COUNT": 20, "EXPOSURE": 300, "FOKUS": 3})[0], 200); rundruf("AGENT_IMAGER_BATCH", COUNT=1, EXPOSURE=3)
            rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 5.0), (925, 0), (950, 3.4), (950, 3.0), (950, 3.3), (1000, 2.1), (1050, 3.2))
            self.assertTrue(self.warte(lambda: len(m.proben) == 5)); d = json.loads(ruf("/autofokus")[1]); self.assertTrue(d["laeuft"]); self.assertEqual(d["proben"], [[900, 5], [925, None], [950, 3], [1000, 2.1], [1050, 3.2]])
            self.assertEqual(welt["Imager Agent", "AGENT_IMAGER_BATCH"][2]["COUNT"], 1)  # erst nach dem Lauf zurück
            rundruf("AGENT_IMAGER_STATS", text="U-Curve found best focus at position 1003.250"); rundruf("FOCUSER_POSITION", POSITION=1003); rundruf("AGENT_START_PROCESS", "Ok", FOCUSING=False)
            self.assertTrue(self.warte(lambda: self.stand().get("af"))); af = self.stand()["af"]; self.assertEqual((af["kurve"], af["ziel"], af["pos"], af["temp"]), (kurve, 1003.25, 1003, 4.5)); self.assertLess(abs(af["zeit"] / 1000 - time.time()), 5)
            self.assertTrue(self.warte(lambda: welt["Imager Agent", "AGENT_IMAGER_BATCH"][2] == {"COUNT": 20, "EXPOSURE": 300})); self.assertEqual({k for k in geschrieben}, {("Imager Agent", "AGENT_IMAGER_BATCH")})
            zeit = af["zeit"]; rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 6)); rundruf("AGENT_START_PROCESS", "Alert", FOCUSING=False)  # gescheitert
            self.assertTrue(self.warte(lambda: not m.laeuft and m.proben == [(900, 6)])); self.assertEqual(self.stand()["af"]["zeit"], zeit)
            rundruf("AGENT_START_PROCESS", "Busy", EXPOSURE=True); time.sleep(.1); self.assertFalse(m.laeuft); rundruf("AGENT_START_PROCESS", "Ok", EXPOSURE=False)
    def test_autofokus_serie_zurueck(self):
        B = ("Imager Agent", "AGENT_IMAGER_BATCH")
        with self.fokus() as m:
            ruf_json("/autofokus", {"COUNT": 20, "EXPOSURE": 300, "FOKUS": 3}); rundruf(B[1], COUNT=1, EXPOSURE=3)  # der Autofokus startet nie
            ruf_json("/autofokus", {"COUNT": 1, "EXPOSURE": 3, "FOKUS": 3}); self.assertEqual(m.zurueck["COUNT"], 20)  # zweiter Versuch vergisst die alte Serie nicht
            self.assertTrue(self.warte(lambda: welt[B][2] == {"COUNT": 20, "EXPOSURE": 300})); self.assertTrue(self.warte(lambda: not os.path.exists(server.autofokus._merkdatei())))
            geschrieben.clear(); ruf_json("/autofokus", {"COUNT": 20, "EXPOSURE": 300, "FOKUS": 3}); rundruf(B[1], COUNT=7, EXPOSURE=60)  # inzwischen anders eingestellt
            self.assertTrue(self.warte(lambda: m.zurueck is None)); self.assertEqual((welt[B][2]["COUNT"], geschrieben), (7, []))
            for d in ({}, {"COUNT": "x", "EXPOSURE": 1, "FOKUS": 1}, {"COUNT": 1, "EXPOSURE": 1, "FOKUS": -1}, {"COUNT": True, "EXPOSURE": 1, "FOKUS": 1}): self.assertEqual(ruf_json("/autofokus", d)[0], 400, d)
            self.assertEqual(ruf_json("/autofokus", {"COUNT": 1, "EXPOSURE": 1, "FOKUS": 1}, Origin="https://boese.example")[0], 403)
    def test_autofokus_verbindung(self):
        with self.fokus() as m:
            reisse = lambda: [l.connection.shutdown(socket.SHUT_RDWR) for l in Falsch.leitungen[-1:]]
            rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 5), (950, 3)); self.assertTrue(self.warte(lambda: len(m.proben) == 2)); reisse()
            self.assertTrue(self.warte(lambda: not m.verbunden)); self.assertTrue(self.warte(lambda: m.verbunden)); self.messe((1000, 2), ab=3); self.assertTrue(self.warte(lambda: len(m.proben) == 3))
            rundruf("AGENT_START_PROCESS", "Ok", FOCUSING=False); self.assertTrue(self.warte(lambda: self.stand().get("af"))); server.aendere_stand({"af": None})  # lief weiter: zählt
            rundruf("AGENT_START_PROCESS", "Busy", FOCUSING=True); self.messe((900, 5)); self.assertTrue(self.warte(lambda: m.laeuft)); welt["Imager Agent", "AGENT_START_PROCESS"][1:] = ["Ok", {"FOCUSING": False}]; reisse()
            self.assertTrue(self.warte(lambda: not m.laeuft)); time.sleep(.1); self.assertNotIn("af", self.stand())  # endete ungesehen: zählt nicht
    def test_viele_zugleich(self):
        s = [socket.create_connection(("127.0.0.1", web.server_port), 5) for _ in range(40)]
        for x in s: x.sendall(b"GET /fokus.js HTTP/1.0\r\nHost: localhost\r\n\r\n")
        for x in s: self.assertIn(b"200", x.recv(20)); x.close()
    def test_rechner(self):
        with tempfile.TemporaryDirectory() as w:
            def lege(pfad, text): os.makedirs(os.path.dirname(w + pfad), exist_ok=True); open(w + pfad, "w").write(text)
            def hole(): return json.loads(ruf("/rechner")[1])
            server.WURZEL = w
            try:
                self.assertEqual(hole(), {})
                lege("/proc/stat", "cpu  10 1 5 80 4 0 2 0 7 0\ncpu0 1\n"); self.assertEqual(hole(), {"frei": 84, "gesamt": 102})
                lege("/proc/meminfo", "MemTotal:       12084224 kB\nMemAvailable:    9928756 kB\nHugePages_Total:       0\n")
                for n, (art, t) in enumerate((("iwlwifi_1", "56000"), ("acpitz", "48000"), ("x86_pkg_temp", "51000"), ("kaputt", "x"))):
                    lege(f"/sys/class/thermal/thermal_zone{n}/type", art + "\n"); lege(f"/sys/class/thermal/thermal_zone{n}/temp", t + "\n")
                self.assertEqual(hole(), {"frei": 84, "gesamt": 102, "ram": 9696, "ram_gesamt": 11801, "grad": 51.0})
            finally: server.WURZEL = ""
    def test_aufnahme(self):
        t = ruf("/session")[1]; self.assertIn("/aufnahme.js", t); self.assertIn('id="aufnahme"', t); self.assertIn('id="status"', t)
        for pfad, art in (("/aufnahme.js", "CCD_PREVIEW"), ("/mount3d.js", "./three-0.160.0.js"), ("/OrbitControls.js", "./three-0.160.0.js"), ("/three-0.160.0.js", "MIT"), ("/nacht.js", "nachtsicht"), ("/menue.js", "Burgermenü")):
            c, t = ruf(pfad); self.assertEqual(c, 200, pfad); self.assertIn(art, t, pfad); self.assertNotIn("//cdn", t, pfad)
        for pfad in ("/", "/session", "/kalibrierung", "/telescopius"): t = ruf(pfad)[1]; self.assertIn("/nacht.js", t, pfad); self.assertIn("/menue.js", t, pfad)
        ordner = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "waid")
        for f in os.listdir(ordner):  # jede Datei, die der Browser braucht, hat eine Adresse
            if f.endswith((".js", ".css", ".svg")): self.assertEqual(ruf("/" + f)[0], 200, f)
        with urllib.request.urlopen(BASIS + "/logo-180.png") as r: self.assertEqual((r.headers["Content-Type"], r.read(4)), ("image/png", b"\x89PNG"))
    def test_telescopius_fuellt_plan(self):
        self.stand('{"plan": {"anzahl": 30, "zeit": 180, "gain": 100}}')
        self.assertIn('href="/session"', ruf("/telescopius/uebernehmen", {**M31, "wahl": "nur-solver"})[1])
        p = self.stand()["plan"]; self.assertEqual((p["name"], p["ra"], p["dec"], p["pa"], p["anzahl"], p["zeit"], p["gain"], p["weg"]), ("M 31", .7123, 41.26875, 35, 30, 180, 100, "serie"))
        ruf("/telescopius/uebernehmen", {**M31, "ra": "99", "wahl": "nur-solver"}); self.assertEqual(self.stand()["plan"]["ra"], .7123)
    def test_kalibrierung(self):
        for pfad, art in (("/", 'href="/kalibrierung"'), ("/kalibrierung", "kalibrierung.js"), ("/kalibrierung.js", "PREVIEW_1"), ("/gemeinsam.js", "function pruefKamera"), ("/gemeinsam.js", "AGENT_WHEEL_FILTER"), ("/kalibrierung", 'name="filter"'), ("/session", 'name="filter"'), ("/app.css", ".liste")): self.assertIn(art, ruf(pfad)[1])
        self.assertEqual(self.stand('{"kal": {"COUNT": 1}, "kalwahl": {}, "bilder": {}, "flats": {"D1": {"zeit": 1.5}}}'), 200)
        self.assertEqual(self.stand('{"kal": null, "kalwahl": null, "bilder": null, "flats": null}'), 200); self.assertEqual(self.stand('{"flats": 3}'), 400)
    def test_system(self):
        S = server.system; alt = S._logind, S._beende, os.environ.get("WAID_DIENST"); rufe, ende = [], threading.Event(); recht = ["yes"]
        S._logind = lambda *a: rufe.append(a) or f's "{recht[0]}"'; S._beende = ende.set
        def post(was, **k): return ruf_json("/system", {"was": was}, **k)
        def hole(): return json.loads(ruf("/system")[1])
        try:
            os.environ.pop("WAID_DIENST", None)
            for was in ("waid", "neustart", "aus"): self.assertEqual(post(was)[0], 409)  # nur als Dienst
            self.assertEqual((rufe, hole()["dienst"]), ([], False))
            os.environ["WAID_DIENST"] = "1"
            for was in ("", None, "sleep", 1, ["aus"]): self.assertEqual(post(was)[0], 400)
            self.assertEqual(post("aus", Origin="http://boese.example")[0], 403); self.assertEqual(ruf("/system?was=aus")[0], 200); self.assertFalse([r for r in rufe if not r[0].startswith("Can")])
            self.assertEqual(post("neustart")[0], 200); self.assertEqual(rufe[-1], ("Reboot", "b", "false")); self.assertEqual(post("aus")[0], 200); self.assertEqual(rufe[-1], ("PowerOff", "b", "false"))
            recht[0] = "challenge"; rufe.clear(); self.assertEqual(post("aus")[0], 409); self.assertEqual(rufe, [("CanPowerOff",)]); self.assertFalse(hole()["aus"])
            server.fahren.FAHRT.nr = 5
            try: self.assertIn("bewegt", post("waid")[1])
            finally: server.fahren.FAHRT.nr = None
            self.assertFalse(ende.is_set()); self.assertEqual(post("waid")[0], 200); self.assertTrue(ende.wait(3))
            Kamera.stecke_an(-10, True); welt["Imager Agent", "AGENT_START_PROCESS"][1] = "Busy"; welt["Mount Agent", "MOUNT_PARK"] = ["Switch", "Ok", {"PARKED": False, "UNPARKED": True}]
            t = " ".join(hole()["hinweise"]["system"])
            for s in ("nimmt gerade auf", "gekühlt", "nicht geparkt"): self.assertIn(s, t)
            self.assertEqual(json.loads(ruf("/system?kurz")[1]), {"start": S.START}); self.assertIn("System herunterfahren", ruf("/menue.js")[1])
        finally:
            S._logind, S._beende = alt[:2]; os.environ.pop("WAID_DIENST", None); Kamera.da = False
            if alt[2]: os.environ["WAID_DIENST"] = alt[2]
    def test_app(self):
        m = json.loads(ruf("/app.webmanifest")[1]); self.assertEqual((m["display"], m["scope"], ruf(m["start_url"])[0]), ("standalone", "/", 200))
        for pfad in ("/", "/session", "/kalibrierung", "/telescopius"):
            t = ruf(pfad)[1]
            for s in ("/app.webmanifest", "/tablet.css", "apple-mobile-web-app-capable"): self.assertIn(s, t, pfad)
        self.assertEqual(ruf("/tablet.css")[0], 200); self.assertIn("/gesten.js", ruf("/session")[1]); self.assertIn('id="zoomwert"', ruf("/session")[1])
        t = ruf("/session")[1]; self.assertIn("/ablauf.js", t); self.assertIn('name="start"', t); self.assertIn('id="ablaufbalken"', t); self.assertIn("Noch keine Startzeit geplant", ruf("/session.js")[1]); self.assertIn("function hoehenkurve", ruf("/ablauf.js")[1]); self.assertIn("function pruefMond", ruf("/ablauf.js")[1]); self.assertIn("function ohneKuehlung", ruf("/kuehlung.js")[1]); self.assertIn("/rahmen.css", t); self.assertEqual(ruf("/rahmen.css")[0], 200)
        for i in ("hauptplatz", "ebenenknopf", "ebenenliste", "tafeln", "felder", "nacht", "weg", "links", "rechts", "lauf", "verlauf", "alarm"): self.assertEqual(t.count(f'id="{i}"'), 1, i)
        for i in ("leiste", "ansicht", "klapp", "vorschau"): self.assertNotIn(f'id="{i}"', t)
    def test_helligkeit(self):
        b, h = 600, 400  # Farbsensor: jeder Kanal hat seine eigene Helligkeit
        bild = b"RAW2" + struct.pack("<II", b, h) + (array.array("H", [10000, 20000] * (b // 2)).tobytes() + array.array("H", [30000, 5000] * (b // 2)).tobytes()) * (h // 2)
        e = helligkeit.miss(bild); self.assertAlmostEqual(e["hell"], 30000 / 65535); self.assertAlmostEqual(e["dunkel"], 5000 / 65535)
        self.assertEqual(helligkeit.miss(b"RAW1" + struct.pack("<II", 4, 4) + b"\xff" * 16)["hell"], 1)
        self.assertAlmostEqual(helligkeit.miss(b"RAW3" + struct.pack("<II", 4, 4) + bytes([51, 102, 153]) * 16)["hell"], .6)
        for d in (b"", b"RAW2", bild[:-1], b"SIMPLE  =" + b" " * 99, b"RAW2" + struct.pack("<II", 0, 0)):
            with self.assertRaises(z.Fehler): helligkeit.miss(d)
        class Bild(server.BaseHTTPRequestHandler):
            def do_GET(self): self.send_response(200 if self.path == "/blob/0x7f.raw" else 404); self.end_headers(); self.wfile.write(bild if self.path == "/blob/0x7f.raw" else b"")
            def log_message(self, *a): pass
        s = server.ThreadingHTTPServer(("127.0.0.1", 0), Bild); threading.Thread(target=s.serve_forever, daemon=True).start()
        alt = z.INDIGO; z.INDIGO = s.server_address
        try:
            c, t = ruf("/kalibrierung/helligkeit?bild=/blob/0x7f.raw"); self.assertEqual((c, json.loads(t)["voll"]), (200, 65535))
            for p in ("/blob/0x8.raw", "/blob/0x7f.jpeg", "/mng.html", "@boese.example/blob/0x7f.raw", ""): self.assertEqual(ruf("/kalibrierung/helligkeit?bild=" + p)[0], 400, p)
        finally: z.INDIGO = alt; s.shutdown()
    def test_autofokus(self):
        t = ruf("/session")[1]
        for i in ("/fokus.js", 'id="sternfeld"', 'id="fokuskurve"', 'id="reihe"', 'id="afzeit"'): self.assertIn(i, t)
        self.assertEqual(self.stand('{"af": {"zeit": 1, "kurve": [[1350, 8.1], [1452, 2.05]], "ziel": 1452.3}}'), 200); self.assertEqual(self.stand('{"af": null}'), 200)
        jpeg = b"\xff\xd8\xff\xe0" + b"x" * 50
        class Bild(server.BaseHTTPRequestHandler):
            def do_GET(self): self.send_response(200); self.end_headers(); self.wfile.write(jpeg if self.path == "/blob/0x7f.jpeg" else b"<html>")
            def log_message(self, *a): pass
        s = server.ThreadingHTTPServer(("127.0.0.1", 0), Bild); threading.Thread(target=s.serve_forever, daemon=True).start()
        alt = z.INDIGO; z.INDIGO = s.server_address
        try:
            with urllib.request.urlopen(BASIS + "/vorschau?bild=/blob/0x7f.jpeg") as r: self.assertEqual((r.headers["Content-Type"], r.read()), ("image/jpeg", jpeg))
            for p in ("/blob/0x8.jpeg", "/blob/0x7f.raw", "/mng.html", "@boese.example/blob/0x7f.jpeg", "/blob/0x7f.jpeg/../x", ""): self.assertEqual(ruf("/vorschau?bild=" + p)[0], 400, p)
        finally: z.INDIGO = alt; s.shutdown()
    def test_verbindung_ohne_anfrage(self):
        # Browser öffnen Verbindungen auf Vorrat. Läuft so eine ab, gibt es noch keinen Pfad.
        class Kurz(server.Anfrage): timeout = .2; log_message = PROTOKOLL
        s = server.ThreadingHTTPServer(("127.0.0.1", 0), Kurz); threading.Thread(target=s.serve_forever, daemon=True).start()
        aus = io.StringIO()
        with contextlib.redirect_stderr(aus):
            with socket.create_connection(s.server_address, 5) as c: self.assertEqual(c.recv(1), b"")
            s.shutdown(); s.server_close()
        self.assertNotIn("Traceback", aus.getvalue())
    def test_offline(self):
        alt = z.INDIGO; z.INDIGO = ("127.0.0.1", 1)
        try: self.assertIn("antwortet nicht", self.seite()[1])
        finally: z.INDIGO = alt
if __name__ == "__main__":
    if "--demo" in sys.argv: threading.Event().wait()  # Seite mit Testdaten auf Port 8095
    unittest.main()
