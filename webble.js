// Böngészős Bluetooth LE (pl. Bluefy iPhone-on), ugyanazt a felületet adja, mint a natív app.
(function(){
  if((window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.obd)||!navigator.bluetooth)return;
  const SERVICES=[0xfff0,0xffe0,0x18f0,0xbeef,'e7810a71-73ae-499d-8c15-faa9aef0c3f2','49535343-fe7d-4ae5-8fa9-9fafd205e455'];
  let device=null,writer=null,session=0,queue=Promise.resolve();
  const closed=r=>window.native.closed(r);
  const onDrop=()=>{if(writer){writer=null;closed('Megszakadt a Bluetooth kapcsolat.')}};
  const onData=e=>{const v=e.target.value;window.native.data(String.fromCharCode(...new Uint8Array(v.buffer,v.byteOffset,v.byteLength)))};
  async function connect(){
    const mine=++session;
    try{
      const server=await device.gatt.connect();
      for(const s of await server.getPrimaryServices()){
        const all=await s.getCharacteristics();
        const n=all.find(c=>c.properties.notify||c.properties.indicate),w=all.find(c=>c.properties.write||c.properties.writeWithoutResponse);
        if(!n||!w)continue;
        n.addEventListener('characteristicvaluechanged',onData);await n.startNotifications();
        if(mine!==session)return;
        writer=w;try{await navigator.wakeLock.request('screen')}catch(e){}
        return window.native.connected();
      }
      throw new Error('nem található adatcsatorna');
    }catch(e){if(mine===session)closed('Nem sikerült kapcsolódni: '+e.message)}
  }
  window.webBle={postMessage(m){
    if(m.type==='scan'){
      navigator.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:SERVICES}).then(d=>{
        device=d;d.addEventListener('gattserverdisconnected',onDrop);lastDevice={type:'select'};
        document.getElementById('status').textContent='Kapcsolódás: '+(d.name||'adapter');connect()},()=>{});
    }else if(m.type==='select'){if(device)connect()}
    else if(m.type==='disconnect'){session++;writer=null;if(device&&device.gatt.connected)device.gatt.disconnect()}
    else if(m.type==='send'){
      const w=writer;if(!w)return closed('Nincs kapcsolat az adapterrel.');
      const b=new TextEncoder().encode(m.text);
      queue=queue.then(async()=>{for(let i=0;i<b.length;i+=20){const part=b.slice(i,i+20);
        await(w.properties.write?w.writeValue(part):w.writeValueWithoutResponse(part))}}).catch(e=>closed('Írási hiba: '+e.message));
    }else if(m.type==='share'){
      const file=new File([m.text],m.name,{type:'text/plain'});
      if(navigator.canShare&&navigator.canShare({files:[file]}))navigator.share({files:[file]}).catch(()=>{});
      else{const d=document.getElementById('dlg');d.innerHTML='';const t=document.createElement('textarea');t.value=m.text;t.rows=14;t.style.width='100%';
        const c=document.createElement('button');c.textContent='Másolás';c.onclick=()=>{navigator.clipboard.writeText(m.text);d.close()};
        const x=document.createElement('button');x.textContent='Bezár';x.onclick=()=>d.close();d.append(t,c,x);d.showModal()}
    }
  }};
})();
