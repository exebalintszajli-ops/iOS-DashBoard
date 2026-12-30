const $=id=>document.getElementById(id);
const store={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:v}catch(e){return d}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
const native=(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.obd)||window.webBle;
const post=m=>native&&native.postMessage(m);
const CARS=['VW Polo 1.2 BME (2007)','Opel Corsa C 1.2 Z12XE (2003)'];
// háttér, kártya, szöveg, halvány, kiemelés, figyelmeztetés, ív háttere
const THEMES=[['GTi stílus','#050608','#101217','#fff','#a9b2c3','#ff2a23','#ffb000','#1f5bff'],
 ['Éjszaka','#0c131d','#172231','#f2f6fa','#8fa3b8','#2fd3c5','#ff5a52','#2b3b50'],['Világos','#eef1f5','#fff','#111821','#55657a','#00796b','#c62828','#d5dce5'],
 ['OLED fekete','#000','#000','#fff','#9a9a9a','#4ce06a','#ff453a','#262626'],['Sportpiros','#0e0e10','#1b1b1f','#fff','#a8a8b0','#ff2d3f','#ffc400','#34343a'],
 ['Borostyán (retro)','#0a0703','#171007','#ffc266','#b98a45','#ff9500','#ff3b30','#35250e'],['Kék','#071433','#0f2150','#fff','#9db4e8','#5aa9ff','#ff6b5e','#23386e']];
const DASH=[0x0C,0x0D,0x05,VOLT,0x0B,0x0F,6,7,0x04,0x11,0x0E,FUEL_100];
let theme=+store.get('theme',0), T, car=+store.get('car',0), tab=0, engine=null, link=null, demo=false, dash=[], gauges=[], graphPid=null, graphPts=[];
let log=null, lastLog=0, pops=false, detector=new Detector(), thrAt=0, health=null, retries=0, ever=false, lastDevice=null, lastTrace='', audio=null;

function applyTheme(){T=THEMES[theme];const s=document.documentElement.style;['bg','card','tx','dim','ac','warn','trk'].forEach((n,i)=>s.setProperty('--'+n,T[i+1]))}

