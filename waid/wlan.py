# SPDX-License-Identifier: GPL-3.0-only
"""WLAN des Rechners: Funkstärke der eigenen Verbindung und Zahl der Geräte am eigenen Zugangspunkt (AP).

Fragt den Linux-Kernel über nl80211, wie es auch das Programm iw macht. Dafür braucht es keine besonderen Rechte.
"""
import socket
import struct

GENL_CTRL, GETFAMILY, GET_INTERFACE, GET_STATION = 16, 3, 5, 17
IFINDEX, IFTYPE, STA_INFO = 3, 5, 21
STATION, AP = 2, 3  # Arten von Schnittstellen
SIGNAL, SIGNAL_MITTEL, FLAGS = 7, 13, 17
ANGEMELDET = 1 << 1  # NL80211_STA_FLAG_AUTHORIZED
DUMP = 0x301  # NLM_F_REQUEST | NLM_F_DUMP


def attribut(art, wert):
    return struct.pack("=HH", len(wert) + 4, art) + wert + bytes(-len(wert) % 4)


def attribute(daten):
    erg, i = {}, 0
    while i + 4 <= len(daten):
        n, art = struct.unpack_from("=HH", daten, i)
        if n < 4 or i + n > len(daten):
            break
        erg[art & 0x3FFF] = daten[i + 4:i + n]
        i += (n + 3) & ~3
    return erg


def frage(s, familie, befehl, flags, daten=b""):
    """Alle Antworten auf eine Anfrage, je als {Attribut: Bytes}."""
    s.send(struct.pack("=IHHIIBBH", 20 + len(daten), familie, flags, 1, 0, befehl, 1, 0) + daten)
    erg = []
    while True:
        puffer, i = s.recv(65536), 0
        if not puffer:
            raise OSError("keine Antwort")
        while i + 16 <= len(puffer):
            n, art, fl = struct.unpack_from("=IHH", puffer, i)
            if n < 16:
                raise OSError("Antwort unlesbar")
            if art == 3:  # NLMSG_DONE
                return erg
            if art == 2:  # NLMSG_ERROR
                raise OSError("vom Kernel abgelehnt")
            erg.append(attribute(puffer[i + 20:i + n]))
            if not fl & 2:  # NLM_F_MULTI
                return erg
            i += (n + 3) & ~3


def oeffne():
    s = socket.socket(socket.AF_NETLINK, socket.SOCK_RAW, 16)  # NETLINK_GENERIC
    s.settimeout(1)
    return s


def staerke(info):
    for art in (SIGNAL_MITTEL, SIGNAL):
        if info.get(art):
            return struct.unpack("=b", info[art][:1])[0]
    return None


def zustand():
    """{"wlan": dBm oder None (getrennt), "ap": Zahl der Geräte oder None (aus)}. Ohne WLAN leer."""
    erg = {}
    try:
        with oeffne() as s:
            fam = struct.unpack("=H", frage(s, GENL_CTRL, GETFAMILY, 1, attribut(2, b"nl80211\0"))[0][1][:2])[0]
            for k in frage(s, fam, GET_INTERFACE, DUMP):
                art = struct.unpack("=I", k.get(IFTYPE, bytes(4)))[0]
                if art not in (STATION, AP) or IFINDEX not in k:
                    continue
                infos = [attribute(x.get(STA_INFO, b"")) for x in frage(s, fam, GET_STATION, DUMP, attribut(IFINDEX, k[IFINDEX]))]
                erg.setdefault("wlan", None)
                erg.setdefault("ap", None)
                if art == AP:
                    da = [i for i in infos if len(i.get(FLAGS, b"")) < 8 or struct.unpack("=II", i[FLAGS][:8])[1] & ANGEMELDET]
                    erg["ap"] = (erg["ap"] or 0) + len(da)
                else:
                    werte = [w for w in map(staerke, infos) if w is not None]
                    if werte:
                        erg["wlan"] = max(werte + ([] if erg["wlan"] is None else [erg["wlan"]]))
    except (OSError, AttributeError, struct.error, KeyError, IndexError):  # kein Linux, kein WLAN oder kein Treiber
        return {}
    return erg
