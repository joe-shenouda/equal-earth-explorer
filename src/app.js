
const $ = id => document.getElementById(id);
const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const EARTH_RADIUS = 6371.0088;
const sphere = {type: 'Sphere'};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const mobileQuery = matchMedia('(max-width: 760px)');
const palette = {
  Africa: '#bd9563',
  Asia: '#80957b',
  Europe: '#82aaa3',
  'North America': '#9aa879',
  'South America': '#70a88c',
  Oceania: '#b39b77',
  Antarctica: '#adc0c6',
  'Seven seas (open ocean)': '#859b9e'
};
const state = {
  mode: 'globe',
  lon: 15,
  lat: 14,
  meridian: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  labels: true,
  lens: false,
  selected: null,
  hover: null,
  tab: 'discover',
  ready: false
};
let geo;
let features = [];
let paintOrder = [];
let entities = new Map();
let projection;
let oceanPath;
let graticulePath;
let circlePaths = [];
let labelOrder = [];
let W = 1;
let H = 1;
let DPR = 1;
let center = [0, 0];
let baseRadius = 1;
let mapDirty = true;
let textureDirty = true;
let pendingFrame = false;
let animation = 0;
let noticeTimer = 0;
let searchTimer = 0;
let hoverFrame = 0;
let booting = false;
let gl;
let program;
let texture;
let uniforms;
let textureCanvas;
let textureContext;
let textureWidth = 2048;
let lastSearchResults = [];
const scene = $('scene');
const globeCanvas = $('globe');
const context = scene.getContext('2d');
const hitContext = document.createElement('canvas').getContext('2d');
const compareContext = $('comparison').getContext('2d');
const pointers = new Map();
let gesture = null;

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function wrap(v) { return ((v + 180) % 360 + 360) % 360 - 180; }
function normalizeText(v) { return String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function formatNumber(v, digits = 0) {
  return new Intl.NumberFormat('en', {maximumFractionDigits: digits}).format(v);
}
function formatArea(v) {
  if (!Number.isFinite(v)) return 'Not available';
  if (v < 1) return `${formatNumber(v, 3)} km²`;
  return `${formatNumber(v)} km²`;
}
function cleanValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value === -99 ? null : value;
  const text = String(value).trim();
  if (!text || text === '-99' || text === '-99.0' || text === '-99.00') return null;
  return value;
}
function cleanNumber(value) {
  const v = cleanValue(value);
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function longitudeText(v) {
  const n = Math.round(v);
  return n === 0 ? '0°' : `${Math.abs(n)}°${n < 0 ? 'W' : 'E'}`;
}
function notify(text) {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => $('notice').hidden = true, 4500);
}
function announce(text) { $('live').textContent = text; }
function requestDraw() {
  if (pendingFrame) return;
  pendingFrame = true;
  requestAnimationFrame(() => {
    pendingFrame = false;
    render();
  });
}
function stopAnimation() {
  cancelAnimationFrame(animation);
  animation = 0;
}
function animateTo(values, duration = 650) {
  stopAnimation();
  if (reducedMotion.matches) {
    Object.assign(state, values);
    requestDraw();
    return;
  }
  const start = {};
  for (const key of Object.keys(values)) start[key] = state[key];
  const began = performance.now();
  const tick = now => {
    const t = clamp((now - began) / duration, 0, 1);
    const e = 1 - Math.pow(1 - t, 3);
    for (const key of Object.keys(values)) state[key] = start[key] + (values[key] - start[key]) * e;
    requestDraw();
    if (t < 1) animation = requestAnimationFrame(tick);
    else animation = 0;
  };
  animation = requestAnimationFrame(tick);
}
function computeLayout() {
  center = [W / 2 - (mobileQuery.matches ? 5 : 8), H / 2 - (state.mode === 'globe' ? 0 : 10)];
  const reserve = state.mode === 'globe' ? 118 : 178;
  const availableH = Math.max(75, H - reserve);
  baseRadius = Math.max(30, Math.min((W - 88) / 2, availableH / 2));
}
function resize() {
  const rect = $('viewer').getBoundingClientRect();
  W = Math.max(1, rect.width);
  H = Math.max(1, rect.height);
  DPR = Math.min(devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(W * DPR));
  const height = Math.max(1, Math.round(H * DPR));
  if (scene.width !== width || scene.height !== height) {
    scene.width = globeCanvas.width = width;
    scene.height = globeCanvas.height = height;
  }
  computeLayout();
  mapDirty = true;
  requestDraw();
  if (state.ready) drawComparison();
}
function compileShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(message || 'Shader compilation failed');
  }
  return shader;
}
function initializeGL() {
  try {
    gl = globeCanvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: 'low-power'
    });
    if (!gl) throw new Error('WebGL unavailable');
    const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    const precision = high && high.precision > 0 ? 'highp' : 'mediump';
    const vertex = compileShader(gl.VERTEX_SHADER, `
      attribute vec2 position;
      void main() {
        gl_Position = vec4(position, 0.0, 1.0);
      }
    `);
    const fragment = compileShader(gl.FRAGMENT_SHADER, `
      precision ${precision} float;
      uniform vec2 size;
      uniform vec2 center;
      uniform float radius;
      uniform vec2 angles;
      uniform sampler2D earth;
      const float PI = 3.141592653589793;
      void main() {
        vec2 p = (gl_FragCoord.xy - vec2(center.x, size.y - center.y)) / radius;
        float r2 = dot(p, p);
        if (r2 > 1.28) discard;
        if (r2 > 1.0) {
          float d = sqrt(r2) - 1.0;
          float alpha = exp(-d * 46.0) * 0.27;
          gl_FragColor = vec4(0.35, 0.78, 0.79, alpha);
          return;
        }
        float z = sqrt(max(0.0, 1.0 - r2));
        float cp = cos(angles.y);
        float sp = sin(angles.y);
        float worldY = p.y * cp + z * sp;
        float relativeZ = z * cp - p.y * sp;
        float longitude = atan(p.x, relativeZ) + angles.x;
        float latitude = asin(clamp(worldY, -1.0, 1.0));
        vec2 uv = vec2(fract(longitude / (2.0 * PI) + 0.5), 0.5 - latitude / PI);
        vec3 color = texture2D(earth, uv).rgb;
        vec3 normal = vec3(p, z);
        float light = max(0.0, dot(normal, normalize(vec3(-0.45, 0.65, 1.0))));
        color *= 0.48 + 0.62 * light;
        float rim = pow(1.0 - z, 3.5);
        color += vec3(0.12, 0.34, 0.37) * rim * 0.65;
        float spec = pow(max(0.0, dot(normal, normalize(vec3(-0.3, 0.4, 1.0)))), 38.0);
        color += vec3(0.035, 0.05, 0.05) * spec;
        float edge = clamp((1.0 - sqrt(r2)) * radius, 0.0, 1.0);
        gl_FragColor = vec4(color, edge);
      }
    `);
    program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('WebGL program link failed');
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    uniforms = {};
    for (const name of ['size', 'center', 'radius', 'angles', 'earth']) uniforms[name] = gl.getUniformLocation(program, name);
    texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([17, 52, 67, 255]));
    textureWidth = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    textureWidth = 2 ** Math.floor(Math.log2(textureWidth));
    textureCanvas = document.createElement('canvas');
    textureCanvas.width = textureWidth;
    textureCanvas.height = textureWidth / 2;
    textureContext = textureCanvas.getContext('2d');
    $('globeButton').disabled = false;
  } catch (error) {
    gl = null;
    state.mode = 'equal';
    $('globeButton').disabled = true;
    $('globeButton').title = 'WebGL is unavailable in this browser';
    console.warn('3D globe unavailable:', error);
  }
}
function circles() {
  const items = [];
  for (const lat of [-60, -30, 0, 30, 60]) {
    for (const offset of [-120, -60, 0, 60, 120]) {
      items.push(geo.geoCircle().center([wrap(state.meridian + offset), lat]).radius(4).precision(3)());
    }
  }
  return items;
}
function updateTexture() {
  if (!gl || !geo || !state.ready || !textureDirty) return;
  textureDirty = false;
  const ctx = textureContext;
  const w = textureCanvas.width;
  const h = textureCanvas.height;
  const proj = geo.geoEquirectangular().scale(w / TAU).translate([w / 2, h / 2]).precision(.2);
  const path = geo.geoPath(proj, ctx);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#143748';
  ctx.fillRect(0, 0, w, h);
  for (const f of paintOrder) {
    ctx.beginPath();
    path(f);
    ctx.fillStyle = state.selected === f ? '#f4d28d' : f.color;
    ctx.fill();
    ctx.strokeStyle = state.selected === f ? '#fff5c4' : '#17343a';
    ctx.lineWidth = state.selected === f ? 1.7 : .7;
    ctx.stroke();
  }
  ctx.beginPath();
  path(geo.geoGraticule().step([30, 30])());
  ctx.strokeStyle = '#b6dbd529';
  ctx.lineWidth = .65;
  ctx.stroke();
  if (state.lens) {
    ctx.fillStyle = '#f2c98a25';
    ctx.strokeStyle = '#ffe0a0';
    ctx.lineWidth = 1.8;
    for (const circle of circles()) {
      ctx.beginPath();
      path(circle);
      ctx.fill();
      ctx.stroke();
    }
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textureCanvas);
}
function drawGlobe() {
  if (!gl) return;
  updateTexture();
  gl.viewport(0, 0, globeCanvas.width, globeCanvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(program);
  gl.uniform2f(uniforms.size, globeCanvas.width, globeCanvas.height);
  gl.uniform2f(uniforms.center, center[0] * DPR, center[1] * DPR);
  gl.uniform1f(uniforms.radius, baseRadius * state.zoom * DPR);
  gl.uniform2f(uniforms.angles, wrap(state.lon) * RAD, state.lat * RAD);
  gl.uniform1i(uniforms.earth, 0);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
}
function rebuildMap() {
  if (!geo || !state.ready) return;
  computeLayout();
  const width = Math.max(60, W - 100);
  const height = Math.max(65, H - 185);
  if (state.mode === 'mercator') {
    const scale = Math.min(width, height) / TAU;
    projection = geo.geoMercator()
      .rotate([-state.meridian, 0])
      .scale(scale)
      .translate([0, 0])
      .clipExtent([[-Math.PI * scale, -Math.PI * scale], [Math.PI * scale, Math.PI * scale]])
      .precision(.35);
    oceanPath = new Path2D();
    oceanPath.rect(-Math.PI * scale, -Math.PI * scale, TAU * scale, TAU * scale);
  } else {
    projection = geo.geoEqualEarth()
      .rotate([-state.meridian, 0])
      .precision(.3)
      .fitExtent([[-width / 2, -height / 2], [width / 2, height / 2]], sphere);
    oceanPath = new Path2D(geo.geoPath(projection)(sphere));
  }
  const path = geo.geoPath(projection);
  for (const f of features) {
    f.mapPath = new Path2D(path(f) || '');
    f.mapBounds = path.bounds(f);
  }
  graticulePath = new Path2D(path(geo.geoGraticule().step([30, 30])()) || '');
  circlePaths = circles().map(c => new Path2D(path(c) || ''));
  mapDirty = false;
}
function drawMap() {
  if (mapDirty) rebuildMap();
  if (!projection || !oceanPath) return;
  const ctx = context;
  ctx.save();
  ctx.translate(center[0] + state.panX, center[1] + state.panY);
  ctx.scale(state.zoom, state.zoom);
  ctx.shadowColor = '#62afae18';
  ctx.shadowBlur = 30;
  ctx.fillStyle = '#123346';
  ctx.fill(oceanPath);
  ctx.shadowBlur = 0;
  ctx.save();
  ctx.clip(oceanPath);
  for (const f of paintOrder) {
    ctx.fillStyle = state.selected === f ? '#f0cc87' : state.hover === f ? '#d1d6b1' : f.color;
    ctx.fill(f.mapPath);
    ctx.strokeStyle = '#15363d';
    ctx.lineWidth = .65 / state.zoom;
    ctx.stroke(f.mapPath);
  }
  ctx.strokeStyle = '#c4e5df26';
  ctx.lineWidth = .65 / state.zoom;
  ctx.stroke(graticulePath);
  if (state.lens) {
    ctx.fillStyle = '#f2c98a24';
    ctx.strokeStyle = '#ffe0a0';
    ctx.lineWidth = 1.4 / state.zoom;
    for (const path of circlePaths) {
      ctx.fill(path);
      ctx.stroke(path);
    }
  }
  if (state.selected) {
    ctx.strokeStyle = '#fff1b7';
    ctx.lineWidth = 2 / state.zoom;
    ctx.stroke(state.selected.mapPath);
  }
  ctx.restore();
  ctx.strokeStyle = '#78aaa38c';
  ctx.lineWidth = 1 / state.zoom;
  ctx.stroke(oceanPath);
  ctx.restore();
}
function projectPoint(coordinate) {
  if (state.mode === 'globe') {
    const lambda = (coordinate[0] - state.lon) * RAD;
    const phi = coordinate[1] * RAD;
    const pitch = state.lat * RAD;
    const cp = Math.cos(phi);
    const x = cp * Math.sin(lambda);
    const y = Math.sin(phi) * Math.cos(pitch) - cp * Math.cos(lambda) * Math.sin(pitch);
    const z = Math.sin(phi) * Math.sin(pitch) + cp * Math.cos(lambda) * Math.cos(pitch);
    if (z <= .025) return null;
    const radius = baseRadius * state.zoom;
    return [center[0] + x * radius, center[1] - y * radius, z];
  }
  if (!projection) return null;
  if (state.mode === 'mercator' && Math.abs(coordinate[1]) > 85.05113) return null;
  const p = projection(coordinate);
  if (!p || !p.every(Number.isFinite)) return null;
  return [center[0] + state.panX + p[0] * state.zoom, center[1] + state.panY + p[1] * state.zoom, 1];
}
function drawLabels() {
  if (!state.ready) return;
  const ctx = context;
  const occupied = [];
  const ordered = [];
  if (state.selected) ordered.push(state.selected);
  if (state.hover && state.hover !== state.selected) ordered.push(state.hover);
  for (const f of labelOrder) if (f !== state.selected && f !== state.hover) ordered.push(f);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const f of ordered) {
    const p = projectPoint(f.center);
    if (!p || p[0] < -80 || p[0] > W + 80 || p[1] < 53 || p[1] > H - 43) continue;
    const priority = f === state.selected || f === state.hover;
    const tiny = f.area < 12000;
    if (tiny && (state.zoom > 1.7 || priority)) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], priority ? 4 : 2.2, 0, TAU);
      ctx.fillStyle = priority ? '#fff1b7' : '#e0e7d1';
      ctx.fill();
      ctx.strokeStyle = '#16313a';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    if (!state.labels && !priority) continue;
    if (state.mode === 'globe' && p[2] < .22 && !priority) continue;
    const fontSize = priority ? 13 : clamp(9.5 + Math.log2(state.zoom) * 1.2 + (f.area > 1300000 ? 1.5 : 0), 9.5, 14);
    ctx.font = `${priority ? 750 : 550} ${fontSize}px system-ui, sans-serif`;
    const name = f.name;
    const textWidth = ctx.measureText(name).width;
    const y = p[1] + (tiny ? -11 : 0);
    const box = [p[0] - textWidth / 2 - 5, y - fontSize / 2 - 4, textWidth + 10, fontSize + 8];
    if (!priority && occupied.some(b => box[0] < b[0] + b[2] && box[0] + box[2] > b[0] && box[1] < b[1] + b[3] && box[1] + box[3] > b[1])) continue;
    occupied.push(box);
    ctx.strokeStyle = '#0a2027ec';
    ctx.lineWidth = 3.5;
    ctx.strokeText(name, p[0], y);
    ctx.fillStyle = priority ? '#fff2bd' : '#f4f3e7';
    ctx.fillText(name, p[0], y);
  }
}
function render() {
  context.setTransform(DPR, 0, 0, DPR, 0, 0);
  context.clearRect(0, 0, W, H);
  globeCanvas.hidden = state.mode !== 'globe';
  if (state.mode === 'globe') drawGlobe();
  else if (state.ready) drawMap();
  drawLabels();
  $('zoomReadout').textContent = `${state.zoom.toFixed(1)}×`;
}
function syncModeUI() {
  $('globeButton').setAttribute('aria-pressed', String(state.mode === 'globe'));
  $('equalButton').setAttribute('aria-pressed', String(state.mode === 'equal'));
  $('meridianControl').hidden = state.mode === 'globe';
  $('lensProjection').value = state.mode;
  const titles = {
    globe: '3D globe · surface perspective',
    equal: 'Equal Earth · relative areas preserved',
    mercator: 'Mercator laboratory · not equal-area'
  };
  const notes = {
    globe: 'Drag to orbit · Scroll or pinch to zoom · Apparent areas shrink near the globe’s edge',
    equal: 'Drag to pan · Zoom to reveal names · Equal area does not mean distortion-free',
    mercator: 'Polar regions look larger · Display clipped at ±85.05° latitude'
  };
  const explanations = {
    globe: 'On a globe, the circles have equal surface areas. Their screen images shrink and flatten toward the visible horizon.',
    equal: 'On Equal Earth, circle shapes change but their projected areas remain equal.',
    mercator: 'On Mercator, the same surface area occupies increasingly more map space at high latitudes. Shapes are preserved only locally.'
  };
  $('modeTitle').textContent = titles[state.mode];
  $('modeNote').textContent = notes[state.mode];
  $('lensExplanation').textContent = explanations[state.mode];
  scene.setAttribute('aria-label', `${titles[state.mode]}. Use arrow keys to move, plus and minus to zoom, or country search to select a place.`);
  $('meridian').value = String(Math.round(state.meridian));
  $('meridianValue').textContent = longitudeText(state.meridian);
}
function setMode(mode) {
  if (mode === 'globe' && !gl) {
    notify('3D is unavailable here. The Equal Earth map still works.');
    $('lensProjection').value = state.mode;
    return;
  }
  stopAnimation();
  state.mode = mode;
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
  state.hover = null;
  $('tooltip').hidden = true;
  computeLayout();
  mapDirty = true;
  syncModeUI();
  requestDraw();
}
function setMeridian(value) {
  stopAnimation();
  state.meridian = wrap(value);
  if (value === 180) state.meridian = 180;
  state.panX = 0;
  state.panY = 0;
  mapDirty = true;
  textureDirty = true;
  syncModeUI();
  requestDraw();
}
function zoomAt(factor, point = center) {
  stopAnimation();
  const old = state.zoom;
  const next = clamp(old * factor, .7, state.mode === 'globe' ? 6 : 32);
  if (state.mode !== 'globe') {
    state.panX = point[0] - center[0] - (point[0] - center[0] - state.panX) * next / old;
    state.panY = point[1] - center[1] - (point[1] - center[1] - state.panY) * next / old;
  }
  state.zoom = next;
  requestDraw();
}
function resetView() {
  stopAnimation();
  state.meridian = 0;
  state.hover = null;
  mapDirty = true;
  textureDirty = true;
  syncModeUI();
  animateTo({lon: 15, lat: 14, zoom: 1, panX: 0, panY: 0});
  $('tooltip').hidden = true;
}
function globeCoordinate(point) {
  const radius = baseRadius * state.zoom;
  const x = (point[0] - center[0]) / radius;
  const y = -(point[1] - center[1]) / radius;
  const r2 = x * x + y * y;
  if (r2 > 1) return null;
  const z = Math.sqrt(Math.max(0, 1 - r2));
  const pitch = state.lat * RAD;
  const worldY = y * Math.cos(pitch) + z * Math.sin(pitch);
  const relativeZ = z * Math.cos(pitch) - y * Math.sin(pitch);
  return [wrap(Math.atan2(x, relativeZ) / RAD + state.lon), Math.asin(clamp(worldY, -1, 1)) / RAD];
}
function boundsContain(bounds, ll) {
  if (ll[1] < bounds[0][1] - .01 || ll[1] > bounds[1][1] + .01) return false;
  const a = bounds[0][0], b = bounds[1][0];
  return a <= b ? ll[0] >= a - .01 && ll[0] <= b + .01 : ll[0] >= a - .01 || ll[0] <= b + .01;
}
function pickCountry(point) {
  if (!state.ready) return null;
  for (const f of features) {
    if (f.area > 12000 || (state.zoom <= 1.7 && f !== state.selected)) continue;
    const p = projectPoint(f.center);
    if (p && Math.hypot(p[0] - point[0], p[1] - point[1]) < 8) return f;
  }
  if (state.mode === 'globe') {
    const ll = globeCoordinate(point);
    if (!ll) return null;
    for (let i = paintOrder.length - 1; i >= 0; i--) {
      const f = paintOrder[i];
      if (boundsContain(f.bounds, ll) && geo.geoContains(f, ll)) return f;
    }
  } else {
    if (mapDirty) rebuildMap();
    const x = (point[0] - center[0] - state.panX) / state.zoom;
    const y = (point[1] - center[1] - state.panY) / state.zoom;
    if (!hitContext.isPointInPath(oceanPath, x, y)) return null;
    for (let i = paintOrder.length - 1; i >= 0; i--) {
      const f = paintOrder[i];
      const b = f.mapBounds;
      if (x < b[0][0] || x > b[1][0] || y < b[0][1] || y > b[1][1]) continue;
      if (hitContext.isPointInPath(f.mapPath, x, y)) return f;
    }
  }
  return null;
}
function focusCountry(f) {
  if (!f) return;
  if (state.mode === 'globe') {
    const lon = state.lon + wrap(f.center[0] - state.lon);
    animateTo({lon, lat: clamp(f.center[1], -84, 84), zoom: 1.65});
  } else {
    stopAnimation();
    state.meridian = f.center[0];
    mapDirty = true;
    textureDirty = true;
    syncModeUI();
    rebuildMap();
    const b = f.mapBounds;
    if (!b.flat().every(Number.isFinite)) return;
    const width = Math.max(.01, b[1][0] - b[0][0]);
    const height = Math.max(.01, b[1][1] - b[0][1]);
    const zoom = clamp(Math.min((W - 100) / width, Math.max(70, H - 185) / height) * .74, 1.05, 18);
    animateTo({
      zoom,
      panX: -(b[0][0] + b[1][0]) / 2 * zoom,
      panY: -(b[0][1] + b[1][1]) / 2 * zoom
    });
  }
}
function selectCountry(f, fly = true) {
  if (!f) return;
  state.selected = f;
  state.hover = null;
  textureDirty = true;
  $('countryCard').hidden = false;
  $('emptySelection').hidden = true;
  $('countryName').textContent = f.name;
  $('countryRegion').textContent = f.continent || 'World';
  $('countryArea').textContent = formatArea(f.area);
  const regionText = [f.continent, f.subregion].filter(Boolean).join(' · ');
  $('countryContinent').textContent = regionText;
  $('rowContinent').hidden = !regionText;
  const isoText = [f.isoA2, f.isoA3].filter(Boolean).join(' · ');
  $('countryIso').textContent = isoText;
  $('rowIso').hidden = !isoText;
  const hasPopulation = typeof f.population === 'number' && f.population >= 0;
  $('populationLabel').textContent = f.populationYear && f.populationYear > 1900 ? `Population estimate · ${f.populationYear}` : 'Population estimate';
  $('countryPopulation').textContent = hasPopulation ? (f.population === 0 ? 'No resident population recorded' : formatNumber(f.population)) : '';
  $('rowPopulation').hidden = !hasPopulation;
  const hasGdp = typeof f.gdp === 'number' && f.gdp > 0;
  $('gdpLabel').textContent = f.gdpYear && f.gdpYear > 1900 ? `GDP estimate · USD millions · ${f.gdpYear}` : 'GDP estimate · USD millions';
  $('countryGdp').textContent = hasGdp ? formatNumber(f.gdp, 1) : '';
  $('rowGdp').hidden = !hasGdp;
  $('countryEconomy').textContent = f.economy || '';
  $('rowEconomy').hidden = !f.economy;
  $('countryIncome').textContent = f.incomeGroup || '';
  $('rowIncome').hidden = !f.incomeGroup;
  $('countryType').textContent = f.entityType || 'Map entity';
  $('countrySovereignty').textContent = f.sovereignty || 'Not specified';
  $('countrySelect').value = f.key;
  $('countrySearch').value = '';
  $('results').hidden = true;
  $('searchMessage').hidden = true;
  $('tooltip').hidden = true;
  setTab('discover');
  announce(`${f.name} selected. Approximate mapped area ${formatArea(f.area)}.`);
  if (fly) focusCountry(f);
  requestDraw();
}
function normalizeGeometry(geometry) {
  const fixPolygon = coordinates => {
    coordinates.forEach((ring, index) => {
      if (ring.length < 4) return;
      const area = geo.geoArea({type: 'Polygon', coordinates: [ring]});
      if ((index === 0 && area > TAU) || (index > 0 && area < TAU)) ring.reverse();
    });
  };
  if (geometry.type === 'Polygon') fixPolygon(geometry.coordinates);
  if (geometry.type === 'MultiPolygon') geometry.coordinates.forEach(fixPolygon);
}
function prepareData(data) {
  features = data.features.filter(f => f.geometry && ['Polygon', 'MultiPolygon'].includes(f.geometry.type));
  features.forEach((f, i) => {
    normalizeGeometry(f.geometry);
    const p = f.properties || {};
    f.properties = p;
    f.name = p.NAME_EN || p.ADMIN || p.NAME || `Map entity ${i + 1}`;
    f.key = `country-${i}`;
    f.continent = cleanValue(p.CONTINENT);
    f.subregion = cleanValue(p.SUBREGION);
    f.isoA2 = cleanValue(p.ISO_A2) || cleanValue(p.ISO_A2_EH);
    f.isoA3 = cleanValue(p.ISO_A3) || cleanValue(p.ISO_A3_EH);
    const rawPopulation = cleanNumber(p.POP_EST);
    f.population = rawPopulation !== null && rawPopulation >= 0 ? rawPopulation : null;
    f.populationYear = cleanNumber(p.POP_YEAR);
    const rawGdp = cleanNumber(p.GDP_MD);
    f.gdp = rawGdp !== null && rawGdp > 0 ? rawGdp : null;
    f.gdpYear = cleanNumber(p.GDP_YEAR);
    f.economy = cleanValue(p.ECONOMY);
    f.incomeGroup = cleanValue(p.INCOME_GRP);
    f.entityType = cleanValue(p.TYPE);
    f.sovereignty = cleanValue(p.SOVEREIGNT);
    f.area = geo.geoArea(f) * EARTH_RADIUS * EARTH_RADIUS;
    f.bounds = geo.geoBounds(f);
    const lx = p.LABEL_X, ly = p.LABEL_Y;
    f.center = typeof lx === 'number' && typeof ly === 'number' && Number.isFinite(lx) && Number.isFinite(ly)
      ? [lx, ly] : geo.geoCentroid(f);
    if (!f.center.every(Number.isFinite)) f.center = [0, 0];
    f.color = palette[p.CONTINENT] || '#91a69a';
    f.search = normalizeText([f.name, p.ADMIN, p.NAME, f.isoA2, f.isoA3, cleanValue(p.ISO_A2_EH), cleanValue(p.ISO_A3_EH), p.ADM0_A3, f.continent, f.subregion]
      .filter(v => v !== null && v !== undefined && v !== '').join(' '));
  });
  features.sort((a, b) => a.name.localeCompare(b.name));
  paintOrder = [...features].sort((a, b) => b.area - a.area);
  labelOrder = [...paintOrder];
  entities = new Map(features.map(f => [f.key, {key: f.key, name: f.name, shape: f, area: f.area, center: f.center}]));
  const continents = [...new Set(features.map(f => f.properties.CONTINENT))].filter(c => c && c !== 'Seven seas (open ocean)').sort();
  for (const continent of continents) {
    const members = features.filter(f => f.properties.CONTINENT === continent);
    const shape = {type: 'FeatureCollection', features: members};
    const key = `continent-${continent}`;
    const c = geo.geoCentroid(shape);
    entities.set(key, {
      key,
      name: `${continent} (continent)`,
      shape,
      area: members.reduce((sum, f) => sum + f.area, 0),
      center: c.every(Number.isFinite) ? c : [0, 0]
    });
  }
  const directory = $('countrySelect');
  directory.replaceChildren(new Option('Choose a country or territory', ''));
  for (const f of features) directory.add(new Option(f.name, f.key));
  for (const id of ['compareA', 'compareB']) {
    const select = $(id);
    select.replaceChildren();
    const groupContinents = document.createElement('optgroup');
    groupContinents.label = 'Continents';
    for (const continent of continents) {
      const key = `continent-${continent}`;
      groupContinents.append(new Option(continent, key));
    }
    const groupCountries = document.createElement('optgroup');
    groupCountries.label = 'Countries and territories';
    for (const f of features) groupCountries.append(new Option(f.name, f.key));
    select.append(groupContinents, groupCountries);
  }
  $('compareA').value = 'continent-Africa';
  const greenland = features.find(f => f.properties.ADM0_A3 === 'GRL' || f.name === 'Greenland');
  $('compareB').value = greenland ? greenland.key : features[0].key;
  const africaPresetBtn = document.querySelector('[data-preset="africa"]');
  if (africaPresetBtn) africaPresetBtn.classList.add('active');
}
function drawComparison() {
  if (!state.ready || state.tab !== 'compare') return;
  const a = entities.get($('compareA').value);
  const b = entities.get($('compareB').value);
  if (!a || !b) return;
  const canvas = $('comparison');
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1) return;
  const width = rect.width;
  const height = rect.height;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = compareContext;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const make = entity => {
    const proj = geo.geoEqualEarth().rotate([-entity.center[0], 0]).scale(1).translate([0, 0]).precision(.001);
    const path = geo.geoPath(proj);
    return {entity, path: new Path2D(path(entity.shape) || ''), bounds: path.bounds(entity.shape)};
  };
  const items = [make(a), make(b)];
  const maximumWidth = Math.max(...items.map(item => item.bounds[1][0] - item.bounds[0][0]), .00001);
  const maximumHeight = Math.max(...items.map(item => item.bounds[1][1] - item.bounds[0][1]), .00001);
  const scale = Math.min((width / 2 - 25) / maximumWidth, (height - 36) / maximumHeight);
  ctx.strokeStyle = '#38515b';
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.moveTo(width / 2, 15);
  ctx.lineTo(width / 2, height - 15);
  ctx.stroke();
  ctx.setLineDash([]);
  items.forEach((item, index) => {
    const b = item.bounds;
    ctx.save();
    ctx.translate(width * (index ? .75 : .25), height / 2);
    ctx.scale(scale, scale);
    ctx.translate(-(b[0][0] + b[1][0]) / 2, -(b[0][1] + b[1][1]) / 2);
    ctx.fillStyle = index ? '#f2c98a' : '#9de7d3';
    ctx.fill(item.path);
    ctx.restore();
  });
  $('compareNameA').textContent = a.name.replace(' (continent)', '');
  $('compareNameB').textContent = b.name.replace(' (continent)', '');
  $('compareAreaA').textContent = formatArea(a.area);
  $('compareAreaB').textContent = formatArea(b.area);
  let sentence;
  if (a.key === b.key) sentence = 'The same place, the same area. Exactly 1×.';
  else {
    const big = a.area >= b.area ? a : b;
    const small = a.area >= b.area ? b : a;
    const ratio = big.area / Math.max(small.area, .000001);
    sentence = `${big.name.replace(' (continent)', '')} has approximately ${formatNumber(ratio, ratio < 20 ? 2 : 1)}× the mapped area of ${small.name.replace(' (continent)', '')}.`;
  }
  $('ratio').textContent = sentence;
  canvas.setAttribute('aria-label', `Same-scale Equal Earth silhouettes. ${sentence}`);
}
function setTab(name, focus = false) {
  state.tab = name;
  document.querySelectorAll('[data-tab]').forEach(button => {
    const active = button.dataset.tab === name;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    if (active && focus) button.focus();
  });
  document.querySelectorAll('.tab-panel').forEach(panel => panel.hidden = panel.id !== name);
  $('panel').classList.remove('collapsed');
  $('collapse').textContent = 'Hide panel ↓';
  $('collapse').setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => {
    resize();
    if (name === 'compare') drawComparison();
  });
}
function searchCountries() {
  const query = normalizeText($('countrySearch').value.trim());
  $('results').replaceChildren();
  if (!query) {
    $('results').hidden = true;
    $('searchMessage').hidden = true;
    lastSearchResults = [];
    return;
  }
  const matches = features.filter(f => f.search.includes(query));
  matches.sort((a, b) => Number(normalizeText(b.name).startsWith(query)) - Number(normalizeText(a.name).startsWith(query)));
  lastSearchResults = matches.slice(0, 20);
  for (const f of lastSearchResults) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('span');
    name.textContent = f.name;
    const region = document.createElement('small');
    region.textContent = f.properties.CONTINENT || 'World';
    button.append(name, region);
    button.addEventListener('click', () => selectCountry(f));
    item.append(button);
    $('results').append(item);
  }
  $('results').hidden = lastSearchResults.length === 0;
  $('searchMessage').hidden = false;
  $('searchMessage').textContent = matches.length
    ? `${matches.length} match${matches.length === 1 ? '' : 'es'}${matches.length > 20 ? ' · showing the first 20; refine your search' : ''}`
    : 'No match. Try another name or use the directory.';
}
const NATURAL_EARTH_COMMIT = 'ca96624a56bd078437bca8184e78163e5039ad19';
const NATURAL_EARTH_SHA256 = '3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb';
async function fetchJSON(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(url, {signal: controller.signal, mode: 'cors'});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    if (globalThis.crypto && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      if (hex !== NATURAL_EARTH_SHA256) throw new Error('Boundary data failed integrity check');
    }
    const data = JSON.parse(new TextDecoder().decode(buffer));
    if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || data.features.length < 150) throw new Error('Unexpected boundary data');
    return data;
  } finally {
    clearTimeout(timer);
  }
}
async function loadLibrary() {
  let timer;
  try {
    return await Promise.race([
      import('https://cdn.jsdelivr.net/npm/d3-geo@3.1.1/+esm'),
      new Promise((_, reject) => timer = setTimeout(() => reject(new Error('Projection-library request timed out')), 20000))
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function boot() {
  if (booting) return;
  booting = true;
  $('loading').hidden = false;
  $('spinner').hidden = false;
  $('retry').hidden = true;
  $('loadingTitle').textContent = 'Bringing the world together';
  $('loadingText').textContent = 'Loading the projection library and Natural Earth boundaries…';
  $('viewer').setAttribute('aria-busy', 'true');
  try {
    if (!geo) geo = await loadLibrary();
    const urls = [
      'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_50m_admin_0_countries.geojson',
      'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_50m_admin_0_countries.geojson'
    ];
    let data;
    let lastError;
    for (let i = 0; i < urls.length; i++) {
      try {
        if (i) $('loadingText').textContent = 'Trying the backup boundary-data host…';
        data = await fetchJSON(urls[i]);
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!data) throw lastError || new Error('Boundary data unavailable');
    prepareData(data);
    state.ready = true;
    document.querySelectorAll('[data-ready]').forEach(control => control.disabled = false);
    $('loading').hidden = true;
    $('viewer').setAttribute('aria-busy', 'false');
    $('dataStatus').textContent = `${features.length} map entities · Natural Earth 1:50m · pinned ${NATURAL_EARTH_COMMIT.slice(0, 7)}`;
    mapDirty = true;
    textureDirty = true;
    resize();
    announce('The world is ready. Choose a country, rotate the globe, or switch to Equal Earth.');
    if (!gl) notify('WebGL is unavailable. Equal Earth map mode is ready instead.');
  } catch (error) {
    console.error('Explorer initialization failed:', error);
    $('spinner').hidden = true;
    $('loadingTitle').textContent = 'The world could not load';
    $('loadingText').textContent = 'Check your connection and whether your browser or network blocks jsDelivr or GitHub. Nothing needs installing. You can still read The story and source notes.';
    $('retry').hidden = false;
    $('viewer').setAttribute('aria-busy', 'false');
    $('dataStatus').textContent = 'Boundary data unavailable';
    announce('Map loading failed. A retry button and source notes are available.');
  } finally {
    booting = false;
  }
}
function localPoint(event) {
  const rect = scene.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}
function hideHover() {
  if (state.hover) {
    state.hover = null;
    requestDraw();
  }
  $('tooltip').hidden = true;
  scene.classList.remove('pointing');
}
scene.addEventListener('pointerdown', event => {
  if (!state.ready || (event.pointerType === 'mouse' && event.button !== 0)) return;
  stopAnimation();
  cancelAnimationFrame(hoverFrame);
  scene.setPointerCapture(event.pointerId);
  const p = localPoint(event);
  pointers.set(event.pointerId, p);
  hideHover();
  scene.classList.add('dragging');
  if (pointers.size === 1) {
    gesture = {start: p, last: p, moved: 0, began: performance.now(), pinched: false};
  } else if (pointers.size === 2) {
    const values = [...pointers.values()];
    gesture.pinched = true;
    gesture.distance = Math.max(1, Math.hypot(values[0][0] - values[1][0], values[0][1] - values[1][1]));
  }
});
scene.addEventListener('pointermove', event => {
  const p = localPoint(event);
  if (pointers.has(event.pointerId)) {
    pointers.set(event.pointerId, p);
    if (pointers.size === 2) {
      const values = [...pointers.values()];
      const distance = Math.max(1, Math.hypot(values[0][0] - values[1][0], values[0][1] - values[1][1]));
      const midpoint = [(values[0][0] + values[1][0]) / 2, (values[0][1] + values[1][1]) / 2];
      zoomAt(distance / Math.max(1, gesture.distance), midpoint);
      gesture.distance = distance;
      gesture.pinched = true;
      return;
    }
    if (pointers.size > 2) return;
    const dx = p[0] - gesture.last[0];
    const dy = p[1] - gesture.last[1];
    gesture.moved += Math.hypot(dx, dy);
    if (state.mode === 'globe') {
      const rate = 180 / Math.PI / (baseRadius * state.zoom);
      state.lon = wrap(state.lon - dx * rate);
      state.lat = clamp(state.lat + dy * rate, -89, 89);
    } else {
      state.panX += dx;
      state.panY += dy;
    }
    gesture.last = p;
    requestDraw();
    return;
  }
  if (event.pointerType !== 'mouse' || !state.ready) return;
  cancelAnimationFrame(hoverFrame);
  hoverFrame = requestAnimationFrame(() => {
    const hit = pickCountry(p);
    if (state.hover !== hit) {
      state.hover = hit;
      requestDraw();
    }
    scene.classList.toggle('pointing', !!hit);
    $('tooltip').hidden = !hit;
    if (hit) {
      $('tooltip').textContent = hit.name;
      $('tooltip').style.left = `${clamp(p[0] + 14, 8, Math.max(8, W - 228))}px`;
      $('tooltip').style.top = `${clamp(p[1] + 15, 65, Math.max(65, H - 48))}px`;
    }
  });
});
function releasePointer(event, cancelled = false) {
  if (!pointers.has(event.pointerId)) return;
  const p = pointers.get(event.pointerId);
  const shouldSelect = pointers.size === 1 && gesture && !gesture.pinched && gesture.moved < 7 && performance.now() - gesture.began < 800 && !cancelled;
  pointers.delete(event.pointerId);
  if (scene.hasPointerCapture(event.pointerId)) scene.releasePointerCapture(event.pointerId);
  if (pointers.size === 1) {
    gesture.last = [...pointers.values()][0];
    gesture.pinched = true;
  }
  if (!pointers.size) {
    scene.classList.remove('dragging');
    gesture = null;
  }
  if (shouldSelect) {
    const hit = pickCountry(p);
    if (hit) selectCountry(hit, false);
  }
}
scene.addEventListener('pointerup', event => releasePointer(event));
scene.addEventListener('pointercancel', event => releasePointer(event, true));
scene.addEventListener('lostpointercapture', event => {
  if (pointers.has(event.pointerId)) releasePointer(event, true);
});
scene.addEventListener('pointerleave', () => {
  if (!pointers.size) {
    cancelAnimationFrame(hoverFrame);
    hideHover();
  }
});
scene.addEventListener('wheel', event => {
  if (!state.ready) return;
  event.preventDefault();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? H : 1);
  zoomAt(Math.exp(-clamp(delta, -150, 150) * .0025), localPoint(event));
  hideHover();
}, {passive: false});
scene.addEventListener('keydown', event => {
  const handled = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', '_', 'Home'];
  if (!handled.includes(event.key)) return;
  event.preventDefault();
  stopAnimation();
  if (['+', '='].includes(event.key)) zoomAt(1.25);
  else if (['-', '_'].includes(event.key)) zoomAt(.8);
  else if (event.key === 'Home') resetView();
  else if (state.mode === 'globe') {
    if (event.key === 'ArrowLeft') state.lon -= 8 / state.zoom;
    if (event.key === 'ArrowRight') state.lon += 8 / state.zoom;
    if (event.key === 'ArrowUp') state.lat = clamp(state.lat + 8 / state.zoom, -89, 89);
    if (event.key === 'ArrowDown') state.lat = clamp(state.lat - 8 / state.zoom, -89, 89);
  } else {
    if (event.key === 'ArrowLeft') state.panX += 35;
    if (event.key === 'ArrowRight') state.panX -= 35;
    if (event.key === 'ArrowUp') state.panY += 35;
    if (event.key === 'ArrowDown') state.panY -= 35;
  }
  requestDraw();
});

$('globeButton').addEventListener('click', () => setMode('globe'));
$('equalButton').addEventListener('click', () => setMode('equal'));
$('zoomIn').addEventListener('click', () => zoomAt(1.3));
$('zoomOut').addEventListener('click', () => zoomAt(1 / 1.3));
$('home').addEventListener('click', resetView);
$('labelButton').addEventListener('click', () => {
  state.labels = !state.labels;
  $('labelButton').setAttribute('aria-pressed', String(state.labels));
  requestDraw();
});
$('meridian').addEventListener('input', event => setMeridian(Number(event.target.value)));
$('lensToggle').addEventListener('change', event => {
  state.lens = event.target.checked;
  textureDirty = true;
  mapDirty = true;
  requestDraw();
});
$('lensProjection').addEventListener('change', event => setMode(event.target.value));
$('tryMeridian').addEventListener('click', () => {
  setMode('equal');
  setMeridian(160);
  notify('Pacific-centered. Move the slider to choose your own center.');
});
$('countrySelect').addEventListener('change', event => {
  selectCountry(features.find(f => f.key === event.target.value));
});
$('countrySearch').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchCountries, 90);
});
$('countrySearch').addEventListener('keydown', event => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    clearTimeout(searchTimer);
    searchCountries();
    $('results').querySelector('button')?.focus();
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    clearTimeout(searchTimer);
    searchCountries();
    if (lastSearchResults.length) selectCountry(lastSearchResults[0]);
  }
  if (event.key === 'Escape') {
    $('countrySearch').value = '';
    searchCountries();
  }
});
$('results').addEventListener('keydown', event => {
  const buttons = [...$('results').querySelectorAll('button')];
  const index = buttons.indexOf(document.activeElement);
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    buttons[Math.min(buttons.length - 1, index + 1)]?.focus();
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (index <= 0) $('countrySearch').focus();
    else buttons[index - 1].focus();
  }
  if (event.key === 'Escape') {
    $('countrySearch').focus();
    $('results').hidden = true;
  }
});
$('focusSelected').addEventListener('click', () => focusCountry(state.selected));
$('compareSelected').addEventListener('click', () => {
  if (!state.selected) return;
  $('compareA').value = state.selected.key;
  setTab('compare');
});
function findFeatureByCode(code) {
  return features.find(f => f.properties.ADM0_A3 === code || f.properties.ISO_A3 === code || f.properties.ISO_A3_EH === code || f.properties.SOV_A3 === code || f.name === code);
}
const SIZE_PRESETS = {
  africa: () => ({a: 'continent-Africa', b: findFeatureByCode('GRL')}),
  canada: () => ({a: findFeatureByCode('CAN'), b: findFeatureByCode('GRL')}),
  china: () => ({a: findFeatureByCode('CHN'), b: findFeatureByCode('GRL')}),
  australia: () => ({a: findFeatureByCode('AUS'), b: findFeatureByCode('GRL')}),
  india: () => ({a: findFeatureByCode('IND'), b: findFeatureByCode('GRL')}),
  japan: () => ({a: findFeatureByCode('JPN'), b: findFeatureByCode('GRL')})
};
function clearPresetActive() {
  document.querySelectorAll('[data-preset]').forEach(btn => btn.classList.remove('active'));
}
function applyPreset(name) {
  const preset = SIZE_PRESETS[name] && SIZE_PRESETS[name]();
  if (!preset) return;
  const aKey = typeof preset.a === 'string' ? preset.a : (preset.a && preset.a.key);
  const bKey = preset.b && preset.b.key;
  if (aKey && entities.has(aKey)) $('compareA').value = aKey;
  if (bKey && entities.has(bKey)) $('compareB').value = bKey;
  clearPresetActive();
  const active = document.querySelector(`[data-preset="${name}"]`);
  if (active) active.classList.add('active');
  drawComparison();
}
$('compareA').addEventListener('change', () => { clearPresetActive(); drawComparison(); });
$('compareB').addEventListener('change', () => { clearPresetActive(); drawComparison(); });
document.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => applyPreset(btn.dataset.preset)));
document.querySelectorAll('[data-tab]').forEach(button => {
  button.addEventListener('click', () => setTab(button.dataset.tab));
  button.addEventListener('keydown', event => {
    const buttons = [...document.querySelectorAll('[data-tab]')];
    const index = buttons.indexOf(button);
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % buttons.length;
    if (event.key === 'ArrowLeft') next = (index + buttons.length - 1) % buttons.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = buttons.length - 1;
    if (next !== null) {
      event.preventDefault();
      setTab(buttons[next].dataset.tab, true);
    }
  });
});
$('collapse').addEventListener('click', () => {
  const collapsed = $('panel').classList.toggle('collapsed');
  $('collapse').setAttribute('aria-expanded', String(!collapsed));
  $('collapse').textContent = collapsed ? 'Open panel ↑' : 'Hide panel ↓';
  requestAnimationFrame(resize);
});
$('sourcesButton').addEventListener('click', () => {
  setTab('story');
  $('sourcesDetails').open = true;
  requestAnimationFrame(() => {
    const body = $('panelBody');
    const details = $('sourcesDetails');
    body.scrollTop += details.getBoundingClientRect().top - body.getBoundingClientRect().top - 60;
    details.querySelector('summary').focus({preventScroll: true});
  });
});
$('fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    else notify('Native fullscreen is unavailable. This layout already fills the browser viewport.');
  } catch {
    notify('Fullscreen was blocked by this browser.');
  }
});
document.addEventListener('fullscreenchange', () => {
  const active = !!document.fullscreenElement;
  $('fullscreen').setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
  $('fullscreen').title = active ? 'Exit fullscreen' : 'Enter fullscreen';
  resize();
});
$('retry').addEventListener('click', boot);
function analyticsPreference(value) {
  try { localStorage.setItem('ee-analytics', value); } catch {}
  window.gtag('consent', 'update', {analytics_storage: value});
  $('privacy').hidden = true;
  $('privacyButton').focus();
  announce(value === 'granted' ? 'Analytics storage allowed.' : 'Analytics storage denied.');
}
$('allowAnalytics').addEventListener('click', () => analyticsPreference('granted'));
$('denyAnalytics').addEventListener('click', () => analyticsPreference('denied'));
$('privacyButton').addEventListener('click', () => {
  $('privacy').hidden = false;
  $('denyAnalytics').focus();
});
$('privacy').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    $('privacy').hidden = true;
    $('privacyButton').focus();
  }
});
try {
  if (!localStorage.getItem('ee-analytics')) $('privacy').hidden = false;
} catch {
  $('privacy').hidden = false;
}
globeCanvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  gl = null;
  $('globeButton').disabled = true;
  setMode('equal');
  notify('The 3D graphics context was lost. Switched to Equal Earth.');
});
globeCanvas.addEventListener('webglcontextrestored', () => {
  initializeGL();
  textureDirty = true;
  requestDraw();
  if (gl) notify('3D graphics are available again.');
});
const resizeObserver = new ResizeObserver(resize);
resizeObserver.observe($('viewer'));
resizeObserver.observe($('comparison'));
window.addEventListener('resize', resize);
initializeGL();
syncModeUI();
resize();
boot();
