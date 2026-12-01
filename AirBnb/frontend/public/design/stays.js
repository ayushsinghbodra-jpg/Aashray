const banner = document.createElement('div');
banner.className = 'offline';
banner.setAttribute('role', 'status');
banner.textContent =
  'You are offline. Reconnect to check availability or submit changes.';
function network() {
  banner.hidden = navigator.onLine;
}
network();
document.body.prepend(banner);
window.addEventListener('online', network);
window.addEventListener('offline', network);
document.addEventListener('keydown', (event) => {
  if (
    event.key === '/' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.target.closest('input,textarea,select,[contenteditable]')
  ) {
    const search = document.querySelector('.search-panel [name=location]');
    if (search) {
      event.preventDefault();
      search.focus();
    }
  }
});
const thread = document.querySelector('[data-thread][data-live=true]');
if (thread) {
  const base = '/inbox/' + thread.dataset.thread;
  const draft = document.querySelector('[name=message]');
  const status = document.querySelector('[data-chat-status]');
  let typingTimer = 0;
  const apply = (update) => {
    if (update.read)
      document.querySelectorAll('[data-read-message]').forEach((el) => {
        if (el.dataset.readMessage <= update.read) el.textContent = '· Read';
      });
    if ('typing' in update) {
      status.textContent = update.typing ? 'Typing…' : '';
      clearTimeout(typingTimer);
      if (update.typing) typingTimer = setTimeout(() => (status.textContent = ''), 6500);
    }
    if (update.latest && update.latest !== thread.dataset.latest) {
      if (draft.value || document.activeElement === draft)
        document.querySelector('[data-new-messages]').hidden = false;
      else location.reload();
    }
  };
  let last = 0;
  let socket = null;
  let stream = null;
  let retries = 0;
  let closed = false;
  const sendTyping = () => {
    if (Date.now() - last < 4000) return;
    last = Date.now();
    if (socket && socket.readyState === 1)
      socket.send(JSON.stringify({ type: 'typing', threadId: thread.dataset.thread }));
    else
      fetch(base + '/typing', {
        method: 'POST',
        headers: { 'x-csrf-token': draft.form.elements._csrf.value },
      }).catch(() => {});
  };
  draft.addEventListener('input', sendTyping);
  const useSse = () => {
    if (stream || !window.EventSource) return;
    stream = new EventSource(base + '/events');
    stream.onmessage = (event) => apply(JSON.parse(event.data));
  };
  const connect = () => {
    if (closed || !window.WebSocket) return useSse();
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    let joined = false;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'join', threadId: thread.dataset.thread }));
    ws.onmessage = (event) => {
      const update = JSON.parse(event.data);
      if (update.type === 'joined') {
        joined = true;
        retries = 0;
        socket = ws;
        const last = thread.dataset.latest;
        if (last) ws.send(JSON.stringify({ type: 'read', threadId: thread.dataset.thread, messageId: last }));
        return;
      }
      if (update.type === 'denied') return ws.close();
      apply(update);
    };
    ws.onclose = () => {
      socket = null;
      if (closed) return;
      // Fall back to SSE if the socket never joined or keeps failing; otherwise reconnect with backoff.
      if (!joined || retries >= 5) return useSse();
      retries += 1;
      setTimeout(connect, Math.min(30000, 1000 * 2 ** retries));
    };
    ws.onerror = () => {};
  };
  connect();
  window.addEventListener('pagehide', () => {
    closed = true;
    if (socket) socket.close();
    if (stream) stream.close();
  });
}
const hostDraft = document.querySelector('[data-host-draft]');
if (hostDraft) {
  const key = 'stays-listing-' + hostDraft.dataset.hostDraft;
  const fields = Array.from(hostDraft.elements).filter(
    (el) => el.name && !['hidden', 'file', 'submit'].includes(el.type)
  );
  const note = hostDraft.querySelector('[data-draft-status]');
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved && !document.querySelector('[role=alert]')) {
      for (const [i, el] of fields.entries()) {
        const item = saved[i];
        if (!item || item.name !== el.name) continue;
        if (el.type === 'checkbox') el.checked = item.checked;
        else el.value = item.value;
      }
      note.textContent = 'Draft restored from this tab.';
    }
    hostDraft.addEventListener('input', () => {
      sessionStorage.setItem(
        key,
        JSON.stringify(
          fields.map((el) => ({
            name: el.name,
            checked: el.checked,
            value: el.value,
          }))
        )
      );
      note.textContent =
        'Draft saved in this tab. Select photos again after a reload.';
    });
    hostDraft.addEventListener('submit', () => sessionStorage.removeItem(key));
  } catch {
    note.textContent = 'Draft storage is unavailable in this browser.';
  }
}
const filters = document.querySelector('[data-filters]');
if (filters && typeof HTMLDialogElement !== 'undefined') {
  const dialog = document.createElement('dialog');
  dialog.className = 'filter-sheet';
  dialog.setAttribute('aria-label', 'Search filters');
  const header = document.createElement('header'),
    title = document.createElement('h2'),
    close = document.createElement('button');
  title.textContent = 'Filters';
  close.type = 'button';
  close.textContent = 'Close';
  close.onclick = () => dialog.close();
  header.append(title, close);
  dialog.append(header);
  for (const item of filters.querySelectorAll(
    ':scope > fieldset,:scope > [data-histogram]'
  ))
    dialog.append(item);
  const footer = document.createElement('footer'),
    apply = document.createElement('button');
  apply.textContent = 'Show homes';
  apply.type = 'submit';
  footer.append(apply);
  dialog.append(footer);
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.textContent = filters.querySelector('summary').textContent;
  trigger.setAttribute('aria-haspopup', 'dialog');
  filters.replaceWith(trigger, dialog);
  document
    .querySelector('nav[aria-label="Browse by category"]')
    ?.after(trigger);
  let timer, pending;
  function refreshCount() {
    clearTimeout(timer);
    pending?.abort();
    if (!dialog.open) return;
    const controller = new AbortController();
    pending = controller;
    apply.textContent = 'Checking homes…';
    timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams(new FormData(apply.form));
        const response = await fetch('/homes/count?' + params, {
          signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const { total } = await response.json();
        if (!controller.signal.aborted)
          apply.textContent =
            'Show ' + total + (total === 1 ? ' home' : ' homes');
      } catch {
        if (!controller.signal.aborted) apply.textContent = 'Show homes';
      }
    }, 180);
  }
  apply.form.addEventListener('input', refreshCount);
  dialog.addEventListener('close', refreshCount);
  trigger.onclick = () => {
    dialog.showModal();
    refreshCount();
  };
}
const more = document.querySelector('[data-next-page]');
if (more && window.IntersectionObserver && !navigator.connection?.saveData) {
  const observer = new IntersectionObserver(async (entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    observer.unobserve(more);
    try {
      const response = await fetch(more.href);
      if (!response.ok) throw Error();
      const doc = new DOMParser().parseFromString(
        await response.text(),
        'text/html'
      );
      const grid = document.querySelector('.stay-grid');
      grid.append(...doc.querySelectorAll('.stay-grid article'));
      const next = doc.querySelector('[data-next-page]');
      if (next) {
        more.href = next.href;
        observer.observe(more);
      } else more.remove();
    } catch {
      more.textContent = 'Next page';
    }
  });
  observer.observe(more);
}