// ---- műszerek
class Gauge{
  constructor(slot,p){this.p=p;this.v=null;this.needle=p.min;this.sweepAt=0;this.alarm=false;this.missing=false;
    this.c=document.createElement('canvas');let timer;
    const stop=()=>clearTimeout(timer);
    this.c.addEventListener('pointerdown',()=>timer=setTimeout(()=>chooseGauge(slot),600));
    ['pointerup','pointercancel','pointermove'].forEach(e=>this.c.addEventListener(e,x=>{if(e!=='pointermove'||Math.abs(x.movementY)>3)stop()}));
    this.c.addEventListener('contextmenu',e=>e.preventDefault())}
  sweep(){this.sweepAt=performance.now()}
  draw(now){
    const c=this.c,dial=theme===0,p=this.p,r0=devicePixelRatio||1,w=c.clientWidth,h=Math.round(w*(dial?1:.82));
    if(!w)return;
    if(c.width!==Math.round(w*r0)){c.width=w*r0;c.height=h*r0;c.style.height=h+'px'}
    const g=c.getContext('2d');g.setTransform(r0,0,0,r0,0,0);g.clearRect(0,0,w,h);
    if(this.alarm){g.fillStyle='#5a1c22';g.fillRect(0,0,w,h)}
    let sw=-1;
    if(this.sweepAt){const ms=now-this.sweepAt;if(ms>=1550)this.sweepAt=0;else{const x=ms<700?ms/700:ms<850?1:1-(ms-850)/700;sw=x*x*(3-2*x)}}
    const range=p.max-p.min,clamp=v=>Math.max(p.min,Math.min(p.max,v)),ang=v=>(135+270*(v-p.min)/range)*Math.PI/180;
    const target=this.v==null?p.min:clamp(this.v);
    this.needle=sw>=0?p.min+range*sw:this.needle+(target-this.needle)*.25;
    const cx=w/2,text=(s,x,y,size,col,bold)=>{g.fillStyle=col;g.font=`${bold?700:400} ${size}px -apple-system,system-ui,sans-serif`;g.textAlign='center';g.fillText(s,x,y,w-10)};
    const arc=(rad,a,b,col,width,cy)=>{g.beginPath();g.arc(cx,cy,rad,a,b);g.strokeStyle=col;g.lineWidth=width;g.stroke()};
    const val=fmt(p,this.v),unit=this.missing?'nem adja ki':p.unit;
    if(!dial){
      const r=Math.min(w*.36,h*.39),cy=h*.47;g.lineCap='round';
      arc(r,.75*Math.PI,2.25*Math.PI,T[7],r*.13,cy);
      if(this.v!=null||sw>=0){const zero=p.min===-p.max&&sw<0?ang(0):.75*Math.PI,end=ang(this.needle);arc(r,Math.min(zero,end),Math.max(zero,end),this.alarm?T[6]:T[5],r*.13,cy)}
      text(val,cx,cy+r*.12,r*.5,T[3],true);text(unit,cx,cy+r*.5,r*.23,T[4]);
    }else{
      const r=w*.4,cy=r+w*.06;g.lineCap='butt';
      g.beginPath();g.arc(cx,cy,r,0,7);g.fillStyle='#07080b';g.fill();
      arc(r*.97,0,7,'#1f5bff55',r*.14,cy);arc(r,0,7,T[7],r*.065,cy);
      if(p.id===0x0C)arc(r*.88,ang(6000),ang(p.max),'#b3120e',r*.09,cy);
      const nice=x=>{const m=10**Math.floor(Math.log10(x)),n=x/m;return m*(n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)};
      const step=nice(range/6),minor=step/5,line=(a,from,to,col,width)=>{g.beginPath();g.moveTo(cx+from*Math.cos(a),cy+from*Math.sin(a));g.lineTo(cx+to*Math.cos(a),cy+to*Math.sin(a));g.strokeStyle=col;g.lineWidth=width;g.stroke()};
      for(let i=Math.ceil(p.min/minor-1e-6);i*minor<=p.max+1e-6;i++){const major=i%5===0;line(ang(i*minor),r*(major?.79:.85),r*.93,'#c9d6ff',r*(major?.03:.012))}
      const div=p.max>=3000?1000:1;
      for(let i=Math.ceil(p.min/step-1e-6);i*step<=p.max+1e-6;i++){const a=ang(i*step);text(+(i*step/div).toFixed(2),cx+r*.64*Math.cos(a),cy+r*.64*Math.sin(a)+r*.048,r*.135,'#fff',true)}
      text(val,cx,cy+r*.68,r*.24,this.alarm?T[6]:'#fff',true);text(unit,cx,cy+r*.84,r*.13,T[4]);
      g.lineCap='round';const a=ang(this.needle);
      line(a,0,r*.86,'#ff2a2366',r*.09);line(a,-r*.16,r*.88,T[5],r*.04);
      g.beginPath();g.arc(cx,cy,r*.15,0,7);g.fillStyle='#1b1d22';g.fill();g.beginPath();g.arc(cx,cy,r*.08,0,7);g.fillStyle='#3a3d45';g.fill();
    }
    text(p.name,cx,h-w*.04,w*.075,T[3]);
  }
}
function buildDash(){
  dash=DASH.slice();store.get('dash'+car,'').split(',').forEach((s,i)=>{if(s&&P[+s]&&i<dash.length)dash[i]=+s});
  $('grid').innerHTML='';gauges=dash.map((id,i)=>{const g=new Gauge(i,P[id]);$('grid').appendChild(g.c);return g});
}
const sweep=()=>setTimeout(()=>gauges.forEach(g=>g.sweep()),300);
function frame(now){if(tab===0)gauges.forEach(g=>g.draw(now));requestAnimationFrame(frame)}

// ---- párbeszédablak
function dialog(title,body,buttons=[['OK']]){
  const d=$('dlg');d.innerHTML='';
  const h=document.createElement('h3');h.textContent=title;h.style.marginTop=0;d.appendChild(h);
  if(body){const p=document.createElement('pre');p.textContent=body;d.appendChild(p)}
  for(const [name,fn] of buttons){const b=document.createElement('button');b.textContent=name;b.onclick=()=>{d.close();fn&&fn()};d.appendChild(b)}
  if(!d.open)d.showModal();d.scrollTop=0;
}
function chooseGauge(slot){
  const ids=Object.values(P).filter(p=>!engine||!engine.connected||engine.supported.has(p.id));
  dialog('Mit mutasson?',null,ids.map(p=>[p.name,()=>{dash[slot]=p.id;store.set('dash'+car,dash.join());buildDash();wanted()}]).concat([['Mégse']]));
}

