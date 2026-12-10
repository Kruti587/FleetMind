const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let KEY = '';
try { KEY = sessionStorage.getItem('k') || ''; } catch {}

let META = {};
let OV = null;
let STARS = [];
let GALAXY_FILTER = null;
let PROBE = null;
let ACTIVE_CITY = null;
let ACTIVE_TAB = 'command';
let API_LATENCY_MS = null;
let BUZZER_ON = true;
let NOTIFS = [];
let LAST_OUTBREAK_KEY = '';

const FAULT_COLORS = ['#79a2c6', '#aacddc', '#cbbba9', '#e86b79', '#4bb88a', '#e2a254', '#94a3b8', '#60a5fa', '#f472b6', '#a3e635', '#2dd4bf', '#fb923c'];
const color = c => {
  const i = Object.keys(META.faults || {}).indexOf(c);
  return i < 0 ? '#64748b' : FAULT_COLORS[i % FAULT_COLORS.length];
};

// Theme management (Dark / Light)
function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('fm_theme'); } catch {}
  const preferred = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = saved || preferred;
}
function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  const apply = () => {
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('fm_theme', next); } catch {}
    if (OV) { renderTrend(); }
    updateShipTheme();
  };
  if (document.startViewTransition) document.startViewTransition(apply);
  else apply();
}
initTheme();
$('#themeToggle').onclick = toggleTheme;
$('#gateTheme').onclick = toggleTheme;

// Health check on login gate
(async function checkHealth() {
  const el = $('#gateHealth');
  const t0 = performance.now();
  try {
    const r = await fetch('/health');
    if (r.ok) {
      API_LATENCY_MS = Math.round(performance.now() - t0);
      el.classList.add('ok');
      el.querySelector('span:last-child').textContent = `Server online (${API_LATENCY_MS} ms)`;
    }
  } catch {
    el.querySelector('span:last-child').textContent = 'Server unreachable';
  }
})();

// Role switcher on login gate
document.querySelectorAll('.role-opt').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.role-opt').forEach(b => {
      const on = b === btn;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    $('#key').placeholder = btn.dataset.role === 'admin' ? 'fm_admin_…' : 'fm_viewer_…';
    $('#key').focus();
  };
});

// API helper with Idempotency-Key for mutations
async function api(path, body) {
  const opts = { headers: { 'X-API-Key': KEY } };
  if (body !== undefined) {
    opts.method = 'POST';
    opts.headers['Idempotency-Key'] = crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
    if (body instanceof FormData) {
      opts.body = body;
    } else {
      opts.body = JSON.stringify(body);
      opts.headers['Content-Type'] = 'application/json';
    }
  }
  const t0 = performance.now();
  let res;
  try {
    res = await fetch('/api/' + path, opts);
  } catch {
    throw new Error('Cannot reach the server');
  }
  API_LATENCY_MS = Math.round(performance.now() - t0);
  const data = await res.json().catch(() => ({ error: 'Server error ' + res.status }));
  if (res.status === 401) $('#gate').hidden = false;
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// Stale-while-revalidate helper
async function swr(cacheKey, path, onData) {
  let hadCache = false;
  try {
    const raw = sessionStorage.getItem('fm_cache_' + cacheKey);
    if (raw) {
      hadCache = true;
      onData(JSON.parse(raw), true);
    }
  } catch {}
  const fresh = await api(path);
  try { sessionStorage.setItem('fm_cache_' + cacheKey, JSON.stringify(fresh)); } catch {}
  onData(fresh, false, hadCache);
  return fresh;
}

// Toast notifications with optional Undo action
function showToast(message, undoLabel, onUndo, duration = 3800) {
  const stack = $('#toastStack');
  const el = document.createElement('div');
  el.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(span);

  let undone = false;
  if (undoLabel && onUndo) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = undoLabel;
    btn.onclick = () => {
      undone = true;
      el.remove();
      onUndo();
    };
    el.appendChild(btn);
  }
  stack.appendChild(el);
  setTimeout(() => {
    if (!undone) el.remove();
  }, duration);
  return () => undone;
}

// Navigation & Predictive Back
const TABS = {
  command: 'Command',
  xray: 'X-ray',
  galaxy: 'Galaxy',
  search: 'Search',
  ask: 'Ask',
  review: 'Review',
  lab: 'Lab',
  about: 'About'
};

$('#brandHome').onclick = () => show('command');
$('#brandHome').onkeydown = e => { if (e.key === 'Enter') show('command'); };

function show(tab, push = true) {
  if (!TABS[tab]) tab = 'command';
  ACTIVE_TAB = tab;
  const apply = () => {
    document.querySelectorAll('main > section').forEach(s => s.classList.toggle('on', s.id === tab));
  };
  if (document.startViewTransition) document.startViewTransition(apply);
  else apply();

  if (push && location.hash !== '#' + tab) {
    try { history.pushState({ tab }, '', '#' + tab); } catch {}
  }

  const loaders = {
    command: loadCommand,
    galaxy: loadGalaxy,
    review: loadReview,
    about: updateWorkflowTelemetry
  };
  (loaders[tab] || (() => {}))()?.catch(e => showToast(e.message));
  if (tab === 'command') resizeShip();
}

window.addEventListener('popstate', e => {
  const tab = e.state?.tab || location.hash.replace('#', '') || 'command';
  if (META.role) show(tab, false);
});

// Login & Pre-rendering
async function unlock() {
  META = await api('meta');
  document.body.classList.toggle('viewer', META.role !== 'admin');
  try { sessionStorage.setItem('k', KEY); } catch {}
  $('#gate').hidden = true;

  $('#legend').innerHTML = Object.entries(META.faults)
    .map(([c, l]) => `<button type="button" class="legend-item" data-fc="${c}"><span class="status-dot" style="background:${color(c)}"></span><span>${esc(l)}</span></button>`)
    .join('');

  const initialTab = location.hash.replace('#', '');
  show(TABS[initialTab] ? initialTab : 'command', false);

  // Run immediate fault classification, NL classifier, and semantic duplication on load
  if (!$('#instantText').value) {
    $('#instantText').value = 'Engine becomes hot after travelling 50 km on TLX-01620 in Chennai';
  }
  runInstant();

  // Start live notifications polling
  pollNotifications();
  setInterval(() => { if (META.role) pollNotifications(); }, 15000);

  // Pre-render / warm background caches
  setTimeout(() => {
    swr('galaxy', 'galaxy', d => { STARS = d.points || []; }).catch(() => {});
    swr('review', 'review', () => {}).catch(() => {});
  }, 400);
}

$('#gateForm').onsubmit = async e => {
  e.preventDefault();
  KEY = $('#key').value.trim();
  $('#gateErr').textContent = '';
  try {
    await unlock();
  } catch (err) {
    $('#gateErr').textContent = err.message;
  }
};

// High-DPI Canvas helper
function fit(c) {
  const d = Math.min(devicePixelRatio || 1, 2);
  const w = c.clientWidth || 600;
  const h = +c.dataset.h || (c.dataset.h = c.getAttribute('height') || c.clientHeight || 300);
  c.width = w * d;
  c.height = h * d;
  c.style.height = h + 'px';
  const ctx = c.getContext('2d');
  ctx.setTransform(d, 0, 0, d, 0, 0);
  return [ctx, w, +h];
}

