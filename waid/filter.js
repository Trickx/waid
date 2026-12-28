// SPDX-License-Identifier: GPL-3.0-only
/* Filterrad: Filter wählen und seine Durchlasskurve ansehen. Baut auf gemeinsam.js auf.
   Die Kurven stehen in filterkurven.js. S.kurven: {"Name in INDIGO":"Name der Kurve"}, nur wo der Name nicht von selbst passt. */
const RADF=(()=>{
const LINIE=[["Hβ",486.1],["OIII",500.7],["Hα",656.3],["SII",671.6]],VON=400,BIS=720,B=620,H=270,L=50,R=8,O=22,U=22;
const fenster=$("#radfenster");let wahl=null,falsch="",gut="",laeuft=false,zeiger=null;
/* Findet die Kurve zum Filternamen: erst die gemerkte, dann derselbe Name, dann der einzige, der alle Wörter enthält. Ein Wort wie „D1“ allein ist zu wenig. */
const ALLE=Object.keys(FILTERKURVEN),worte=n=>(n||"").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean),dicht=n=>worte(n).join("");
function vonSelbst(n){const w=worte(n),g=ALLE.find(k=>dicht(k)===dicht(n));if(g)return g;if(w.length<2)return"";const l=ALLE.filter(k=>w.every(x=>worte(k).includes(x)));return l.length===1?l[0]:""}
const passt=n=>{const m=(S.kurven||{})[n];return m in FILTERKURVEN?m:vonSelbst(n)};
function kurve(n){const k=passt(n);return k?{n:k,p:FILTERKURVEN[k]}:null}
function durch(p,nm){for(let i=2;i<p.length;i+=2)if(nm<=p[i])return p[i-1]+(p[i+1]-p[i-1])*(nm-p[i-2])/(p[i]-p[i-2]);return 0}
const x=nm=>L+(B-L-R)*(nm-VON)/(BIS-VON),y=v=>O+(H-O-U)*(1-v/100);
function bild(k,n){
  const l=[];for(let i=0;i<k.p.length;i+=2)if(k.p[i]>=VON)l.push(`${x(k.p[i]).toFixed(1)},${y(k.p[i+1]).toFixed(1)}`);
  const an=`${x(VON)},${y(durch(k.p,VON)).toFixed(1)} `+l.join(" ");
  return`<svg id="radkurve" viewBox="0 0 ${B} ${H}" role="img" aria-label="Durchlass von ${sicher(n)} über der Wellenlänge">`
    +[0,50,100].map(v=>`<path class="netz" d="M${L} ${y(v)}H${B-R}"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end">${v}${v===100?" %":""}</text>`).join("")
    +[400,450,500,550,600,650,700].map(v=>`<text x="${x(v)}" y="${H-5}" text-anchor="middle">${v}${v===700?" nm":""}</text>`).join("")
    +`<path class="flaeche" d="M${x(VON)} ${y(0)}L${an}L${x(BIS)} ${y(0)}Z"/><polyline points="${an}"/>`
    +LINIE.map(([t,nm],i)=>`<path class="linie" d="M${x(nm)} ${O}V${y(0)}"/><text x="${x(nm)+(i%2?3:-3)}" y="14" text-anchor="${i%2?"start":"end"}">${t}</text>`).join("")
    +(zeiger?`<path class="zeiger" d="M${x(zeiger)} ${O}V${y(0)}"/><circle cx="${x(zeiger)}" cy="${y(durch(k.p,zeiger))}" r="4"/>`:"")+`</svg>`}
const sperre=()=>!offen?"Keine Verbindung zu INDIGO.":!gewaehlt(KAM,"FILTER_WHEEL_LIST")?"Das Filterrad ist nicht verbunden.":nimmtAuf()||busy(KAM)||KAL.haengt()||paMisst()||misst()||PA.schleife?"Die Kamera arbeitet gerade. Wechseln geht danach.":"";
function zeige(){
  if(!fenster.open)return;
  const l=filterListe().map(([,n])=>n),ist=filterJetzt();if(!l.includes(wahl))wahl=l.includes(ist)?ist:l[0]||null;
  const sp=sperre(),k=kurve(wahl),neu=wahl&&wahl!==ist,plan=P().filter;
  $("#radtitel").textContent=gewaehlt(KAM,"FILTER_WHEEL_LIST")||"Filterrad";
  setze($("#radliste"),l.map(n=>`<button type="button" role="radio" aria-checked="${n===wahl}" data-filter="${sicher(n)}"><span>${sicher(n)}</span><b>${[n===ist&&"Eingesetzt",n===plan&&"Geplant"].filter(Boolean).join(", ")||" "}</b></button>`).join(""));
  setze($("#radbild"),!wahl?"":k?bild(k,wahl)+`<p id="radwerte">${zeiger?`Bei ${zeiger} nm: ${Math.round(durch(k.p,zeiger))} %`:LINIE.map(([t,nm])=>`${t} ${Math.round(durch(k.p,nm))}\u00a0%`).join(" · ")}</p>`:`<p class="leer">Zu „${sicher(wahl)}“ passt keine Kurve von selbst. Unten eine auswählen.</p>`);
  const w=$("#radkurven"),m=k?k.n:"";w.closest("label").hidden=!wahl;if(w.value!==m)w.value=m;w.disabled=!standDa;
  const f=$("#radfehler"),h=$("#radhinweis");f.hidden=!falsch;f.textContent=falsch;
  h.textContent=laeuft?"Wird übernommen …":sp||(neu?"Erst den Filter in den Strahlengang setzen, dann hier bestätigen.":gut||"INDIGO schreibt den Namen des eingesetzten Filters in jedes Bild.");h.className=sp&&!laeuft?"warn":"";
  $("#radja").disabled=!!sp||laeuft||!neu}
$("#radliste").addEventListener("click",e=>{const b=e.target.closest("[data-filter]");if(!b)return;wahl=b.dataset.filter;zeiger=null;falsch=gut="";zeige()});
$("#radbild").addEventListener("pointermove",e=>{const s=$("#radkurve");if(!s)return;const r=s.getBoundingClientRect(),nm=Math.round(VON+(BIS-VON)*((e.clientX-r.left)/r.width*B-L)/(B-L-R));zeiger=e.clientY<=r.bottom&&nm>=VON&&nm<=BIS?nm:null;zeige()});
$("#radbild").addEventListener("pointerleave",()=>{zeiger=null;zeige()});
$("#radkurven").innerHTML='<option value="">Von selbst zuordnen</option>'+ALLE.map(n=>`<option>${sicher(n)}</option>`).join("");
$("#radkurven").onchange=e=>{const v=e.target.value,l={...S.kurven};if(!v||v===vonSelbst(wahl))delete l[wahl];else l[wahl]=v;e.target.blur();speichere({kurven:l});zeige()};
$("#radzu").onclick=()=>fenster.close();
$("#radja").onclick=async()=>{
  if(laeuft||sperre()||!wahl)return;const n=wahl;laeuft=true;falsch=gut="";zeige();
  try{await stelleFilter(n);gut=`„${n}“ ist eingetragen. Jetzt neu fokussieren.`+(P().filter&&P().filter!==n?` Im Plan steht „${P().filter}“.`:"")}catch(e){falsch=e.message}
  laeuft=false;zeige();plane()};
return{zeige,oeffne(){wahl=zeiger=null;falsch=gut="";if(!fenster.open)fenster.showModal();zeige()}}
})();
