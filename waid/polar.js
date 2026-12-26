// SPDX-License-Identifier: GPL-3.0-only
/* Schritt „Polar Alignment“: misst mit dem Solver den Fehler beider Achsen und zeigt, welche Schraube wohin zu drehen ist.
   Die Einstellungen liegen in E, also im Browser. */
"use strict";
const PA={schleife:false,wartetBis:0,fehler:0,verlauf:[],misst:false,meldung:"",gesendet:0,ergebnis:false};
const PASTAND="AGENT_PLATESOLVER_PA_STATE", PALAUF=["CALCULATE_PA_ERROR","RECALCULATE_PA_ERROR"];
for(const [k,v] of Object.entries({pause:"10",ziel:"2",tauschAz:false,tauschAlt:false}))if(E[k]===undefined)E[k]=v;
const paSolver=()=>SOLVER.find(s=>eig(s,PASTAND)), paZiel=()=>Number(E.ziel), paLetzte=()=>PA.verlauf.at(-1);
const paStand=()=>paSolver()?zahl(paSolver(),PASTAND,"STATE"):0;
const paMisst=()=>PA.misst||!!paSolver()&&PALAUF.includes(busy(paSolver()));
const paSchwenk=()=>paSolver()?zahl(paSolver(),"AGENT_PLATESOLVER_PA_SETTINGS","HA_MOVE"):NaN;

/* ---------- Ablauf ---------- */
function paStarte(was){
  Object.assign(PA,{gesendet:Date.now(),ergebnis:false,wartetBis:0,meldung:"",misst:true});plane();
  return starte(paSolver(),was).catch(e=>{PA.misst=PA.schleife=false;throw e})}
function paHalt(){PA.schleife=false;PA.wartetBis=0;plane()}
function paWerte(i){const az=Number(i.AZ_POLAR_ERROR)*60,alt=Number(i.ALT_POLAR_ERROR)*60;return{az,alt,ges:Math.hypot(az,alt),cw:Number(i.AZ_CORRECTION_CW)>0,hoch:Number(i.ALT_CORRECTION_UP)>0,warn:Number(i.ACCURACY_WARNING)>0}}
function polarGeaendert(g,p,vor,neu){
  if(g!==paSolver())return;
  if(p===PASTAND){
    const st=Number(neu.items.STATE),vorher=Number(vor.items.STATE);
    /* Ein neues Ergebnis liegt vor, wenn INDIGO aus einer Messung (1–5) in „Justage läuft“ (6) wechselt.
       Bei einem nicht gelösten Bild kommt derselbe Wechsel mit Alert, dann sind die Werte alt. */
    if(st===6&&neu.state==="Ok"&&vorher!==6){PA.verlauf.push({t:Date.now(),...paWerte(neu.items),neu:vorher!==5});PA.fehler=0;PA.ergebnis=true;speichere({pa:{zeit:Date.now(),fehler:paLetzte().ges}})}
    if(st===0&&PA.verlauf.length&&!paMisst())PA.schleife=false}
  if(p==="AGENT_START_PROCESS"){
    const lief=PA.misst||vor.state==="Busy"&&PALAUF.some(k=>vor.items[k]===true);
    if(neu.state==="Busy"||!lief||vor.state!=="Busy"&&Date.now()-PA.gesendet<1500&&neu.state!=="Alert")return;
    PA.misst=false;if(neu.state==="Alert"&&!PA.meldung)PA.meldung=log[0]?log[0].t:"Der Solver ist gescheitert.";
    if(!PA.schleife)return;
    if(!PA.ergebnis&&(++PA.fehler>=3||paStand()!==6)){PA.schleife=false;return}
    PA.wartetBis=Date.now()+Number(E.pause)*1000}}
/* Nach dem Neuladen steht in INDIGO noch die letzte Messung. Wann sie war, ist dann nicht bekannt, sie gilt deshalb nicht als heutiges Ergebnis.
   Ausnahme: Diese Seite hat sie gestartet und nur die Verbindung verloren. */
