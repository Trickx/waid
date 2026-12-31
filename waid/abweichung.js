// SPDX-License-Identifier: GPL-3.0-only
/* Abweichung zwischen Plate Solve und Montierung. Gemessen wird im Dienst, siehe abweichung.py, hier steht nur die Anzeige.
   S.abw: {mont, erster, letzter}, je Messung {t, ra, dec, zaehler: {ra, dec}} in Grad, gemeldet minus gelöst. */
const ABW=(()=>{
const GRENZE=2,AUCH="Auch Polausrichtung, Uhrzeit oder Standort können die Ursache sein.";
const daten=()=>{const a=S.abw;return a&&a.erster&&a.letzter&&frisch(a.erster.t)&&a.mont===gewaehlt(MON,"FILTER_MOUNT_LIST")?a:null};
const zaehler=()=>{const a=daten();return a&&a.letzter.zaehler||null};
const gross=x=>Math.max(Math.abs(x.ra),Math.abs(x.dec)),je=x=>`RA ${komma(Math.abs(x.ra))}°, Dec ${komma(Math.abs(x.dec))}°`;
/* Die Pier-Seite wählt der SynScan-Treiber nach dem Schrittzähler. Steht er in RA zu weit, wechselt sie später als am Meridian. */
const flip=z=>{const m=Math.round(z.ra*4);return m?`Die Pier-Seite wechselt etwa ${Math.abs(m)} min ${m>0?"nach":"vor"} dem Meridian.`:""};
function punkte(nurWarnung=false){
  const c=liste(),a=daten();if(!a)return c.l;
  const z=a.letzter.zaehler,x=z||a.erster,g=gross(x),um=" um "+uhr(z?a.letzter.t:a.erster.t);
  if(g<GRENZE){if(!nurWarnung)c.ok(z?"Schrittzähler stimmt":"Nullstellung stimmt",`Abweichung beim ${z?"":"ersten "}Plate Solve${um}: ${je(x)}.`)}
  else if(z)c.warn(`Schrittzähler liegt ${komma(g)}° daneben`,`Plate Solve${um}: ${je(z)}. ${flip(z)} ${AUCH}`.replace(/  +/g," "),NULLEN.oeffne,"Nullen");
  else c.warn(`Montierung lag ${komma(g)}° daneben`,`Erster Plate Solve${um}: ${je(x)}. Nullstellung prüfen. ${AUCH}`,()=>speichere({abw:null}),"Neu messen");
  return c.l}
/* Zeile im Fenster der Montierung */
function zeige(){
  const a=daten(),el=$("#montabw");el.hidden=!a;if(!a)return;
  const z=a.letzter.zaehler;
  setze(el,`<b>Abweichung zum Plate Solve</b><br>Erster um ${uhr(a.erster.t)}: ${je(a.erster)}`+(a.letzter.t===a.erster.t?"":`<br>Letzter um ${uhr(a.letzter.t)}: ${je(a.letzter)}`)+(z?`<br>Schrittzähler: ${je(z)}`:""))}
return{punkte,zeige,zaehler,flip}
})();
