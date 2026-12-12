(() => {
  const LIMIT = 18, IDLE = 5000, HOLD = 6000, PEEK = 3000, RETREAT = 2400;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  document.querySelectorAll('[data-sun]').forEach(dial => {
    const root = dial.closest('.tree-root'), core = dial.querySelector('.sun-core');
    const cover = dial.querySelector('.sun-cover'), status = dial.querySelector('.sun-announcement');
    const rays = [...dial.querySelectorAll('[data-sun-ray]')];
    const labels = [...dial.querySelectorAll('[data-sun-detail]')];
    const keys = rays.map(ray => ray.dataset.sunRay);
    let progress = 0, current = '', source = '', hovered = '', eclipsed = false, retreating = false;
    let idleTimer, endTimer, peekTimer, leaveTimer, headingTimer, frame;
    let lastTrigger = core, returningFocus = false;


    const light = dial.querySelector('.sun-light');
    let fogCanvas, shadeCanvas, glyphCanvas, lightSignature = '';

    function paintLight() {
      if (!eclipsed || retreating || !light) return;
      const anchor = dial.getBoundingClientRect();
      const width = document.documentElement.clientWidth, height = innerHeight;
      const isDark = document.documentElement.dataset.theme === 'dark';
      const parts = [], areas = [];
      labels.filter(label => label.getAttribute('aria-hidden') === 'false').forEach(label => {
        const translate = new DOMMatrixReadOnly(getComputedStyle(label).transform).m42;
        const area = label.getBoundingClientRect();
        areas.push({x:area.left,y:area.top-translate,w:area.width,h:area.height});
        label.querySelectorAll('.sun-value').forEach(span => {
          const node = span.firstChild;
          if (!node || node.nodeType !== Node.TEXT_NODE) return;
          const style = getComputedStyle(span);
          const font = style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
          const range = document.createRange();
          let offset = 0, run;
          for (const character of node.textContent) {
            range.setStart(node,offset); offset += character.length; range.setEnd(node,offset);
            const box = range.getBoundingClientRect(), top = box.top-translate;
            if (!run || Math.abs(run.y-top)>1) {
              run={text:'',x:box.left,y:top,w:0,h:box.height,font};
              parts.push(run);
            }
            run.text += character;
            run.w = Math.max(run.w,box.right-run.x);
          }
        });
      });
      const signature = JSON.stringify([width,height,isDark,parts.map(part=>[part.text,Math.round(part.x-anchor.left),Math.round(part.y-anchor.top),Math.round(part.w)])]);
      if (signature === lightSignature) return;
      lightSignature = signature;
      const ratio = Math.min(devicePixelRatio||1,1.25,2048/width);
      fogCanvas ||= document.createElement('canvas');
      shadeCanvas ||= document.createElement('canvas');
      glyphCanvas ||= document.createElement('canvas');
      [light,fogCanvas,shadeCanvas].forEach(canvas=>{
        canvas.width=Math.ceil(width*ratio); canvas.height=Math.ceil(height*ratio);
      });
      light.style.left=-anchor.left+'px'; light.style.top=-anchor.top+'px';
      light.style.width=width+'px'; light.style.height=height+'px';
      const output=light.getContext('2d'), fog=fogCanvas.getContext('2d'), shade=shadeCanvas.getContext('2d');
      if(!output||!fog||!shade) return;
      [output,fog,shade].forEach(context=>context.setTransform(ratio,0,0,ratio,0,0));
      const center=core.getBoundingClientRect();
      const sx=center.left+center.width/2, sy=center.top+center.height/2;
      const length=Math.max(110,Math.min(190,width*.13));
      const color=isDark?'237,238,233':'25,28,33';
      // A thin haze passes through the text plane; the glyphs cut away its rays.
      areas.forEach(area=>{
        const cx=area.x+area.w/2, cy=area.y+area.h/2;
        const distance=Math.max(70,Math.hypot(cx-sx,cy-sy));
        const dx=(cx-sx)/distance, dy=(cy-sy)/distance, px=-dy, py=dx;
        const half=Math.max(13,(Math.abs(px)*area.w+Math.abs(py)*area.h)/2+9);
        const front={x:cx-dx*18,y:cy-dy*18}, end={x:cx+dx*length,y:cy+dy*length};
        const farHalf=half*(1+length/distance);
        const gradient=fog.createLinearGradient(front.x,front.y,end.x,end.y);
        const strength=isDark ? .145 : .075;
        gradient.addColorStop(0,'rgba('+color+',0)');
        gradient.addColorStop(.16,'rgba('+color+','+strength+')');
        gradient.addColorStop(.58,'rgba('+color+','+(strength*.48)+')');
        gradient.addColorStop(1,'rgba('+color+',0)');
        fog.filter='blur(5px)'; fog.fillStyle=gradient; fog.beginPath();
        fog.moveTo(front.x+px*half,front.y+py*half);
        fog.lineTo(end.x+px*farHalf,end.y+py*farHalf);
        fog.lineTo(end.x-px*farHalf,end.y-py*farHalf);
        fog.lineTo(front.x-px*half,front.y-py*half);
        fog.closePath(); fog.fill();
      });
      parts.forEach(part=>{
        if(!part.w||!part.h) return;
        const pad=4, w=part.w+pad*2, h=part.h+pad*2;
        glyphCanvas.width=Math.ceil(w*ratio); glyphCanvas.height=Math.ceil(h*ratio);
        const glyph=glyphCanvas.getContext('2d');
        glyph.setTransform(ratio,0,0,ratio,0,0); glyph.font=part.font; glyph.fillStyle='#fff';
        const metrics=glyph.measureText(part.text);
        const ascent=metrics.fontBoundingBoxAscent||metrics.actualBoundingBoxAscent;
        const descent=metrics.fontBoundingBoxDescent||metrics.actualBoundingBoxDescent;
        glyph.fillText(part.text,pad,pad+(part.h-ascent-descent)/2+ascent);
        const distance=Math.max(70,Math.hypot(part.x+part.w/2-sx,part.y+part.h/2-sy));
        for(let step=80;step>=1;step--){
          const t=step/80, scale=1+length*t/distance;
          shade.globalAlpha=.10*Math.pow(1-t,1.2);
          shade.drawImage(glyphCanvas,sx+(part.x-pad-sx)*scale,sy+(part.y-pad-sy)*scale,w*scale,h*scale);
        }
      });
      fog.filter='blur(1.35px)'; fog.globalCompositeOperation='destination-out';
      fog.drawImage(shadeCanvas,0,0,width,height);
      output.filter='blur(.6px)'; output.drawImage(fogCanvas,0,0,width,height);
      light.dataset.shafts=String(areas.length);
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
      cover.style.transform='translate('+(-30*(1-progress))+'px,'+(3*(1-progress))+'px)';
      dial.dataset.clicks=String(Math.round(progress*LIMIT));
      core.setAttribute('aria-label',eclipsed?'日食，六秒后缓缓退去':'随机展开一束光线，日食进度 '+Math.round(progress*LIMIT)+' / '+LIMIT);
    }
    function finish() {
      eclipsed=false; retreating=false;
      root.classList.remove('is-eclipsed','is-retreating');
      dial.dataset.eclipse='false'; dial.dataset.phase='idle';
      lightSignature='';
      [light,fogCanvas,shadeCanvas,glyphCanvas].filter(Boolean).forEach(canvas=>{canvas.width=1;canvas.height=1;});
      if(light){light.style.width='0px';light.style.height='0px';}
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
    function clickCore() {
      if (eclipsed&&!retreating) return;
      clearTimeout(idleTimer); clearTimeout(endTimer);
      clearTimeout(peekTimer); clearTimeout(leaveTimer);
      if (retreating) {
        progress=Math.max(0,Math.min(1,1+new DOMMatrixReadOnly(getComputedStyle(cover).transform).m41/30));
        retreating=false; eclipsed=false;dial.dataset.eclipse='false';
        root.classList.remove('is-eclipsed','is-retreating');
      }
      setProgress(progress+1/LIMIT);
      dial.dataset.phase='partial';
      if (progress>=1-1e-8) {
        setProgress(1); eclipsed=true;
        dial.dataset.phase='eclipse'; dial.dataset.eclipse='true';
        lightSignature=''; root.classList.add('is-eclipsed'); expose(keys);
        core.setAttribute('aria-label','日食，六秒后缓缓退去');
        status.textContent='日食。四束光线全部展开，六秒后缓缓退去。';
        idleTimer=setTimeout(retreat,HOLD);
      } else {
        const choices=keys.filter(key=>key!==current);
        show(choices[Math.floor(Math.random()*choices.length)],'random',core);
        idleTimer=setTimeout(retreat,IDLE);
      }
      dial.dispatchEvent(new CustomEvent('sun:click',{bubbles:true,detail:{steps:Math.round(progress*LIMIT),progress,eclipsed}}));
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
      if(eclipsed){retreat();return;}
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
