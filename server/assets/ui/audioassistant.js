// The remote reports relative levels at one position. Neither the room nor
// the receiver can be isolated from its microphone processing.
const loadAudioAssistant = (() => {
  let timer, state, view = 'report', version = 0;
  const labels = () => ({
    sweep: t('aa.sweep', 'Frequency sweep'),
    warm: t('aa.level', 'Level response'),
    sides: t('aa.sides', 'Speaker check'),
    decay: t('aa.decay', 'Sound decay'),
    timing: t('aa.timing', 'Audio timing')
  });
  const units = {sweep:'dB',warm:'dB',sides:'RMS',decay:'dB',timing:'ms'};
  const axis = {
    sweep:[80,125,200,315,500,800,1000,1600,2000,3000,4000,5000,6000,7000,7500],
    warm:['1×','2×','4×','8×','1×','4×'],
    decay:[0,25,50,75,100,150,200,300,400,600,800],
    sides:[800,1600,3000].flatMap(f => ['L','R','R','L'].map(c => c + f))
  };
  function phase(s) {
    const text = {
      ready: t('aa.ready', 'Ready for a check'),
      confirm: t('aa.confirm', 'Choose Start checks on the TV with the Magic Remote.'),
      preparing: t('aa.prep', 'Keep the remote still. Preparing the next check.'),
      listening: t('aa.listening', 'Remote microphone active'),
      analysing: t('aa.analysis', 'Microphone released. Analysing the sound.'),
      stopped: t('aa.stopped', 'Checks stopped'),
      cancelled: t('aa.cancelled', 'No approval received. No tests started.'),
      wake: t('aa.wake', 'Move the Magic Remote to wake it, then retry.'),
      occupied: t('aa.occupied', 'Pause playback and finish any voice commands, then retry.'),
      disabled: t('aa.disabled', 'Voice input is off. No microphone test started.'),
      interrupted: t('aa.interrupted', 'Capture ended early. Wake the remote and retry.'),
      quiet: t('aa.quiet', 'Signal too weak. Check the receiver is on and uncover the microphone.'),
      mixed: t('aa.mixed', 'The two output channels could not be verified.'),
      done: t('aa.done', 'Checks complete')
    };
    return s.stopping ? t('aa.stopping', 'Stopping after this check') :
      text[s.phase] || t('aa.failed', 'Check failed. Wake the remote and try again.');
  }
  function value(id,r) {
    if (!r) return '—';
    if (id === 'sides') return 'L '+r.value[0]+'/6 · R '+r.value[1]+'/6';
    return r.value + (id === 'sweep' ? ' / 15' : ' '+units[id]);
  }
  function button(action,label,selected=false) {
    return '<button type="button" class="pill idle" data-aa="'+action+'"'+
      (selected?' aria-pressed="true"':'')+'>'+esc(label)+'</button>';
  }
  function gap(r) {
    return [0,4,8].map(i => {
      const a=r.values;
      return 20*Math.log10((a[i+1]+a[i+2])/(a[i]+a[i+3]));
    });
  }
  function advice(id,r) {
    if (id==='sides') {
      if (r.value.some(n=>n<6)) return t('aa.missed', 'Some tones were missed. Check the receiver and repeat in a quiet room before inspecting the speakers.');
      const gaps=gap(r);
      const peak=gaps.reduce((a,b)=>Math.abs(a)>Math.abs(b)?a:b);
      const side=peak>0?t('aa.right','right'):t('aa.left','left');
      return t('aa.balance', 'Both channels came through. The largest gap was {db} dB at {hz} Hz ({side} louder). If voices sound off-centre, repeat from the centre at ear height before adjusting balance.',
        {db:Math.abs(peak).toFixed(1),hz:[800,1600,3000][gaps.indexOf(peak)],side});
    }
    if (id==='sweep') return r.value===15 ?
      t('aa.full', 'All tones reached the remote. Leave the equaliser alone. Room reflections and mic position affect the levels.') :
      t('aa.retry', 'Repeat the sweep from a second seat. A missed tone alone cannot identify a faulty speaker.');
    if (id==='timing') return t('aa.delay', 'Keep your lip-sync setting. This includes buffering and does not measure the picture. Check a visible clap if speech looks out of sync.');
    if (id==='warm') return t('aa.gain', 'The signal rose by 18.06 dB. Keep the volume and remote position fixed when comparing modes.');
    return t('aa.echo', 'Change 75–100 ms after the sound stopped. If you hear an echo, try closing the curtains and repeat from the same seat.');
  }
  function chart(id,r) {
    const min=Math.min(...r.values,0), max=Math.max(...r.values,0);
    const bars=r.values.map((v,i)=>{
      const height=Math.max(2,100*(v-min)/(max-min||1));
      return '<div><span>'+v.toFixed(1)+'</span><i style="height:'+height+'%"></i><span>'+
        esc(axis[id]?axis[id][i]:i+1)+'</span></div>';
    }).join('');
    const unit=id==='sweep'?'Hz · dB':id==='decay'?'ms · dB':units[id];
    return '<details><summary>'+esc(t('aa.graph','Measurements'))+' · '+unit+'</summary><div class="aa-plot">'+bars+'</div></details>';
  }
  function rows(s) {
    const names=labels();
    const keys=view==='report'?['sides','sweep','timing','warm','decay']:Object.keys(names);
    return keys.map(id=>{
      const r=s.results[id], before=s.previous[id];
      const title='<div class="prot-title">'+esc(names[id])+'</div>';
      let body='';
      if (view==='compare') {
        body=esc(value(id,before))+' → '+esc(value(id,r));
        if (before && r && id==='sides' && before.value.concat(r.value).every(n=>n===6)) {
          body+='<div class="prot-desc">'+esc(t('aa.diff','Right minus left'))+' · '+
            gap(r).map((v,i)=>[800,1600,3000][i]+' Hz '+gap(before)[i].toFixed(1)+' → '+v.toFixed(1)+' dB').join(' · ')+'</div>';
        }
      } else if (r) {
        body='<b>'+esc(value(id,r))+'</b><div class="prot-desc">'+esc(advice(id,r))+'</div>';
        if (view==='checks') body+=chart(id,r);
      } else if (view==='report') return '';
      if (r) body+='<div class="prot-desc">'+esc(r.output)+' · '+esc(new Date(r.time).toLocaleString())+'</div>';
      const action=!s.busy && s.writable ? button(id,r?t('aa.repeat','Repeat'):t('aa.run','Run')):'';
      return '<div class="prot-row"><div class="prot-main">'+title+body+'</div>'+action+'</div>';
    }).join('');
  }
  function render(s) {
    const box=q('audio-assistant');
    box.hidden=!s.supported;
    if (!s.supported) return;
    const count=Object.keys(s.results).length;
    const tabs=button('report',t('aa.report','Your report'),view==='report')+
      button('compare',t('aa.compare','Compare results'),view==='compare')+
      button('checks',t('aa.checks','Diagnostics'),view==='checks');
    const intro=t('aa.guide','Turn on the receiver, pause playback and wake the Magic Remote. Approve on the TV, then set it down at your seat. Tones play at the current volume. Audio stays on the TV.');
    let controls='';
    if (s.writable && !s.stopping) {
      if (s.busy) controls=button('stop',s.phase==='confirm'?t('aa.cancel','Cancel'):t('aa.stop','Stop after this check'));
      else {
        if (count && count<5) controls=button('resume',t('aa.resume','Resume remaining'));
        controls+=button('all',t('aa.all','Run all five'));
      }
    }
    const message=(s.active?labels()[s.active]+' · ':'')+phase(s);
    const note=view==='compare'?t('aa.previous','Previous → latest for each check. Repeat at the same volume and position. Results clear when Glasshouse restarts.'):intro;
    const open=box.querySelector('details')?.open;
    const content='<div class="pv-sec">'+esc(t('aa.title','Audio assistant'))+'</div>'+
      '<div class="aa-tools">'+tabs+'</div><div class="pv-sub">'+esc(note)+'</div>'+
      '<div class="aa-tools"><span role="status">'+esc(message)+'</span>'+controls+'</div>'+
      '<div class="prot-table">'+rows(s)+'</div>';
    audioSetHtml(box,content,false);
    if (open && box.querySelector('details')) box.querySelector('details').open=true;
  }
  async function load(action) {
    const box=q('audio-assistant');
    if (!box) return;
    const current=++version;
    clearTimeout(timer);
    try {
      const res=await fetch(api('/api/audio/assistant'), action ?
        {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})}:{cache:'no-store'});
      if (!res.ok) throw new Error();
      if (action) return load();
      const s=await res.json();
      if (current!==version) return;
      state=s;
      box.onclick=e=>{
        const key=e.target.dataset.aa;
        if (!key) return;
        if (['report','compare','checks'].includes(key)) {view=key;render(state);}
        else load(key);
      };
      render(s);
      if (s.busy && activeTab==='audio') timer=setTimeout(()=>load(),900);
    } catch (e) {
      if (current!==version) return;
      box.hidden=false;
      audioSetHtml(box,'<div class="pv-sub">'+esc(t('aa.error','Audio assistant is busy or unavailable. Try again shortly.'))+'</div>',true);
      if (activeTab==='audio') timer=setTimeout(()=>load(),5000);
    }
  }
  return load;
})();
