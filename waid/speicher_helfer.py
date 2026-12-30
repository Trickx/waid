# SPDX-License-Identifier: GPL-3.0-only
"""Hängt SD-Karte oder USB-Stick über den Bilderordner von INDIGO und legt dort Kopien der Protokolle ab.

Läuft kurz und mit Root-Rechten als waid-speicher@TAT.service. Waid selbst darf nur diese Dienste starten, das Ergebnis
liest es aus stand.json. INDIGO schreibt immer in denselben Ordner; hängt nichts darüber, landen die Bilder intern."""
import contextlib
import datetime
import fcntl
import gzip
import json
import os
import pwd
import re
import subprocess
import sys
import time

LAGE = "/run/waid-speicher"
MERKE = "/var/lib/waid-speicher"
UNITS = "/run/systemd/system"
MOUNTS, FSTAB, PROC, BLOECKE = "/proc/self/mountinfo", "/etc/fstab", "/proc", "/sys/class/block"
NAMEN = {"sd": "SD-Karte", "usb": "USB-Stick"}
TATEN = ("anwenden", "logs", "sd", "usb", "intern", "auswerfen", "protokolle-an", "protokolle-aus")
FORMATE = ("exfat", "vfat")
LOGS = ("guiding", "indigo", "waid", "system", "ereignisse", "nachtberichte")
BUCH, BUCHNAME, GRENZE = "/var/lib/waid/ereignisse", re.compile(r"ereignisse_\d{4}-\d\d-\d\d\.jsonl"), 20_000_000
BERICHTE, BERICHTNAME = "/var/lib/waid/berichte", re.compile(r"nacht_\d{4}-\d\d-\d\d\.html")


class Stopp(Exception):
    """Geht nicht, der Text sagt warum und was zu tun ist."""


def rufe(*befehl, frist=60):
    try:
        return subprocess.run(befehl, stdin=subprocess.DEVNULL, capture_output=True, timeout=frist, check=False)
    except (OSError, subprocess.SubprocessError) as e:
        return subprocess.CompletedProcess(befehl, 1, b"", str(e).encode())


