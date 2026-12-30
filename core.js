// OBD-II feldolgozás, motorlekérdezés, felmérés, durrogás. Felület nélkül.
const P = {};
function pid(id,len,name,unit,min,max,dec,f){P[id]={id,len,name,unit,min,max,dec,f}}
const pct=d=>d[0]*100/255, temp=d=>d[0]-40, trim=d=>(d[0]-128)*100/128, word=d=>d[0]*256+d[1];
const VOLT=256, FUEL_H=257, FUEL_100=258, VACUUM=259, TRIM=260;
pid(0x0C,2,'Fordulatszám','f/p',0,7000,0,d=>word(d)/4); pid(0x0D,1,'Sebesség','km/h',0,200,0,d=>d[0]);
pid(0x05,1,'Hűtővíz','°C',-40,130,0,temp); pid(VOLT,0,'Akkufeszültség','V',10,16,1);
pid(0x0B,1,'MAP (szívócső-nyomás)','kPa',0,110,0,d=>d[0]); pid(0x0F,1,'IAT (beszívott levegő)','°C',-40,80,0,temp);
pid(0x06,1,'STFT (rövid korrekció)','%',-30,30,1,trim); pid(0x07,1,'LTFT (hosszú korrekció)','%',-30,30,1,trim);
pid(0x04,1,'Motorterhelés','%',0,100,0,pct); pid(0x11,1,'Fojtószelep','%',0,100,0,pct);
pid(0x0E,1,'Előgyújtás','°',-20,50,1,d=>d[0]/2-64); pid(FUEL_100,0,'Fogyasztás (becsült)','l/100km',0,25,1);
pid(FUEL_H,0,'Fogyasztás (becsült)','l/h',0,20,1); pid(VACUUM,0,'Szívócső-vákuum','kPa',0,100,0);
pid(TRIM,0,'Összes korrekció','%',-30,30,1); pid(0x10,2,'Légtömeg (MAF)','g/s',0,80,1,d=>word(d)/100);
pid(0x14,2,'Lambda 1 (kat. előtt)','V',0,1.3,2,d=>d[0]/200); pid(0x15,2,'Lambda 2 (kat. után)','V',0,1.3,2,d=>d[0]/200);
pid(0x1F,2,'Járásidő','s',0,36000,0,word); pid(0x21,2,'Út MIL lámpával','km',0,65535,0,word);
pid(0x2E,1,'Aktívszén öblítés','%',0,100,0,pct); pid(0x2F,1,'Üzemanyagszint','%',0,100,0,pct);
pid(0x31,2,'Út törlés óta','km',0,65535,0,word); pid(0x33,1,'Légköri nyomás','kPa',60,110,0,d=>d[0]);
pid(0x42,2,'Vezérlő feszültség','V',10,16,2,d=>word(d)/1000); pid(0x45,1,'Relatív fojtószelep','%',0,100,0,pct);
pid(0x46,1,'Külső hőmérséklet','°C',-40,50,0,temp); pid(0x49,1,'Gázpedál D','%',0,100,0,pct);
pid(0x4C,1,'Parancsolt fojtószelep','%',0,100,0,pct); pid(0x5C,1,'Olajhőmérséklet','°C',-40,150,0,temp);
const fmt=(p,v)=>v==null?'–':v.toFixed(p.dec);
const hex=n=>n.toString(16).toUpperCase().padStart(2,'0');