const slider = document.querySelector('[data-price-limit]');
slider?.addEventListener('input', () => {
  slider.form.elements.maxPrice.value = slider.value;
});
for (const form of document.querySelectorAll('[data-heart]')) {
  const button = form.querySelector('button');
  const display = (saved) => {
    button.setAttribute('aria-pressed', String(saved));
    button.textContent = saved ? '♥ Saved' : '♡ Save to favourites';
    form.action = saved
      ? '/favourites/delete/' + form.elements.id.value
      : '/favourites';
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const url = form.action,
      wasSaved = button.getAttribute('aria-pressed') === 'true';
    display(!wasSaved);
    button.disabled = true;
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
      });
      if (!r.ok) throw Error();
      display((await r.json()).saved);
      form.querySelector('[role=status]').textContent = '';
    } catch {
      display(wasSaved);
      form.querySelector('[role=status]').textContent =
        'Save failed. Try again.';
    } finally {
      button.disabled = false;
    }
  });
}
for (const button of document.querySelectorAll('[data-itinerary]')) {
  button.onclick = async () => {
    try {
      if (navigator.share)
        await navigator.share({ text: button.dataset.itinerary });
      else {
        await navigator.clipboard.writeText(button.dataset.itinerary);
        button.nextElementSibling.textContent = 'Itinerary copied.';
      }
    } catch (error) {
      if (error.name !== 'AbortError')
        button.nextElementSibling.textContent = button.dataset.itinerary;
    }
  };
}
let dragged;
for (const item of document.querySelectorAll('[data-photo-order]')) {
  item.addEventListener('dragstart', () => {
    dragged = item;
  });
  item.addEventListener('dragover', (event) => event.preventDefault());
  item.addEventListener('dragend', () => {
    dragged = null;
  });
  item.addEventListener('drop', (event) => {
    event.preventDefault();
    if (!dragged || dragged === item) return;
    const parent = item.parentNode;
    const after = Boolean(
      dragged.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING
    );
    parent.insertBefore(dragged, after ? item.nextSibling : item);
    parent.querySelectorAll('[name^=position_]').forEach((el, i) => {
      el.value = i + 1;
    });
  });
}