function paUebernimm(){
  const x=paSolver()&&eig(paSolver(),PASTAND);if(!x||x.state!=="Ok"||Number(x.items.STATE)!==6||paMisst())return;
  const w=paWerte(x.items),l=paLetzte();if(l&&Math.abs(l.az-w.az)<1e-6&&Math.abs(l.alt-w.alt)<1e-6)return;
  const eigen=PA.gesendet&&Date.now()-PA.gesendet<6e5,bekannt=S.pa&&frisch(S.pa.zeit)&&Math.abs(S.pa.fehler-w.ges)<1e-6;
  PA.verlauf.push({t:eigen?Date.now():bekannt?S.pa.zeit:0,...w,neu:true});
  if(eigen)speichere({pa:{zeit:Date.now(),fehler:w.ges}})}
setInterval(()=>{
  if(!offen){PA.misst=false;return}
  if(PA.schleife&&schritt!==3)paHalt(); // wer den Schritt verlässt, will nicht weiter messen
  const s=paSolver();if(!s)return;
  if(PA.misst&&Date.now()-PA.gesendet>9000&&eig(s,"AGENT_START_PROCESS").state!=="Busy"){PA.misst=PA.schleife=false;PA.meldung=PA.meldung||"INDIGO hat die Messung nicht gestartet."}
  if(PA.schleife&&!paMisst()&&Date.now()-geladen>3000){
    if(paStand()!==6)PA.schleife=false;
    else if(!PA.wartetBis)PA.wartetBis=Date.now()+Number(E.pause)*1000; // während der Messung neu verbunden
    else if(Date.now()>=PA.wartetBis)tu(()=>paStarte("RECALCULATE_PA_ERROR"))}
  if(schritt===3)plane()},500);

/* ---------- Prüfung ---------- */
function pruefPA(){
  const c=liste(),p=S.pa;
  if(!p||!frisch(p.zeit))c.offen("Heute noch nicht ausgerichtet");
  else{const t=`Restfehler ${komma(p.fehler)}′ um ${uhr(p.zeit)}`;p.fehler<=5?c.ok(t):p.fehler<=10?c.warn(t,"Reicht für kurze Belichtungen. Besser sind unter 5′."):c.nein(t,"Bitte weiter ausrichten.")}
  return c.l}
/* Was vor dem Messen stimmen muss. Steht nur in diesem Schritt und zählt nicht zu seinem Zeichen oben. */
function paBereit(){
  const c=liste(),s=paSolver();if(!offen)return c.l;
  if(nimmtAuf())c.nein("Während der Aufnahme wird nicht ausgerichtet");
  s?c.ok(s+" geladen"):c.nein("Kein Platesolver Agent geladen","In A1 auf dem Server unter Drivers einschalten.");
  gewaehlt(KAM,"FILTER_CCD_LIST")?c.ok("Kamera gewählt"):c.nein("Im Imager Agent ist keine Kamera gewählt");
  if(!gewaehlt(MON,"FILTER_MOUNT_LIST")){c.nein("Im Mount Agent ist keine Montierung gewählt");return c.l}
  if(s)for(const a of [KAM,MON])if(wert(s,"FILTER_RELATED_AGENT_LIST",a)===false)c.nein(a+" ist nicht mit dem Solver verknüpft");
  if(wert(MON,"MOUNT_PARK","PARKED")===true)c.nein("Montierung ist geparkt","",()=>starte(MON,"UNPARK"),"Entparken");
  else if(wert(MON,"MOUNT_TRACKING","ON")===true)c.ok("Nachführung läuft");
  else if(wert(MON,"MOUNT_TRACKING","OFF")===true)c.warn("Nachführung ist aus","",setzeAn(MON,"MOUNT_TRACKING","ON"),"Einschalten");
  const h=zahl(MON,"MOUNT_HORIZONTAL_COORDINATES","ALT"),a=zahl(MON,"MOUNT_HORIZONTAL_COORDINATES","AZ"),d=zahl(MON,"MOUNT_EQUATORIAL_COORDINATES","DEC"),sw=paSchwenk();
  if(Math.abs(d)>75)c.warn("Teleskop zeigt zu nah an den Pol","Ein Feld im Süden anfahren.");
  else if(h<30)c.warn("Teleskop steht nur "+komma(h,0)+"° hoch","Besser sind 35–50°.");
  else if(h>70)c.warn("Teleskop steht zu nah am Zenit","Besser sind 35–50° Höhe.");
  else if(!isNaN(h))c.ok("Höhe "+komma(h,0)+"°");
  if(Math.abs(d)<=75&&a>90&&a<270&&((a<180&&sw>0)||(a>180&&sw<0)))c.warn("Der Schwenk führt über den Meridian","Besser nach "+(a<180?"Osten":"Westen")+" schwenken.");
  if(s&&!sw)c.nein("Schwenk steht auf 0°");
  return c.l}