function count(el, n) {
  const t0 = performance.now();
  (function step(t) {
    const k = Math.min((t - t0) / 700, 1);
    el.textContent = Math.round(n * (1 - (1 - k) ** 3)).toLocaleString('en-IN');
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}

function renderCommandSkeleton() {
  $('#kpis').innerHTML = Array.from({ length: 6 }, () => '<div class="kpi-card skeleton"></div>').join('');
}

async function loadCommand() {
  if (!OV) renderCommandSkeleton();
  await swr('overview', 'overview', (data) => {
    OV = data;
    renderOverview(data);
  });
}

function renderOverview(data) {
  const kpis = [
    ['Records', data.total, false],
    ['Last 7 days', data.week, false],
    ['P1 this week', data.p1, true],
    ['Incidents', data.incidents, false],
    ['Duplicates merged', data.duplicates, false],
    ['Awaiting review', data.review, true]
  ];
  $('#kpis').innerHTML = kpis.map(([label, _, acc]) => `<div class="kpi-card${acc ? ' accent' : ''}"><span>${label}</span><b>0</b></div>`).join('');
  $('#kpis').querySelectorAll('b').forEach((b, i) => count(b, kpis[i][1]));

  $('#alerts').innerHTML = data.outbreaks.map(o => `
    <div class="alert">
      <strong><span class="status-dot" style="background:var(--bad)"></span>${esc(o.city)}: ${esc(o.label)}</strong><br>
      <span class="num">${o.observed}</span> reports vs <span class="num">${o.expected}</span> expected (<span class="num">${o.ratio}×</span>)
      <div class="math">p = ${o.p_value.toExponential(1)}</div>
    </div>
  `).join('') || '<p class="sub">No active regional outbreaks detected.</p>';

  const mx = Math.max(1, ...data.faults.map(f => f[1]));
  $('#bars').innerHTML = data.faults.map(([label, n]) => `
    <div class="bar">
      <span>${esc(label)}</span>
      <span class="bar-track"><i class="bar-fill" data-w="${(100 * n / mx).toFixed(1)}"></i></span>
      <b class="num">${n}</b>
    </div>
  `).join('') || '<p class="sub">No faults recorded this week.</p>';
  setTimeout(() => $('#bars').querySelectorAll('.bar-fill').forEach(i => { i.style.width = i.dataset.w + '%'; }), 50);

  renderTrend();
  renderRiskTable();
  syncShipBays();
  updateWorkflowTelemetry();
}

function renderTrend() {
  if (!OV) return;
  const c = $('#trend');
  if (!c.clientWidth) return;
  const [x, w, h] = fit(c);
  const m = Math.max(1, ...OV.trend);
  const cs = getComputedStyle(document.documentElement);
  const primary = cs.getPropertyValue('--primary').trim() || '#406aaf';

  x.clearRect(0, 0, w, h);
  x.beginPath();
  OV.trend.forEach((v, i) => {
    const px = i * w / 29;
    const py = h - 12 - (v / m) * (h - 26);
    if (i === 0) x.moveTo(px, py);
    else x.lineTo(px, py);
  });
  x.strokeStyle = primary;
  x.lineWidth = 2.5;
  x.stroke();
  x.lineTo(w, h);
  x.lineTo(0, h);
  x.closePath();
  x.fillStyle = primary + '26';
  x.fill();
}

function renderRiskTable() {
  if (!OV) return;
  const rows = ACTIVE_CITY ? OV.risk.filter(v => v.city === ACTIVE_CITY) : OV.risk;
  $('#clearCity').hidden = !ACTIVE_CITY;
  $('#cityFilterNote').textContent = ACTIVE_CITY ? `Filtered to ${ACTIVE_CITY}` : '';

  $('#risk').innerHTML = rows.length
    ? `<table><thead><tr><th>Vehicle</th><th>City</th><th>Risk</th><th>Open faults</th></tr></thead><tbody>` +
      rows.map(v => `
        <tr data-veh="${esc(v.vehicle)}">
          <td class="math">${esc(v.vehicle)}</td>
          <td>${esc(v.city)}</td>
          <td class="num"><strong>${(v.risk * 100).toFixed(0)}%</strong></td>
          <td>${v.open.map(esc).join(', ')}</td>
        </tr>
      `).join('') + '</tbody></table>'
    : '<p class="sub">No open vehicle risks for this selection.</p>';
}

$('#clearCity').onclick = () => {
  ACTIVE_CITY = null;
  renderRiskTable();
};

$('#risk').onclick = e => {
  const tr = e.target.closest('tr[data-veh]');
  if (!tr || !OV) return;
  const v = OV.risk.find(item => item.vehicle === tr.dataset.veh);
  if (v) openVehicleSheet(v);
};

// ============================================================================
// 1. 3D 180-Degree Interactive Fleet Carrier (Three.js)
// ============================================================================
let shipScene, shipCamera, shipRenderer, shipGroup, bayMeshes = [];
let shipTargetYaw = -0.48;
let shipCurrentYaw = -0.48;
let shipTargetZoom = 11.5;
let shipCurrentZoom = 11.5;
let selectedBayIdx = 0;

function initShip3D() {
  const canvas = $('#ship3d');
  if (!window.THREE || !canvas) return;
  const stage = $('#carrierStage');
  const w = stage.clientWidth || 640;
  const h = stage.clientHeight || 360;

  shipScene = new THREE.Scene();
  shipCamera = new THREE.PerspectiveCamera(36, w / h, 0.1, 100);
  shipCamera.position.set(0, 4.6, shipCurrentZoom);
  shipCamera.lookAt(0, 0.4, 0);

  shipRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  shipRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  shipRenderer.setSize(w, h, false);

  const ambient = new THREE.AmbientLight(0xffffff, 0.75);
  shipScene.add(ambient);
  const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
  keyLight.position.set(6, 12, 8);
  shipScene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x406aaf, 0.45);
  rimLight.position.set(-8, 4, -6);
  shipScene.add(rimLight);

  shipGroup = new THREE.Group();
  shipScene.add(shipGroup);

  // Ocean plane
  const oceanGeo = new THREE.PlaneGeometry(24, 14, 16, 10);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = new THREE.MeshStandardMaterial({ color: 0x1c3144, roughness: 0.75, metalness: 0.15, transparent: true, opacity: 0.45 });
  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.position.y = -0.82;
  shipScene.add(ocean);

  // Realistic Container Vessel Hull (anti-fouling lower hull + slate upper hull + white deck trim)
  const lowerHullMat = new THREE.MeshStandardMaterial({ color: 0x7c2d2d, roughness: 0.6, metalness: 0.15 });
  const upperHullMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.25 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0xd6d3cd, roughness: 0.7, metalness: 0.05 });

  const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.45, 2.45), lowerHullMat);
  lowerHull.position.y = -0.55;
  shipGroup.add(lowerHull);

  const upperHull = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.58, 2.55), upperHullMat);
  upperHull.position.y = -0.05;
  shipGroup.add(upperHull);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.08, 2.38), deckMat);
  deck.position.y = 0.27;
  shipGroup.add(deck);

  // Tapered Bow + Bulbous Bow
  const bow = new THREE.Mesh(new THREE.ConeGeometry(1.28, 2.1, 4), upperHullMat);
  bow.rotation.z = -Math.PI / 2;
  bow.rotation.x = Math.PI / 4;
  bow.scale.set(0.75, 1, 1.42);
  bow.position.set(4.85, -0.06, 0);
  shipGroup.add(bow);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), lowerHullMat);
  bulb.scale.set(1.6, 0.85, 0.85);
  bulb.position.set(4.5, -0.55, 0);
  shipGroup.add(bulb);

  // Multi-tier Stern Wheelhouse Superstructure
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe8e4dc, roughness: 0.55, metalness: 0.08 });
  const towerBase = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 2.05), whiteMat);
  towerBase.position.set(-2.95, 0.88, 0);
  shipGroup.add(towerBase);

  const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 2.55), whiteMat);
  bridgeDeck.position.set(-2.92, 1.65, 0);
  shipGroup.add(bridgeDeck);

  const cabinWindow = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.24, 2.25),
    new THREE.MeshStandardMaterial({ color: 0xf2d874, emissive: 0x6b5612, roughness: 0.2 })
  );
  cabinWindow.position.set(-2.42, 1.68, 0);
  shipGroup.add(cabinWindow);

  // Funnel / Smokestack + Radar Mast
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.85, 12), lowerHullMat);
  funnel.position.set(-3.35, 1.85, 0);
  shipGroup.add(funnel);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.9, 8), upperHullMat);
  mast.position.set(-2.9, 2.35, 0);
  shipGroup.add(mast);

  // 12 Interactive Cargo / Vehicle Container Bays (3 tiers x 4 columns)
  bayMeshes = [];
  for (let i = 0; i < 12; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const mat = new THREE.MeshStandardMaterial({ color: 0x79a2c6, roughness: 0.42, metalness: 0.18 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.5, 0.72), mat);
    mesh.position.set(-1.35 + col * 1.35, 0.56 + row * 0.54, (row % 2 === 0 ? 0.45 : -0.45));
    mesh.userData = { bayIndex: i };
    shipGroup.add(mesh);
    bayMeshes.push(mesh);
  }

  // Waterline reference ring (180° arc indicator)
  const arcPts = [];
  for (let a = -Math.PI / 2; a <= Math.PI / 2; a += 0.08) {
    arcPts.push(new THREE.Vector3(Math.sin(a) * 4.8, -0.75, Math.cos(a) * 2.2));
  }
  const arcGeo = new THREE.BufferGeometry().setFromPoints(arcPts);
  const arcLine = new THREE.Line(arcGeo, new THREE.LineBasicMaterial({ color: 0x406aaf, transparent: true, opacity: 0.55 }));
  shipScene.add(arcLine);

  // Pointer drag for 180-degree rotation
  let dragging = false;
  let lastX = 0;
  let moved = 0;
  canvas.addEventListener('pointerdown', e => {
    dragging = true;
    lastX = e.clientX;
    moved = 0;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    moved += Math.abs(dx);
    shipTargetYaw = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, shipTargetYaw + dx * 0.008));
    $('#shipAngle').value = Math.round((shipTargetYaw * 180) / Math.PI);
  });
  canvas.addEventListener('pointerup', e => {
    dragging = false;
    if (moved < 6) pickShipBay(e);
  });

  $('#shipPlaceholder').classList.add('ready');
  animateShip();
}

function pickShipBay(e) {
  if (!shipRenderer || !shipCamera) return;
  const rect = $('#ship3d').getBoundingClientRect();
  const mouse = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  const ray = new THREE.Raycaster();
  ray.setFromCamera(mouse, shipCamera);
  const hits = ray.intersectObjects(bayMeshes);
  if (hits.length) {
    selectBay(hits[0].object.userData.bayIndex, true);
  }
}

function syncShipBays() {
  if (!bayMeshes.length || !OV) return;
  const vehicles = OV.risk || [];
  bayMeshes.forEach((mesh, idx) => {
    const v = vehicles[idx];
    mesh.userData.vehicle = v || null;
    if (!v) {
      mesh.material.color.setHex(0x334155);
      mesh.material.emissive.setHex(0x000000);
    } else if (v.risk >= 0.7) {
      mesh.material.color.setHex(0xe86b79);
      mesh.material.emissive.setHex(idx === selectedBayIdx ? 0x55111a : 0x22070a);
    } else if (v.risk >= 0.4) {
      mesh.material.color.setHex(0xcbbba9);
      mesh.material.emissive.setHex(idx === selectedBayIdx ? 0x3b332a : 0x000000);
    } else {
      mesh.material.color.setHex(0x79a2c6);
      mesh.material.emissive.setHex(idx === selectedBayIdx ? 0x1e3345 : 0x000000);
    }
    mesh.scale.setScalar(idx === selectedBayIdx ? 1.09 : 1.0);
  });
  const total = Math.max(1, Math.min(12, vehicles.length || 12));
  $('#bayCounter').textContent = `${(selectedBayIdx % total) + 1} / ${total}`;
}

function selectBay(idx, openSheet = false) {
  const countMax = Math.max(1, Math.min(12, OV?.risk?.length || 12));
  selectedBayIdx = ((idx % countMax) + countMax) % countMax;
  syncShipBays();
  const v = OV?.risk?.[selectedBayIdx];
  if (openSheet && v) openVehicleSheet(v);
}