if (hostDraft) {
  const toggle = document.querySelector('[data-guided]');
  const steps = Array.from(hostDraft.querySelectorAll(':scope > section'));
  let guided = false;
  function show(index) {
    steps.forEach((step, i) => {
      step.hidden = guided && i !== index;
    });
    if (guided) steps[index].scrollIntoView({ block: 'nearest' });
  }
  toggle.hidden = false;
  toggle.onclick = () => {
    guided = !guided;
    toggle.setAttribute('aria-pressed', String(guided));
    show(0);
  };
  document
    .querySelectorAll('[aria-label="Listing steps"] a')
    .forEach((link, i) => {
      link.addEventListener('click', () => show(i));
    });
  steps.slice(0, -1).forEach((step, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Continue to ' + steps[i + 1].id;
    button.onclick = () => {
      show(i + 1);
      steps[i + 1].querySelector('input,select,textarea,button')?.focus();
    };
    step.append(button);
  });
  hostDraft.addEventListener(
    'invalid',
    (event) => {
      const index = steps.indexOf(event.target.closest('section'));
      if (index >= 0) show(index);
    },
    true
  );
  const checklist = hostDraft.querySelector('[data-checklist]');
  function check() {
    const fields = hostDraft.elements;
    const entries = [
      ['Listing name', fields.houseName.value.trim()],
      ['Location', fields.location.value.trim()],
      ['Nightly price', Number(fields.price.value) > 0],
      ['Guest capacity', Number(fields.capacity.value) > 0],
      [
        'Gallery photo',
        fields.photo?.files?.length ||
          hostDraft.querySelector('[data-photo-order]'),
      ],
    ];
    checklist.replaceChildren(
      ...entries.map(([label, ready]) => {
        const li = document.createElement('li');
        li.textContent = label + (ready ? ' · Ready' : ' · Missing');
        return li;
      })
    );
  }
  hostDraft.addEventListener('input', check);
  check();
}

if ('serviceWorker' in navigator)
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/offline-worker.js').catch(() => {});
  });
for (const picture of document.querySelectorAll(
  '[data-gallery] a[data-full-image]'
)) {
  picture.addEventListener(
    'pointerenter',
    () => {
      if (!navigator.connection?.saveData) {
        const preview = new Image();
        preview.src = picture.href;
      }
    },
    { once: true }
  );
}

const quickReply = document.querySelector('[data-quick-reply]');
if (quickReply)
  quickReply.onclick = () => {
    const draft = quickReply.form.elements.message;
    draft.setRangeText(
      quickReply.dataset.quickReply,
      draft.selectionStart,
      draft.selectionEnd,
      'end'
    );
    draft.focus();
  };

// Keep the search entry visible while putting account destinations in one mobile menu.
const mainNav = document.querySelector('.site-header nav');
if (mainNav?.querySelector('form[action="/auth/logout"]')) {
  const links = Array.from(mainNav.children).slice(2);
  const menu = document.createElement('details'),
    label = document.createElement('summary');
  menu.className = 'account-menu';
  label.textContent = 'Account menu';
  menu.append(label);
  const media = matchMedia('(max-width: 750px)');
  function arrange() {
    if (media.matches) {
      mainNav.append(menu);
      menu.append(...links);
    } else {
      mainNav.append(...links);
      menu.remove();
    }
  }
  arrange();
  media.addEventListener('change', arrange);
}