/* Liegt ein Ergebnis von heute vor, stehen nur noch echte Hindernisse da: Das Teleskop zeigt dann längst woandershin. */
const paHinweise=()=>paMisst()||PA.schleife?[]:paBereit().filter(x=>!frisch((S.pa||{}).zeit)||x.s==="nein");

/* ---------- Anzeige ---------- */
const paWinkel=m=>{m=Math.abs(m);return m>=60?komma(m/60,2)+"°":komma(m)+"′"};
const paFarbe=m=>{m=Math.abs(m);return m<=paZiel()?"gut":m<=Math.max(10,3*paZiel())?"mittel":"schlecht"};
const paPasst=m=>Math.abs(m)<=paZiel()*.7||!!paLetzte()&&paLetzte().ges<=paZiel();
function paLage(){
  const v=paLetzte(),st=paStand(),p=paBereit();
  if(!offen)return["fehler","Keine Verbindung zu INDIGO",""];
  if(paMisst()){
    if(st===5||v&&st===6)return["warten","Nicht anfassen: Bild wird aufgenommen","Danach siehst du die neuen Werte."];
    return["warten","Messung läuft: Bild "+({2:1,3:2,4:3}[st]||1)+" von 3","Montierung bewegt sich selbst. Nichts verstellen."]}
  if(st===6&&v){
    if(!v.t)return["","Messung von vorher","Steht das Teleskop noch am selben Feld, kannst du weiter nachmessen. Sonst neu messen."];
    const f=PA.fehler?"Das letzte Bild ließ sich nicht lösen. Die Werte sind vom Bild davor.":v.warn?"Achtung: INDIGO stuft diese Messung als ungenau ein.":"";
    if(v.ges<=paZiel())return["drehen","Fertig: "+paWinkel(v.ges)+" Restfehler",f||(PA.schleife?"Schrauben vorsichtig festziehen. Das nächste Bild zeigt, ob es hält.":"Schrauben vorsichtig festziehen und noch einmal nachmessen.")];
    if(PA.schleife)return["drehen","Jetzt drehen, nächstes Bild in "+Math.max(0,Math.ceil((PA.wartetBis-Date.now())/1000))+" s",f||"Lieber kleine Schritte. RA und Dec nicht bewegen."];
    return["drehen","Jetzt drehen, dann nachmessen",f||"Die Bilder kommen erst weiter, wenn du nachmisst."]}
  if(PA.meldung)return["fehler","Messung beendet",PA.meldung+" Bitte neu messen."];
  return p.some(x=>x.s==="nein")?["fehler","Noch nicht bereit","Was fehlt, steht in der Prüfung."]:p.some(x=>x.s==="warn")?["warten","Vor dem Messen prüfen","Die Hinweise stehen in der Prüfung."]:["","Bereit zum Messen","Die Montierung nimmt drei Bilder auf und schwenkt dazwischen."]}
