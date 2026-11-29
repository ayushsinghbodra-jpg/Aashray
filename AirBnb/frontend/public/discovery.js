const locationInput = document.querySelector('input[list="locations"]');
if (locationInput) {
  let timer;
  locationInput.addEventListener('input', () => {
    clearTimeout(timer);
    const q = locationInput.value.trim();
    const list = document.getElementById('locations');
    list.replaceChildren();
    if (q.length < 2) return;
    timer = setTimeout(async () => {
      try {
        const response = await fetch(
          '/locations?' + new URLSearchParams({ q })
        );
        if (!response.ok) return;
        const names = await response.json();
        if (q === locationInput.value.trim())
          list.replaceChildren(...names.map((name) => new Option(name)));
      } catch {
        /* The text search still works offline. */
      }
    }, 200);
  });
}
document.querySelectorAll('.stay-map').forEach((panel) => {
  const url = new URL(location.href);
  if (url.searchParams.has('bounds')) panel.open = true;
  let map;
  function show() {
    if (!panel.open) return;
    if (map) return map.invalidateSize();
    map = L.map(panel.querySelector('.map-canvas')).setView([22, 79], 4);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    const points = [];
    for (const link of panel.querySelectorAll('.map-point')) {
      const point = [Number(link.dataset.lat), Number(link.dataset.lng)];
      points.push(point);
      const anchor = document.createElement('a');
      anchor.href = link.href;
      anchor.textContent = link.textContent;
      L.circleMarker(point, { radius: 7, color: '#670c26', fillColor: '#ef4c68', fillOpacity: 1 })
        .addTo(map)
        .bindTooltip(link.dataset.price, { permanent: true })
        .bindPopup(anchor);
    }
    const bounds = url.searchParams.get('bounds')?.split(',').map(Number);
    if (bounds?.length === 4 && bounds.every(Number.isFinite)) {
      map.fitBounds(
        [
          [bounds[1], bounds[0]],
          [bounds[3], bounds[2]],
        ],
        { animate: false }
      );
    } else if (points.length)
      map.fitBounds(points, { maxZoom: 12, animate: false });
    map.on('moveend', () => {
      if (!panel.querySelector('.search-on-move')?.checked) return;
      const b = map.getBounds();
      const edges = [
        Math.max(-180, b.getWest()),
        Math.max(-85, b.getSouth()),
        Math.min(180, b.getEast()),
        Math.min(85, b.getNorth()),
      ];
      if (edges[0] >= edges[2] || edges[1] >= edges[3]) return;
      url.searchParams.set('bounds', edges.map((n) => n.toFixed(5)).join(','));
      url.searchParams.delete('page');
      location.assign(url);
    });
  }
  panel.addEventListener('toggle', show);
  show();
});