for (const form of document.forms) {
  const arrival = form.elements.checkInDate,
    departure = form.elements.checkOutDate;
  if (arrival && departure) {
    const minimumDeparture = () => {
      if (!arrival.valueAsDate) {
        departure.removeAttribute('min');
        return;
      }
      const day = new Date(arrival.valueAsDate.getTime() + 86400000);
      departure.min = day.toISOString().slice(0, 10);
    };
    arrival.addEventListener('input', minimumDeparture);
    minimumDeparture();
  }
  const guestFields = ['adults', 'children', 'infants', 'pets'];
  for (const key of guestFields) {
    const input = form.elements[key];
    if (!input || input.type !== 'number') continue;
    const controls = document.createElement('div');
    controls.className = 'counter-controls';
    const label = input.labels[0]?.textContent.trim() || key;
    for (const [symbol, change] of [
      ['−', -1],
      ['+', 1],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = symbol;
      button.setAttribute(
        'aria-label',
        (change < 0 ? 'Decrease ' : 'Increase ') + label
      );
      button.onclick = () => {
        const value =
          input.value === '' ? Number(input.min) : Number(input.value);
        input.value = String(
          Math.min(
            Number(input.max),
            Math.max(Number(input.min), value + change)
          )
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      controls.append(button);
    }
    input.closest('label').after(controls);
  }
}
const comparison = document.querySelector('#compare-form');
if (comparison) {
  const update = () => {
    const boxes = Array.from(
      document.querySelectorAll('[form="compare-form"]')
    );
    const count = boxes.filter((el) => el.checked).length;
    boxes.forEach((el) => {
      el.disabled = count === 3 && !el.checked;
    });
    comparison.querySelector('button').textContent = count
      ? 'Compare ' + count + ' selected ' + (count === 1 ? 'home' : 'homes')
      : 'Compare selected homes';
  };
  document.addEventListener('change', (event) => {
    if (event.target.form === comparison) update();
  });
}
const pageStatus = document.createElement('div');
pageStatus.role = 'status';
pageStatus.className = 'page-progress';
pageStatus.hidden = true;
document.body.prepend(pageStatus);
document.addEventListener('submit', (event) => {
  if (event.defaultPrevented || event.target.hasAttribute('data-heart')) return;
  pageStatus.textContent =
    event.target.method.toLowerCase() === 'get' ? 'Loading…' : 'Submitting…';
  pageStatus.hidden = false;
});
window.addEventListener('pageshow', () => {
  pageStatus.hidden = true;
});

for (const timer of document.querySelectorAll('[data-hold-until]')) {
  const navigation = performance.getEntriesByType('navigation')[0];
  const deadline =
    Date.parse(timer.dataset.holdUntil) -
    Number(timer.dataset.serverTime) +
    (navigation?.responseStart || 0);
  function render() {
    const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    timer.textContent = left
      ? 'Dates held for ' +
        Math.floor(left / 60) +
        ':' +
        String(left % 60).padStart(2, '0')
      : 'Date hold expired. Refresh for the latest booking status.';
    if (!left) {
      clearInterval(interval);
      const pay = timer
        .closest('article')
        ?.querySelector('form[action$="/pay"] button');
      if (pay) pay.disabled = true;
    }
  }
  const interval = setInterval(render, 1000);
  render();
}

const pushPanel = document.querySelector('[data-push-panel]');
if (pushPanel && 'serviceWorker' in navigator && 'PushManager' in window) {
  const button = pushPanel.querySelector('[data-push-toggle]');
  const note = pushPanel.querySelector('[data-push-status]');
  const csrf = pushPanel.querySelector('[name=_csrf]').value;
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  fetch('/push/key').then((r) => (r.ok ? r.json() : null)).then(async (k) => {
    if (!k) return;
    pushPanel.hidden = false;
    const reg = await navigator.serviceWorker.ready;
    const sync = async () => {
      const sub = await reg.pushManager.getSubscription();
      button.textContent = sub ? 'Disable on this device' : 'Enable on this device';
      return sub;
    };
    await sync();
    button.addEventListener('click', async () => {
      try {
        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          await fetch('/push/unsubscribe', { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ endpoint: existing.endpoint }) });
          await existing.unsubscribe();
        } else {
          if ((await Notification.requestPermission()) !== 'granted') throw Error('Permission was not granted.');
          const pad = '='.repeat((4 - (k.key.length % 4)) % 4);
          const raw = atob((k.key + pad).replace(/-/g, '+').replace(/_/g, '/'));
          const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
          const res = await fetch('/push/subscribe', { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ endpoint: sub.endpoint, p256dh: b64(sub.getKey('p256dh')), auth: b64(sub.getKey('auth')) }) });
          if (!res.ok) { await sub.unsubscribe(); throw Error('Could not save this device.'); }
        }
        note.textContent = '';
      } catch (e) {
        note.textContent = e.message;
      }
      await sync();
    });
  }).catch(() => {});
}

// Offer the browser's install prompt only when it says the app is installable.
let installEvent = null;
const installButton = document.querySelector('[data-install]');
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installEvent = event;
  if (installButton) installButton.hidden = false;
});
if (installButton)
  installButton.addEventListener('click', async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => {});
    installEvent = null;
    installButton.hidden = true;
  });
window.addEventListener('appinstalled', () => installButton && (installButton.hidden = true));