function paScheibe(){
  const v=PA.verlauf,l=paLetzte(),skala=m=>[3,6,12,30,60,120,300].find(s=>m<=s*.92)||600,g=l?skala(Math.max(Math.abs(l.az),Math.abs(l.alt),l.ges)):30,R=140,k=R/g,name=m=>m>=60?m/60+"°":String(m).replace(".",",")+"′";
  let s=`<g fill="none" stroke="var(--ln)" stroke-width="1.5"><circle r="${R}"/><circle r="${R/2}"/><path d="M${-R} 0H${R}M0 ${-R}V${R}"/></g><circle r="${Math.max(4,Math.min(R,paZiel()*k))}" fill="var(--gut)" fill-opacity=".25" stroke="var(--gut)"/>
  <text x="0" y="-150" text-anchor="middle">höher</text><text x="0" y="163" text-anchor="middle">tiefer</text><text x="-146" y="-6" text-anchor="end">W</text><text x="146" y="-6">O</text><text x="${R*.72}" y="${R*.82}">${name(g)}</text><text x="${R/2*.74}" y="${R/2*.86}">${name(g/2)}</text>`;
  if(l){
    /* Muss die Achse nach Osten, liegt sie zu weit westlich (links). Muss sie höher, liegt sie zu tief (unten). */
    const xy=e=>[(e.cw?-1:1)*Math.abs(e.az)*k,(e.hoch?1:-1)*Math.abs(e.alt)*k];
    v.slice(-6,-1).filter(e=>e.ges<=g*1.05).forEach((e,i)=>{const[x,y]=xy(e);s+=`<circle cx="${x}" cy="${y}" r="5" fill="var(--le)" fill-opacity="${.2+.1*i}"/>`});
    const[x,y]=xy(l),n=Math.hypot(x,y);if(n>30)s+=`<path d="M${x} ${y}L${x*12/n} ${y*12/n}" stroke="var(--tx)" stroke-width="2" stroke-dasharray="5 5"/>`;
    s+=`<circle cx="${x}" cy="${y}" r="10" fill="var(--${{gut:"gut",mittel:"mi",schlecht:"sl"}[paFarbe(l.ges)]})" stroke="var(--bg)" stroke-width="2"/>`}
  setze($("#pascheibe"),s);
  setze($("#pasumme"),l?`<b class="${paFarbe(l.ges)}">${paWinkel(l.ges)}</b> Gesamtfehler<br>Blick nach Norden, Mitte = Himmelspol`:"Punkt = deine Polachse, Mitte = Himmelspol")}
/* Drehsinn: Kopf von außen gesehen. an = im Uhrzeigersinn, los = dagegen. */
function paKnopf(x,y,art,t,tx,ty,anker){
  const c=art?"var(--ak)":"var(--le)",f=art==="an"?"var(--ak)":"none";
  return`<circle cx="${x}" cy="${y}" r="13" fill="${f}" stroke="${c}" stroke-width="3" ${art==="los"?'stroke-dasharray="4 3"':""}/><text x="${tx}" y="${ty}" text-anchor="${anker||"middle"}" style="fill:${art?"var(--tx)":"var(--le)"};font-weight:${art?650:400}">${t}</text>${art?`<text x="${tx}" y="${ty+15}" text-anchor="${anker||"middle"}">${art==="an"?"anziehen ↻":"lösen ↺"}</text>`:""}`;
}
function paBildAz(an){ // Aufsicht: Norden oben
  return`<svg viewBox="-22 0 234 130" role="img" aria-label="Aufsicht auf die Montierung"><text x="95" y="12" text-anchor="middle">Norden</text><circle cx="95" cy="88" r="36" fill="none" stroke="var(--ln)" stroke-width="3"/><rect x="90" y="36" width="10" height="16" fill="var(--le)"/><path d="M48 44H88M102 44H142" stroke="var(--le)" stroke-width="4"/>${paKnopf(35,44,an?(an==="W"?"an":"los"):"","West",30,76)}${paKnopf(155,44,an?(an==="O"?"an":"los"):"","Ost",160,76)}<text x="95" y="108" text-anchor="middle">von oben</text></svg>`}
