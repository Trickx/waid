// SPDX-License-Identifier: GPL-3.0-only
/* Prüft die Lage des Panoramas gegen die Rechnung von Stellarium und das Lesen der landscape.ini. Aufruf: node tests/panorama.js */
"use strict";
const fs=require("fs"),path=require("path"),assert=require("assert");
const t=fs.readFileSync(path.join(__dirname,"../waid/panorama.js"),"utf8"),{panoSpalte,liesLandschaft}=eval(t.slice(t.indexOf("function panoSpalte"),t.indexOf("const PANO="))+";({panoSpalte,liesLandschaft})");
// Stellarium, LandscapeSpherical::getOpacity: az von 0 bis 2, linker Rand Osten, angle_rotatez zieht ab
const stellarium=(az,dreh)=>{let x=(az/180-.5-dreh/180)%2;if(x<0)x+=2;return x/2};
for(const d of[0,90,-90,17.5,270])for(let az=0;az<360;az+=7)assert(Math.abs(panoSpalte(az,d)-stellarium(az,d))<1e-9,az+" "+d);
assert.strictEqual(panoSpalte(90,0),0);assert.strictEqual(panoSpalte(180,90),0);assert.strictEqual(panoSpalte(0,90),.5);
assert.deepStrictEqual(liesLandschaft("[landscape]\r\nname = x\r\ntype = spherical\r\nmaptex = a b.png\r\nangle_rotatez = 90\r\n"),{bild:"a b.png",dreh:90,oben:90,unten:-90});
assert.deepStrictEqual(liesLandschaft("type=spherical\nmaptex=p.png\nmaptex_top=60\nmaptex_bottom=-20"),{bild:"p.png",dreh:0,oben:60,unten:-20});
assert(liesLandschaft("type = old_style").fehler);assert(liesLandschaft("type = spherical\nangle_rotatez = schief").fehler);
console.log("ok");