function messages(raw){
  const out=[]; let multi=null,len=0;
  const bytes=(s,n)=>Array.from({length:n},(_,i)=>parseInt(s.substr(2*i,2),16));
  const flush=()=>{if(multi&&multi.length>=2)out.push(bytes(multi,Math.min(len,multi.length>>1)));multi=null};
  for(const l of raw.split(/[\r\n]+/)){
    const s=l.replace(/[ >]/g,'').toUpperCase();
    if(/^[0-9A-F]{3}$/.test(s)){flush();len=parseInt(s,16);multi=''}
    else if(/^[0-9A-F]:[0-9A-F]+$/.test(s)&&multi!==null)multi+=s.slice(2);
    else if(/^([0-9A-F]{2})+$/.test(s)){flush();out.push(bytes(s,s.length/2))}
  }
  flush(); return out;
}
function payload(raw,...h){const m=messages(raw).find(m=>m.length>h.length&&h.every((x,i)=>m[i]===x));return m?m.slice(h.length):null}
const dtcName=(a,b)=>'PCBU'[a>>6]+((a>>4)&3)+(a&15).toString(16).toUpperCase()+hex(b);
function dtcs(raw,mode,can){
  const s=new Set();
  for(const m of messages(raw)) if(m[0]===mode+0x40) for(let i=can?2:1;i+1<m.length;i+=2) if(m[i]||m[i+1]) s.add(dtcName(m[i],m[i+1]));
  return [...s];
}
const describe=c=>DTC[c]||(c.startsWith('P1')?'Gyártóspecifikus kód':'Nincs beépített leírás');
function readiness(d){
  const o=['Check engine lámpa: '+(d[0]&128?'VILÁGÍT':'nem világít'),'Tárolt hibakódok: '+(d[0]&127)];
  ['Égéskimaradás','Üzemanyagrendszer','Alkatrészek'].forEach((n,i)=>{if(d[1]&(1<<i))o.push(n+': '+(d[1]&(16<<i)?'még nincs kész':'kész'))});
  if(!(d[1]&8))['Katalizátor','Katalizátor fűtés','Párolgásgátló','Szekunder levegő','Klíma','Lambdaszonda','Lambdaszonda fűtés','EGR']
    .forEach((n,i)=>{if(d[2]&(1<<i))o.push(n+': '+(d[3]&(1<<i)?'még nincs kész':'kész'))});
  return o;
}

