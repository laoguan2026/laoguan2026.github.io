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
        root.classList.add('is-eclipsed'); expose(keys);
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
    addEventListener('resize',queueLayout);
    addEventListener('scroll',queueLayout,{passive:true});
    dial.dataset.phase='idle';setProgress(0,0);layout();
    cover.getBoundingClientRect();cover.style.transitionDuration=reduced.matches?'0ms':'320ms';
  });
})();