function updateShipTheme() {
  if (!shipScene) return;
  syncShipBays();
}

function resizeShip() {
  if (!shipRenderer || !shipCamera) return;
  const stage = $('#carrierStage');
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  if (!w || !h) return;
  shipCamera.aspect = w / h;
  shipCamera.updateProjectionMatrix();
  shipRenderer.setSize(w, h, false);
}

function animateShip(t = 0) {
  requestAnimationFrame(animateShip);
  if (!shipRenderer || !shipGroup || ACTIVE_TAB !== 'command') return;
  shipCurrentYaw += (shipTargetYaw - shipCurrentYaw) * 0.12;
  shipCurrentZoom += (shipTargetZoom - shipCurrentZoom) * 0.12;
  shipGroup.rotation.y = shipCurrentYaw;
  shipGroup.rotation.z = Math.sin(t / 1800) * 0.014;
  shipGroup.position.y = Math.sin(t / 1300) * 0.04;
  shipCamera.position.z = shipCurrentZoom;
  shipRenderer.render(shipScene, shipCamera);
}

$('#shipAngle').oninput = e => {
  shipTargetYaw = (Number(e.target.value) * Math.PI) / 180;
};
$('#zoomIn').onclick = () => { shipTargetZoom = Math.max(7.5, shipTargetZoom - 1.4); };
$('#zoomOut').onclick = () => { shipTargetZoom = Math.min(16.5, shipTargetZoom + 1.4); };
$('#prevBay').onclick = () => selectBay(selectedBayIdx - 1, true);
$('#nextBay').onclick = () => selectBay(selectedBayIdx + 1, true);
window.addEventListener('resize', resizeShip);
initShip3D();

// ============================================================================
// 2. Interactive Regional India Map (Real Data from /api/overview)
// ============================================================================
const GEO = {
  Delhi: [77.2, 28.6],
  Mumbai: [72.88, 19.08],
  Pune: [73.86, 18.52],
  Hyderabad: [78.49, 17.39],
  Bengaluru: [77.59, 12.97],
  Chennai: [80.27, 13.08]
};
const INDIA_POLY = [
  [73.9, 32.8], [75.8, 34.4], [77.6, 35.4], [79.4, 33.8], [78.8, 31.6], [80.4, 30.2],
  [81.2, 28.9], [83.6, 27.6], [86.5, 26.8], [88.2, 27.8], [89.8, 26.8], [92.1, 27.6],
  [94.8, 28.4], [96.9, 27.9], [95.4, 26.1], [94.3, 24.1], [92.8, 22.8], [91.5, 23.6],
  [89.9, 25.1], [88.9, 22.1], [87.9, 21.6], [86.8, 20.6], [85.2, 19.3], [83.4, 17.7],
  [82.2, 16.6], [80.4, 15.6], [80.3, 13.1], [79.8, 11.2], [79.3, 9.2], [77.6, 8.1],
  [76.4, 9.6], [75.5, 11.8], [74.4, 14.3], [73.4, 16.5], [72.8, 19.1], [72.6, 21.1],
  [71.5, 20.8], [69.7, 22.3], [68.4, 23.6], [70.2, 24.4], [70.6, 26.8], [72.2, 28.4],
  [73.8, 30.2]
];
const ROUTES = [
  ['Delhi', 'Mumbai'], ['Mumbai', 'Pune'], ['Pune', 'Hyderabad'],
  ['Hyderabad', 'Bengaluru'], ['Bengaluru', 'Chennai'], ['Delhi', 'Hyderabad']
];
let CITY_NODES = [];

function drawRadar(t) {
  requestAnimationFrame(drawRadar);
  const c = $('#radar');
  if (!OV || !c.clientWidth || ACTIVE_TAB !== 'command') return;

  const [x, w, h] = fit(c);
  const cs = getComputedStyle(document.documentElement);
  const ink = cs.getPropertyValue('--ink').trim();
  const mut = cs.getPropertyValue('--mut').trim();
  const primary = cs.getPropertyValue('--primary').trim();
  const bad = cs.getPropertyValue('--bad').trim();
  const accent = cs.getPropertyValue('--accent').trim();

  const proj = (lo, la) => [
    w * 0.48 + (lo - 81.5) * (Math.min(w, h) / 31),
    h * 0.51 - (la - 21.8) * (Math.min(w, h) / 29)
  ];

  // Subtle lat/lon graticule
  x.strokeStyle = mut + '22';
  x.lineWidth = 1;
  for (let lon = 70; lon <= 95; lon += 5) {
    const [gx] = proj(lon, 20);
    x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, h); x.stroke();
  }
  for (let lat = 10; lat <= 35; lat += 5) {
    const [, gy] = proj(80, lat);
    x.beginPath(); x.moveTo(0, gy); x.lineTo(w, gy); x.stroke();
  }

  // India coastline
  x.beginPath();
  INDIA_POLY.forEach(([lo, la], i) => {
    const [px, py] = proj(lo, la);
    if (i === 0) x.moveTo(px, py);
    else x.lineTo(px, py);
  });
  x.closePath();
  x.fillStyle = primary + '26';
  x.fill();
  x.strokeStyle = primary + '88';
  x.lineWidth = 1.6;
  x.stroke();

  // Highway corridors between hubs
  x.save();
  x.setLineDash([4, 4]);
  x.strokeStyle = mut + '55';
  x.lineWidth = 1.2;
  ROUTES.forEach(([a, b]) => {
    const [x1, y1] = proj(...GEO[a]);
    const [x2, y2] = proj(...GEO[b]);
    x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke();
  });
  x.restore();

  // Radar sweep centered on fleet centroid
  const [cx, cy] = proj(77.5, 19.5);
  const R = Math.min(w, h) * 0.42;
  const a = t / 1500;
  x.beginPath();
  x.moveTo(cx, cy);
  x.arc(cx, cy, R, a - 0.35, a);
  x.closePath();
  x.fillStyle = primary + '22';
  x.fill();

  const mx = Math.max(1, ...Object.values(OV.cities));
  CITY_NODES = [];
  for (const [name, [lo, la]] of Object.entries(GEO)) {
    const [px, py] = proj(lo, la);
    const countVal = OV.cities[name] || 0;
    const hot = OV.outbreaks.some(o => o.city === name);
    const selected = ACTIVE_CITY === name;
    const r = 5 + 9 * (countVal / mx);
    CITY_NODES.push({ name, px, py, r: r + 10 });

    if (hot) {
      const p = (t / 1000) % 1;
      x.beginPath();
      x.arc(px, py, r + p * 24, 0, Math.PI * 2);
      x.strokeStyle = bad;
      x.globalAlpha = 1 - p;
      x.lineWidth = 2;
      x.stroke();
      x.globalAlpha = 1;
    }

    x.beginPath();
    x.arc(px, py, r, 0, Math.PI * 2);
    x.fillStyle = hot ? bad : (selected ? accent : primary);
    x.fill();

    if (selected) {
      x.beginPath();
      x.arc(px, py, r + 4, 0, Math.PI * 2);
      x.strokeStyle = ink;
      x.lineWidth = 2;
      x.stroke();
    }

    x.fillStyle = ink;
    x.font = '600 12.5px system-ui, sans-serif';
    const left = name === 'Mumbai' || name === 'Bengaluru';
    x.textAlign = left ? 'right' : 'left';
    x.fillText(`${name} (${countVal})`, px + (left ? -r - 7 : r + 7), py + (name === 'Pune' ? 14 : 4));
  }
}
requestAnimationFrame(drawRadar);

$('#radar').onclick = e => {
  const rect = e.target.getBoundingClientRect();
  const mx = e.clientX - rect.left;
  const my = e.clientY - rect.top;
  const hit = CITY_NODES.find(n => Math.hypot(n.px - mx, n.py - my) <= n.r);
  if (hit) {
    ACTIVE_CITY = ACTIVE_CITY === hit.name ? null : hit.name;
    renderRiskTable();
  }
};

// ============================================================================
// 3. Swipe-to-dismiss Detail Sheet
// ============================================================================
function openVehicleSheet(v) {
  $('#sheetTitle').textContent = `${v.vehicle} (${v.city})`;
  $('#sheetBody').innerHTML = `
    <p class="sub">Composite vehicle risk score: <strong class="num">${(v.risk * 100).toFixed(0)}%</strong></p>
    <h3>Open unrepaired faults</h3>
    <p>${v.open.length ? v.open.map(esc).join(', ') : 'None recorded'}</p>
    <div class="action-row" style="margin-top:16px">
      <button type="button" class="cta" id="askAboutVeh">Ask fleet Q&A</button>
      <button type="button" class="ghost" id="searchVeh">Search records</button>
    </div>
  `;
  $('#askAboutVeh').onclick = () => {
    closeSheet();
    show('ask');
    ask(`What are the open faults and repair advice for ${v.vehicle}?`);
  };
  $('#searchVeh').onclick = () => {
    closeSheet();
    show('search');
    $('#q').value = v.vehicle;
    $('#sform').requestSubmit();
  };
  $('#sheetBackdrop').hidden = false;
  $('#detailSheet').style.transform = 'translateY(0)';
}

function closeSheet() {
  $('#sheetBackdrop').hidden = true;
}
$('#closeSheet').onclick = closeSheet;
$('#sheetBackdrop').onclick = e => {
  if (e.target === $('#sheetBackdrop')) closeSheet();
};

