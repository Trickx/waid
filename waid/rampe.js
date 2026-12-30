// SPDX-License-Identifier: GPL-3.0-only
/* Die langsame Rampe beim Kühlen und Aufwärmen. Dieser Code läuft in INDIGO (ES5), nicht im Browser: Er geht weiter, wenn Waid neu startet oder das iPad schläft.
   Die Knöpfe und die Sequenzen benutzen denselben. Waid erkennt ihn an seinen Meldungen und sieht zu (kuehlung.py), deren Wortlaut muss gleich bleiben.
   1 °C alle 20 s, ganze Grade, weil manche Kameras nur solche kennen. Kommt der Sensor nicht nach, wartet er, beim Kühlen höchstens 5 min.
   Eine neue Rampe, das Laden einer Konfiguration und das Aufwärmen der Sequenz lösen eine laufende ab. */
const RAMPE=(()=>{
const TAKT=20;
function inIndigo(K,art,ziel,TAKT){
  function w(p,i){var d=indigo_devices[K];return d&&d[p]?d[p].items[i]:undefined}
  function sag(t){indigo_send_message("Waid: "+t)}
  function schalte(an){indigo_change_switch_property(K,"CCD_COOLER",an?{ON:true}:{OFF:true})}
  var ist=w("CCD_TEMPERATURE","TEMPERATURE"),r={soll:0,warte:0,von:0,n:0};
  if(typeof ist!=="number"||w("CCD_COOLER","ON")===undefined){sag("keine Kamera mit Kuehlung");return}
  if(art==="waermen"&&w("CCD_COOLER","ON")!==true){sag("die Kuehlung ist schon aus");return}
  if(typeof kamera_rampe!=="undefined")kamera_rampe=null;
  waid_rampe=r;
  indigo_event_handlers.waid_rampe={devices:["Configuration Agent"],on_update:function(p){if(p.name==="AGENT_CONFIG_LAST_CONFIG"&&p.state==="Busy")waid_rampe=null}};
  function setze(v){r.soll=v;indigo_change_number_property(K,"CCD_TEMPERATURE",{TEMPERATURE:v})}
  function schritt(){
    if(waid_rampe!==r)return;
    var t=w("CCD_TEMPERATURE","TEMPERATURE"),l=w("CCD_COOLER_POWER","POWER"),kalt=art==="kuehlen";
    if(typeof t!=="number"||w("CCD_COOLER","ON")!==true){waid_rampe=null;return}
    if(kalt&&r.soll===ziel){waid_rampe=null;return}
    if(kalt?t-r.soll>3||l>85&&ziel<t:r.soll-t>(r.soll===ziel?1.5:3)){
      if(r.warte===0)r.von=t;
      r.warte+=TAKT;
      if(kalt&&r.warte>300){waid_rampe=null;return}
      if(!kalt&&r.warte>=120){if(t-r.von<0.5){waid_rampe=null;schalte(false);return}r.warte=0}
    }else{
      r.warte=0;
      if(r.soll===ziel){waid_rampe=null;schalte(false);return}
      setze(Math.abs(ziel-r.soll)<=1?ziel:r.soll+(ziel>r.soll?1:-1));
    }
    indigo_set_timer(schritt,TAKT);
  }
  sag(art+" auf "+ziel+" Grad");
  setze(art==="kuehlen"&&Math.abs(ist-ziel)<=1?ziel:Math.round(ist));
  schalte(true);
  indigo_set_timer(schritt,TAKT);
}
const kurz=f=>String(f).replace(/\n\s*/g," ");
return{TAKT,code:kurz(inIndigo),
  skript:(art,ziel)=>`(${kurz(inIndigo)})("Imager Agent", "${art}", ${Number(ziel)}, ${TAKT});`,
  /* Hält auch die Rampe des Kameraskripts an. Erst das Ziel, dann die Meldung. */
  halt:()=>`waid_rampe = null; if (typeof kamera_rampe !== "undefined") kamera_rampe = null; (function(d) { if (d && d.CCD_TEMPERATURE) indigo_change_number_property("Imager Agent", "CCD_TEMPERATURE", { TEMPERATURE: Math.round(d.CCD_TEMPERATURE.items.TEMPERATURE) }); })(indigo_devices["Imager Agent"]); indigo_send_message("Waid: Rampe angehalten");`}
})();