// ---- kapcsolat: a natív réteg (vagy a demó) adja a nyers adatot
let buffer='',waiting=null;
const bridge={cmd(c,ms){return new Promise((res,rej)=>{
  buffer='';const t=setTimeout(()=>{waiting=null;res(buffer)},ms);
  waiting={res:s=>{clearTimeout(t);res(s)},rej:e=>{clearTimeout(t);rej(e)}};post({type:'send',text:c+'\r'})})}};
let found=[];
window.native={
  found(id,name){if(!found.some(f=>f.id===id)){found.push({id,name});listDevices()}},
  connected(){start(bridge,false)},
  data(s){buffer+=s;const i=buffer.indexOf('>');if(i>=0&&waiting){const w=waiting;waiting=null;w.res(buffer.slice(0,i))}},
  closed(reason){if(waiting){const w=waiting;waiting=null;w.rej(new Error(reason))}else if(engine&&!demo){engine.running=false;failed(reason)}
    else if(ever&&!engine&&retries<5){retries++;$('status').textContent=reason+' – újracsatlakozás '+retries+'/5…';setTimeout(()=>{if(ever&&!engine)post(lastDevice)},3000)}
    else if(ever&&!engine){stop();$('status').textContent='Hiba: '+reason}
    else $('status').textContent=reason}
};
function listDevices(){
  dialog('Válaszd ki az adaptert','Keresés…',found.map(f=>[f.name,()=>{lastDevice={type:'select',id:f.id};$('status').textContent='Kapcsolódás: '+f.name;post(lastDevice)}]).concat([['Mégse',()=>post({type:'disconnect'})]]));
}
function choose(){
  const need=f=>()=>{if(!native)dialog('Ez a böngészős előnézet','Ez a böngésző nem tud Bluetooth-t. iPhone-on a Bluefy böngészőben nyisd meg.');else f()};
  dialog('Kapcsolat',null,[['Bluetooth LE adapter',need(()=>{stop();found=[];if(!window.webBle)listDevices();post({type:'scan'})})],
    ...(window.webBle?[]:[['Wi-Fi adapter',need(()=>{stop();lastDevice={type:'wifi',host:store.get('host','192.168.0.10'),port:+store.get('port',35000)};$('status').textContent='Kapcsolódás Wi-Fi-n…';post(lastDevice)})]]),
    ['Demó mód (autó nélkül)',()=>{stop();start(new DemoLink(),true)}],['Mégse']]);
}
function start(l,isDemo){
  link=l;demo=isDemo;graphPid=null;graphPts=[];$('conn').textContent='Bontás';
  const me=engine=new Engine(l,{
    status:t=>{if(me===engine)$('status').textContent=(demo?'DEMÓ – ':'')+t},
    ready:()=>{if(me!==engine)return;$('status').textContent=(demo?'DEMÓ – ':'')+'Kapcsolódva'+(me.can?' (CAN)':' (K-line)');if(!ever){ever=true;sweep()}retries=0;buildList();wanted()},
    values:()=>{if(me===engine)refresh()},
    error:m=>{if(me===engine)failed(m)}});
  me.run();
}
function failed(msg){
  if(!demo&&ever&&retries<5&&lastDevice){
    retries++;lastTrace=engine.trace.join('\n');engine.running=false;engine=null;stopHealth('Megszakadt a kapcsolat.');
    gauges.forEach(g=>g.v=null);$('status').textContent=msg+' – újracsatlakozás '+retries+'/5…';
    post({type:'disconnect'});setTimeout(()=>{if(ever&&!engine)post(lastDevice)},3000);
  }else{stop();$('status').textContent='Hiba: '+msg}
}
function stop(){
  if(log)toggleLog();stopHealth('');ever=false;retries=0;
  if(engine){lastTrace=engine.trace.join('\n');engine.running=false;engine=null}
  post({type:'disconnect'});waiting=null;
  $('conn').textContent='Csatlakozás';$('status').textContent='Nincs kapcsolat';$('alarm').style.display='none';gauges.forEach(g=>{g.v=null;g.alarm=false;g.missing=false});
}
function wanted(){
  if(!engine)return;
  let w=log||tab===1?[...engine.supported].filter(i=>P[i]):tab===0?dash.slice():[];
  if(health)w=w.concat([0x0B,0x0F,6,7,0x14,0x15,0x0E,0x11]);
  engine.wanted=w;engine.popMode=pops;
}
const job=f=>{if(!engine||!engine.connected)return dialog('Nincs kapcsolat','Előbb csatlakozz (vagy indítsd a demó módot).');engine.jobs.push(f.bind(null,engine))};

