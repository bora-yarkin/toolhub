import {QrCode} from '../vendor/qrcodegen.mjs';
import {exchange,lanTest,lanTestCodec,presentationCipher,token} from './presentation-remote-protocol.mjs';

function drawCode(canvas,link) {
  const code=QrCode.encodeText(link,QrCode.Ecc.MEDIUM);
  const scale=5;
  canvas.width=canvas.height=(code.size+8)*scale;
  const context=canvas.getContext('2d');
  context.fillStyle='white';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.fillStyle='black';
  for(let y=0;y<code.size;y++) {
    for(let x=0;x<code.size;x++) {
      if(code.getModule(x,y)) context.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
    }
  }
}

export function attachPresentationRemote(dialog,button,send,signal) {
  const panel=document.createElement('dialog');
  panel.className='presentation-pair';
  panel.setAttribute('aria-label','Presentation remote');
  panel.innerHTML='<h2>Presentation remote</h2>'+
    '<p role="status"></p><canvas hidden aria-label="Pairing QR code" role="img"></canvas>'+
    '<input type="text" readonly aria-label="Pairing link" hidden>'+
    '<div class="office-actions"><button type="button" data-copy disabled>Copy link</button>'+
    '<button type="button" data-start disabled>Start slideshow</button>'+
    '<button type="button" data-stop>Stop remote</button>'+
    '<button type="button" data-dismiss>Close</button></div>';
  dialog.append(panel);
  const status=panel.querySelector('[role="status"]');
  const announce=message=>{
    if(status.textContent!==message) status.textContent=message;
  };
  const canvas=panel.querySelector('canvas');
  const link=panel.querySelector('input');
  const copy=panel.querySelector('[data-copy]');
  const start=panel.querySelector('[data-start]');
  let session;

  function end(message='Presentation remote stopped.') {
    if(session) {
      const current=session;
      session=null;
      current.controller.abort();
      clearTimeout(current.timer);
      if(current.credentials) void exchange('close',current.credentials,undefined,true).catch(()=>{});
    }
    send('unsubscribe');
    announce(message);
    canvas.hidden=link.hidden=copy.disabled=start.disabled=true;
    canvas.width=canvas.height=0;
    link.value='';
  }

  async function poll(current) {
    const {credentials,cipher,controller}=current;
    try {
      const state=current.state;
      const frame=state&&current.sent!==state?await cipher.seal('state',state):null;
      const result=await exchange('present',{...credentials,ack:current.ack,frame},controller.signal);
      if(session!==current) return;
      if(frame) current.sent=state;
      if(!result.paired&&!result.pairable) {
        end('Pairing link expired. Close this window and pair again.');
        return;
      }
      if(result.paired) {
        canvas.hidden=link.hidden=copy.disabled=true;
        canvas.width=canvas.height=0;
        link.value='';
      }
      button.textContent=result.paired?'Remote connected':'Presentation remote';
      const message=result.paired?'Phone connected.':'Scan the QR code with your phone.';
      announce(lanTest?message+' LAN HTTP test · traffic is unencrypted.':message);
      for(const [sequence,payload] of result.commands) {
        current.ack=sequence;
        let command;
        try { command=await cipher.open('command',payload); }
        catch { continue; }
        if(session!==current) return;
        if(!Number.isSafeInteger(command?.sequence)||command.sequence<=current.commandSequence
          ||!['next','previous','jump'].includes(command.action)) continue;
        current.commandSequence=command.sequence;
        send(command.action,command.index);
      }
    } catch(error) {
      if(session!==current) return;
      if([401,403,404,410].includes(error.status)) {
        end(error.status===401?error.message:'Remote session ended. Close this window and pair again.');
        button.textContent='Presentation remote';
        return;
      }
      announce('Remote connection interrupted. Reconnecting…');
    }
    current.timer=setTimeout(()=>void poll(current),500);
  }

  async function open() {
    panel.showModal();
    if(session) return;
    announce('Creating a pairing link…');
    const current={controller:new AbortController(),ack:0,commandSequence:0};
    session=current;
    try {
      const {id,presenter,invitation}=await exchange('create',{},current.controller.signal);
      if(session!==current) {
        void exchange('close',{id,token:presenter},undefined,true).catch(()=>{});
        return;
      }
      current.credentials={id,token:presenter};
      const key=lanTest?'':token();
      current.cipher=lanTest?lanTestCodec():await presentationCipher(key,id);
      if(session!==current) return;
      const url=new URL('/presentation-remote.html',location.origin);
      url.hash=new URLSearchParams(lanTest?{id,invitation}:{id,invitation,key}).toString();
      drawCode(canvas,url.href);
      link.value=url.href;
      canvas.hidden=link.hidden=copy.disabled=start.disabled=false;
      send('subscribe');
      void poll(current);
    } catch(error) {
      if(session===current) end(lanTest&&error.status===403?'Start ToolHub with --lan-http-remote to test on a local IP.':
        error.status===401?error.message:'Could not start the presentation remote.');
    }
  }

  button.addEventListener('click',()=>void open());
  panel.querySelector('[data-dismiss]').onclick=()=>panel.close();
  panel.querySelector('[data-stop]').onclick=()=>{
    end();
    button.textContent='Presentation remote';
    panel.close();
  };
  copy.onclick=async()=>{
    try {
      await navigator.clipboard.writeText(link.value);
      announce('Pairing link copied.');
    } catch {
      link.select();
      announce('Select and copy the pairing link.');
    }
  };
  start.onclick=()=>{
    panel.close();
    send('start');
  };
  addEventListener('pagehide',()=>end(),{once:true,signal});
  signal.addEventListener('abort',()=>end(),{once:true});
  return state=>{
    if(session) session.state=state;
  };
}