// Touch / Pointer swipe-to-dismiss on sheet
(function initSheetSwipe() {
  const sheet = $('#detailSheet');
  let startY = 0;
  let dy = 0;
  let active = false;

  sheet.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    active = true;
    startY = e.clientY;
    dy = 0;
    sheet.style.transition = 'none';
  });
  window.addEventListener('pointermove', e => {
    if (!active) return;
    dy = Math.max(0, e.clientY - startY);
    sheet.style.transform = `translateY(${dy}px)`;
  });
  window.addEventListener('pointerup', () => {
    if (!active) return;
    active = false;
    sheet.style.transition = '';
    if (dy > 90) closeSheet();
    else sheet.style.transform = 'translateY(0)';
  });
})();

// ============================================================================
// 4. NLP X-ray, Galaxy, Search, Ask, Review, Lab
// ============================================================================
const EX = [
  'Engine becomes hot after travelling 50 km on TLX-01620 in Chennai',
  'gaadi bahut garam ho rahi hai, brake nahi lag raha',
  'No overheating observed. Coolant leakage found',
  'Reefer temperature 12 degC with vaccine load in Pune',
  'Radiator replaced on KA-01-AB-1234',
  'Delivery delayed because truck broke down, call 9876543210',
  'Something feels odd with the vehicle'
];
$('#examples').innerHTML = EX.map((e, i) => `<button type="button" data-i="${i}">${esc(e.slice(0, 38))}…</button>`).join('');
$('#examples').onclick = e => {
  const b = e.target.closest('button[data-i]');
  if (b) { $('#text').value = EX[b.dataset.i]; analyse(); }
};
$('#run').onclick = () => analyse();

function highlight(a) {
  let h = esc(a.normalised);
  for (const f of a.faults) {
    if (f.source === 'rule') {
      const ev = esc(f.evidence);
      h = h.replace(ev, `<mark>${ev}</mark>`);
    }
  }
  return h;
}

const item = r => `
  <div class="item">
    <div><strong class="${r.priority}">${r.priority}</strong> · ${esc(r.text)}</div>
    <div class="msg-meta">${esc(r.city)} · Record #${r.id}${r.score ? ' · Match ' + r.score : ''}</div>
  </div>
`;

async function analyse() {
  $('#xerr').textContent = '';
  $('#run').disabled = true;
  $('#pipe').innerHTML = '<div class="surface skeleton"></div>';
  try {
    const a = await api('analyse', { text: $('#text').value });
    const step = (title, body) => `<div class="surface"><h2>${title}</h2>${body}</div>`;
    const faults = a.faults.map(f =>
      `<p><span class="status-dot" style="background:${color(f.code)}"></span><strong>${esc(f.label)}</strong> · ${f.status} · ${f.source} <span class="num">${(f.confidence * 100).toFixed(0)}%</span></p>`
    ).join('') || '<p class="sub">No fault recognised. Routed to human review rather than guessed.</p>';

    $('#pipe').innerHTML =
      step('Normalised text', `<p>${highlight(a)}</p><p class="math">${a.corrections.map(esc).join(' · ') || 'No spelling corrections'}</p>`) +
      step('Fault classification', faults +
        (a.impacts.length ? `<p class="sub">Impacts: ${a.impacts.join(', ')}</p>` : '') +
        '<h3>Statistical model probabilities</h3>' +
        a.model_probabilities.map(m =>
          `<div class="bar"><span>${esc(META.faults[m.code] || 'No fault')}</span><span class="bar-track"><i class="bar-fill" style="width:${(m.p * 100).toFixed(1)}%"></i></span><b class="num">${(m.p * 100).toFixed(0)}%</b></div>`
        ).join('')
      ) +
      step('Extracted entities', Object.entries(a.entities).map(([k, v]) => `<p><strong>${k}:</strong> ${v.map(esc).join(', ')}</p>`).join('') || '<p class="sub">No vehicle, city, or readings found.</p>') +
      step('Severity score', `<p><strong class="${a.priority}">${a.priority} · <span class="num">${(a.severity * 100).toFixed(0)}%</span></strong></p><p class="math">${a.severity_terms.length ? 'S = 1 − ' + a.severity_terms.map(t => `(1−${t.weight} ${esc(t.factor)})`).join(' · ') : 'No live fault'}</p>`) +
      step('Recommended action', Object.entries(a.manual).map(([c, s]) =>
        `<h3>${esc(META.faults[c])}: sample procedure</h3><p>${s.map((x, i) => `${i + 1}. ${esc(x)}`).join('<br>')}</p>` +
        (a.advice[c] || []).map(r => `<p class="math">${esc(r.action)}: ${r.success}/${r.total} held · Wilson ${r.confidence}</p>`).join('')
      ).join('') || '<p class="sub">No action needed.</p>') +
      step('Similar historical incidents', a.similar.map(item).join('') || '<p class="sub">No similar records.</p>');
    PROBE = null;
  } catch (e) {
    $('#pipe').innerHTML = '';
    $('#xerr').textContent = e.message;
  } finally {
    $('#run').disabled = false;
  }
}

$('#save').onclick = async () => {
  try {
    await api('records', { text: $('#text').value });
    showToast('Record saved to fleet database');
  } catch (e) {
    $('#xerr').textContent = e.message;
  }
};

$('#voice').onclick = () => {
  const S = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!S) return ($('#xerr').textContent = 'Speech recognition is not supported in this browser.');
  const r = new S();
  r.lang = 'en-IN';
  r.onresult = e => { $('#text').value = e.results[0][0].transcript; analyse(); };
  r.onerror = e => { $('#xerr').textContent = 'Microphone error: ' + e.error; };
  r.start();
};

// Galaxy with clickable component isolation
async function loadGalaxy() {
  await swr('galaxy', 'galaxy', d => { STARS = d.points || []; });
}

$('#legend').onclick = e => {
  const btn = e.target.closest('button[data-fc]');
  if (!btn) return;
  const code = btn.dataset.fc;
  GALAXY_FILTER = GALAXY_FILTER === code ? null : code;
  $('#legend').querySelectorAll('.legend-item').forEach(b => b.classList.toggle('on', b.dataset.fc === GALAXY_FILTER));
  $('#galaxyReset').hidden = !GALAXY_FILTER;
  const matchCount = GALAXY_FILTER ? STARS.filter(s => s.code === GALAXY_FILTER).length : STARS.length;
  $('#tip').textContent = GALAXY_FILTER
    ? `Showing ${matchCount} records for ${META.faults[GALAXY_FILTER]}`
    : 'Hover a point to inspect its record or click any fault below to isolate it';
};

$('#galaxyReset').onclick = () => {
  GALAXY_FILTER = null;
  $('#legend').querySelectorAll('.legend-item').forEach(b => b.classList.remove('on'));
  $('#galaxyReset').hidden = true;
  $('#tip').textContent = 'Hover a point to inspect its record or click any fault below to isolate it';
};

function drawStars(t) {
  requestAnimationFrame(drawStars);
  const c = $('#stars');
  if (!c.clientWidth || !STARS.length || ACTIVE_TAB !== 'galaxy') return;
  const [x, w, h] = fit(c);
  const cs = getComputedStyle(document.documentElement);
  const ink = cs.getPropertyValue('--ink').trim();

  STARS.forEach((p, i) => {
    p.px = w / 2 + p.x * w * 0.45 + Math.sin(t / 1100 + i) * 1.2;
    p.py = h / 2 - p.y * h * 0.45 + Math.cos(t / 1300 + i) * 1.2;
    const active = !GALAXY_FILTER || p.code === GALAXY_FILTER;
    x.globalAlpha = active ? 0.88 : 0.1;
    x.fillStyle = color(p.code);
    x.beginPath();
    x.arc(p.px, p.py, active && GALAXY_FILTER ? 4 : 3, 0, Math.PI * 2);
    x.fill();
  });
  x.globalAlpha = 1;

  if (PROBE) {
    const k = Math.min((t - PROBE.t) / 700, 1);
    const px = w / 2 + PROBE.x * w * 0.45 * k;
    const py = h / 2 - PROBE.y * h * 0.45 * k;
    x.strokeStyle = ink;
    x.lineWidth = 1.5;
    x.beginPath();
    x.moveTo(w / 2, h / 2);
    x.lineTo(px, py);
    x.stroke();
    x.beginPath();
    x.arc(px, py, 8 + 2.5 * Math.sin(t / 160), 0, Math.PI * 2);
    x.stroke();
  }
}
requestAnimationFrame(drawStars);

$('#stars').onmousemove = e => {
  const r = e.target.getBoundingClientRect();
  const mx = e.clientX - r.left;
  const my = e.clientY - r.top;
  const p = STARS.find(pt => Math.hypot(pt.px - mx, pt.py - my) < 6);
  if (p) $('#tip').textContent = p.text;
};

$('#probe').onkeydown = async e => {
  if (e.key !== 'Enter' || !e.target.value.trim()) return;
  try {
    const a = await api('analyse', { text: e.target.value });
    PROBE = {
      x: Math.max(-1, Math.min(1, a.position[0])),
      y: Math.max(-1, Math.min(1, a.position[1])),
      t: performance.now()
    };
    $('#tip').textContent = a.faults.map(f => f.label).join(', ') || 'Unrecognised';
  } catch (err) {
    showToast(err.message);
  }
};

// Search
$('#sform').onsubmit = async e => {
  e.preventDefault();
  $('#results').innerHTML = '<div class="skeleton"></div>';
  try {
    const r = await api('search', { query: $('#q').value });
    $('#results').innerHTML = r.results.map(item).join('') || '<p class="sub">No matching records.</p>';
  } catch (err) {
    $('#results').innerHTML = `<p class="err">${esc(err.message)}</p>`;
  }
};