def lies_json(pfad):
    try:
        with open(pfad, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def schreib_json(pfad, d):
    with open(pfad + ".neu", "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False)
    os.chmod(pfad + ".neu", 0o644)
    os.replace(pfad + ".neu", pfad)


def ohne_verweis(pfad):
    """Öffnet als root nur die Datei selbst. Ein Verweis im Ordner von INDIGO oder Waid könnte sonst auf Geheimes zeigen."""
    return open(os.open(pfad, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb")


class Speicher:
    def __init__(self):
        name = rufe("systemctl", "show", "-p", "User", "--value", "indigo-server.service").stdout.decode().strip() or "indigo"
        n = pwd.getpwnam(name)
        self.uid, self.gid, self.heim = n.pw_uid, n.pw_gid, n.pw_dir
        self.ordner = os.path.join(self.heim, "indigo_image_cache")
        self.unit = rufe("systemd-escape", "--path", "--suffix=mount", self.ordner).stdout.decode().strip()
        self.alt = lies_json(LAGE + "/stand.json")
        self.merk = {"wahl": "sd", "protokolle": True, **lies_json(MERKE + "/wahl.json")}
        self.ausgeworfen = list(self.alt.get("ausgeworfen", []))
        self.verloren, self.fehler = self.alt.get("verloren"), None
        self.frei = dict(self.alt.get("gemessen", {}))

    # ---------- Was steckt, was hängt ----------
    def fest(self):
        """Laufwerke, die in fstab schon einen anderen Platz haben, gehören nicht uns."""
        r = set()
        try:
            with open(FSTAB, encoding="utf-8") as f:
                for z in f:
                    t = z.split()
                    if len(t) > 1 and not t[0].startswith("#") and t[1] != self.ordner:
                        r.add(os.path.realpath(t[0]) if t[0].startswith("/") else t[0].replace('"', ""))
        except OSError:
            pass
        return r

    def medien(self):
        try:
            platten = json.loads(rufe("lsblk", "-J", "-b", "-o", "NAME,PATH,TYPE,TRAN,FSTYPE,UUID,LABEL,PARTLABEL,SIZE,MOUNTPOINTS,RO,VENDOR,MODEL").stdout)["blockdevices"]
        except (ValueError, KeyError):
            raise Stopp("Die Laufwerke ließen sich nicht lesen.")
        fest, erg, self.belegt = self.fest(), {}, {}
        for p in platten:
            art = "usb" if p.get("tran") == "usb" else "sd" if p["name"].startswith("mmcblk") else None
            if p.get("type") != "disk" or not art or not p.get("size") or re.search(r"boot\d+$|rpmb$", p["name"]):
                continue
            teile, offen = [], [p]
            while offen:
                x = offen.pop()
                teile.append(x)
                offen += x.get("children") or []
            punkte = [m for t in teile for m in t.get("mountpoints") or [] if m]
            # Vom Schreibtisch automatisch eingehängte Sticks stören nicht, alles andere ist in Gebrauch.
            woanders = [m for m in punkte if m != self.ordner and not m.startswith(("/media/", "/run/media/"))]
            if woanders:
                self.belegt[art] = f"Steckt, ist aber schon als „{woanders[0]}“ eingehängt. Waid lässt es dort."
                continue
            if any({t["path"], os.path.realpath(t["path"]), f"UUID={t.get('uuid')}", f"LABEL={t.get('label')}"} & fest for t in teile):
                self.belegt[art] = "Steckt, ist auf diesem Rechner aber fest für einen anderen Ordner eingerichtet."
                continue
            gut = sorted((t for t in teile if t.get("fstype") in FORMATE and t.get("partlabel") != "EFI System Partition"),
                         key=lambda t: -int(t["size"]))
            fremd = [t["fstype"] for t in teile if t.get("fstype")]
            t = gut[0] if gut else p
            m = {"pfad": t["path"], "uuid": t.get("uuid"), "typ": t.get("fstype"), "groesse": int(t["size"]),
                 "punkte": [x for x in t.get("mountpoints") or [] if x],
                 "name": t.get("label") or " ".join((p.get(k) or "").strip() for k in ("vendor", "model")).strip(),
                 "problem": None if gut and not t.get("ro") else "Schreibgeschützt. Den Schieber am Medium prüfen." if gut
                 else f"Format {fremd[0]} geht nicht. Bitte mit exFAT formatieren." if fremd else "Nicht lesbar oder nicht formatiert."}
            m["marke"] = f"{m['pfad']}|{m['uuid']}"
            if art not in erg or erg[art]["problem"] and not m["problem"] or self.ordner in m["punkte"]:
                erg[art] = m
        return erg

    def haengt(self):
        """Gerät und Schreibschutz dessen, was über dem Bilderordner hängt, sonst None."""
        r = None
        with open(MOUNTS, encoding="utf-8", errors="replace") as f:
            for z in f:
                vorn, _, hinten = z.partition(" - ")
                v, h = vorn.split(), hinten.split()
                if re.sub(r"\\(\d{3})", lambda m: chr(int(m[1], 8)), v[4]) == self.ordner:
                    r = os.path.realpath(h[1]), "ro" in v[5].split(",") + h[2].split(",")
        return r

    def art_von(self, haengt, medien):
        return next((a for a, m in medien.items() if haengt and os.path.realpath(m["pfad"]) == haengt[0]), None)

    def miss(self, m):
        """Freier Platz eines Mediums, das nicht hängt: kurz nur lesend in einem eigenen Namensraum ansehen."""
        if m["marke"] in self.frei or m["problem"] or m["marke"] in self.ausgeworfen:
            return self.frei.get(m["marke"])
        blick = LAGE + "/blick"
        os.makedirs(blick, exist_ok=True)
        e = rufe("unshare", "-m", "--propagation", "private", "sh", "-c",
                 'mount -t "$2" -o ro,nosuid,nodev,noexec "$1" "$3" && stat -f -c "%a %S" "$3"', "sh", m["pfad"], m["typ"], blick)
        try:
            a, b = e.stdout.split()
            self.frei[m["marke"]] = int(a) * int(b)
        except ValueError:
            return None
        return self.frei[m["marke"]]

    # ---------- Ein- und Aushängen ----------
    def halter(self):
        """Programme, die auf dem eingehängten Medium noch etwas offen haben."""
        try:
            hier = os.stat(self.ordner).st_dev
        except OSError:
            return set()
        r = set()
        for pid in os.listdir(PROC):
            if not pid.isdigit() or int(pid) == os.getpid():
                continue
            wege = [f"{PROC}/{pid}/cwd", f"{PROC}/{pid}/exe"]
            with contextlib.suppress(OSError):
                wege += [f"{PROC}/{pid}/fd/{x}" for x in os.listdir(f"{PROC}/{pid}/fd")]
            for w in wege:
                with contextlib.suppress(OSError):
                    if os.readlink(w).startswith(self.ordner) and os.stat(w).st_dev == hier:
                        with open(f"{PROC}/{pid}/comm", encoding="utf-8", errors="replace") as f:
                            r.add(f.read().strip())
                        break
        return r

    def haenge_aus(self, was):
        """Hängt aus, was über dem Bilderordner liegt. Was offen ist, wird nie erzwungen."""
        medien = self.medien()
        h = self.haengt()
        if h is None:
            return
        for _ in range(4):
            namen = self.halter()
            if not namen:
                break
            time.sleep(1)
        else:
            if any(n.startswith("smbd") for n in namen):
                raise Stopp(f"{was} ist noch in Gebrauch: Ein anderer Rechner hat den Bilderordner über das Netzwerk geöffnet. "
                            "Dort das Fenster schließen oder die Freigabe auswerfen, dann noch einmal versuchen.")
            if any(n.startswith("indigo") for n in namen):
                raise Stopp(f"{was} ist noch in Gebrauch: INDIGO hat eine Datei geöffnet. Aufnahme, Guiding oder Übertragung "
                            "beenden, kurz warten und noch einmal versuchen.")
            raise Stopp(f"{was} ist noch in Gebrauch: Das Programm „{sorted(namen)[0][:40]}“ hat dort etwas geöffnet. "
                        "Dort schließen oder den Ordner verlassen, dann noch einmal versuchen.")
        rufe("sync", "-f", self.ordner)
        art = self.art_von(h, medien)
        m = medien.get(art)
        if m:
            with contextlib.suppress(OSError):
                s = os.statvfs(self.ordner)
                self.frei[m["marke"]] = s.f_bavail * s.f_frsize
        rufe("systemctl", "stop", self.unit)
        for p in m["punkte"] if m else []:
            if p != self.ordner:
                rufe("umount", p)
        if self.haengt() is not None:
            raise Stopp(f"{was} ließ sich nicht aushängen. Bitte nicht abziehen und noch einmal versuchen.")
        self.unit_weg()

    def unit_weg(self):
        with contextlib.suppress(FileNotFoundError):
            os.remove(f"{UNITS}/{self.unit}")
            rufe("systemctl", "daemon-reload")

    def haenge_ein(self, art, m):
        name = NAMEN[art]
        if m["problem"]:
            raise Stopp(f"{name}: {m['problem']}")
        for p in m["punkte"]:
            rufe("umount", p)
        gut = m["uuid"] and re.fullmatch(r"[0-9A-Za-z-]+", m["uuid"])
        was = "/dev/disk/by-uuid/" + m["uuid"] if gut else m["pfad"]
        os.makedirs(UNITS, exist_ok=True)
        with open(f"{UNITS}/{self.unit}", "w", encoding="utf-8") as f:
            f.write(f"[Unit]\nDescription=Speicherziel von Waid: {name}\n\n[Mount]\nWhat={was}\nWhere={self.ordner}\nType={m['typ']}\n"
                    f"Options=nosuid,nodev,noatime,uid={self.uid},gid={self.gid},umask=022,x-systemd.device-bound=yes,x-gvfs-hide\n")
        rufe("systemctl", "daemon-reload")
        rufe("systemctl", "start", self.unit)
        h = self.haengt()
        if h is None:
            self.unit_weg()
            raise Stopp(f"{name} ließ sich nicht einhängen. Neu einstecken oder am Rechner prüfen.")
        if h[1]:
            rufe("systemctl", "stop", self.unit)
            self.unit_weg()
            raise Stopp(f"{name} ist schreibgeschützt oder beschädigt.")
        self.verloren = None
        self.ausgeworfen = [x for x in self.ausgeworfen if x != m["marke"]]

    # ---------- Protokolle ----------
    @contextlib.contextmanager
    def als_indigo(self):
        """Im Bilderordner nie als root schreiben: Er gehört INDIGO, dort könnte ein Verweis irgendwohin zeigen."""
        if os.geteuid() != 0:
            yield
            return
        os.setegid(self.gid)
        os.seteuid(self.uid)
        try:
            yield
        finally:
            os.seteuid(0)
            os.setegid(0)

    def ordner_an(self):
        if not self.merk["protokolle"]:
            return
        with self.als_indigo():
            for n in LOGS:
                os.makedirs(f"{self.ordner}/logs/{n}", exist_ok=True)
        if self.haengt():  # auch darunter, falls das Medium während des Guidings ausfällt
            rufe("unshare", "-m", "--propagation", "private", "sh", "-c",
                 'umount -l "$1" && shift && exec setpriv --reuid "$1" --regid "$2" --clear-groups mkdir -p "$3/guiding"',
                 "sh", self.ordner, str(self.uid), str(self.gid), self.ordner + "/logs")

    def haenge_an(self, art, daten, name=None):
        if not daten:
            return
        nacht = (datetime.datetime.now() - datetime.timedelta(hours=12)).strftime("%Y-%m-%d")
        with self.als_indigo():
            with open(f"{self.ordner}/logs/{art}/{name or f'{art}_{nacht}.log'}", "ab") as f:
                f.write(daten)
                f.flush()
                os.fsync(f.fileno())

    def serverlog(self):
        """Der neue Teil von indigo.log. Wurde es inzwischen gewechselt, steckt der Rest im vorigen."""
        pfad, stand = self.heim + "/indigo.log", lies_json(MERKE + "/indigo.json")
        with ohne_verweis(pfad) as f:
            gross, ab, rest = os.fstat(f.fileno()).st_size, int(stand.get("ab", 0)), b""
            if gross < ab:
                for p, auf in ((pfad + ".1", contextlib.nullcontext), (pfad + ".1.gz", gzip.open)):
                    with contextlib.suppress(OSError, EOFError):
                        with ohne_verweis(p) as roh, auf(roh) as g:
                            g.seek(ab)
                            rest = g.read()
                        break
                ab = 0
            f.seek(ab)
            neu = f.read()
        self.haenge_an("indigo", rest + neu)
        schreib_json(MERKE + "/indigo.json", {"ab": ab + len(neu)})

    def ereignisse(self):
        """Der neue Teil des Ereignisbuchs von Waid, siehe ereignisse.py. Jede Nacht hat schon ihre eigene Datei."""
        try:
            namen = sorted(n for n in os.listdir(BUCH) if BUCHNAME.fullmatch(n))
        except OSError:
            return  # noch nichts geschrieben
        stand = lies_json(MERKE + "/ereignisse.json")
        stand = {n: int(stand.get(n, 0)) for n in namen}
        for n in namen:
            with ohne_verweis(f"{BUCH}/{n}") as f:
                f.seek(stand[n])
                neu = f.read(GRENZE)
            if neu:
                self.haenge_an("ereignisse", neu, n)
                stand[n] += len(neu)
                schreib_json(MERKE + "/ereignisse.json", stand)

    def nachtberichte(self):
        """Die Seiten aus nachtbericht.py. Sie werden neu geschrieben statt ergänzt, darum kommt jede geänderte ganz."""
        try:
            namen = sorted(n for n in os.listdir(BERICHTE) if BERICHTNAME.fullmatch(n))
        except OSError:
            return
        war, stand = lies_json(MERKE + "/berichte.json"), {}
        for n in namen:
            with ohne_verweis(f"{BERICHTE}/{n}") as f:
                stand[n] = str(os.fstat(f.fileno()).st_mtime_ns)
                daten = f.read(GRENZE) if stand[n] != war.get(n) else b""
            if daten:
                ziel = f"{self.ordner}/logs/nachtberichte/{n}"
                with self.als_indigo():
                    with open(ziel + ".neu", "wb") as f:
                        f.write(daten)
                        f.flush()
                        os.fsync(f.fileno())
                    os.replace(ziel + ".neu", ziel)
        if stand != war:
            schreib_json(MERKE + "/berichte.json", stand)

    def journal(self, art, *wahl):
        marke = f"{MERKE}/{art}.marke"
        try:
            with open(marke, "rb") as f:
                alt = f.read()
        except OSError:
            alt = None
        e = rufe("journalctl", "-q", "--no-pager", "-o", "short-iso", "--cursor-file=" + marke, *wahl, *([] if alt else ["--since=-12h"]))
        try:
            self.haenge_an(art, e.stdout)
        except OSError:  # beim nächsten Mal noch einmal
            if alt is None:
                with contextlib.suppress(OSError):
                    os.remove(marke)
            else:
                with open(marke, "wb") as f:
                    f.write(alt)
            raise

    def protokolliere(self):
        if not self.merk["protokolle"]:
            return
        try:
            self.ordner_an()
            if os.path.exists(self.heim + "/indigo.log"):
                self.serverlog()
            else:
                self.journal("indigo", "-u", "indigo-server.service")
            self.journal("waid", "-u", "waid.service", "-u", "waid-speicher@*")
            self.journal("system", "-p", "warning")
            self.ereignisse()
            self.nachtberichte()
        except OSError as e:
            self.fehler = f"Die Protokolle ließen sich nicht speichern ({e.strerror or e})."

    # ---------- Die Aufträge ----------
    def ordne(self, automatisch=True):
        """Bringt die Lage in Ordnung, nachdem etwas gesteckt, gezogen oder von anderer Seite ausgehängt wurde."""
        medien, h, vorher = self.medien(), self.haengt(), self.alt.get("aktiv")
        if h and h[0].startswith("/") and not os.path.exists(h[0]):  # abgezogen, der Rest hängt noch
            rufe("systemctl", "stop", self.unit)
            h = self.haengt()
        if h is None and vorher in NAMEN and self.alt.get("marke"):
            if any(m["marke"] == self.alt["marke"] for m in medien.values()):  # steckt noch, also hat es jemand ausgehängt
                self.ausgeworfen.append(self.alt["marke"])
            else:
                self.verloren = {"medium": vorher, "zeit": int(time.time() * 1000)}
            self.alt = {**self.alt, "aktiv": "intern"}
        if h is None:
            self.unit_weg()
        da = {m["marke"] for m in medien.values()}
        self.ausgeworfen = sorted({x for x in self.ausgeworfen if x in da})
        self.frei = {k: v for k, v in self.frei.items() if k in da}
        w = self.merk["wahl"]
        if h:
            aktiv = self.art_von(h, medien)
            if aktiv:
                self.ausgeworfen = [x for x in self.ausgeworfen if x != medien[aktiv]["marke"]]
        elif automatisch and w in medien and medien[w]["marke"] not in self.ausgeworfen:
            self.haenge_ein(w, medien[w])

    def tu(self, tat):
        if tat in ("anwenden", "logs", "protokolle-an", "protokolle-aus"):
            if tat.startswith("protokolle"):
                self.merk["protokolle"] = tat == "protokolle-an"
                schreib_json(MERKE + "/wahl.json", self.merk)
            self.ordne()
            if tat in ("logs", "protokolle-an"):
                self.protokolliere()
            else:
                self.ordner_an()
            return
        self.ordne(automatisch=False)
        medien, h = self.medien(), self.haengt()
        jetzt = self.art_von(h, medien)
        name = NAMEN.get(jetzt, "Das Laufwerk")
        if tat == "auswerfen":
            if h is None:
                raise Stopp("Es ist nichts eingehängt.")
            self.protokolliere()
            self.haenge_aus(name)
            if jetzt:
                self.ausgeworfen.append(medien[jetzt]["marke"])
            self.verloren = None
            self.ordner_an()
            return
        if tat != "intern":
            if tat not in medien:
                raise Stopp(f"{NAMEN[tat]}: Es steckt nichts Passendes.")
            if medien[tat]["problem"]:
                raise Stopp(f"{NAMEN[tat]}: {medien[tat]['problem']}")
        if h and jetzt != tat:
            self.protokolliere()
            self.haenge_aus(name)
        if tat != "intern" and jetzt != tat:
            try:
                self.haenge_ein(tat, self.medien()[tat])
            except (Stopp, KeyError):
                if jetzt:  # zurück zum vorigen Ziel
                    with contextlib.suppress(Stopp, KeyError):
                        self.haenge_ein(jetzt, self.medien()[jetzt])
                raise
        self.verloren = None
        self.merk["wahl"] = tat
        schreib_json(MERKE + "/wahl.json", self.merk)
        self.ordner_an()

    def stand(self, tat, fehler):
        medien, h = self.medien(), self.haengt()
        aktiv, ziele = self.art_von(h, medien) or ("fremd" if h else "intern"), {}
        for a in NAMEN:
            m = medien.get(a)
            z = ziele[a] = {"da": bool(m)}
            if not m:
                if a in self.belegt:
                    z["belegt"] = self.belegt[a]
                continue
            if a == aktiv:
                s = os.statvfs(self.ordner)
                self.frei[m["marke"]] = s.f_bavail * s.f_frsize
                if h[1]:
                    m["problem"] = "Nur noch lesbar. Das Medium ist beschädigt oder schreibgeschützt."
            z.update(name=m["name"], groesse=m["groesse"], frei=self.miss(m), problem=m["problem"], ausgeworfen=m["marke"] in self.ausgeworfen)
        s = os.statvfs(self.heim)
        ziele["intern"] = {"da": True, "groesse": s.f_blocks * s.f_frsize, "frei": s.f_bavail * s.f_frsize}
        return {"da": True, "wahl": self.merk["wahl"], "aktiv": aktiv, "ziele": ziele, "protokolle": bool(self.merk["protokolle"]),
                "guiding": self.ordner + "/logs/guiding/", "verloren": self.verloren, "fehler": self.fehler,
                "marke": medien[aktiv]["marke"] if aktiv in medien else None, "ausgeworfen": self.ausgeworfen, "gemessen": self.frei,
                "ergebnis": {"tat": tat, "nr": time.time_ns(), "fehler": fehler}, "zeit": int(time.time() * 1000)}


def bloecke():
    try:
        return sorted(os.listdir(BLOECKE))
    except OSError:
        return []


def haupt(tat):
    if tat not in TATEN:
        return 2
    os.makedirs(LAGE, exist_ok=True)
    os.makedirs(MERKE, exist_ok=True)
    with open(LAGE + "/schloss", "w", encoding="ascii") as schloss:
        fcntl.flock(schloss, fcntl.LOCK_EX)
        for _ in range(5):
            vorher, fehler = bloecke(), None
            try:
                sp = Speicher()
            except KeyError:
                schreib_json(LAGE + "/stand.json", {"da": False})
                return 0
            try:
                sp.tu(tat)
            except Stopp as e:
                fehler = str(e)
            except OSError as e:
                fehler = f"Das hat nicht geklappt ({e.strerror or e})."
            try:
                d = sp.stand(tat, fehler)
            except (Stopp, OSError) as e:
                d = {**sp.alt, "da": True, "ergebnis": {"tat": tat, "nr": time.time_ns(), "fehler": fehler or str(e)}}
            if fehler and tat in ("anwenden", "logs"):
                d["fehler"] = fehler
            schreib_json(LAGE + "/stand.json", d)
            if fehler:
                print(fehler, file=sys.stderr)
            # Wurde inzwischen gesteckt oder gezogen, ging dessen Auftrag in diesem auf.
            if tat != "anwenden" or bloecke() == vorher:
                break
    return 0


if __name__ == "__main__":
    sys.exit(haupt(sys.argv[1] if len(sys.argv) > 1 else ""))
