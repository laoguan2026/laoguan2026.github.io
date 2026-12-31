/* Notion-style article outline: track the section you are reading and keep its
   entry visible inside the outline's own scroll area. */
(() => {
  const outline = document.getElementById('article-outline');
  if (!outline) return;

  const scroller = outline.querySelector('.outline-scroll');
  const links = Array.from(outline.querySelectorAll('#TableOfContents a[href^="#"]'));
  const entries = links.map(link => {
    const raw = link.getAttribute('href').slice(1);
    let id = raw;
    try { id = decodeURIComponent(raw); } catch (error) { /* keep the raw id */ }
    const heading = document.getElementById(id) || (id !== raw ? document.getElementById(raw) : null);
    return heading ? { link, heading } : null;
  }).filter(Boolean);
  if (!entries.length) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = window.matchMedia('(min-width: 1080px)');
  let active = null;
  let frame = 0;

  function keepVisible() {
    if (!active || !outline.open || !scroller) return;
    const item = active.link.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    if (!box.height) return;
    const margin = 14;
    if (item.top < box.top + margin) {
      scroller.scrollTo({
        top: scroller.scrollTop + item.top - box.top - margin,
        behavior: reducedMotion.matches ? 'auto' : 'smooth'
      });
    } else if (item.bottom > box.bottom - margin) {
      scroller.scrollTo({
        top: scroller.scrollTop + item.bottom - box.bottom + margin,
        behavior: reducedMotion.matches ? 'auto' : 'smooth'
      });
    }
  }

  function setActive(entry) {
    if (entry === active) return;
    if (active) {
      active.link.classList.remove('is-active');
      active.link.removeAttribute('aria-current');
    }
    active = entry;
    if (active) {
      active.link.classList.add('is-active');
      active.link.setAttribute('aria-current', 'location');
    }
    keepVisible();
  }

  function update() {
    frame = 0;
    const activationLine = 96;
    let current = entries[0];
    for (const entry of entries) {
      if (entry.heading.getBoundingClientRect().top <= activationLine) current = entry;
      else break;
    }
    const doc = document.documentElement;
    if (window.innerHeight + window.scrollY >= doc.scrollHeight - 4) current = entries[entries.length - 1];
    setActive(current);
  }

  function requestUpdate() {
    if (frame) return;
    frame = requestAnimationFrame(update);
  }

  if (!desktop.matches) outline.open = false;
  desktop.addEventListener('change', event => {
    outline.open = event.matches;
    requestUpdate();
  });
  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', requestUpdate);
  window.addEventListener('load', requestUpdate);
  outline.addEventListener('toggle', () => {
    if (!outline.open) return;
    requestUpdate();
    setTimeout(keepVisible, 200);
  });
  outline.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href^="#"]');
    if (!link || !outline.contains(link)) return;
    const raw = link.getAttribute('href').slice(1);
    let id = raw;
    try { id = decodeURIComponent(raw); } catch (error) { /* keep the raw id */ }
    const entry = entries.find(item => item.link === link);
    const heading = entry ? entry.heading : (document.getElementById(id) || document.getElementById(raw));
    if (!heading) return;
    event.preventDefault();
    event.stopPropagation();
    // Collapse before measuring: the mobile outline sits above the article, so
    // closing it after scrolling would move the target away from the viewport.
    if (!desktop.matches) outline.open = false;
    history.pushState(null, null, '#' + id);
    if (heading.tabIndex < 0 && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
    heading.focus({ preventScroll: true });
    requestUpdate();
  }, true);

  requestUpdate();
})();
