let activeMap = null;

export function clearMap() {
  activeMap?.remove();
  activeMap = null;
}

export function showMap(container, points, {onPick} = {}) {
  if (!container || !window.L) return;
  const L = window.L;
  activeMap = L.map(container, {
    scrollWheelZoom: false,
    attributionControl: true,
    worldCopyJump: true
  });
  const map = activeMap;
  map.attributionControl.setPrefix(false);
  let hasTiles = false;
  const unavailable = container.parentElement.querySelector('.tile-status');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    minZoom: 2,
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  }).on('tileload', () => {
    hasTiles = true;
    unavailable.hidden = true;
  }).on('tileerror', () => {
    if (!hasTiles) unavailable.hidden = false;
  }).addTo(map);

  const position = point => [Math.max(-85, Math.min(85, point.lat)), point.lon];
  points.forEach((point, index) => {
    const marker = L.marker(position(point), {
      keyboard: true,
      title: point.name,
      icon: L.divIcon({
        className: point.preview ? 'map-dot preview-dot' : 'map-dot',
        html: '<span>' + (point.preview ? '+' : index + 1) + '</span>',
        iconSize: [33, 33],
        iconAnchor: [16, 16]
      })
    }).addTo(map);
    const popup = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = point.name;
    popup.append(title);
    if (point.address) {
      const detail = document.createElement('div');
      detail.textContent = point.address;
      popup.append(detail);
    }
    marker.bindPopup(popup);
  });
  if (points.length === 1) map.setView(position(points[0]), 13);
  else if (points.length > 1) map.fitBounds(points.map(position), {padding: [40, 40], maxZoom: 14});
  else map.setView([24, 0], onPick ? 2 : 3);
  if (onPick) map.on('click', event => onPick(event.latlng.wrap()));
}