// ---- megjelenítés
function buildList(){
  $('list').innerHTML='';
  for(const id of engine.supported){if(!P[id])continue;const d=document.createElement('div');d.className='row';d.dataset.id=id;d.textContent=P[id].name+': –';
    d.onclick=()=>{graphPid=id;graphPts=[]};$('list').appendChild(d)}
}
function drawGraph(){
  const c=$('graph'),r=devicePixelRatio||1,w=c.clientWidth,h=170;if(!w)return;
  c.width=w*r;c.height=h*r;const g=c.getContext('2d');g.setTransform(r,0,0,r,0,0);g.fillStyle=T[4];g.font='13px system-ui';
  if(graphPid==null)return g.fillText('Koppints egy adatra a grafikonhoz',12,h/2);
  const p=P[graphPid];if(!graphPts.length)return g.fillText(p.name+': várakozás…',12,h/2);
  const v=graphPts.map(q=>q.v),lo=Math.min(...v),hi=Math.max(...v),t0=graphPts[0].at,tr=Math.max(1,graphPts[graphPts.length-1].at-t0);
  g.fillText(`${p.name}  min ${fmt(p,lo)}  max ${fmt(p,hi)} ${p.unit}`,12,18,w-20);
  g.beginPath();graphPts.forEach((q,i)=>g[i?'lineTo':'moveTo'](8+(w-16)*(q.at-t0)/tr,h-10-(h-40)*(q.v-lo)/(hi-lo||1)));g.strokeStyle=T[5];g.lineWidth=2;g.stroke();
}
function refresh(){
  const t=engine.get(5),v=engine.get(VOLT),rpm=engine.get(0x0C),hot=t>105,bad=v!=null&&rpm>600&&(v<13||v>15);
  const warn=[hot&&'MAGAS HŰTŐVÍZ-HŐMÉRSÉKLET! Állj meg biztonságosan.',bad&&'Rendellenes töltési feszültség: ellenőrizd a generátort/akkut.'].filter(Boolean).join('\n');
  $('alarm').textContent=warn;$('alarm').style.display=warn?'block':'none';
  gauges.forEach(g=>{g.v=engine.get(g.p.id);g.alarm=g.p.id===5&&hot||g.p.id===VOLT&&bad;g.missing=!engine.supported.has(g.p.id)});
  if(tab===1){
    for(const d of $('list').children){const id=+d.dataset.id;if(P[id])d.textContent=P[id].name+': '+fmt(P[id],engine.get(id))+(engine.get(id)==null?'':' '+P[id].unit)}
    const q=engine.values[graphPid];if(q&&(!graphPts.length||graphPts[graphPts.length-1].at!==q.at)){graphPts.push(q);if(graphPts.length>240)graphPts.shift()}
    drawGraph();
  }
  if(tab===3)updateTrip();
  updateHealth();
  const thr=engine.values[engine.throttlePid()];
  if(pops&&!health&&thr&&rpm!=null&&thr.at!==thrAt){thrAt=thr.at;if(detector.update(thr.v,rpm,thr.at,+store.get('popRpm',2800)))playPops()}
  if(log&&Date.now()-lastLog>=1000){lastLog=Date.now();log.rows.push([new Date().toLocaleTimeString('hu-HU'),...log.ids.map(i=>fmt(P[i],engine.get(i)).replace('.',',').replace('–',''))].join(';'))}
}
function updateTrip(){
  const t=engine?engine.trip:{km:0,l:0,s:0,fkm:0},price=parseFloat($('price').value);
  $('trip').textContent=`Távolság: ${t.km.toFixed(1)} km\nIdő: ${Math.floor(t.s/60)}:${String(Math.floor(t.s%60)).padStart(2,'0')}\nÜzemanyag (becsült): ${t.l.toFixed(2)} l\nÁtlag: ${t.fkm>.3?(t.l*100/t.fkm).toFixed(1)+' l/100km':'–'}`+(price?`\nKöltség: ${(t.l*price).toFixed(0)} Ft`:'');
}
function playPops(){
  audio=audio||new (window.AudioContext||window.webkitAudioContext)();audio.resume();
  const pcm=burst(+store.get('popStyle',1)),b=audio.createBuffer(1,pcm.length,RATE);b.getChannelData(0).set(pcm);
  const s=audio.createBufferSource();s.buffer=b;s.connect(audio.destination);s.start();
}
function toggleLog(){
  if(!log){if(!engine||!engine.connected)return dialog('Nincs kapcsolat','Előbb csatlakozz.');
    const ids=[...engine.supported].filter(i=>P[i]);log={ids,rows:['idő;'+ids.map(i=>`${P[i].name} [${P[i].unit}]`).join(';')]};$('logb').textContent='Naplózás leállítása és mentés'}
  else{share('obd_naplo.csv','\ufeff'+log.rows.join('\n'));log=null;$('logb').textContent='Naplózás indítása (CSV)'}
  wanted();
}
function share(name,text){if(native)post({type:'share',name,text});else dialog(name,text)}

