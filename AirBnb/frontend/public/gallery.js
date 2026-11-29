for (const gallery of document.querySelectorAll('[data-gallery]')) {
  const dialog = gallery.querySelector('dialog');
  if (typeof dialog.showModal !== 'function') continue;
  const links = Array.from(gallery.querySelectorAll('[data-full-image]'));
  let index = 0;
  function show(next) {
    index = (next + links.length) % links.length;
    const original = links[index].querySelector('img');
    const preview = dialog.querySelector('[data-preview]');
    if (dialog.open && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      preview.getAnimations().forEach((animation) => animation.cancel());
      preview.animate(
        [{ opacity: 0.8, transform: 'translateX(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: 180, easing: 'ease-out' }
      );
    }
    preview.src = original.src;
    preview.alt = original.alt;
    dialog.querySelector('[data-label]').textContent =
      index + 1 + ' / ' + links.length + ' · ' + original.alt;
  }
  links.forEach((link, i) =>
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      show(i);
      dialog.showModal();
    })
  );
  dialog
    .querySelector('[data-close]')
    .addEventListener('click', () => dialog.close());
  dialog
    .querySelectorAll('[data-step]')
    .forEach((button) =>
      button.addEventListener('click', () =>
        show(index + Number(button.dataset.step))
      )
    );
  let touch;
  dialog.addEventListener(
    'touchstart',
    (event) => {
      touch = event.touches.length === 1 ? event.touches[0] : null;
    },
    { passive: true }
  );
  dialog.addEventListener('touchend', (event) => {
    if (!touch) return;
    const end = event.changedTouches[0],
      dx = end.clientX - touch.clientX,
      dy = end.clientY - touch.clientY;
    if (Math.abs(dx) > 55 && Math.abs(dx) > 2 * Math.abs(dy))
      show(index + (dx < 0 ? 1 : -1));
    touch = null;
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      show(index + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
}