class Engine{
  constructor(link,cb){this.link=link;this.cb=cb;this.values={};this.supported=new Set();this.jobs=[];this.wanted=[];
    this.popMode=false;this.running=true;this.connected=false;this.trace=[];this.turn=0;this.trip={km:0,l:0,s:0,fkm:0};this.last=0}
  async cmd(c,ms){
    try{const r=await this.link.cmd(c,ms);this.note(c+' -> '+r.trim().replace(/[\r\n>]+/g,' | '));return r}
    catch(e){this.note(c+' !! '+e.message);throw e}
  }
  note(l){this.trace.push(l);if(this.trace.length>60)this.trace.shift()}
  get(id){const v=this.values[id];return v&&Date.now()-v.at<15000?v.v:null}
  put(id,v){this.values[id]={v,at:Date.now()}}
  async init(){
    await this.cmd('ATZ',4000);
    for(const c of ['ATE0','ATL0','ATS0','ATH0','ATAT1','ATSP0'])await this.cmd(c,1500);
    this.cb.status('Protokoll keresése…');
    let d=null;
    for(let i=0;i<2&&!d;i++)d=payload(await this.cmd('0100',15000),0x41,0);
    if(!d)throw new Error('Nem érhető el a motorvezérlő. Gyújtás rajta van?');
    let p=(await this.cmd('ATDPN',1500)).replace(/[^0-9A-C]/g,''); if(p.length>1&&p[0]==='A')p=p.slice(1);
    this.can='6789ABC'.includes(p[0]||'x');
    for(let base=0;base<=0x40;base+=0x20){
      if(base){if(!this.supported.has(base))break;d=payload(await this.cmd('01'+hex(base),3000),0x41,base);if(!d)break}
      for(let i=0;i<32&&(i>>3)<d.length;i++)if(d[i>>3]&(128>>(i%8)))this.supported.add(base+i+1);
    }
    const s=this.supported; s.add(VOLT);
    if(s.has(0x0B)&&s.has(0x33))s.add(VACUUM);
    if(s.has(6)&&s.has(7))s.add(TRIM);
    if(s.has(0x10)||(s.has(0x0B)&&s.has(0x0F))){s.add(FUEL_H);s.add(FUEL_100)}
  }
  async run(){
    try{
      this.cb.status('Adapter inicializálása…'); await this.init();
      this.connected=true; this.cb.ready();
      let errors=0;
      while(this.running){
        if(this.jobs.length){await this.jobs.shift()();continue}
        errors=await this.poll()?0:errors+1;
        if(errors>8)throw new Error('Az autó nem válaszol.');
        this.tick(); this.cb.values();
        await new Promise(r=>setTimeout(r,30));
      }
    }catch(e){this.note('HIBA: '+e.message);if(this.running)this.cb.error(e.message)}
    this.connected=false;
  }
  throttlePid(){return this.supported.has(0x49)?0x49:0x11}
  async read(id){
    if(id===VOLT){const v=parseFloat((await this.cmd('ATRV',1500)).replace(/[^0-9.]/g,''));if(!isNaN(v))this.put(id,v);return false}
    if(id>=FUEL_H||!this.supported.has(id))return false;
    const d=payload(await this.cmd('01'+hex(id),3000),0x41,id), p=P[id];
    if(!d||(p&&d.length<p.len)){delete this.values[id];return false}
    this.put(id,p?p.f(d):d[0]); return true;
  }
  async poll(){
    let ask=new Set([0x0C,0x0D,this.supported.has(0x10)?0x10:0x0B,0x05,0x0F,VOLT,0x03]);
    for(const id of this.wanted){ask.add(id);if(id===VACUUM){ask.add(0x0B);ask.add(0x33)}if(id===TRIM){ask.add(6);ask.add(7)}}
    if(this.popMode){const t=this.throttlePid(),rest=[...ask].filter(i=>i!==t&&i!==0x0C);ask=new Set([t,0x0C]);if(rest.length)ask.add(rest[this.turn++%rest.length])}
    let any=false;
    for(const id of ask){
      if(!this.running||this.jobs.length)return true;
      const slow=[0x05,0x0F,0x46,0x2F,0x33,0x03,VOLT].includes(id), old=this.values[id];
      if(slow&&!this.popMode&&old&&Date.now()-old.at<4000)continue;
      if(await this.read(id))any=true;
    }
    return any;
  }
  tick(){
    const now=Date.now(), dt=this.last?Math.min(5,(now-this.last)/1000):0; this.last=now;
    const kmh=this.get(0x0D),rpm=this.get(0x0C),maf=this.get(0x10),map=this.get(0x0B),iat=this.get(0x0F),baro=this.get(0x33),st=this.get(6),lt=this.get(7),fs=this.get(3);
    if(map!=null&&baro!=null)this.put(VACUUM,Math.max(0,baro-map));
    if(st!=null&&lt!=null)this.put(TRIM,st+lt);
    let air=maf;
    if(air==null&&rpm!=null&&map!=null&&iat!=null)air=rpm/120*1.198*0.8*map/(8.314*(iat+273.15))*28.97;
    let lh=air==null?null:air/14.7/745*3600;
    if(rpm!=null&&(rpm<100||(fs===4&&rpm>1300)))lh=0;
    if(lh!=null){this.put(FUEL_H,lh);if(kmh>5)this.put(FUEL_100,lh*100/kmh);else delete this.values[FUEL_100]}
    if(rpm>100){const km=(kmh||0)*dt/3600,t=this.trip;t.s+=dt;t.km+=km;if(lh!=null){t.l+=lh*dt/3600;t.fkm+=km}}
  }
  async codes(){const o={};for(const [n,c,m] of [['Tárolt','03',3],['Függő','07',7],['Állandó','0A',10]])o[n]=dtcs(await this.cmd(c,6000),m,this.can);return o}
  async freeze(){
    const d=payload(await this.cmd('020200',4000),0x42,2,0);
    if(!d||d.length<2||(!d[0]&&!d[1]))return 'Nincs elmentett pillanatkép.';
    const c=dtcName(d[0],d[1]); let s='Kiváltó kód: '+c+'\n'+describe(c)+'\n\n';
    for(const id of [0x0C,0x0D,0x05,0x04,0x0B,0x0F,0x11,6,7]){
      if(!this.supported.has(id))continue;
      const v=payload(await this.cmd('02'+hex(id)+'00',3000),0x42,id,0),p=P[id];
      if(v&&v.length>=p.len)s+=p.name+': '+fmt(p,p.f(v))+' '+p.unit+'\n';
    }
    return s;
  }
  async report(){
    const history=this.trace.join('\n'); let s='';
    for(const c of ['ATI','ATDPN','ATRV','0100','0101','03','07','0A'])s+=c+' -> '+(await this.cmd(c,6000)).trim().replace(/[\r\n>]+/g,' | ')+'\n';
    for(const [n,a] of Object.entries(await this.codes()))s+='\n'+n+': '+(a.map(c=>c+' - '+describe(c)).join('; ')||'nincs');
    s+='\n\nFREEZE FRAME\n'+await this.freeze()+'\n\nADATOK\n';
    for(const id of this.supported){const p=P[id];if(!p)continue;if(id<VOLT)await this.read(id);s+=p.name+': '+fmt(p,this.get(id))+' '+p.unit+'\n'}
    return s+'\nKAPCSOLATI NAPLÓ\n'+history;
  }
}

