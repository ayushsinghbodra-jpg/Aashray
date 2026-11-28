for (const gallery of document.querySelectorAll('[data-gallery]')) {
  const dialog = gallery.querySelector('dialog');
  if (typeof dialog.showModal !== 'function') continue;
  const links = Array.from(gallery.querySelectorAll('[data-full-image]'));
  let index = 0;
  function show(next) {
    index = (next + links.length) % links.length;
    const original = links[index].querySelector('img');
    const preview = dialog.querySelector('[data-preview]');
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
    }),
  );
  dialog
    .querySelector('[data-close]')
    .addEventListener('click', () => dialog.close());
  dialog
    .querySelectorAll('[data-step]')
    .forEach((button) =>
      button.addEventListener('click', () =>
        show(index + Number(button.dataset.step)),
      ),
    );
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      show(index + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
}
