// Each mount owns one timer. PJAX can replace the entire home container.
let dispose;
export function mountHighlights() {
  const root = document.querySelector('[data-highlights]');
  if (!root || root.querySelector(".feature-controls")) return;
  dispose?.();
  const slides = [...root.querySelectorAll('.feature-link')];
  if (!slides.length) return;
  const controller = new AbortController();
  const listen = (node, type, fn) => node.addEventListener(type, fn, {signal: controller.signal});
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const controls = document.createElement('div');
  controls.className = 'feature-controls';
  let index = 0, timer, start, dragged = false, hovered = false, visible = false;
  let paused = reduced.matches || Boolean(navigator.connection?.saveData);
  function button(text, label, action) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    el.setAttribute('aria-label', label);
    listen(el, 'click', action);
    controls.append(el);
    return el;
  }
  button('‹', 'Destaque anterior', () => select(index - 1));
  const dots = slides.map((slide, i) => button('•', slide.querySelector('b').textContent, () => select(i)));
  button('›', 'Próximo destaque', () => select(index + 1));
  const toggle = button('', 'Pausar', () => { paused = !paused; update(); });
  if (slides.length > 1) root.append(controls);

  function update() {
    clearTimeout(timer);
    toggle.textContent = paused ? '▶' : 'Ⅱ';
    toggle.setAttribute('aria-label', paused ? 'Reproduzir destaques' : 'Pausar destaques');
    const active = visible && !document.hidden && root.isConnected;
    slides.forEach((slide,i) => {
      const img = slide.querySelector('img');
      const preview = active && i === index && !paused && img.dataset.preview;
      const source = preview || img.dataset.src;
      if ((i === index || img.hasAttribute('src')) && img.getAttribute('src') !== source) {
        img.src = source;
      }
    });
    if (active && !paused && !hovered && !start && slides.length > 1 && !root.querySelector('a:focus')) {
      timer = setTimeout(() => select(index + 1), 6500);
    }
  }
  function select(n) {
    index = (n + slides.length) % slides.length;
    slides.forEach((slide,i) => {
      slide.hidden = i !== index;
      dots[i].setAttribute('aria-current', String(i === index));
    });
    update();
  }
  slides.forEach(slide => {
    const img = slide.querySelector('img');
    img.dataset.src ||= img.getAttribute('src');
    listen(img, 'error', () => {
      if (img.dataset.preview) img.dataset.preview = '';
      else if (img.dataset.src !== '/media/bitraiden-studios.png') img.dataset.src = '/media/bitraiden-studios.png';
      else return;
      update();
    });
  });
  listen(root, 'keydown', e => {
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const link = e.target.closest('a');
    select(index + (e.key === 'ArrowRight' ? 1 : -1));
    if (link) slides[index].focus();
  });
  listen(root, 'pointerdown', e => {
    dragged = false;
    const link = e.target.closest('a');
    if (!link || !e.isPrimary || e.button !== 0) return;
    start = {x:e.clientX, y:e.clientY};
    link.setPointerCapture(e.pointerId);
    clearTimeout(timer);
  });
  listen(root, 'pointerup', e => {
    if (!start || !e.isPrimary) return;
    const dx = e.clientX - start.x;
    dragged = Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(e.clientY - start.y);
    start = null;
    if (dragged) select(index - Math.sign(dx));
    else update();
  });
  listen(root, 'pointercancel', () => { start = null; update(); });
  listen(root, 'click', e => { if (dragged && e.detail && e.target.closest('a')) e.preventDefault(); });
  listen(root, 'dragstart', e => e.preventDefault());
  listen(root, 'pointerenter', e => { hovered = e.pointerType === 'mouse'; update(); });
  listen(root, 'pointerleave', () => { hovered = false; update(); });
  listen(root, 'focusin', update);
  listen(root, 'focusout', () => queueMicrotask(update));
  listen(document, 'visibilitychange', update);
  listen(reduced, 'change', () => { paused = reduced.matches; update(); });
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!root.isConnected) cleanup();
    else update();
  });
  function cleanup() {
    clearTimeout(timer);
    observer.disconnect();
    controller.abort();
    controls.remove();
  }
  dispose = cleanup;
  observer.observe(root);
  select(0);
}

mountHighlights();
