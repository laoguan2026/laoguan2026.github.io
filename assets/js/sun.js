(() => {
  const LIMIT = 18, COMMIT = 9, APPROACH = 2600, IDLE = 5000, HOLD = 6000, PEEK = 3000, RETREAT = 2400;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  document.querySelectorAll('[data-sun]').forEach(dial => {
    const root = dial.closest('.tree-root'), core = dial.querySelector('.sun-core');
    const cover = dial.querySelector('.sun-cover'), status = dial.querySelector('.sun-announcement');
    const rays = [...dial.querySelectorAll('[data-sun-ray]')];
    const labels = [...dial.querySelectorAll('[data-sun-detail]')];
    const keys = rays.map(ray => ray.dataset.sunRay);
    let clicks = 0, committed = false, approachFrame, approachTimer, approachDeadline;
    let progress = 0, current = '', source = '', hovered = '', eclipsed = false, retreating = false;
    let idleTimer, endTimer, peekTimer, leaveTimer, headingTimer, frame;
    let lastTrigger = core, returningFocus = false;


    const light = dial.querySelector('.sun-light');
    let occlusionCanvas, lightSignature = '', lightWorker, lightRevision=0;
    let lastPaint, latestLightFrame, pendingLightFrame, lightBusy=false, lightDeferred, lastLightAt=0;

    function scatter(frame){
      const {w,h,scale,sx,sy,radius,maskWidth,maskHeight,maskScale,rgb,strength,dark}=frame;
      const blockers=new Uint8ClampedArray(frame.mask), result=new Uint8ClampedArray(w*h*4), samples=[];
      let totalWeight=0;
      for(let i=0;i<96;i++){
        const z=300*(i+.5)/96, weight=Math.exp(-z/180);
        samples.push({projection:180/(180+z),weight});totalWeight+=weight;
      }
      for(let y=0;y<h;y++){
        const dy=(y+.5)/scale-sy;
        for(let x=0;x<w;x++){
          const dx=(x+.5)/scale-sx, distance=Math.hypot(dx,dy);
          if(distance<20||distance>=radius)continue;
          let transmitted=0;
          for(const sample of samples){
            const mx=Math.floor((sx+dx*sample.projection)*maskScale),my=Math.floor((sy+dy*sample.projection)*maskScale);
            const alpha=mx>=0&&my>=0&&mx<maskWidth&&my<maskHeight?blockers[(my*maskWidth+mx)*4+3]/255:0;
            transmitted+=(1-alpha)*sample.weight;
          }
          const visible=Math.pow(transmitted/totalWeight,6);
          const haze=(1-Math.exp(-(distance-20)/70))*Math.exp(-distance/300)*(1-Math.pow(distance/radius,4));
          const i=(y*w+x)*4;
          const scattering=dark?visible:1-visible;
          result[i]=rgb[0];result[i+1]=rgb[1];result[i+2]=rgb[2];result[i+3]=Math.round(255*strength*haze*scattering);
        }
      }
      return result;
    }


    function paintLight() {
      if(!light) return;
      const center=core.getBoundingClientRect(), sx=center.left+center.width/2, sy=center.top+center.height/2;
      if(lastPaint) light.style.transform='translate('+(sx-lastPaint.sx)+'px,'+(sy-lastPaint.sy)+'px)';
      if(!eclipsed||retreating) return;
      clearTimeout(lightDeferred);
      const now=performance.now();
      if(now-lastLightAt<100){lightDeferred=setTimeout(paintLight,100-(now-lastLightAt));return;}
      const anchor=dial.getBoundingClientRect(), width=document.documentElement.clientWidth, height=innerHeight;
      const radius=Math.hypot(width,height)+80;
      const left=0, top=0, fieldW=width, fieldH=height;
      if(fieldW<=0||fieldH<=0) return;
      const isDark=document.documentElement.dataset.theme==='dark', parts=[], visibility=new WeakMap();
      function visible(element){
        if(!element||element===document.body) return true;
        if(visibility.has(element)) return visibility.get(element);
        const style=getComputedStyle(element);
        const result=style.display!=='none'&&style.visibility==='visible'&&Number(style.opacity)>.02&&visible(element.parentElement);
        visibility.set(element,result);return result;
      }
      // Every visible page glyph is geometry in the occlusion plane.
      const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
      let node;
      while((node=walker.nextNode())){
        const parent=node.parentElement;
        if(!node.textContent.trim()||!parent||parent.closest('script,style,noscript,canvas,svg,[aria-hidden="true"],[hidden],.sr-only,.skip-link')||!visible(parent)) continue;
        const range=document.createRange();range.selectNodeContents(node);
        const bounds=range.getBoundingClientRect();
        if(bounds.right<left||bounds.left>left+fieldW||bounds.bottom<top||bounds.top>top+fieldH) continue;
        const style=getComputedStyle(parent), font=style.fontStyle+' '+style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
        let offset=0, run;
        for(const character of node.textContent){
          range.setStart(node,offset);offset+=character.length;range.setEnd(node,offset);
          const box=range.getBoundingClientRect();
          if(!run||Math.abs(run.y-box.top)>1){run={text:'',x:box.left,y:box.top,w:0,h:box.height,font,glyphs:[]};parts.push(run);}
          run.text+=character;run.w=Math.max(run.w,box.right-run.x);
          if(character.trim())run.glyphs.push({text:character,x:box.left,y:box.top});
        }
      }
      const signature=JSON.stringify([width,height,isDark,Math.round(sx),Math.round(sy),parts.map(part=>[part.text,Math.round(part.x-anchor.left),Math.round(part.y-anchor.top),Math.round(part.w),part.font])]);
      if(signature===lightSignature) return;
      lightSignature=signature;lastLightAt=now;
      const maskScale=Math.min(devicePixelRatio||1,1.5,1600/fieldW);
      occlusionCanvas ||= document.createElement('canvas');
      occlusionCanvas.width=Math.ceil(fieldW*maskScale);occlusionCanvas.height=Math.ceil(fieldH*maskScale);
      const mask=occlusionCanvas.getContext('2d',{willReadFrequently:true});
      if(!mask) return;
      mask.setTransform(maskScale,0,0,maskScale,0,0);mask.fillStyle='#fff';
      parts.forEach(part=>{
        mask.font=part.font;
        const metrics=mask.measureText(part.text);
        const ascent=metrics.fontBoundingBoxAscent||metrics.actualBoundingBoxAscent;
        const descent=metrics.fontBoundingBoxDescent||metrics.actualBoundingBoxDescent;
        part.glyphs.forEach(glyph=>mask.fillText(glyph.text,glyph.x-left,glyph.y-top+(part.h-ascent-descent)/2+ascent));
      });
      const blockers=mask.getImageData(0,0,occlusionCanvas.width,occlusionCanvas.height).data;
      let blockerPixels=0;
      for(let i=3;i<blockers.length;i+=4) if(blockers[i]>72) blockerPixels++;
      const renderScale=Math.min(1,640/fieldW,500/fieldH);
      const w=Math.ceil(fieldW*renderScale),h=Math.ceil(fieldH*renderScale),id=++lightRevision;
      const frame={id,w,h,scale:renderScale,sx,sy,radius,width:fieldW,height:fieldH,maskWidth:occlusionCanvas.width,maskHeight:occlusionCanvas.height,
        maskScale,dark:isDark,rgb:isDark?[237,238,233]:[25,28,33],strength:isDark ? .34 : .48,mask:blockers.buffer};
      latestLightFrame=frame;
      const present=message=>{
        if(message.id!==lightRevision||!eclipsed||retreating)return;
        const meta=latestLightFrame, current=core.getBoundingClientRect();
        light.width=message.w;light.height=message.h;
        light.style.left='0px';light.style.top='0px';
        light.style.width=meta.width+'px';light.style.height=meta.height+'px';
        lastPaint={sx:meta.sx,sy:meta.sy};
        light.style.transform='translate('+(current.left+current.width/2-meta.sx)+'px,'+(current.top+current.height/2-meta.sy)+'px)';
        light.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(message.pixels),message.w,message.h),0,0);
        light.dataset.sourceX=String(meta.sx);light.dataset.sourceY=String(meta.sy);
        light.dataset.ready='true';light.dataset.revision=String(message.id);
      };
      if(typeof Worker!=='undefined'){
        if(!lightWorker){
          const url=URL.createObjectURL(new Blob(['const scatter='+scatter.toString()+';onmessage=e=>{const f=e.data,p=scatter(f);postMessage({id:f.id,w:f.w,h:f.h,pixels:p.buffer},[p.buffer]);};'],{type:'text/javascript'}));
          lightWorker=new Worker(url);URL.revokeObjectURL(url);
          lightWorker.onmessage=event=>{
            lightBusy=false;present(event.data);
            if(pendingLightFrame&&lightWorker){
              const next=pendingLightFrame;pendingLightFrame=null;lightBusy=true;
              lightWorker.postMessage(next,[next.mask]);
            }
          };
        }
        if(lightBusy) pendingLightFrame=frame;
        else{lightBusy=true;lightWorker.postMessage(frame,[frame.mask]);}
      }else{
        setTimeout(()=>{const pixels=scatter(frame);present({id,w,h,pixels:pixels.buffer});},0);
      }
      light.dataset.blockers=String(blockerPixels);light.dataset.samples='96';
      light.dataset.occluderRuns=String(parts.length);light.dataset.shafts=String(labels.length);
    }


    function layout() {
      const box = dial.getBoundingClientRect(), scale = box.width / 96;
      const wide = box.left >= 232 && innerWidth >= 1200 && box.top >= 116;
      root.classList.toggle('sun-compact', !wide);
      const right = innerWidth - box.left - 16;
      const lift = wide ? 0 : Math.max(0, 74 - box.top);
      const positions = wide
        ? {qq:[-218,-61,210],github:[50,-103,210],games:[122,-58,Math.min(330,right-122)],bilibili:[-190,19,180]}
        : {qq:[45,-12+lift,Math.min(250,right-45)],github:[45,-62+lift,Math.min(240,right-45)],games:[68,52+lift,Math.min(330,right-68)],bilibili:[45,126+lift,Math.min(235,right-45)]};
      let bottom = 0;
      labels.forEach(label => {
        const key = label.dataset.sunDetail, [x,y,width] = positions[key];
        label.style.left = x + 'px'; label.style.top = y + 'px';
        label.style.maxWidth = Math.max(120,width) + 'px';
        const size = label.getBoundingClientRect();
        const lineY = y + size.height + 4, end = x + size.width + 4;
        let d;
        if (wide) {
          if (key==='qq') d='M15 27 L-12 0 V'+lineY/scale+' H'+x/scale;
          if (key==='github') d='M32 20 V'+lineY/scale+' H'+end/scale;
          if (key==='games') d='M49 27 L100 '+lineY/scale+' H'+end/scale;
          if (key==='bilibili') d='M8 44 L-12 '+lineY/scale+' H'+x/scale;
        } else {
          if (key==='qq') d='M15 27 L-3 9 V'+lineY/scale+' H'+end/scale;
          if (key==='github') d='M32 20 V'+lineY/scale+' H'+end/scale;
          if (key==='games') d='M49 27 L76 -2 V'+lineY/scale+' H'+end/scale;
          if (key==='bilibili') d='M8 44 H-12 V'+lineY/scale+' H'+end/scale;
        }
        dial.querySelector('[data-sun-trace="'+key+'"]').setAttribute('d',d);
        dial.querySelector('[data-sun-hit="'+key+'"]').setAttribute('d',d);
        bottom = Math.max(bottom,lineY+20);
      });
      root.style.setProperty('--sun-space',Math.max(185,bottom)+'px');
      paintLight();
    }

    function queueLayout() {cancelAnimationFrame(frame); frame=requestAnimationFrame(layout);}
    function expose(selected) {
      clearTimeout(headingTimer);
      keys.forEach(key => {
        const visible = selected.includes(key);
        const label = dial.querySelector('[data-sun-detail="'+key+'"]');
        label.classList.toggle('is-visible',visible);
        label.setAttribute('aria-hidden',String(!visible));
        if (label.matches('a')) label.tabIndex = visible ? 0 : -1;
        dial.querySelector('[data-sun-ray="'+key+'"]').setAttribute('aria-expanded',String(visible));
        dial.querySelector('[data-sun-trace="'+key+'"]').classList.toggle('is-visible',visible);
        dial.querySelector('[data-sun-hit="'+key+'"]').classList.toggle('is-visible',visible);
      });
      core.setAttribute('aria-expanded',String(selected.length>0));
      if (selected.length) root.classList.add('sun-has-whisper');
      else headingTimer=setTimeout(()=>root.classList.remove('sun-has-whisper'),reduced.matches?0:420);
      layout();
    }
    function hide(force=false) {
      clearTimeout(peekTimer); clearTimeout(leaveTimer);
      if (eclipsed && !force) return;
      const restore=labels.some(label=>label.contains(document.activeElement));
      current=''; source=''; expose([]);
      if(restore){returningFocus=true;core.focus({preventScroll:true});returningFocus=false;}
    }
    function show(key,mode,trigger) {
      clearTimeout(peekTimer); clearTimeout(leaveTimer);
      if (eclipsed) return;
      current=key; source=mode; lastTrigger=trigger||core; expose([key]);
      if (mode!=='hover') status.textContent=dial.querySelector('[data-sun-detail="'+key+'"]').textContent.trim();
      if (mode==='random') peekTimer=setTimeout(()=>{
        if (hovered===current) source='hover'; else hide();
      },PEEK);
    }
    function setProgress(value,duration=320) {
      progress=Math.max(0,Math.min(1,value));
      dial.style.setProperty('--sun-progress',String(progress));
      cover.style.transitionDuration=(reduced.matches?0:duration)+'ms';
      const remaining=Math.pow(1-progress,1.5);
      cover.style.transform='translate('+(-30*remaining)+'px,'+(3*remaining)+'px)';
      root.classList.toggle('is-obscuring',progress>0||committed||eclipsed);
      dial.dataset.clicks=String(clicks);
      core.setAttribute('aria-label',eclipsed?'日食，六秒后缓缓退去':committed?'日食已锁定，正在自动合拢':'随机展开一束光线，已点击 '+clicks+' 次');
    }
    function finish() {
      eclipsed=false; retreating=false; committed=false; clicks=0;
      dial.dataset.committed='false';
      root.classList.remove('is-eclipsed','is-retreating','is-obscuring');
      dial.dataset.eclipse='false'; dial.dataset.phase='idle';
      lightSignature='';lightRevision++;lastPaint=null;latestLightFrame=null;pendingLightFrame=null;lightBusy=false;clearTimeout(lightDeferred);if(lightWorker){lightWorker.terminate();lightWorker=null;}if(light)light.dataset.ready='false';
      [light,occlusionCanvas].filter(Boolean).forEach(canvas=>{canvas.width=1;canvas.height=1;});
      if(light){light.style.width='0px';light.style.height='0px';light.style.transform='none';}
      setProgress(0,0);
      if (hovered) show(hovered,'hover',dial.querySelector('[data-sun-ray="'+hovered+'"]'));
      status.textContent='日食退去，太阳重新亮起。';
    }
    function retreat() {
      clearTimeout(idleTimer); clearTimeout(endTimer);
      retreating=true; dial.dataset.phase='retreat';
      root.classList.add('is-retreating');
      if (eclipsed) hide(true);
      setProgress(0,RETREAT);
      endTimer=setTimeout(finish,reduced.matches?0:RETREAT);
    }
    function enterEclipse() {
      cancelAnimationFrame(approachFrame); clearTimeout(approachTimer);
      clearTimeout(idleTimer); clearTimeout(peekTimer); clearTimeout(leaveTimer);
      committed=true; eclipsed=true; retreating=false;
      setProgress(1,0);
      dial.dataset.phase='eclipse'; dial.dataset.eclipse='true';
      dial.dataset.committed='true';
      lightSignature=''; root.classList.add('is-eclipsed'); expose(keys);
      setTimeout(queueLayout,550);
      status.textContent='日食。四束光线全部展开，六秒后缓缓退去。';
      idleTimer=setTimeout(retreat,HOLD);
    }
    function approach(duration) {
      cancelAnimationFrame(approachFrame); clearTimeout(approachTimer);
      const from=progress, started=performance.now();
      approachDeadline=started+duration;
      const tick=now=>{
        const t=Math.min(1,(now-started)/duration);
        setProgress(from+(1-from)*(.5-.5*Math.cos(Math.PI*t)),0);
        if(t>=1) enterEclipse(); else approachFrame=requestAnimationFrame(tick);
      };
      approachTimer=setTimeout(enterEclipse,duration);
      approachFrame=requestAnimationFrame(tick);
    }
    function clickCore() {
      if ((eclipsed&&!retreating)||(retreating&&committed)) return;
      clearTimeout(idleTimer); clearTimeout(endTimer);
      clearTimeout(peekTimer); clearTimeout(leaveTimer);
      if (retreating) {
        const offset=-new DOMMatrixReadOnly(getComputedStyle(cover).transform).m41/30;
        progress=Math.max(0,Math.min(1,1-Math.pow(Math.max(0,offset),2/3)));
        clicks=Math.min(COMMIT-1,Math.floor(progress*LIMIT));
        retreating=false; eclipsed=false;dial.dataset.eclipse='false';
        root.classList.remove('is-eclipsed','is-retreating');
      }
      clicks++;
      const choices=keys.filter(key=>key!==current);
      show(choices[Math.floor(Math.random()*choices.length)],'random',core);
      if (committed) {
        dial.dataset.clicks=String(clicks);
        if(clicks>=LIMIT) enterEclipse();
        else approach(Math.max(100,Math.min(approachDeadline-performance.now(),APPROACH*(LIMIT-clicks)/(LIMIT-COMMIT))));
      } else {
        setProgress(clicks/LIMIT);
        if(clicks>=COMMIT) {
          committed=true; dial.dataset.committed='true';dial.dataset.phase='approaching';
          status.textContent='日食已锁定，即使停止点击也会继续合拢。';
          if(reduced.matches) enterEclipse(); else approach(APPROACH);
        } else {
          dial.dataset.phase='partial';
          idleTimer=setTimeout(retreat,IDLE);
        }
      }
      dial.dispatchEvent(new CustomEvent('sun:click',{bubbles:true,detail:{steps:clicks,progress,eclipsed,committed}}));
    }
    function enter(key,event) {
      if (event.pointerType==='touch') return;
      hovered=key; clearTimeout(leaveTimer);
      if (!eclipsed) show(key,'hover',dial.querySelector('[data-sun-ray="'+key+'"]'));
    }
    function leave(key) {
      if (hovered===key) hovered='';
      if (source==='hover'&&!eclipsed) leaveTimer=setTimeout(()=>{if(!hovered) hide();},160);
    }
    keys.forEach(key=>{
      const ray=dial.querySelector('[data-sun-ray="'+key+'"]');
      const hit=dial.querySelector('[data-sun-hit="'+key+'"]');
      const label=dial.querySelector('[data-sun-detail="'+key+'"]');
      [ray,hit,label].forEach(el=>{
        el.addEventListener('pointerenter',event=>enter(key,event));
        el.addEventListener('pointerleave',()=>leave(key));
      });
      ray.addEventListener('focus',()=>{if(!returningFocus) show(key,'focus',ray);});
      const activate=()=>show(key,'tap',ray);
      ray.addEventListener('click',activate);
      ray.addEventListener('keydown',event=>{
        if((event.key==='Enter'||event.key===' ')&&!event.repeat){event.preventDefault();activate();}
      });
    });
    core.addEventListener('click',clickCore);
    document.addEventListener('click',event=>{if(!root.contains(event.target)) hide();});
    document.addEventListener('focusin',event=>{if(!root.contains(event.target)) hide();});
    document.addEventListener('keydown',event=>{
      if(event.key!=='Escape') return;
      if(committed){return;}
      const restore=labels.some(label=>label.contains(document.activeElement));
      hide();
      if(restore){returningFocus=true;lastTrigger.focus({preventScroll:true});returningFocus=false;}
    });
    new MutationObserver(queueLayout).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    addEventListener('resize',queueLayout);
    addEventListener('scroll',queueLayout,{passive:true});
    dial.dataset.phase='idle';setProgress(0,0);layout();
    cover.getBoundingClientRect();cover.style.transitionDuration=reduced.matches?'0ms':'320ms';
  });
})();
