// SPDX-License-Identifier: GPL-3.0-only
/* Prüft die Lage des Panoramas gegen die Rechnung von Stellarium und das Lesen der landscape.ini. Aufruf: node tests/panorama.js */
"use strict";
const fs=require("fs"),path=require("path"),assert=require("assert");
const t=fs.readFileSync(path.join(__dirname,"../waid/panorama.js"),"utf8"),{panoSpalte,liesLandschaft,schnitt,findeLandschaften,stellariumOrt,besteZeit,planAus}=eval(t.slice(t.indexOf("function panoSpalte"),t.indexOf("const PANO="))+";({panoSpalte,liesLandschaft,schnitt,findeLandschaften,stellariumOrt,besteZeit,planAus})");
// Stellarium, LandscapeSpherical::getOpacity: az von 0 bis 2, linker Rand Osten, angle_rotatez zieht ab
const stellarium=(az,dreh)=>{let x=(az/180-.5-dreh/180)%2;if(x<0)x+=2;return x/2};
for(const d of[0,90,-90,17.5,270])for(let az=0;az<360;az+=7)assert(Math.abs(panoSpalte(az,d)-stellarium(az,d))<1e-9,az+" "+d);
assert.strictEqual(panoSpalte(90,0),0);assert.strictEqual(panoSpalte(180,90),0);assert.strictEqual(panoSpalte(0,90),.5);
assert.deepStrictEqual(liesLandschaft("[landscape]\r\nname = x\r\ntype = spherical\r\nmaptex = a b.png\r\nangle_rotatez = 90\r\n"),{bild:"a b.png",dreh:90,oben:90,unten:-90});
assert.deepStrictEqual(liesLandschaft("type=spherical\nmaptex=p.png\nmaptex_top=60\nmaptex_bottom=-20"),{bild:"p.png",dreh:0,oben:60,unten:-20});
assert(liesLandschaft("type = old_style").fehler);assert(liesLandschaft("type = spherical\nangle_rotatez = schief").fehler);
assert.deepStrictEqual(schnitt([[0,10]],[[2,4],[8,12],[20,30]]),[[2,4],[8,10]]);assert.deepStrictEqual(schnitt([[0,5]],[[5,9]]),[]);assert.deepStrictEqual(schnitt([],[[1,2]]),[]);
// Beste Zeit: längster Zeitraum, frühestens jetzt, mindestens 5 min
const m=6e4,bz=(g,ab=0)=>{const x=besteZeit(g.map(l=>l.map(v=>v*m)),ab*m);return x&&x.map(v=>v/m)};
assert.deepStrictEqual(bz([[0,60],[100,300]]),[100,300]);assert.deepStrictEqual(bz([[0,60],[100,300]],280),[280,300]);assert.deepStrictEqual(bz([[0,200],[250,300]],190),[250,300]);assert.strictEqual(bz([]),null);assert.strictEqual(bz([[0,60]],58),null);
// Auswahl in den Plan: volle Minute aufgerundet, frühestens jetzt, nur ganze Lights
assert.deepStrictEqual(planAus([0,60*m],180,0),{start:0,anzahl:20});assert.deepStrictEqual(planAus([40e3,60*m],180,0),{start:m,anzahl:19});assert.deepStrictEqual(planAus([0,60*m],180,30*m-1),{start:30*m,anzahl:10});
assert.strictEqual(planAus([0,60*m],180,58*m),null);assert.strictEqual(planAus([0,60*m],180,90*m),null);assert.strictEqual(planAus([0,600*m],.001,0).anzahl,9999);
// Ordner aus Stellarium: ein guter, einer mit zerlegtem Umlaut und anderer Schreibweise, fisheye, fehlendes Bild, kein Bild genannt
const ini=(name,bild,art="spherical")=>`[landscape]\nname = ${name}\ntype = ${art}\n${bild?"maptex = "+bild+"\n":""}angle_rotatez = 90\n[location]\nname = woanders\n`;
const l=findeLandschaften(["l/a/landscape.ini","l/a/a.png","l/a/zweites.png","l/b/Landscape.ini","l/b/Gru\u0308n.PNG","l/c/landscape.ini","l/c/c.png","l/d/landscape.ini","l/a.png","l/e/landscape.ini"],
  {"l/a/landscape.ini":ini("Garten","a.png"),"l/b/Landscape.ini":ini("","gr\u00fcn.png"),"l/c/landscape.ini":ini("C","c.png","fisheye"),"l/d/landscape.ini":ini("D","a.png"),"l/e/landscape.ini":ini("E","")});
assert.deepStrictEqual(l.map(x=>[x.name,x.ordner,x.bild,!!x.fehler]),[["Garten","a","l/a/a.png",false],["b","b","l/b/Gru\u0308n.PNG",false],["C","c","",true],["D","d","",true],["E","e","",true]]);
assert.strictEqual(l[0].o.dreh,90);assert(l[2].fehler.includes("fisheye"));assert(l[3].fehler.includes("a.png"));assert(l[4].fehler.includes("maptex"));assert.deepStrictEqual(findeLandschaften(["x/a.png"],{}),[]);
assert.strictEqual(findeLandschaften(["landscape.ini","p.png"],{"landscape.ini":ini("","p.png")})[0].bild,"p.png");
assert(stellariumOrt("Macintosh",0)[1].startsWith("~/Library"));assert.strictEqual(stellariumOrt("Macintosh",5),null);assert.strictEqual(stellariumOrt("Linux; Android 15",5),null);assert(stellariumOrt("Windows NT 10.0",10)[1].startsWith("%APPDATA%\\Stellarium"));assert.strictEqual(stellariumOrt("X11; Linux",0)[0],"Linux");
// Mondabstand: Vollmond, Halbmond, 7 Tage daneben mit Schmalband die Hälfte, schmale Sichel stört nicht, stetig abnehmend
const a=fs.readFileSync(path.join(__dirname,"../waid/ablauf.js"),"utf8"),mondSoll=eval(a.slice(a.indexOf("function mondSoll"),a.indexOf("/* Mond während der Lights"))+";mondSoll");
const hell=tage=>(1+Math.cos(tage/14.765*Math.PI))/2;
for(const[h,eng,soll]of[[1,false,120],[1,true,60],[hell(7),false,96],[hell(7),true,30],[.5,false,93.9],[.02,false,0]])assert(Math.abs(mondSoll(h,eng)-soll)<.1,h+" "+eng+" "+mondSoll(h,eng));
for(let h=.06;h<=1;h+=.01)assert(mondSoll(h,false)>mondSoll(h-.01,false)&&mondSoll(h,true)<mondSoll(h,false));
console.log("ok");
