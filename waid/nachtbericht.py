# SPDX-License-Identifier: GPL-3.0-only
"""Fasst jede Nacht aus dem Ereignisbuch in einer HTML-Datei zusammen, die für sich allein und ohne Internet funktioniert.

Geschrieben wird nach jedem Ende einer Aufnahme, egal wie sie ausging, immer in dieselbe Datei je Nacht. Bescheid gibt Waid erst,
wenn die Nacht vorbei ist: 5 min ohne Aufnahme bei geparkter Montierung, sonst 30 min, oder beim Herunterfahren über Waid.
Was durch einen Stromausfall fehlt, holt der nächste Start nach. Ein Abbruch von Hand ist ein normales Ende."""
import datetime
import html
import json
import os
import re
import sys
import threading
import time

import ereignisse
import mitteilungen
import telescopius

GEPARKT, RUHE, FRISCH = 300, 1800, 36 * 3600  # Sekunden: Ruhe bis zum Bescheid mit und ohne Parken, und so alt darf eine Nacht dafür sein
BEHALTE = 100  # Seiten auf dem Rechner
NACHT = re.compile(r"\d{4}-\d\d-\d\d")
MONATE = "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split()
ENDEN = {"fertig": "fertig", "abgebrochen": "von Hand beendet", "fehler": "mit Fehler abgebrochen", "vorzeitig": "nach Fehler vorzeitig beendet", "unbekannt": "Ende unbekannt"}
_z = mitteilungen._zahl


# ---------- Auswerten ----------
def lies(pfad):
    """Alle Ereignisse einer Nacht mit „t“ in Sekunden, der Zeit nach. Eine angerissene letzte Zeile nach einem Stromausfall fällt weg."""
    l = []
    with open(pfad, encoding="utf-8", errors="replace") as f:
        for zeile in f:
            try:
                e = json.loads(zeile)
                e["t"] = datetime.datetime.fromisoformat(e["zeit"]).timestamp()
                l.append(e)
            except (ValueError, TypeError, KeyError):
                pass
    return sorted(l, key=lambda e: e["t"])