// Ask Q&A
const ASKS = [
  'Any outbreaks?',
  'How many brake faults in Pune in the last 30 days?',
  'Which vehicles need attention in Chennai?',
  'How to fix coolant leak?',
  'Most common faults this week',
  'Who won the cricket match?'
];
$('#asks').innerHTML = ASKS.map(a => `<button type="button">${esc(a)}</button>`).join('');
$('#asks').onclick = e => {
  const b = e.target.closest('button');
  if (b) ask(b.textContent);
};
$('#aform').onsubmit = e => {
  e.preventDefault();
  ask($('#aq').value);
  $('#aq').value = '';
};

async function ask(q) {
  const add = (html, cls = '') => {
    const d = document.createElement('div');
    d.className = 'msg ' + cls;
    d.innerHTML = html;
    $('#chat').append(d);
    d.scrollIntoView({ block: 'nearest' });
  };
  add(esc(q), 'me');
  try {
    const r = await api('ask', { question: q });
    add(`<p>${esc(r.answer)}</p><div class="msg-meta">Scope: ${esc(r.scope)}</div>${r.citations.map(item).join('')}`);
  } catch (err) {
    add(esc(err.message), 'err');
  }
}

// Optimistic Review Queue with Undo Toast
async function loadReview() {
  $('#queue').innerHTML = '<div class="skeleton"></div>';
  await swr('review', 'review', ({ items }) => renderReviewItems(items));
}

function renderReviewItems(items) {
  const opts = '<option value="NONE">No fault</option>' +
    Object.entries(META.faults || {}).map(([c, l]) => `<option value="${c}">${esc(l)}</option>`).join('');
  $('#queue').innerHTML = items.map(r => `
    <div class="item" data-rid="${r.id}">
      <p>${esc(r.text)}</p>
      <div class="inline-form admin" style="margin-top:8px">
        <select data-id="${r.id}">${opts}</select>
        <button type="button" class="cta" data-b="${r.id}">Confirm label</button>
      </div>
    </div>
  `).join('') || '<p class="sub">Review queue is empty.</p>';
}

$('#queue').onclick = async e => {
  const btn = e.target.closest('button[data-b]');
  if (!btn) return;
  const id = btn.dataset.b;
  const row = btn.closest('.item');
  const label = $(`select[data-id="${id}"]`).value;

  // Optimistic removal
  row.hidden = true;
  let cancelled = false;
  const timer = setTimeout(async () => {
    if (cancelled) return;
    try {
      await api('review/' + id, { label });
      await loadReview();
    } catch (err) {
      row.hidden = false;
      showToast(err.message);
    }
  }, 3500);

  showToast(`Labelled #${id} as ${META.faults[label] || 'No fault'}`, 'Undo', () => {
    cancelled = true;
    clearTimeout(timer);
    row.hidden = false;
  }, 3500);
};

// Lab ROI & CSV upload
function roi() {
  const n = +$('#r1').value;
  const s = +$('#r2').value;
  const p = +$('#r3').value;
  const h = (n * s) / 3600;
  const save = (h * p) / 100;
  $('#v1').textContent = n.toLocaleString('en-IN');
  $('#v2').textContent = s + 's';
  $('#v3').textContent = p + '%';
  $('#roi').innerHTML = `<p class="math">${n} × ${s}s = ${h.toFixed(1)} h/day · saved ${save.toFixed(1)} h/day ≈ ${(save / 8).toFixed(1)} supervisor shifts</p>`;
}
['r1', 'r2', 'r3'].forEach(i => { $('#' + i).oninput = roi; });
roi();

$('#up').onclick = async () => {
  const f = $('#file').files[0];
  if (!f) return ($('#upmsg').textContent = 'Choose a CSV file first.');
  const d = new FormData();
  d.append('file', f);
  $('#upmsg').textContent = 'Uploading and indexing…';
  try {
    const r = await api('upload', d);
    $('#upmsg').textContent = `Added ${r.added} records (${r.skipped} skipped).`;
    loadCommand();
  } catch (err) {
    $('#upmsg').textContent = err.message;
  }
};

// ============================================================================
// 5. About Tab: Live System Architecture Workflow (Play/Pause + Expand)
// ============================================================================
let wfPlaying = true;

function updateWorkflowTelemetry() {
  const el = $('#wfStats');
  if (!el) return;
  const total = OV ? OV.total.toLocaleString('en-IN') : '-';
  const inc = OV ? OV.incidents.toLocaleString('en-IN') : '-';
  const lat = API_LATENCY_MS !== null ? `${API_LATENCY_MS} ms` : '-';
  el.textContent = `Live telemetry: ${total} records · ${inc} active incidents · ${lat} API round-trip`;
}

$('#wfPlayPause').onclick = () => {
  wfPlaying = !wfPlaying;
  $('#wfPlayPause').textContent = wfPlaying ? '⏸' : '▶';
};

$('#wfExpand').onclick = () => {
  $('#workflowPanel').classList.toggle('expanded');
};