// ---- állapotfelmérés
function stopHealth(msg){if(!health)return;health=null;if(link)link.test=0;$('bHealth').textContent='Motor-állapotfelmérés';$('health').textContent=msg;wanted()}
function updateHealth(){
  if(!health)return;const h=health;if(demo)link.test=h.phase+1;
  const now=Date.now();if(h.tick&&now-h.tick<500)return;const dt=h.tick?Math.min(1.5,(now-h.tick)/1000):0;h.tick=now;
  const t=engine.get(5),rpm=engine.get(0x0C),need=demo?10:60;
  if(h.phase===0&&!h.sec&&t!=null&&t<75)return $('health').textContent=`Melegítsd be a motort (${t.toFixed(0)} °C, legalább 75 kell)…`;
  if(Health.valid(h.phase,rpm,engine.get(0x0D))){h.sec+=dt;for(const id of [0x0B,0x0F,6,7,0x14,0x15,5,0x0C,VOLT])h.data.add(h.phase,id,engine.get(id))}
  $('health').textContent=`${h.phase?'2/2: tartsd 2500 körül a fordulatot':'1/2: hagyd alapjáraton'}\n${h.sec.toFixed(0)} / ${need} mp`+(rpm!=null?`\nFordulat: ${rpm.toFixed(0)} f/p`:'');
  if(h.sec<need)return;
  if(h.phase===0){h.phase=1;h.sec=0;return}
  const res='EREDMÉNY'+(demo?' (DEMÓ ADAT)':'')+'\n'+h.data.report();stopHealth(res);if(!demo)store.set('health'+car,res);
}

// ---- gombok
function carPage(){$('car').selectedIndex=car;$('carName').textContent=CARS[car];$('notes').textContent=NOTES[car];$('note').value=store.get('note'+car,'');
  $('codes').textContent=store.get('codes'+car,'');$('health').textContent=store.get('health'+car,'')}
function showTab(n){tab=n;document.querySelectorAll('section').forEach((s,i)=>s.classList.toggle('on',i===n));
  document.querySelectorAll('nav button').forEach((b,i)=>b.classList.toggle('on',i===n));wanted();if(n===1)drawGraph();if(n===3)updateTrip()}