class DemoLink{
  constructor(){this.start=Date.now();this.test=0;this.cleared=false}
  async cmd(c){
    await new Promise(r=>setTimeout(r,15));
    const t=(Date.now()-this.start)/1000; let speed=Math.max(0,55+55*Math.sin(t/9-1.2)),rpm=850+speed*27+120*Math.sin(t*2);
    if(this.test){speed=0;rpm=(this.test===1?850:2500)+20*Math.sin(t*2)}
    if(c.startsWith('AT'))return c==='ATRV'?'14.1V':c==='ATDPN'?'A5':'OK';
    const fixed={'0100':'4100BE3EB811','0120':'412080002000','03':this.cleared?'43000000000000':'43030104200000','07':'47030000000000',
      '0101':this.cleared?'41010007E500':'41018207E521','020200':this.cleared?'NO DATA':'4202000301'};
    if(fixed[c])return fixed[c];
    if(c==='04'){this.cleared=true;return '44'}
    if(c.startsWith('02'))return '42'+c.substr(2,2)+'00'+({'0C':'2328','05':'7D','06':'8A','07':'85'}[c.substr(2,2)]||'50');
    const id=parseInt(c.substr(2),16);
    const v={0x0D:speed,0x05:40+(this.test?88:Math.min(90,45+t)),0x0F:58,0x33:99,0x0B:35+speed/2.5,0x04:25+speed/2,
      0x11:!this.test&&t%8>6?14:30+speed/3,0x0E:148,0x06:128+6*Math.sin(t),0x07:131,0x14:90+80*Math.sin(t*4),0x15:130,0x13:3,0x1C:6}[id];
    if(id===0x0C)return '410C'+Math.round(rpm*4).toString(16).padStart(4,'0').toUpperCase();
    if(id===0x1F||id===0x21)return '41'+hex(id)+(id===0x21?37:Math.round(t)).toString(16).padStart(4,'0').toUpperCase();
    if(id===3)return '41030200';
    return v==null?'NO DATA':'41'+hex(id)+hex(Math.floor(v)&255)+(id===0x14||id===0x15?'80':'');
  }
}

class Health{
  constructor(){this.d=[{},{}]}
  static valid(ph,rpm,kmh){return rpm!=null&&!(kmh>1)&&(ph===0?rpm>=500&&rpm<=1300:rpm>=2200&&rpm<=2800)}
  add(ph,id,v){if(v==null)return;const s=this.d[ph][id]||(this.d[ph][id]={n:0,sum:0,sq:0,min:1e9,max:-1e9});s.n++;s.sum+=v;s.sq+=v*v;s.min=Math.min(s.min,v);s.max=Math.max(s.max,v)}
  report(){
    let s=''; const [a,b]=this.d, avg=x=>x.sum/x.n;
    const line=(l,t)=>s+=['✔ ','⚠ ','✖ '][l]+t+'\n', miss=t=>s+='– '+t+': nincs adat\n';
    const w=b[5]||a[5];
    if(!w)miss('Hűtővíz');else line(w.max>105?2:w.max<80?1:0,`Hűtővíz: ${w.max.toFixed(0)} °C`);
    for(const [ph,n] of [[a,'alapjáraton'],[b,'2500-on']]){
      const v=ph[VOLT];if(!v)miss('Töltés '+n);else{const x=avg(v);line(x<13||x>15?2:x<13.5||x>14.8?1:0,`Töltés ${n}: ${x.toFixed(1)} V`)}
      if(!ph[6]||!ph[7])miss('Korrekció '+n);else{const x=avg(ph[6])+avg(ph[7]);line(Math.abs(x)>20?2:Math.abs(x)>10?1:0,
        `STFT+LTFT ${n}: ${x>0?'+':''}${x.toFixed(1)} %`+(Math.abs(x)<=10?'':x>0?' – szegény keverék felé korrigál':' – dús keverék felé korrigál'))}
    }
    const r=a[12];if(!r)miss('Alapjárat');else{const m=avg(r),dev=Math.sqrt(Math.max(0,r.sq/r.n-m*m));line(dev>100?2:dev>50||m<600||m>1000?1:0,`Alapjárat: ${m.toFixed(0)} f/p, ingadozás ±${dev.toFixed(0)}`)}
    const m=a[11];if(!m)miss('MAP');else line(avg(m)>50||avg(m)<20?1:0,`MAP alapjáraton: ${avg(m).toFixed(0)} kPa`);
    const o=b[20];if(!o)miss('Lambdaszonda 1');else line(o.min<0.3&&o.max>0.6?0:1,`Lambdaszonda 1: ${o.min.toFixed(2)}–${o.max.toFixed(2)} V`);
    return s+'\nTájékoztató határértékek, nem gyári adatok.';
  }
}