function drawWorkflow(t) {
  requestAnimationFrame(drawWorkflow);
  const c = $('#workflowCanvas');
  if (!c || !c.clientWidth || ACTIVE_TAB !== 'about') return;
  const [x, w, h] = fit(c);
  const cs = getComputedStyle(document.documentElement);
  const surface = cs.getPropertyValue('--surface').trim();
  const ink = cs.getPropertyValue('--ink').trim();
  const mut = cs.getPropertyValue('--mut').trim();
  const primary = cs.getPropertyValue('--primary').trim();
  const accent = cs.getPropertyValue('--accent').trim();
  const ok = cs.getPropertyValue('--ok').trim();

  x.clearRect(0, 0, w, h);

  const nodes = [
    { x: w * 0.12, y: h * 0.5, title: 'Frontend UI', sub: '3D Carrier & Map', kind: 'ui', color: primary },
    { x: w * 0.36, y: h * 0.5, title: 'Flask API', sub: 'REST & Auth', kind: 'api', color: primary },
    { x: w * 0.61, y: h * 0.28, title: 'NLP & ML', sub: 'Rules + LogReg', kind: 'nlp', color: accent },
    { x: w * 0.61, y: h * 0.72, title: 'Analytics', sub: 'Poisson + BM25', kind: 'ana', color: accent },
    { x: w * 0.87, y: h * 0.5, title: 'SQLite DB', sub: `${OV ? OV.total : '…'} records`, kind: 'db', color: ok }
  ];

  const edges = [
    [0, 1], [1, 2], [1, 3], [2, 4], [3, 4]
  ];

  const phase = wfPlaying ? (t / 1400) % 1 : 0.35;

  // Dashed arrows + live signal dots
  edges.forEach(([a, b], idx) => {
    const n1 = nodes[a];
    const n2 = nodes[b];
    x.save();
    x.setLineDash([6, 6]);
    x.strokeStyle = mut;
    x.lineWidth = 1.6;
    x.beginPath();
    x.moveTo(n1.x, n1.y);
    x.lineTo(n2.x, n2.y);
    x.stroke();
    x.restore();

    const p = (phase + idx * 0.18) % 1;
    const dx = n1.x + (n2.x - n1.x) * p;
    const dy = n1.y + (n2.y - n1.y) * p;
    x.beginPath();
    x.arc(dx, dy, 5, 0, Math.PI * 2);
    x.fillStyle = ok;
    x.fill();
  });

  function drawStageIcon(kind, cx, cy, col) {
    x.save();
    x.strokeStyle = col;
    x.fillStyle = col;
    x.lineWidth = 1.8;
    x.lineCap = 'round';
    x.lineJoin = 'round';
    if (kind === 'ui') {
      x.strokeRect(cx - 14, cy - 11, 28, 20);
      x.beginPath(); x.moveTo(cx - 14, cy - 5); x.lineTo(cx + 14, cy - 5); x.stroke();
      x.beginPath(); x.moveTo(cx - 6, cy + 13); x.lineTo(cx + 6, cy + 13); x.stroke();
    } else if (kind === 'api') {
      x.strokeRect(cx - 13, cy - 12, 26, 10);
      x.strokeRect(cx - 13, cy + 2, 26, 10);
      x.beginPath(); x.arc(cx - 7, cy - 7, 1.5, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.arc(cx - 7, cy + 7, 1.5, 0, Math.PI * 2); x.fill();
    } else if (kind === 'nlp') {
      x.beginPath();
      x.arc(cx - 9, cy - 5, 3, 0, Math.PI * 2);
      x.arc(cx - 9, cy + 7, 3, 0, Math.PI * 2);
      x.arc(cx + 9, cy + 1, 3.5, 0, Math.PI * 2);
      x.stroke();
      x.beginPath();
      x.moveTo(cx - 6, cy - 4); x.lineTo(cx + 6, cy + 1);
      x.moveTo(cx - 6, cy + 6); x.lineTo(cx + 6, cy + 1);
      x.stroke();
    } else if (kind === 'ana') {
      x.beginPath();
      x.moveTo(cx - 12, cy + 9); x.lineTo(cx - 12, cy - 10);
      x.moveTo(cx - 12, cy + 9); x.lineTo(cx + 12, cy + 9);
      x.stroke();
      x.fillRect(cx - 7, cy + 1, 4, 8);
      x.fillRect(cx - 1, cy - 5, 4, 14);
      x.fillRect(cx + 5, cy - 9, 4, 18);
    } else if (kind === 'db') {
      x.beginPath(); x.ellipse(cx, cy - 8, 12, 4.5, 0, 0, Math.PI * 2); x.stroke();
      x.beginPath(); x.moveTo(cx - 12, cy - 8); x.lineTo(cx - 12, cy + 8); x.stroke();
      x.beginPath(); x.moveTo(cx + 12, cy - 8); x.lineTo(cx + 12, cy + 8); x.stroke();
      x.beginPath(); x.ellipse(cx, cy + 8, 12, 4.5, 0, 0, Math.PI); x.stroke();
    }
    x.restore();
  }

  // Draw stage cards with crisp vector illustrations (no side stripe lines)
  const bw = Math.min(170, w * 0.19);
  const bh = 96;
  nodes.forEach(n => {
    x.fillStyle = surface;
    x.beginPath();
    x.roundRect(n.x - bw / 2, n.y - bh / 2, bw, bh, 12);
    x.fill();

    drawStageIcon(n.kind, n.x, n.y - 18, n.color);

    x.fillStyle = ink;
    x.font = '600 13px system-ui, sans-serif';
    x.textAlign = 'center';
    x.fillText(n.title, n.x, n.y + 16);

    x.fillStyle = mut;
    x.font = '11.5px system-ui, sans-serif';
    x.fillText(n.sub, n.x, n.y + 34);
  });
}
requestAnimationFrame(drawWorkflow);

// ============================================================================
// 6. Top Global Dashboard Search (Components, Vehicles, Cities, Faults, Records)
// ============================================================================
(function initGlobalSearch() {
  const input = $('#globalSearch');
  const drop = $('#globalSearchDrop');
  if (!input || !drop) return;

  const COMPONENTS = [
    { title: 'Fleet carrier inspection (3D)', type: 'Component', tab: 'command', el: '#comp-carrier' },
    { title: 'Regional outbreak map', type: 'Component', tab: 'command', el: '#comp-map' },
    { title: 'Fault reports over 30 days', type: 'Component', tab: 'command', el: '#comp-trends' },
    { title: 'Vehicles needing attention', type: 'Component', tab: 'command', el: '#comp-risk' },
    { title: 'NLP diagnostic X-ray', type: 'Section', tab: 'xray', el: '#comp-xray' },
    { title: 'Semantic fault galaxy', type: 'Section', tab: 'galaxy', el: '#comp-galaxy' },
    { title: 'Hybrid incident search', type: 'Section', tab: 'search', el: '#comp-search' },
    { title: 'Ask the fleet Q&A', type: 'Section', tab: 'ask', el: '#comp-ask' },
    { title: 'Supervisor review queue', type: 'Section', tab: 'review', el: '#comp-review' },
    { title: 'Supervisor time saved calculator', type: 'Component', tab: 'lab', el: '#comp-roi' },
    { title: 'Import real CSV records', type: 'Component', tab: 'lab', el: '#comp-upload' },
    { title: 'System architecture and live workflow', type: 'Section', tab: 'about', el: '#workflowPanel' }
  ];

  function buildIndex() {
    const list = [...COMPONENTS];
    for (const v of OV?.risk || []) {
      list.push({
        title: `${v.vehicle} (${v.city}) · ${(v.risk * 100).toFixed(0)}% risk`,
        type: 'Vehicle',
        run: () => { show('command'); openVehicleSheet(v); }
      });
    }
    for (const c of META?.cities || []) {
      list.push({
        title: c,
        type: 'City',
        run: () => {
          show('command');
          ACTIVE_CITY = c;
          renderRiskTable();
          $('#comp-risk')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }
    for (const [code, label] of Object.entries(META?.faults || {})) {
      list.push({
        title: label,
        type: 'Fault',
        run: () => {
          show('search');
          $('#q').value = label;
          $('#sform').requestSubmit();
        }
      });
    }
    return list;
  }

  function renderResults(q) {
    const ql = q.trim().toLowerCase();
    if (!ql) { drop.hidden = true; return; }
    const hits = buildIndex().filter(it => it.title.toLowerCase().includes(ql)).slice(0, 10);
    const searchAll = {
      title: `Search all incident records for "${q.trim()}"`,
      type: 'Incident search',
      run: () => {
        show('search');
        $('#q').value = q.trim();
        $('#sform').requestSubmit();
      }
    };
    const finalHits = [...hits, searchAll];
    drop.innerHTML = finalHits.map((h, i) => `
      <button type="button" class="search-hit" data-si="${i}">
        <span>${esc(h.title)}</span>
        <small>${esc(h.type)}</small>
      </button>
    `).join('');
    drop.hidden = false;
    drop.onclick = e => {
      const btn = e.target.closest('button[data-si]');
      if (!btn) return;
      const hit = finalHits[btn.dataset.si];
      drop.hidden = true;
      if (hit.run) hit.run();
      else {
        show(hit.tab);
        setTimeout(() => $(hit.el)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
    };
  }

  input.addEventListener('input', e => renderResults(e.target.value));
  input.addEventListener('focus', e => { if (e.target.value.trim()) renderResults(e.target.value); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && input.value.trim()) {
      e.preventDefault();
      drop.hidden = true;
      show('search');
      $('#q').value = input.value.trim();
      $('#sform').requestSubmit();
    } else if (e.key === 'Escape') {
      drop.hidden = true;
      input.blur();
    }
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#globalSearchWrap')) drop.hidden = true;
  });
})();

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeSheet();
    $('#notifBackdrop').hidden = true;
    $('#workflowPanel')?.classList.remove('expanded');
  }
});

// ============================================================================
// 9. Immediate Fault Classification, NL Classifier & Semantic Duplication
// ============================================================================
let instantTimer = null;
async function runInstant() {
  const text = ($('#instantText')?.value || '').trim();
  if (!text) return;
  $('#instantStatus').textContent = 'Analysing…';
  try {
    const a = await api('analyse', { text });
    $('#instantStatus').textContent = `${a.priority} · ${(a.severity * 100).toFixed(0)}% severity`;

    const faultHtml = a.faults.map(f => `
      <p><span class="status-dot" style="background:${color(f.code)}"></span><strong>${esc(f.label)}</strong> (${f.status}, ${(f.confidence * 100).toFixed(0)}%)</p>
    `).join('') || '<p class="sub">No rule match. Routed to NL classifier and review queue.</p>';

    const nlHtml = a.model_probabilities.slice(0, 4).map(m => `
      <div class="bar">
        <span>${esc(META.faults[m.code] || 'No fault')}</span>
        <span class="bar-track"><i class="bar-fill" style="width:${(m.p * 100).toFixed(1)}%"></i></span>
        <b class="num">${(m.p * 100).toFixed(0)}%</b>
      </div>
    `).join('');

    const dupHtml = a.similar.slice(0, 3).map(s => `
      <p><strong>${esc(s.city)}</strong> (#${s.id}, match ${s.score}): ${esc(s.text.slice(0, 72))}…</p>
    `).join('') || '<p class="sub">No semantic duplicates found.</p>';

    $('#instantOut').innerHTML = `
      <div class="instant-box">
        <h3>Fault classification</h3>
        ${faultHtml}
        <p class="math">Priority ${a.priority} · ${a.impacts.join(', ') || 'No operational impact'}</p>
      </div>
      <div class="instant-box">
        <h3>NL classifier (logistic regression)</h3>
        ${nlHtml}
      </div>
      <div class="instant-box">
        <h3>Semantic duplication analysis</h3>
        ${dupHtml}
        <p class="math">${OV ? OV.duplicates : 0} total duplicates merged in fleet</p>
      </div>
    `;
  } catch (e) {
    $('#instantStatus').textContent = e.message;
  }
}

$('#instantRun')?.addEventListener('click', runInstant);
$('#instantText')?.addEventListener('input', () => {
  clearTimeout(instantTimer);
  instantTimer = setTimeout(runInstant, 280);
});

// ============================================================================
// 10. Live Notifications & Web Audio Buzzer
// ============================================================================
function playBuzzer() {
  if (!BUZZER_ON) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.18].forEach((delay, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 780 : 980, ctx.currentTime + delay);
      gain.gain.setValueAtTime(0.08, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + 0.15);
    });
  } catch {}
}

function renderNotifs() {
  const dot = $('#notifCount');
  if (NOTIFS.length) {
    dot.textContent = NOTIFS.length;
    dot.hidden = false;
  } else {
    dot.hidden = true;
  }
  $('#notifList').innerHTML = NOTIFS.map((n, idx) => `
    <div class="notif-item" data-ni="${idx}">
      <strong><span class="status-dot" style="background:${n.level === 'info' ? 'var(--primary)' : 'var(--bad)'}"></span>${esc(n.title)}</strong>
      <p class="sub">${esc(n.body)}</p>
    </div>
  `).join('') || '<p class="sub">No active notifications.</p>';
}

async function pollNotifications() {
  try {
    const [ov, rev] = await Promise.all([api('overview'), api('review')]);
    OV = ov;
    if (ACTIVE_TAB === 'command') renderOverview(ov);

    const items = [];
    for (const o of ov.outbreaks || []) {
      items.push({
        level: 'alert',
        title: `Outbreak alert: ${o.city} (${o.label})`,
        body: `${o.observed} reports vs ${o.expected} expected (${o.ratio}x). Click to inspect.`,
        run: () => {
          show('command');
          ACTIVE_CITY = o.city;
          renderRiskTable();
          $('#comp-map')?.scrollIntoView({ behavior: 'smooth' });
        }
      });
    }
    for (const v of (ov.risk || []).filter(r => r.risk >= 0.75).slice(0, 3)) {
      items.push({
        level: 'alert',
        title: `High risk vehicle: ${v.vehicle} (${v.city})`,
        body: `Risk ${(v.risk * 100).toFixed(0)}%. Open faults: ${v.open.join(', ')}`,
        run: () => { show('command'); openVehicleSheet(v); }
      });
    }
    if (rev.items?.length) {
      items.push({
        level: 'info',
        title: `${rev.items.length} complaints awaiting review`,
        body: 'Open Supervisor review queue to confirm labels and retrain.',
        run: () => show('review')
      });
    }

    const outbreakKey = (ov.outbreaks || []).map(o => `${o.city}:${o.observed}`).join('|');
    if (outbreakKey && outbreakKey !== LAST_OUTBREAK_KEY) {
      LAST_OUTBREAK_KEY = outbreakKey;
      playBuzzer();
      const first = ov.outbreaks[0];
      showToast(`Alert: ${first.city} ${first.label} outbreak (${first.ratio}x)`, 'Inspect', () => {
        show('command');
        ACTIVE_CITY = first.city;
        renderRiskTable();
      }, 5000);
    }

    NOTIFS = items;
    renderNotifs();
  } catch {}
}

