import {exchange,lanTest,lanTestCodec,presentationCipher,token,tokenPattern} from './presentation-remote-protocol.mjs';

const $=selector=>document.querySelector(selector);
const status=$('#status');
const announce=message=>{
  if(status.textContent!==message) status.textContent=message;
};
const advance=$('#advance');
const commands=[advance,...document.querySelectorAll('[data-command],[data-jump],#jump button')];
const fullscreen=$('#fullscreen');
const timerButton=$('#timer-toggle');
let state;
let connected=false;
let sending=false;
let timer;
let lastTick=performance.now();
let elapsed=0;
let slideTime=0;
let timerPaused=false;
let stateIndex;

function setImage(image,data) {
  if(typeof data==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data)) image.src=data;
  else image.removeAttribute('src');
}

function updateControls() {
  for(const button of commands) button.disabled=!connected||sending||!state?.active||state?.ended;
  const previous=$('[data-command="previous"]');
  if(connected&&!sending&&state?.ended) previous.disabled=false;
}

function showState(next) {
  if(next?.error) {
    announce('ONLYOFFICE could not read the slideshow.');
    state=null;
    updateControls();
    return;
  }
  if(!next||!Number.isInteger(next.total)||!Number.isInteger(next.index)||next.index<0||next.index>=next.total) return;
  if(next.active&&!state?.active) elapsed=slideTime=0;
  if(next.index!==stateIndex) {
    stateIndex=next.index;
    slideTime=0;
  }
  state=next;
  $('main').hidden=$('footer').hidden=false;
  $('#position').textContent='Slide '+(state.index+1)+' of '+state.total;
  $('#notes').textContent=state.notes||'No presenter notes.';
  $('#number').max=state.total;
  setImage($('#slide'),state.image);
  setImage($('#next-preview img'),state.nextImage);
  $('#next-preview').hidden=!$('#next-preview img').hasAttribute('src');
  updateControls();
}

function tick() {
  const now=performance.now();
  if(state?.active&&!state.ended&&!timerPaused) {
    elapsed+=now-lastTick;
    slideTime+=now-lastTick;
  }
  lastTick=now;
  const format=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0');
  $('#elapsed').value=format(elapsed);
  $('#slide-time').value=format(slideTime);
}

function setFullscreen(active) {
  document.body.classList.toggle('immersive',active);
  fullscreen.setAttribute('aria-pressed',String(active));
  fullscreen.textContent=active?'Exit full screen':'Full screen';
}
fullscreen.onclick=async()=>{
  if(document.body.classList.contains('immersive')) {
    if(document.fullscreenElement) await document.exitFullscreen();
    setFullscreen(false);
    return;
  }
  if(document.documentElement.requestFullscreen) {
    try { await document.documentElement.requestFullscreen(); }
    catch { /* The expanded layout also works on phones without fullscreen. */ }
  }
  setFullscreen(true);
};
document.addEventListener('fullscreenchange',()=>setFullscreen(Boolean(document.fullscreenElement)));
timerButton.onclick=()=>{
  tick();
  timerPaused=!timerPaused;
  timerButton.textContent=timerPaused?'Resume timers':'Pause timers';
};

async function connect() {
  const fragment=new URLSearchParams(location.hash.slice(1));
  const id=fragment.get('id')||'';
  const invitation=fragment.get('invitation')||'';
  const key=fragment.get('key')||'';
  if(![id,invitation].every(value=>tokenPattern.test(value))||(lanTest?Boolean(key):!tokenPattern.test(key))) {
    announce('Sign in if prompted, then scan the pairing QR code from ToolHub.');
    return;
  }

  const controller=new AbortController();
  const {signal}=controller;
  const phone=token();
  const credentials={id,token:phone};
  const cipher=lanTest?lanTestCodec():await presentationCipher(key,id);
  let paired=false;
  let commandSequence=0;
  let seen=0;
  let pollTimer;

  function stop() {
    controller.abort();
    clearTimeout(pollTimer);
    clearInterval(timer);
    connected=false;
    state=null;
    $('main').hidden=$('footer').hidden=true;
    $('#notes').textContent='';
    $('#position').textContent='';
    setImage($('#slide'),null);
    setImage($('#next-preview img'),null);
    if(document.fullscreenElement) void document.exitFullscreen().catch(()=>{});
    setFullscreen(false);
    updateControls();
  }

  async function poll() {
    try {
      const {frame,version}=paired?await exchange('view',{...credentials,seen},signal):
        await exchange('pair',{id,token:invitation,phone},signal);
      signal.throwIfAborted();
      if(!paired) {
        paired=true;
        history.replaceState(null,'',location.pathname);
        timer=setInterval(tick,250);
      }
      connected=true;
      if(frame) {
        const next=await cipher.open('state',frame);
        signal.throwIfAborted();
        tick();
        showState(next);
        seen=version;
      }
      if(state) announce(state.ended?'End of presentation.':state.active?'Connected.':'Waiting for the slideshow to start.');
      else if(!seen) announce('Waiting for the presenter.');
      updateControls();
    } catch(error) {
      if(signal.aborted) return;
      connected=false;
      updateControls();
      if([400,401,403,404,409,410].includes(error.status)||error.name==='OperationError') {
        stop();
        announce(error.status===401?error.message:'Scan a new pairing QR code from ToolHub.');
        return;
      }
      announce('Connection interrupted. Reconnecting…');
    }
    if(!signal.aborted) pollTimer=setTimeout(()=>void poll(),500);
  }

  async function send(action,index) {
    if(!connected||sending) return;
    sending=true;
    updateControls();
    try {
      const frame=await cipher.seal('command',{action,index,sequence:++commandSequence});
      await exchange('command',{...credentials,frame},signal);
    } catch {
      if(!signal.aborted) announce('Could not confirm the command. Check the slide before trying again.');
    } finally {
      sending=false;
      updateControls();
    }
  }

  for(const button of document.querySelectorAll('[data-command]')) button.onclick=()=>void send(button.dataset.command);
  for(const button of document.querySelectorAll('[data-jump]'))
    button.onclick=()=>void send('jump',button.dataset.jump==='first'?0:state.total-1);
  advance.onclick=()=>void send('next');
  $('#jump').onsubmit=event=>{
    event.preventDefault();
    void send('jump',$('#number').valueAsNumber-1);
  };
  addEventListener('pagehide',stop,{once:true});
  await poll();
}

void connect().catch(()=>{
  announce('Could not open the remote. Open ToolHub over HTTPS and scan a new pairing link.');
});