function paBildAlt(an){ // Seitenansicht: Norden rechts
  return`<svg viewBox="-22 0 234 130" role="img" aria-label="Seitenansicht der Montierung"><path d="M58 62L132 14" stroke="var(--le)" stroke-width="12" stroke-linecap="round"/><path d="M95 40V92" stroke="var(--ln)" stroke-width="16"/><circle cx="95" cy="40" r="6" fill="var(--bg)" stroke="var(--le)" stroke-width="2"/><path d="M48 84H86M104 84H142" stroke="var(--le)" stroke-width="4"/>${paKnopf(35,84,an?(an==="S"?"an":"los"):"","Süd, Hebel",34,113)}${paKnopf(155,84,an?(an==="N"?"an":"los"):"","Nord, Knopf",154,113)}</svg>`}
function paKarte(el,titel,m,ja,schritte,bild,vor,achse){
  const v=paLetzte(),kopf=(k,w,r)=>`<div><h3>${titel}</h3><b class="wert ${k}">${w}</b><div class="richtung ${k==="gut"?k:""}">${r}</div>`;
  if(!v)return setze(el,kopf("","–","Noch nicht gemessen")+`</div>${bild("")}`);
  if(paPasst(m))return setze(el,kopf("gut",paWinkel(m),"Passt, nicht verstellen")+`</div>${bild("")}`);
  let hin="";
  if(vor&&!v.neu){const a=Math.abs(m),b=Math.abs(vor[achse]),seite=achse==="az"?"cw":"hoch",gleich=v[seite]===vor[seite];
    if(gleich&&a>b+Math.max(1,b*.1))hin="Fehler ist um "+paWinkel(a-b)+" gewachsen. Wahrscheinlich in die falsche Richtung gedreht.";
    else if(!gleich&&b>1)hin="Etwas zu weit gedreht, jetzt ein Stück zurück.";
    else if(b-a>=.1)hin="Seit dem letzten Bild "+paWinkel(b-a)+" besser."}
  setze(el,kopf(paFarbe(m),paWinkel(m),ja)+`<ol><li>${schritte[0]} lösen ↺</li><li>${schritte[1]} anziehen ↻</li></ol></div>${bild(schritte[2])}<p>${hin}</p>`)}
function paKarten(){
  const v=paLetzte(),vor=PA.verlauf.at(-2);
  /* EQ6-R: Die Azimutknöpfe sitzen im drehenden Oberteil und drücken von Ost und West auf den festen Zapfen im Norden.
     Ost anziehen schiebt die Nordseite nach Osten (im Uhrzeigersinn von oben). Die Höhenschrauben drücken unterhalb
     des Drehpunkts: Süd anziehen hebt die Polachse, Nord anziehen senkt sie. */
  const ost=v&&(v.cw!==E.tauschAz),sued=v&&(v.hoch!==E.tauschAlt);
  paKarte($("#paaz"),"Azimut",v&&v.az,v&&(v.cw?"→ Achse nach Osten":"← Achse nach Westen"),ost?["Knopf West","Knopf Ost","O"]:["Knopf Ost","Knopf West","W"],paBildAz,vor,"az");
  paKarte($("#paalt"),"Höhe",v&&v.alt,v&&(v.hoch?"↑ Achse höher":"↓ Achse tiefer"),sued?["Knopf Nord","Hebel Süd","S"]:["Hebel Süd","Knopf Nord","N"],paBildAlt,vor,"alt")}