$('#notifTrigger')?.addEventListener('click', () => {
  renderNotifs();
  $('#notifBackdrop').hidden = false;
});
$('#closeNotif')?.addEventListener('click', () => { $('#notifBackdrop').hidden = true; });
$('#notifBackdrop')?.addEventListener('click', e => {
  if (e.target === $('#notifBackdrop')) $('#notifBackdrop').hidden = true;
});
$('#notifList')?.addEventListener('click', e => {
  const row = e.target.closest('.notif-item[data-ni]');
  if (!row) return;
  const n = NOTIFS[row.dataset.ni];
  $('#notifBackdrop').hidden = true;
  n?.run?.();
});
$('#buzzerToggle')?.addEventListener('click', () => {
  BUZZER_ON = !BUZZER_ON;
  $('#buzzerToggle').textContent = BUZZER_ON ? 'Sound on' : 'Muted';
});

if (KEY) unlock().catch(() => {});

// ============================================================================
// 7. Verlet Physics Pull Cord (Light / Dark Mode Switch)
// ============================================================================
(function initPullCord() {
  const svg = $('#pullCordSvg');
  const wrap = $('#pullCordWrap');
  const cordLine = $('#cordLine');
  const cordHit = $('#cordHit');
  const cordBead = $('#cordBead');
  if (!svg || !cordLine || !cordHit || !cordBead) return;

  const WIDTH = 120;
  const HEIGHT = 136;
  const ANCHOR = { x: 82, y: 55 };
  const LINKS = 10;
  const LINK = 5.2;
  const STEP = 1 / 120;
  const GRAVITY = 1400;
  const DAMPING = 0.992;
  const MAX_SPEED = 4;
  const BEND_MIN = LINK * 1.9;
  const BEND_STIFFNESS = 0.8;
  const ITERATIONS = 14;
  const CLICK_PULL = 14;
  const MAX_STRETCH = 24;
  const REST_EPSILON = 0.015;
  const REST_STEPS = 24;

  const restXs = new Float64Array(LINKS + 1);
  const restYs = new Float64Array(LINKS + 1);
  for (let i = 0; i <= LINKS; i++) {
    restXs[i] = ANCHOR.x;
    restYs[i] = ANCHOR.y + i * LINK;
  }

  const s = {
    xs: Float64Array.from(restXs),
    ys: Float64Array.from(restYs),
    pxs: Float64Array.from(restXs),
    pys: Float64Array.from(restYs),
    raf: 0,
    last: 0,
    carry: 0,
    still: 0,
    held: -1,
    targetX: 0,
    targetY: 0,
    armed: true,
    reduceMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  };

  const damp = (d, max) => max * (1 - Math.exp(-d / max));

  function relax(a, b, length, bend) {
    const aFixed = a === 0 || a === s.held;
    const bFixed = b === s.held;
    if (aFixed && bFixed) return;
    const dx = s.xs[b] - s.xs[a];
    const dy = s.ys[b] - s.ys[a];
    const dist = Math.hypot(dx, dy) || 0.0001;
    if (bend && dist >= length) return;
    const diff = ((dist - length) / dist) * (bend ? BEND_STIFFNESS : 1);
    let wa = 0.5;
    if (aFixed) wa = 0;
    else if (bFixed) wa = 1;
    s.xs[a] += dx * diff * wa;
    s.ys[a] += dy * diff * wa;
    s.xs[b] -= dx * diff * (1 - wa);
    s.ys[b] -= dy * diff * (1 - wa);
  }

  function cordPath() {
    let d = `M${s.xs[0].toFixed(2)} ${s.ys[0].toFixed(2)}`;
    for (let i = 1; i < s.xs.length - 1; i++) {
      const mx = (s.xs[i] + s.xs[i + 1]) / 2;
      const my = (s.ys[i] + s.ys[i + 1]) / 2;
      d += ` Q${s.xs[i].toFixed(2)} ${s.ys[i].toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
    }
    const n = s.xs.length - 1;
    d += ` L${s.xs[n].toFixed(2)} ${s.ys[n].toFixed(2)}`;
    return d;
  }

  function draw() {
    const d = cordPath();
    cordLine.setAttribute('d', d);
    cordHit.setAttribute('d', d);
    const n = LINKS;
    const angle = (Math.atan2(s.xs[n] - s.xs[n - 1], s.ys[n] - s.ys[n - 1]) * 180) / Math.PI;
    cordBead.setAttribute('transform', `translate(${s.xs[n].toFixed(2)} ${s.ys[n].toFixed(2)}) rotate(${(-angle).toFixed(2)})`);
  }

  function step() {
    let moved = 0;
    for (let i = 1; i <= LINKS; i++) {
      if (i === s.held) continue;
      let vx = (s.xs[i] - s.pxs[i]) * DAMPING;
      let vy = (s.ys[i] - s.pys[i]) * DAMPING;
      const speed = Math.hypot(vx, vy);
      if (speed > MAX_SPEED) {
        vx *= MAX_SPEED / speed;
        vy *= MAX_SPEED / speed;
      }
      s.pxs[i] = s.xs[i];
      s.pys[i] = s.ys[i];
      s.xs[i] += vx;
      s.ys[i] += vy + GRAVITY * STEP * STEP;
      moved = Math.max(moved, Math.abs(vx) + Math.abs(vy));
    }
    if (s.held > 0) {
      const i = s.held;
      moved = Math.max(moved, Math.abs(s.targetX - s.xs[i]) + Math.abs(s.targetY - s.ys[i]));
      s.pxs[i] = s.xs[i];
      s.pys[i] = s.ys[i];
      s.xs[i] = s.targetX;
      s.ys[i] = s.targetY;
    }
    for (let k = 0; k < ITERATIONS; k++) {
      for (let i = 0; i < LINKS; i++) relax(i, i + 1, LINK, false);
      for (let i = 0; i + 2 <= LINKS; i++) relax(i, i + 2, BEND_MIN, true);
    }
    return moved;
  }

  function tick(now) {
    s.raf = 0;
    const elapsed = s.last ? Math.min((now - s.last) / 1000, 0.05) : STEP;
    s.last = now;
    s.carry += elapsed;
    let moved = 0;
    while (s.carry >= STEP) {
      moved = Math.max(moved, step());
      s.carry -= STEP;
    }
    draw();
    s.still = moved < REST_EPSILON ? s.still + 1 : 0;
    if (s.held > 0 || s.still < REST_STEPS) {
      s.raf = requestAnimationFrame(tick);
    } else {
      s.last = 0;
    }
  }

  function wake() {
    s.still = 0;
    if (!s.raf) s.raf = requestAnimationFrame(tick);
  }

  function localPoint(ev) {
    const rect = svg.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / rect.width) * WIDTH,
      y: ((ev.clientY - rect.top) / rect.height) * HEIGHT
    };
  }

  function reach(idx, x, y) {
    const dx = x - ANCHOR.x;
    const dy = y - ANCHOR.y;
    const dist = Math.hypot(dx, dy) || 0.0001;
    const length = idx * LINK;
    if (dist <= length) return { x, y, pull: 0 };
    const allowed = length + damp(dist - length, MAX_STRETCH);
    return {
      x: ANCHOR.x + (dx / dist) * allowed,
      y: ANCHOR.y + (dy / dist) * allowed,
      pull: dy > 0 ? (allowed - length) * (dy / dist) : 0
    };
  }

  function onDown(ev) {
    if (s.held > 0) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ev.preventDefault();
    const p = localPoint(ev);
    let nearest = LINKS;
    let best = Infinity;
    for (let i = 1; i <= LINKS; i++) {
      const d = Math.hypot(s.xs[i] - p.x, s.ys[i] - p.y);
      if (d < best) { best = d; nearest = i; }
    }
    svg.setPointerCapture(ev.pointerId);
    s.held = nearest;
    s.targetX = s.xs[nearest];
    s.targetY = s.ys[nearest];
    s.armed = true;
    wrap.classList.add('grabbing');
    wake();
  }

  svg.addEventListener('pointermove', ev => {
    if (s.held < 0) return;
    const p = localPoint(ev);
    const target = reach(s.held, p.x, p.y);
    s.targetX = target.x;
    s.targetY = target.y;
    if (s.armed && target.pull > CLICK_PULL) {
      s.armed = false;
      navigator.vibrate?.(8);
      toggleTheme();
    } else if (!s.armed && target.pull < CLICK_PULL * 0.4) {
      s.armed = true;
    }
    wake();
  });

  function onUp() {
    if (s.held < 0) return;
    s.held = -1;
    wrap.classList.remove('grabbing');
    if (s.reduceMotion) {
      s.xs.set(restXs);
      s.ys.set(restYs);
      s.pxs.set(restXs);
      s.pys.set(restYs);
      draw();
      return;
    }
    wake();
  }

  cordHit.addEventListener('pointerdown', onDown);
  cordBead.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', onUp);
  svg.addEventListener('lostpointercapture', onUp);

  $('#themeToggle').onclick = () => {
    toggleTheme();
    if (!s.reduceMotion) {
      s.pys[LINKS] = s.ys[LINKS] - 5;
      wake();
    }
  };

  draw();
})();

// ============================================================================
// 8. Radial Marking Menu (Press & Hold, Flick, Right-Click, Keyboard)
// ============================================================================
(function initMarkingMenu() {
  const disc = $('#markingDisc');
  const trailPath = $('#markingTrailPath');
  const flashEl = $('#markingFlash');
  const trigger = $('#markingTrigger');
  if (!disc || !trailPath || !trigger) return;

  const ITEMS = [
    { id: 'command', label: 'Command', icon: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>' },
    { id: 'xray', label: 'X-ray', icon: '<path d="M2 12h4l3-7 6 14 3-7h4"/>' },
    { id: 'galaxy', label: 'Galaxy', icon: '<circle cx="12" cy="12" r="3"/><circle cx="5" cy="7" r="1.5"/><circle cx="19" cy="9" r="1.5"/><circle cx="17" cy="18" r="1.5"/>' },
    { id: 'search', label: 'Search', icon: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>' },
    { id: 'ask', label: 'Ask', icon: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>' },
    { id: 'review', label: 'Review', icon: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>' },
    { id: 'lab', label: 'Lab', icon: '<path d="M9 3h6m-5 0v5l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/>' },
    { id: 'about', label: 'About', icon: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4m0-4h.01"/>' }
  ];

  const COUNT = ITEMS.length;
  const STEP = 360 / COUNT;
  const HOLD_MS = 180;
  const FLICK = 36;
  const DEAD_ZONE = 24;
  const DISC = 112;
  const RING = 78;
  const HUB = 30;
  const LEAN = 7;
  const TRAIL_MS = 260;

  let openState = null;
  let selected = -1;
  let gesture = null;
  let trailPts = [];
  let trailRaf = 0;
  let wedgeEl = null;
  let aimEl = null;
  let hubLabelEl = null;
  let itemEls = [];

  const round = n => Math.round(n * 100) / 100;

  function sectorPath(span) {
    const half = ((span / 2 - 1.5) * Math.PI) / 180;
    const inner = HUB + 5;
    const outer = DISC - 5;
    const pt = (r, a) => `${round(r * Math.sin(a))} ${round(-r * Math.cos(a))}`;
    return `M${pt(inner, -half)} L${pt(outer, -half)} A${outer} ${outer} 0 0 1 ${pt(outer, half)} L${pt(inner, half)} A${inner} ${inner} 0 0 0 ${pt(inner, -half)} Z`;
  }

  function buildDisc() {
    disc.innerHTML = `
      <div class="marking-wedge" style="opacity:0">
        <svg width="${DISC * 2}" height="${DISC * 2}" viewBox="${-DISC} ${-DISC} ${DISC * 2} ${DISC * 2}">
          <path d="${sectorPath(STEP)}"/>
        </svg>
      </div>
      ${ITEMS.map((it, idx) => {
        const a = ((idx * STEP - 90) * Math.PI) / 180;
        const x = round(Math.cos(a) * RING);
        const y = round(Math.sin(a) * RING);
        return `<div class="marking-item" data-mi="${idx}" style="transform:translate(${x}px,${y}px)"><svg class="icon" viewBox="0 0 24 24">${it.icon}</svg></div>`;
      }).join('')}
      <div class="marking-hub">
        <div class="marking-aim"><span></span></div>
        <span class="marking-hub-label"></span>
      </div>
    `;
    wedgeEl = disc.querySelector('.marking-wedge');
    aimEl = disc.querySelector('.marking-aim');
    hubLabelEl = disc.querySelector('.marking-hub-label');
    itemEls = [...disc.querySelectorAll('.marking-item')];
  }
  buildDisc();

  function pick(dx, dy) {
    if (Math.hypot(dx, dy) < DEAD_ZONE) return -1;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    return Math.round((((angle % 360) + 360) % 360) / STEP) % COUNT;
  }

  function select(idx) {
    if (idx === selected) return;
    selected = idx;
    if (idx >= 0) navigator.vibrate?.(4);
    wedgeEl.style.opacity = idx >= 0 ? '1' : '0';
    if (idx >= 0) wedgeEl.style.transform = `rotate(${idx * STEP}deg)`;
    hubLabelEl.textContent = idx >= 0 ? ITEMS[idx].label : '';
    itemEls.forEach((el, i) => {
      const a = ((i * STEP - 90) * Math.PI) / 180;
      const r = RING + (i === idx ? LEAN : 0);
      el.classList.toggle('active', i === idx);
      el.style.transform = `translate(${round(Math.cos(a) * r)}px,${round(Math.sin(a) * r)}px)`;
    });
  }

  function place(x, y) {
    const pad = DISC + 12;
    return {
      x: Math.min(Math.max(x, pad), window.innerWidth - pad),
      y: Math.min(Math.max(y, pad), window.innerHeight - pad)
    };
  }

  function openMenu(x, y, mode, fromKeyboard = false) {
    const at = place(x, y);
    openState = { ...at, mode, fromKeyboard };
    disc.style.left = (at.x - DISC) + 'px';
    disc.style.top = (at.y - DISC) + 'px';
    disc.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    select(fromKeyboard ? 0 : -1);
    if (fromKeyboard) disc.focus();
  }

  function closeMenu() {
    const wasKb = openState?.fromKeyboard;
    openState = null;
    disc.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    select(-1);
    if (wasKb) trigger.focus();
  }

  function commit(idx, flashAt) {
    const item = ITEMS[idx];
    if (item) {
      show(item.id);
      if (flashAt) {
        flashEl.innerHTML = `<svg class="icon" viewBox="0 0 24 24" style="width:14px;height:14px">${item.icon}</svg><span>${esc(item.label)}</span>`;
        flashEl.style.left = Math.min(window.innerWidth - 130, flashAt.x + 12) + 'px';
        flashEl.style.top = Math.max(12, flashAt.y - 32) + 'px';
        flashEl.hidden = false;
        setTimeout(() => { flashEl.hidden = true; }, 750);
      }
    }
    closeMenu();
  }

  function aim(x, y) {
    if (!openState) return;
    const dx = x - openState.x;
    const dy = y - openState.y;
    if (aimEl) {
      aimEl.style.opacity = Math.hypot(dx, dy) >= DEAD_ZONE ? '1' : '0';
      aimEl.style.transform = `rotate(${Math.atan2(dy, dx) + Math.PI / 2}rad)`;
    }
    select(pick(dx, dy));
  }

  function drawTrail() {
    trailRaf = 0;
    const now = performance.now();
    while (trailPts.length && now - trailPts[0].t > TRAIL_MS) trailPts.shift();
    trailPath.setAttribute('d', trailPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${round(p.x)} ${round(p.y)}`).join(''));
    if (trailPts.length) trailRaf = requestAnimationFrame(drawTrail);
  }

  function addTrail(x, y) {
    trailPts.push({ x, y, t: performance.now() });
    if (!trailRaf) trailRaf = requestAnimationFrame(drawTrail);
  }

  disc.addEventListener('pointerdown', ev => {
    if (!openState) return;
    ev.preventDefault();
    ev.stopPropagation();
    const itemEl = ev.target.closest('.marking-item[data-mi]');
    if (itemEl) {
      commit(Number(itemEl.dataset.mi));
      return;
    }
    aim(ev.clientX, ev.clientY);
    commit(selected);
  });

  window.addEventListener('pointerdown', ev => {
    if (openState?.mode !== 'sticky') return;
    if (ev.target.closest('#markingTrigger, #markingDisc')) return;
    aim(ev.clientX, ev.clientY);
    commit(selected);
  });

  const mainEl = $('main');
  mainEl.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || gesture || openState) return;
    if (ev.target.closest('button, input, textarea, select, canvas, a, tr')) return;
    const g = {
      id: ev.pointerId,
      x: ev.clientX,
      y: ev.clientY,
      stage: 'pending',
      timer: setTimeout(() => {
        if (gesture === g && g.stage === 'pending') {
          g.stage = 'menu';
          openMenu(g.x, g.y, 'press');
        }
      }, HOLD_MS)
    };
    gesture = g;
    addTrail(ev.clientX, ev.clientY);
  });

  window.addEventListener('pointermove', ev => {
    if (!gesture) {
      if (openState?.mode === 'sticky') aim(ev.clientX, ev.clientY);
      return;
    }
    if (ev.pointerId !== gesture.id) return;
    addTrail(ev.clientX, ev.clientY);
    if (gesture.stage === 'pending' && Math.hypot(ev.clientX - gesture.x, ev.clientY - gesture.y) > FLICK) {
      clearTimeout(gesture.timer);
      gesture.stage = 'flick';
    }
    if (gesture.stage === 'menu') aim(ev.clientX, ev.clientY);
  });

  window.addEventListener('pointerup', ev => {
    if (!gesture || ev.pointerId !== gesture.id) return;
    const g = gesture;
    gesture = null;
    clearTimeout(g.timer);
    if (g.stage === 'menu') {
      aim(ev.clientX, ev.clientY);
      commit(selected);
    } else if (g.stage === 'flick') {
      commit(pick(ev.clientX - g.x, ev.clientY - g.y), { x: ev.clientX, y: ev.clientY });
    }
  });

  mainEl.addEventListener('contextmenu', ev => {
    if (ev.target.closest('input, textarea')) return;
    ev.preventDefault();
    if (gesture) { clearTimeout(gesture.timer); gesture = null; }
    openMenu(ev.clientX, ev.clientY, 'sticky');
  });

  trigger.onclick = () => {
    if (openState) closeMenu();
    else openMenu(window.innerWidth / 2, window.innerHeight / 2, 'sticky', true);
  };

  disc.addEventListener('keydown', ev => {
    const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    const digit = Number.parseInt(ev.key, 10);
    if (move) {
      ev.preventDefault();
      const from = selected < 0 ? (move > 0 ? -1 : 1) : selected;
      select((from + move + COUNT) % COUNT);
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      commit(selected);
    } else if (ev.key === 'Escape' || ev.key === 'Tab') {
      closeMenu();
    } else if (digit >= 1 && digit <= COUNT) {
      ev.preventDefault();
      commit(digit - 1);
    }
  });
})();