['Műszerek','Adatok','Hibák','Út','Autó'].forEach((n,i)=>{const b=document.createElement('button');b.textContent=n;b.onclick=()=>showTab(i);document.querySelector('nav').appendChild(b)});
$('car').onchange=e=>{stop();car=e.target.selectedIndex;store.set('car',car);carPage();buildDash()};
$('conn').onclick=()=>engine||ever?stop():choose();
$('theme').onclick=()=>dialog('Téma',null,THEMES.map((t,i)=>[t[0],()=>{theme=i;store.set('theme',i);applyTheme();buildDash();refreshIf();sweep()}]));
const refreshIf=()=>{if(engine&&engine.connected)refresh()};
$('defaults').onclick=()=>{store.set('dash'+car,'');buildDash();wanted()};
$('logb').onclick=toggleLog;
$('bCodes').onclick=()=>job(async e=>{const o=await e.codes();let s=(demo?'DEMÓ ADAT\n':'')+'Kiolvasva: '+new Date().toLocaleString('hu-HU');
  for(const [n,a] of Object.entries(o))s+=`\n\n${n} hibák:\n`+(a.map(c=>'  '+c+' – '+describe(c)).join('\n')||'  nincs');$('codes').textContent=s;if(!demo)store.set('codes'+car,s)});
$('bFreeze').onclick=()=>job(async e=>dialog('Freeze frame',await e.freeze()));
$('bReady').onclick=()=>job(async e=>{const d=payload(await e.cmd('0101',3000),0x41,1);dialog('Vizsga előtti állapot',d&&d.length>=4?readiness(d).join('\n'):'Nincs válasz.')});
$('bClear').onclick=()=>dialog('Biztosan törlöd?','A törlés a freeze frame-et és a készenléti monitorokat is nullázza. Előbb írd fel a kódokat. Álló motor, gyújtás rajta.',
  [['Mégse'],['Törlés',()=>job(async e=>{const r=await e.cmd('04',8000);dialog('Törlés',messages(r).some(m=>m[0]===0x44)?'A vezérlő nyugtázta.':'Nem sikerült: '+r)})]]);
$('bReport').onclick=()=>{const head=()=>`OBD riport\n${demo?'DEMÓ ADAT\n':''}${CARS[car]}\n${new Date().toLocaleString('hu-HU')}\n\n`;
  if(engine&&engine.connected){stopHealth('');$('status').textContent='Riport készül…';job(async e=>share('obd_riport.txt',head()+await e.report()))}
  else{const t=engine?engine.trace.join('\n'):lastTrace;t?share('obd_riport.txt',head()+t):dialog('Riport','Még nem volt csatlakozási kísérlet.')}};
$('bHealth').onclick=()=>{if(health)return stopHealth('Felmérés leállítva.');
  dialog('Állapotfelmérés','Szabadban, álló autóval: kézifék behúzva, váltó üresben, meleg motor.\n\n60 mp alapjárat, utána 60 mp 2500-as fordulat.',
    [['Indítás',()=>job(async()=>{health={data:new Health(),phase:0,sec:0,tick:0};$('bHealth').textContent='Felmérés leállítása';wanted()})],['Mégse']])};
$('bReset').onclick=()=>{if(engine)engine.trip={km:0,l:0,s:0,fkm:0};updateTrip()};
$('price').value=store.get('price','');$('price').oninput=()=>{store.set('price',$('price').value);updateTrip()};
const styles=['Visszafogott','Sportos','Vad'];
const styleText=()=>$('style').textContent='Stílus: '+styles[+store.get('popStyle',1)];
$('style').onclick=()=>{store.set('popStyle',(+store.get('popStyle',1)+1)%3);styleText()};
$('pops').onclick=()=>{pops=!pops;detector=new Detector();$('pops').textContent='Durrogás: '+(pops?'BE':'KI');wanted();if(pops){audio=audio||new (window.AudioContext||window.webkitAudioContext)();audio.resume()}};
$('test').onclick=playPops;
$('rpm').value=store.get('popRpm',2800);const rpmText=()=>$('rpmTxt').textContent=`Megszólal gázelvételkor ${$('rpm').value} f/p felett`;
$('rpm').oninput=()=>{store.set('popRpm',$('rpm').value);rpmText()};
$('note').oninput=()=>store.set('note'+car,$('note').value);
applyTheme();carPage();buildDash();styleText();rpmText();showTab(0);sweep();requestAnimationFrame(frame);