function paWahl(id,werte,ist,form){const el=$(id);if(document.activeElement===el)return;const l=[...new Set([...werte,ist])].filter(x=>!isNaN(x)).sort((a,b)=>a-b);setze(el,l.map(w=>`<option value="${w}">${form(w)}</option>`).join(""));el.value=String(ist);el.disabled=isNaN(ist)||paMisst()||PA.schleife||nimmtAuf()}
function zeigePolar(){
  paUebernimm();
  const da=schritt===3;$("#polar").hidden=$("#pawahl").hidden=!da;if(!da)return;
  const[k,t,u]=paLage(),L=$("#palage");L.className=k;setze(L,`${sicher(t)}<small>${sicher(u)}</small>`);
  paScheibe();paKarten();
  paWahl("#pazeit",[1,2,3,5,8,10],paSolver()?zahl(paSolver(),"AGENT_PLATESOLVER_EXPOSURE","EXPOSURE"):NaN,w=>String(w).replace(".",",")+" s");
  paWahl("#paschwenk",[-25,-20,-15,15,20,25],paSchwenk(),w=>Math.abs(w)+"° nach "+(w<0?"Osten":"Westen"));
  $("#paverlauf").hidden=!PA.verlauf.length;
  setze($("#paverlauf tbody"),PA.verlauf.slice(-12).reverse().map(e=>`<tr><td>${e.t?uhr(e.t):"vorher"}${e.neu&&e.t?" (neu)":""}</td><td>${paWinkel(e.az)} ${e.cw?"→ O":"← W"}</td><td>${paWinkel(e.alt)} ${e.hoch?"↑":"↓"}</td><td>${paWinkel(e.ges)}</td></tr>`).join(""))}
function paAktionen(k){
  const st=paStand(),b=[],zu=paBereit().some(x=>x.s==="nein")||!!busy(KAM)||!!paSolver()&&!!busy(paSolver()),l=paLetzte(),weiter=st===6&&!!l&&!!l.t;
  if(paMisst()&&st!==5&&!(st===6&&PA.schleife))b.push(k("pastopp","Messung abbrechen","stopp"));
  else if(PA.schleife)b.push(k("pahalt","Anhalten"));
  else if(!paMisst()){
    b.push(k("pastart",st===6||l?"Neu messen":"Messung starten",weiter?"":"haupt",zu));
    if(st===6)b.push(k("paweiter","Weiter nachmessen",weiter?"haupt":"",zu))}
  if(PROBE&&st===6&&!paMisst())b.push(k("parichtig","Probe: richtig drehen"),k("pafalsch","falsch drehen"));
  return b.join("")}

/* ---------- Bedienung ---------- */
const PAT={
  pastart:()=>{const g=Math.abs(paSchwenk());frage("Messung starten?",`Die Montierung schwenkt selbst zweimal um ${g}° nach ${paSchwenk()<0?"Osten":"Westen"}, zusammen ${2*g}°. Sind Weg und Kabel frei?`+paBereit().filter(x=>x.s==="warn").map(x=>"\nAchtung: "+x.t+".").join(""),"Montierung bewegen",()=>{PA.schleife=true;PA.fehler=0;return paStarte("CALCULATE_PA_ERROR")})},
  paweiter:()=>{PA.schleife=true;PA.fehler=0;return paStarte("RECALCULATE_PA_ERROR")},pahalt:paHalt,
  pastopp:()=>{PA.schleife=false;PA.meldung="Abgebrochen.";return schalte(paSolver(),"AGENT_ABORT_PROCESS","ABORT")},
  parichtig:()=>ws.polar(.65),pafalsch:()=>ws.polar(-.4)};
const paMerke=()=>{try{localStorage.setItem("pa",JSON.stringify(E))}catch(e){}plane()};
$("#pazeit").onchange=e=>{const v=Number(e.target.value);e.target.blur();tu(()=>zahlSetzen(paSolver(),"AGENT_PLATESOLVER_EXPOSURE",{EXPOSURE:v}))};
$("#paschwenk").onchange=e=>{const v=Number(e.target.value);e.target.blur();tu(()=>zahlSetzen(paSolver(),"AGENT_PLATESOLVER_PA_SETTINGS",{HA_MOVE:v}))};
for(const [i,k] of [["#papause","pause"],["#paziel","ziel"]]){$(i).value=E[k];$(i).onchange=e=>{E[k]=e.target.value;paMerke()}}
for(const [i,k] of [["#patauschaz","tauschAz"],["#patauschalt","tauschAlt"]]){$(i).checked=E[k];$(i).onchange=e=>{E[k]=e.target.checked;paMerke()}}