class Detector{
  constructor(){this.base=1000;this.last=-1e9;this.recent=[]}
  update(t,rpm,now,minRpm){
    this.base=Math.min(this.base,t); this.recent=this.recent.filter(p=>now-p[1]<=1200);
    const max=Math.max(0,...this.recent.map(p=>p[0])); this.recent.push([t,now]);
    if(max-this.base<10||t-this.base>4||rpm<minRpm||now-this.last<1500)return false;
    this.last=now;this.recent=[];return true;
  }
}

// Kipufogó-durrogás szintézise (mint az Android-verzióban)
const RATE=44100;
function burst(style){
  const R=Math.random, mix=new Float64Array(RATE*3);
  const count=style===0?2+Math.floor(R()*3):style===1?4+Math.floor(R()*4):7+Math.floor(R()*7);
  let at=.005,end=0;
  const res=(src,out,f,decay,g)=>{const rad=Math.exp(-1/(decay*RATE)),a1=2*rad*Math.cos(2*Math.PI*f/RATE),a2=-rad*rad,y=new Float64Array(src.length);let max=.001;
    for(let i=0;i<src.length;i++){y[i]=src[i]+(i>0?a1*y[i-1]:0)+(i>1?a2*y[i-2]:0);max=Math.max(max,Math.abs(y[i]))}
    for(let i=0;i<src.length;i++)out[i]+=y[i]/max*g};
  for(let n=0;n<count;n++){
    const bang=n===0?style>0:style===2&&R()<1/6, amp=bang?1:(.25+.5*R())*(1-.5*n/count);
    const len=Math.floor(RATE*(bang?.32:.14)),src=new Float64Array(len),body=new Float64Array(len),start=Math.floor(at*RATE);
    let low=0,max=.001,ph=0;
    for(let i=0;i<len;i++){const x=R()*2-1;low+=.12*(x-low);src[i]=x*Math.exp(-i/((bang?.006:.0025)*RATE))+low*.9*Math.exp(-i/((bang?.055:.018)*RATE))}
    const j=.85+.3*R();
    res(src,body,85*j,.045,bang?2.2:.9);res(src,body,170*j,.025,1.3);res(src,body,390*j,.012,.9);res(src,body,1100*j,.004,.5);
    for(let i=0;i<len;i++){const t=i/RATE;ph+=2*Math.PI*(55+80*Math.exp(-t/.02))/RATE;
      body[i]+=src[i]*.7+Math.sin(ph)*Math.exp(-t/(bang?.06:.02))*(bang?.8:.25);max=Math.max(max,Math.abs(body[i]))}
    const pipe=Math.floor(RATE*(.0045+.001*R()));
    for(let i=pipe;i<len;i++)body[i]-=.35*body[i-pipe];
    for(let i=0;i<len&&start+i<mix.length;i++)mix[start+i]+=Math.tanh(body[i]/max*(bang?3.5:2.2))*amp*Math.min(1,(len-i)/(RATE*.01));
    end=Math.max(end,start+len);
    at+=bang?.1+.1*R():.025+.13*R()*R()+.02*R();
  }
  const out=Float64Array.from(mix);
  [[.011,.3],[.027,.18],[.053,.1]].forEach(([d,g])=>{const k=Math.floor(d*RATE);let low=0;for(let i=k;i<out.length;i++){low+=.25*(mix[i-k]-low);out[i]+=g*low}});
  const n=Math.min(out.length,end+(RATE>>3));let peak=.001;for(let i=0;i<n;i++)peak=Math.max(peak,Math.abs(out[i]));
  const level=[.7,.85,.97][style],pcm=new Float32Array(n);
  for(let i=0;i<n;i++)pcm[i]=out[i]/peak*level*Math.min(1,(n-i)/(RATE*.02));
  return pcm;
}