def _mitte(l):
    l = sorted(x for x in l if x is not None)
    return None if not l else l[len(l) // 2] if len(l) % 2 else (l[len(l) // 2 - 1] + l[len(l) // 2]) / 2


def _spannen(l, art, ende):
    """Beginn und Ende von etwas, das mit zustand „start“ anfängt. Ohne Ende gilt der letzte Eintrag."""
    r, ab = [], None
    for e in l:
        if e["art"] == art:
            if e.get("zustand") == "start":
                ab = ab or e
            elif ab:
                r.append((ab["t"], e["t"], e))
                ab = None
    return r + ([(ab["t"], max(ende, ab["t"]), None)] if ab else [])


def werte_aus(l):
    bilder = [e for e in l if e["art"] == "bild"]
    d = {"bilder": bilder, "laeufe": [], "teile": [], "stoerungen": [], "flips": [], "laeuft": False}
    lauf = teil = None
    davor = 0
    letzt = l[-1]["t"] if l else 0
    offen = {}
    for e in l:
        art = e["art"]
        if art == "aufnahme_start":
            if lauf and e.get("objekt") != teil[2]:  # der Strom war weg, danach ging es mit etwas anderem weiter
                lauf.update(bis=davor, ergebnis="unbekannt")
                teil[1], lauf = davor, None
            if lauf is None:  # sonst hat Waid zwischendurch neu gestartet, und die Aufnahme lief weiter
                lauf = {**e, "von": e["t"], "bis": None, "ergebnis": None}
                d["laeufe"].append(lauf)
                teil = [e["t"], None, e.get("objekt")]
                d["teile"].append(teil)
        elif art == "objekt" and lauf:
            teil[1] = e["t"]
            teil = [e["t"], None, e.get("objekt")]
            d["teile"].append(teil)
        elif art == "aufnahme_ende" and lauf:
            lauf.update(bis=e["t"], ergebnis=e.get("ergebnis"), bilder=e.get("bilder"))
            teil[1], lauf = e["t"], None
        elif art == "stoerung":
            offen.setdefault(e.get("kennung"), []).append(e)
            d["stoerungen"].append(e)
        elif art == "entwarnung":
            for s in offen.pop(e.get("kennung"), []):
                s["bis"] = e["t"]
        elif art == "flip" and e.get("zustand") in ("fertig", "fehler"):
            d["flips"].append(e)
        elif art == "montierung":
            d["montierung" if "parkt" in str(e.get("zustand")) else "nachfuehrung"] = e.get("zustand")
        if art in ("bild", "aufnahme_start", "objekt"):
            davor = e["t"]
    d["laeuft"] = lauf is not None
    for a in d["laeufe"]:  # gezählte Lights, Kalibrierbilder kennt nur die Serie selbst
        n = sum(a["von"] <= b["t"] <= (a["bis"] or letzt) + 30 for b in bilder)
        a["umfang"] = _lights(n) if n else f"{a['bilder']:.0f} Bilder" if _z(a.get("bilder")) else ""
    for t in d["teile"]:
        t[1] = t[1] or letzt
    zeiten = [x for a in d["teile"] for x in a[:2]] + [e["t"] for e in bilder]
    d["von"], d["bis"] = (min(zeiten), max(zeiten)) if zeiten else (0, 0)
    d["guiding"], d["fokus"] = _spannen(l, "guiding", d["bis"]), _spannen(l, "autofokus", d["bis"])
    # Je Ziel, Filter und Belichtung
    gruppen = {}
    for b in bilder:
        gruppen.setdefault((b.get("objekt") or "Ohne Namen", b.get("filter") or "", _z(b.get("belichtung")) or 0), []).append(b)
    d["ziele"] = [{"objekt": o, "filter": f, "belichtung": s, "anzahl": len(g), "sekunden": s * len(g),
                   "hfd": _mitte([_schaerfe(b) for b in g]), "rms": _mitte([_z(b.get("rms")) for b in g])} for (o, f, s), g in gruppen.items()]
    d["sekunden"] = sum(z["sekunden"] for z in d["ziele"])
    # Auffällig ist, was deutlich schlechter ist als die Mitte der Bilder gleicher Art
    d["auffaellig"] = []
    for g in gruppen.values():
        if len(g) < 5:
            continue
        hfd, sterne, rms = (_mitte([_z(b.get(k)) for b in g]) for k in ("hfd_px", "sterne", "rms"))
        for b in g:
            h, s, r = (_z(b.get(k)) for k in ("hfd_px", "sterne", "rms"))
            gruende = [t for t, x in (("unscharf", hfd and h and h > 1.3 * hfd), ("wenige Sterne", sterne and s is not None and s < .6 * sterne),
                                      ("Guiding schlecht", rms and r and r > 1.6 * rms and r > 1)) if x]
            if gruende:
                b["auffaellig"] = ", ".join(gruende)
                d["auffaellig"].append(b)
    d["auffaellig"].sort(key=lambda b: b["t"])
    d["bogen"] = bool(bilder) and all(b.get("hfd_bogensekunden") for b in bilder if b.get("hfd_px"))
    return d


def _schaerfe(b):
    return _z(b.get("hfd_bogensekunden")) or _z(b.get("hfd_px"))


# ---------- Schreibweisen ----------
def _k(x, n=1):
    return "–" if x is None else mitteilungen._komma(x, n)


def _uhr(t, sek=False):
    return time.strftime("%H:%M:%S" if sek else "%H:%M", time.localtime(t))


def _dauer(s):
    m = round(s / 60)
    return f"{m // 60} h {m % 60:02d} min" if m >= 60 else f"{m} min" if s >= 60 else f"{round(s)} s"


def _belichtung(s):
    return f"{s:g} s".replace(".", ",")


def _lights(n):
    return f"{n} Light{'' if n == 1 else 's'}"


def titel(nacht):
    a = datetime.date.fromisoformat(nacht)
    b = a + datetime.timedelta(days=1)
    vorn = f"{a.day}." + ("" if a.month == b.month else f" {MONATE[a.month - 1]}") + ("" if a.year == b.year else f" {a.year}")
    return f"Nacht vom {vorn} auf den {b.day}. {MONATE[b.month - 1]} {b.year}"


def _fuehrt_nach(d):
    return not d["laeuft"] and d.get("nachfuehrung") == "Nachführung an" and d.get("montierung") != "geparkt"


def kurz(d):
    """Der Text der Mitteilung."""
    ziele = {}
    for z in d["ziele"]:
        a = ziele.setdefault(z["objekt"], [0, 0])
        a[0] += z["anzahl"]
        a[1] += z["sekunden"]
    t = " ".join(f"{o}: {_lights(n)}, {_dauer(s)}." for o, (n, s) in ziele.items())
    hfd, rms = _mitte([_schaerfe(b) for b in d["bilder"]]), _mitte([_z(b.get("rms")) for b in d["bilder"]])
    if hfd:
        t += f" Schärfe {_k(hfd)}{'″' if d['bogen'] else ' px'}."
    if rms:
        t += f" Guiding {_k(rms, 2)}″."
    if d["stoerungen"]:
        t += f" {len(d['stoerungen'])} Störung{'' if len(d['stoerungen']) == 1 else 'en'}."
    return t + (" Achtung: Die Montierung ist nicht geparkt und führt noch nach." if _fuehrt_nach(d) else "")


# ---------- Die Seite ----------
STIL = """
:root{color-scheme:light dark;--bg:#f4f6f8;--fl:#fff;--ln:#dfe4e9;--tx:#191d21;--le:#5c6670;--ak:#257de0;--sl:#c62f30;--balken:#257de0}
@media(prefers-color-scheme:dark){:root{--bg:#101418;--fl:#1a2027;--ln:#323b45;--tx:#eef2f5;--le:#9fabb7;--ak:#5aa9ff;--sl:#eb6263;--balken:#338ced}}
*{box-sizing:border-box}body{margin:0 auto;max-width:1000px;padding:20px 16px 60px;background:var(--bg);color:var(--tx);font:16px/1.5 -apple-system,system-ui,sans-serif;-webkit-text-size-adjust:100%}
h1{font-size:26px;line-height:1.25;margin:0 0 4px}h2{font-size:18px;margin:0 0 10px}p{margin:0 0 10px}a{color:var(--ak)}small,.leise{color:var(--le)}
nav{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0 0 18px;font-size:15px}
section{background:var(--fl);border:1px solid var(--ln);border-radius:12px;padding:16px;margin:14px 0}
.achtung{border-left:6px solid var(--sl)}.achtung p:last-child{margin:0}
.kacheln{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:16px 0}.kacheln div{background:var(--fl);border:1px solid var(--ln);border-radius:12px;padding:12px 14px}
.kacheln b{display:block;font-size:25px;line-height:1.25;font-weight:650}.kacheln small{display:block;line-height:1.35}
.breit{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:15px;font-variant-numeric:tabular-nums}th{font-weight:600;color:var(--le);font-size:13px}th,td{text-align:left;padding:6px 14px 6px 0;white-space:nowrap;border-bottom:1px solid var(--ln);vertical-align:top}.r{text-align:right}tr:last-child td{border-bottom:0}.r:last-child{padding-right:0}td:last-child:not(.r){white-space:normal;min-width:120px}
summary{cursor:pointer;font-weight:600}details[open] summary{margin-bottom:10px}
#plan{position:relative;margin-left:38px}#plan :is(.name,h3){margin-left:-38px}.name span{white-space:nowrap}.bahn{position:relative;height:22px;margin:2px 0 10px;background:var(--bg);border-radius:4px}.bahn span{position:absolute;top:0;height:100%;min-width:3px;background:var(--balken);border-right:2px solid var(--fl);border-radius:4px;color:#fff;font-size:13px;line-height:22px;padding-left:6px;white-space:nowrap;overflow:hidden}
.bahn .leer{padding:0}.bahn .rot{background:var(--sl)}.bahn i{position:absolute;top:5px;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:var(--balken);border:2px solid var(--fl);box-sizing:content-box;margin-top:-2px}.bahn .flip{border-radius:2px;transform:rotate(45deg);background:var(--le)}.bahn .miss{background:var(--sl)}
.name{font-size:13px;color:var(--le);line-height:1.4}.name i{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--balken);margin:0 4px 0 8px}.name .flip{border-radius:1px;transform:rotate(45deg);background:var(--le)}.name .miss{background:var(--sl)}
.bild{position:relative;margin:16px 0 0}.bild svg{display:block;width:100%;height:110px;overflow:visible}.bild h3{font-size:14px;margin:0 0 8px;font-weight:600}.gitter{stroke:var(--ln)}.linie{stroke:var(--balken);stroke-width:2;stroke-linecap:round}.punkt{fill:var(--balken);stroke:var(--fl);stroke-width:2}.punkt.schlecht{fill:var(--sl)}svg text{fill:var(--le);font-size:12px;paint-order:stroke;stroke:var(--fl);stroke-width:3px}
.zeiten{position:relative;height:20px;font-size:12px;color:var(--le)}.zeiten span{position:absolute;transform:translateX(-50%)}
#faden{position:absolute;top:0;bottom:0;width:1px;background:var(--le);pointer-events:none}#tipp{position:absolute;top:0;z-index:2;background:var(--fl);border:1px solid var(--ln);border-radius:8px;box-shadow:0 4px 16px #0004;padding:8px 10px;font-size:13px;line-height:1.45;pointer-events:none;white-space:nowrap}#tipp b{font-weight:650}#tipp div{display:block}[hidden]{display:none!important}
@media print{body{background:#fff}section,.kacheln div{break-inside:avoid}}
"""
SKRIPT = """
(()=>{const D=JSON.parse(document.getElementById("daten").textContent),p=document.getElementById("plan"),f=document.getElementById("faden"),t=document.getElementById("tipp");if(!p||!D.length)return;
const zu=()=>{f.hidden=t.hidden=true};
p.addEventListener("pointermove",e=>{const r=p.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*100;let b=D[0];for(const d of D)if(Math.abs(d[0]-x)<Math.abs(b[0]-x))b=d;
f.hidden=t.hidden=false;f.style.left=b[0]+"%";t.replaceChildren(...b[1].map(([w,n])=>{const z=document.createElement("div"),s=document.createElement("b"),k=document.createElement("small");s.textContent=w;k.textContent=n?" "+n:"";z.append(s,k);return z}));
const m=r.width*b[0]/100,w=t.offsetWidth;t.style.left=Math.max(0,m+14+w>r.width?m-14-w:m+14)+"px";t.style.top=Math.max(0,Math.min(r.height-t.offsetHeight,e.clientY-r.top-t.offsetHeight/2))+"px"});
p.addEventListener("pointerleave",zu)})();
"""


def _stufen(a, b):
    """Zwei bis vier runde Werte, die den Bereich abdecken."""
    weite = max(b - a, abs(b) * .05, 1e-6)
    p = 10 ** int(f"{weite / 3:e}".split("e")[1])
    schritt = next(s * p for s in (1, 2, 2.5, 5, 10) if s * p >= weite / 3)
    erste, r = int(a // schritt), []
    while not r or r[-1] < b - schritt * 1e-6:
        r.append((erste + len(r)) * schritt)
    return r if len(r) > 1 else r + [r[0] + schritt]


def _verlauf(d, name, wert, stellen, x, null=False):
    """Eine Kurve über der Nacht. Waagerecht in Prozent, so passt sie ohne Skript auf jede Breite."""
    punkte = [(x(b["t"]), wert(b), b) for b in d["bilder"]]
    da = [w for _, w, _ in punkte if w is not None]
    if len(da) < 2:
        return ""
    stufen = _stufen(0 if null else min(da), max(da))
    y = lambda w: 104 - 98 * (w - stufen[0]) / (stufen[-1] - stufen[0])  # noqa: E731
    s = "".join(f'<line class="gitter" x1="0" x2="100%" y1="{y(w):.1f}" y2="{y(w):.1f}"/>' for w in stufen)
    vor, allein = None, {}
    for p, w, b in punkte:
        if w is None:
            continue
        allein[id(b)] = True
        # Zwischen zwei Zielen oder nach einer langen Pause keine Linie, dort gab es nichts
        if vor and b["t"] - vor[2]["t"] < 3 * (_z(b.get("belichtung")) or 0) + 300 and b.get("objekt") == vor[2].get("objekt"):
            s += f'<line class="linie" x1="{vor[0]:.2f}%" y1="{y(vor[1]):.1f}" x2="{p:.2f}%" y2="{y(w):.1f}"/>'
            allein[id(b)] = allein[id(vor[2])] = False
        vor = p, w, b
    dicht = len(punkte) > 60  # dann reicht die Linie, Punkte bekommen nur auffällige und einzelne Bilder
    s += "".join(f'<circle class="punkt{" schlecht" if b.get("auffaellig") else ""}" cx="{p:.2f}%" cy="{y(w):.1f}" r="{5 if b.get("auffaellig") else 4}"/>'
                 for p, w, b in punkte if w is not None and (b.get("auffaellig") or not dicht or allein[id(b)]))
    s += "".join(f'<text x="-38" y="{y(w) + 4:.1f}">{_k(w, stellen)}</text>' for w in stufen)
    return f'<div class="bild"><h3>{name}</h3><svg role="img" aria-label="{name} im Lauf der Nacht">{s}</svg></div>'


def _tabelle(kopf, zeilen):
    """Spalten, deren Name mit „>“ beginnt, stehen rechts."""
    r = [k.startswith(">") for k in kopf]
    z = lambda t, l: "<tr>" + "".join(f'<{t}{" class=r" if a else ""}>{x}</{t}>' for a, x in zip(r, l)) + "</tr>"  # noqa: E731
    return '<div class="breit"><table>' + z("th", [k.lstrip(">") for k in kopf]) + "".join(z("td", l) for l in zeilen) + "</table></div>"


def seite(nacht, l):
    d, e = werte_aus(l), lambda x: html.escape(str(x))
    b, einheit = d["bilder"], "″" if d["bogen"] else " px"
    x = lambda t: round(min(100, max(0, 100 * (t - d["von"]) / max(1, d["bis"] - d["von"]))), 2)  # noqa: E731
    t = [f"<h1>{titel(nacht)}</h1>"]
    if not b:
        return _huelle(nacht, t[0] + '<section><p>In dieser Nacht gibt es noch keine Lights.</p></section>', [])
    letzt = d["laeufe"][-1] if d["laeufe"] else {}
    stand = "Die Aufnahme lief beim letzten Eintrag noch." if d["laeuft"] else f"Die letzte Aufnahme ist {ENDEN.get(letzt.get('ergebnis'), 'beendet')}." if letzt else ""
    t.append(f'<p class="leise">{_uhr(d["von"])} bis {_uhr(d["bis"])} Uhr. {stand}</p>')
    if _fuehrt_nach(d):
        t.append('<section class="achtung"><p><b>Achtung: Die Montierung ist nicht geparkt und führt nach.</b></p><p>So steht es im letzten Eintrag. Bitte nachsehen, bevor du alles allein lässt.</p></section>')
    hfd, rms, aus = _mitte([_schaerfe(i) for i in b]), _mitte([_z(i.get("rms")) for i in b]), len(d["auffaellig"])
    kacheln = [(_dauer(d["sekunden"]), "belichtet"), (len(b), "Light" if len(b) == 1 else "Lights")]
    kacheln += [(_k(hfd) + einheit, "Schärfe (HFD), typischer Wert")] if hfd else []
    kacheln += [(_k(rms, 2) + "″", "Guiding-Fehler, typischer Wert")] if rms else []
    kacheln += [(len(d["stoerungen"]), "Störung" if len(d["stoerungen"]) == 1 else "Störungen"), (aus, "auffälliges Bild" if aus == 1 else "auffällige Bilder")]
    t.append('<div class="kacheln">' + "".join(f"<div><b>{w}</b><small>{n}</small></div>" for w, n in kacheln) + "</div>")
    mit_filter = any(z["filter"] for z in d["ziele"])
    t.append("<section><h2>Ziele</h2>" + _tabelle(["Ziel"] + ["Filter"] * mit_filter + [">Lights", ">je Bild", ">zusammen", ">Schärfe", ">Guiding"],
             [[e(z["objekt"])] + [e(z["filter"])] * mit_filter + [z["anzahl"], _belichtung(z["belichtung"]), _dauer(z["sekunden"]),
              _k(z["hfd"]) + (einheit if z["hfd"] else ""), _k(z["rms"], 2) + ("″" if z["rms"] else "")] for z in d["ziele"]]) + "</section>")

    # Zeitleiste und Verläufe mit gemeinsamer Zeitachse
    def balken(von, bis, text="", art=""):
        w = round(x(bis) - x(von), 2)
        text = e(text) if text and w > 14 else ""
        return f'<span class="{art}{"" if text else " leer"}" style="left:{x(von)}%;width:{w}%">{text}</span>' if bis >= d["von"] and von <= d["bis"] else ""
    in_nacht = lambda z: d["von"] - 60 <= z <= d["bis"] + 60  # noqa: E731
    p = ['<div class="name">Aufnahme</div><div class="bahn">' + "".join(balken(*a) for a in d["teile"]) + "</div>"]
    if d["guiding"]:
        p.append('<div class="name">Guiding</div><div class="bahn">' + "".join(balken(a, z) for a, z, _ in d["guiding"]) + "</div>")
    marken = [(bis, "miss" if a and a.get("zustand") == "fehler" else "") for _, bis, a in d["fokus"] if in_nacht(bis)]
    marken += [(f["t"], "miss" if f["zustand"] == "fehler" else "flip") for f in d["flips"] if in_nacht(f["t"])]
    if marken:
        p.append('<div class="name">Ereignisse:<span><i></i>Autofokus</span> <span><i class="flip"></i>Meridian-Flip</span> <span><i class="miss"></i>misslungen</span></div><div class="bahn">'
                 + "".join(f'<i class="{a}" style="left:{x(z)}%"></i>' for z, a in marken) + "</div>")
    if d["stoerungen"]:
        p.append('<div class="name">Störungen</div><div class="bahn">' + "".join(balken(s["t"], s.get("bis", s["t"]), "", "rot") for s in d["stoerungen"]) + "</div>")
    p += [_verlauf(d, "Schärfe (HFD) in " + ("Bogensekunden" if d["bogen"] else "Pixeln") + ", kleiner ist besser", _schaerfe, 1, x),
          _verlauf(d, "Erkannte Sterne", lambda i: _z(i.get("sterne")), 0, x, True),
          _verlauf(d, "Guiding-Fehler (RMS) in Bogensekunden", lambda i: _z(i.get("rms")), 2, x, True),
          _verlauf(d, "Helligkeit des Himmels, Zählwert der Kamera", lambda i: _z(i.get("himmel")), 0, x)]
    schritt = next((s for s in (300, 900, 1800, 3600, 7200, 10800) if (d["bis"] - d["von"]) / s <= 7), 21600)
    versatz = datetime.datetime.fromtimestamp(d["von"]).astimezone().utcoffset().total_seconds()
    marke = -(-(d["von"] + versatz) // schritt) * schritt - versatz
    zeiten = ""
    while marke <= d["bis"]:
        zeiten += f'<span style="left:{x(marke)}%">{_uhr(marke)}</span>'
        marke += schritt
    t.append('<section><h2>Verlauf</h2><div id="plan">' + "".join(p) + f'<div class="zeiten">{zeiten}</div><div id="faden" hidden></div><div id="tipp" hidden></div></div>'
             + ('<p class="leise"><small>Rote Punkte sind auffällige Bilder.</small></p>' if aus else "") + "</section>")

    if d["stoerungen"]:
        t.append("<section><h2>Störungen</h2>" + _tabelle(["Beginn", ">Dauer", "Was war"], [[_uhr(s["t"]), _dauer(s["bis"] - s["t"]) if s.get("bis") else "–", e(s.get("text", ""))] for s in d["stoerungen"]]) + "</section>")
    if aus:
        t.append("<section><h2>Auffällige Bilder</h2><p class=leise>Deutlich schlechter als die übrigen Bilder desselben Ziels. Vor dem Stacken ansehen.</p>"
                 + _tabelle(["Zeit", "Ziel", "Grund", ">Schärfe", ">Sterne", ">Guiding", "Datei"], [_bildzeile(i, e, einheit, True) for i in d["auffaellig"]]) + "</section>")
    laeufe = []
    for a in d["laeufe"]:
        n = _z(a.get("anzahl"))
        umfang = a["umfang"]
        umfang += f" <small>von {n:.0f} geplanten</small>" if umfang and n and 0 < n < 65535 and n != a.get("bilder") else ""
        laeufe.append([_uhr(a["von"]), _dauer(a["bis"] - a["von"]) if a["bis"] else "–", e(a.get("was", "")), e(a.get("objekt") or ""), umfang, ENDEN.get(a["ergebnis"], "lief noch")])
    t.append("<section><h2>Ablauf</h2>" + _tabelle(["Beginn", ">Dauer", "Art", "Ziel", "Umfang", "Ende"], laeufe))
    if d["fokus"]:
        t.append("<h2 style='margin-top:20px'>Autofokus</h2>" + _tabelle(["Zeit", ">Dauer", ">Position", ">Temperatur", "Ergebnis"],
                 [[_uhr(a), _dauer(z - a), _k(_z(f.get("position")), 0) if f else "–", _k(_z(f.get("temperatur"))) + " °C" if f and _z(f.get("temperatur")) is not None else "–",
                   {"fertig": "fertig", "fehler": "misslungen"}.get(f.get("zustand"), "–") if f else "–"] for a, z, f in d["fokus"]]))
    t.append("</section><section><details><summary>Alle Bilder</summary>" + _tabelle(["Zeit", "Ziel", ">Schärfe", ">Sterne", ">Guiding", "Datei"], [_bildzeile(i, e, einheit) for i in b]) + "</details></section>")
    daten = [[x(i["t"]), [[_uhr(i["t"], True), i.get("objekt") or ""]] + [[w, n] for w, n in (
        (_k(_schaerfe(i)) + einheit, "Schärfe"), (_k(_z(i.get("sterne")), 0), "Sterne"), (_k(_z(i.get("rms")), 2) + "″", "Guiding"), (_k(_z(i.get("sensor"))) + " °C", "Sensor"))
        if not w.startswith("–")] + ([[i["auffaellig"], ""]] if i.get("auffaellig") else [])] for i in b]
    return _huelle(nacht, "".join(t), daten)


def _bildzeile(i, e, einheit, grund=False):
    return [_uhr(i["t"], True), e(i.get("objekt") or "")] + ([e(i["auffaellig"])] if grund else []) + [
        _k(_schaerfe(i)) + (einheit if _schaerfe(i) else ""), _k(_z(i.get("sterne")), 0), _k(_z(i.get("rms")), 2) + ("″" if i.get("rms") else ""), e(i.get("datei") or i.get("fehler") or "")]


def _huelle(nacht, inhalt, daten):
    j = json.dumps(daten, ensure_ascii=False).replace("<", "\\u003c")
    return (f'<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{titel(nacht)}</title>'
            f'<style>{STIL}</style></head><body><!--nav-->{inhalt}<p class="leise"><small>Zusammengefasst von Waid aus dem Ereignisprotokoll dieser Nacht.</small></p>'
            f'<script type="application/json" id="daten">{j}</script><script>{SKRIPT}</script></body></html>')


# ---------- Wann ----------
class Bericht:
    def __init__(self):
        self.schloss, self.aus = threading.RLock(), threading.Event()
        self.laeuft, self.geparkt, self.ruhe, self.weg = False, False, time.monotonic(), None
        self.geschrieben, self.bescheid = {}, False
        self.adresse = None  # unter der Waid im Heimnetz zu finden ist

    @staticmethod
    def ordner():
        return os.path.join(telescopius.SICHERUNG, "berichte")

    def _pfad(self, nacht):
        return os.path.join(self.ordner(), f"nacht_{nacht}.html")

    @staticmethod
    def _buch(nacht):
        return os.path.join(ereignisse.BUCH.ordner(), f"ereignisse_{nacht}.jsonl")

    def hoere(self, art, was):
        """Jedes Ereignis, gleich nachdem es im Buch steht."""
        with self.schloss:
            if art == "aufnahme_start":
                self.laeuft, self.bescheid = True, False
            elif art == "aufnahme_ende":
                self.laeuft, self.ruhe = False, time.monotonic()
            elif art == "montierung" and was.get("zustand") in ("geparkt", "entparkt"):
                self.geparkt = was["zustand"] == "geparkt"
            elif art == "indigo":
                self.weg = time.monotonic() if was.get("zustand") == "getrennt" else None

    @staticmethod
    def _namen(ordner, muster):
        try:
            return sorted(m[1] for n in os.listdir(ordner) if (m := re.fullmatch(muster, n)))
        except OSError:
            return []

    def naechte(self):
        """Nächte mit einer Seite, die neueste zuletzt."""
        return self._namen(self.ordner(), r"nacht_(\d{4}-\d\d-\d\d)\.html")

    def schreibe(self):
        """Bringt jede Seite auf den Stand ihres Ereignisbuchs. Eine Nacht ohne Lights bekommt keine."""
        with self.schloss:
            for nacht in self._namen(ereignisse.BUCH.ordner(), r"ereignisse_(\d{4}-\d\d-\d\d)\.jsonl"):
                buch, pfad = self._buch(nacht), self._pfad(nacht)
                stand = os.stat(buch).st_mtime_ns
                if self.geschrieben.get(nacht) == stand or os.path.exists(pfad) and nacht not in self.geschrieben and os.stat(pfad).st_mtime_ns > stand:
                    continue
                l = lies(buch)
                if any(e["art"] == "bild" for e in l):
                    os.makedirs(self.ordner(), exist_ok=True)
                    with open(pfad + ".neu", "w", encoding="utf-8") as f:
                        f.write(seite(nacht, l))
                    os.replace(pfad + ".neu", pfad)
                self.geschrieben[nacht] = stand
            for nacht in self.naechte()[:-BEHALTE]:
                os.remove(self._pfad(nacht))

    def _merkdatei(self):
        return os.path.join(self.ordner(), "gemeldet.json")

    def melde(self):
        """Gibt einmal Bescheid, und noch einmal nur, wenn seitdem Lights dazukamen. Alte Nächte zählen als bekannt."""
        with self.schloss:
            try:
                with open(self._merkdatei(), encoding="utf-8") as f:
                    war = json.load(f)
            except (OSError, ValueError):
                war = {}
            neu, texte = {}, []
            for nacht in self._namen(ereignisse.BUCH.ordner(), r"ereignisse_(\d{4}-\d\d-\d\d)\.jsonl"):
                pfad = self._buch(nacht)
                if nacht in war and time.time() - os.stat(pfad).st_mtime > FRISCH:
                    neu[nacht] = war[nacht]
                    continue
                d = werte_aus(lies(pfad))
                neu[nacht] = len(d["bilder"])
                if neu[nacht] > war.get(nacht, 0) and time.time() - d["bis"] < FRISCH:
                    texte.append((nacht, kurz(d)))
            if neu != war:
                os.makedirs(self.ordner(), exist_ok=True)
                with open(self._merkdatei() + ".neu", "w", encoding="utf-8") as f:
                    json.dump(neu, f)
                os.replace(self._merkdatei() + ".neu", self._merkdatei())
        for nacht, text in texte:
            mitteilungen.MITTEILUNGEN.melde("bericht", text, dazu={"url": f"{self.adresse}/nachtbericht?nacht={nacht}", "url_title": "Nachtbericht öffnen"} if self.adresse else None)

    def pruefe(self):
        jetzt = time.monotonic()
        with self.schloss:
            verloren = self.laeuft and self.weg is not None and jetzt - self.weg > RUHE  # INDIGO kam nicht wieder
            ruhe = jetzt - (self.weg if verloren else self.ruhe)
            if self.laeuft and not verloren:
                self.bescheid = False
                return
        self.schreibe()
        if not self.bescheid and ruhe >= (GEPARKT if self.geparkt else RUHE):
            self.bescheid = True
            self.melde()

    def schliesse_ab(self, bescheid):
        """Vor dem Herunterfahren: alles fertig schreiben, Bescheid geben und auf das Speicherziel kopieren. Hält das Ausschalten nie lange auf."""
        def tu():
            try:
                self.schreibe()
                if bescheid:
                    self.melde()
                    mitteilungen.MITTEILUNGEN.verschicke()
            except Exception as e:  # noqa: BLE001
                sys.stderr.write(f"Nachtbericht: {e!r}\n")
        for ziel, frist in ((tu, 6), (mitteilungen.speicher.kopiere, 8)):
            f = threading.Thread(target=ziel, daemon=True)
            f.start()
            f.join(frist)

    def zeige(self, nacht=None):
        """Die Seite für den Browser, die der laufenden Nacht ganz frisch."""
        if nacht is not None and not NACHT.fullmatch(nacht):
            raise telescopius.Fehler("Diese Nacht gibt es nicht.")
        buecher = [n for n in self._namen(ereignisse.BUCH.ordner(), r"ereignisse_(\d{4}-\d\d-\d\d)\.jsonl") if n in self.naechte() or any(e["art"] == "bild" for e in lies(self._buch(n)))]
        alle = sorted({*self.naechte(), *buecher})
        if nacht is None and alle:
            nacht = alle[-1]
        if nacht not in alle:
            if nacht:
                raise telescopius.Fehler("Zu dieser Nacht gibt es keinen Bericht.")
            text = _huelle(time.strftime("%Y-%m-%d"), "<h1>Nachtberichte</h1><section><p>Noch gibt es keinen. Nach der ersten Aufnahme mit Lights steht er hier.</p>"
                           "<p class=leise>Dafür muss beim Speicherziel „Protokolle mitspeichern“ eingeschaltet sein.</p></section>", [])
        elif nacht in buecher:
            text = seite(nacht, lies(self._buch(nacht)))
        else:
            with open(self._pfad(nacht), encoding="utf-8") as f:
                text = f.read()
        i = alle.index(nacht) if nacht in alle else 0
        link = lambda n, w: f'<a href="/nachtbericht?nacht={n}">{w}</a>'  # noqa: E731
        nav = '<nav><a href="/">Zurück zu Waid</a>' + (link(alle[i - 1], "← Nacht davor") if i else "") + (link(alle[i + 1], "Nacht danach →") if i + 1 < len(alle) else "") + "</nav>"
        return text.replace("<!--nav-->", nav, 1)

    def starte(self):
        ereignisse.BUCH.mithoerer.append(self.hoere)
        threading.Thread(target=self._lauf, daemon=True).start()

    def _lauf(self):
        while not self.aus.wait(10):
            try:
                self.pruefe()
            except Exception as e:  # noqa: BLE001  ein Fehler in einer Nacht darf die nächste nicht verhindern
                sys.stderr.write(f"Nachtbericht: {e!r}\n")
                self.aus.wait(300)


BERICHT = Bericht()
