const DPI = 300;
const MM_TO_PX = DPI / 25.4;
const MM_PER_IN = 25.4;

const cropCanvas = document.getElementById("cropCanvas");
const sheetCanvas = document.getElementById("sheetCanvas");
const cropStage = document.getElementById("cropStage");
const sheetWrap = document.getElementById("sheetWrap");
const workspace = document.getElementById("workspace");
const fileInput = document.getElementById("fileInput");
const addFileInput = document.getElementById("addFileInput");
const dropZone = document.getElementById("dropZone");
const peopleListEl = document.getElementById("peopleList");

let unit = "mm";
let nextPhotoId = 1;
let renderRaf = null;
let pendingCropRebuild = false;

function createPhotoItem(label) {
  const workingCanvas = document.createElement("canvas");
  const processedCanvas = document.createElement("canvas");
  return {
    id: nextPhotoId++,
    label: label || `Photo ${nextPhotoId - 1}`,
    workingCanvas,
    workingCtx: workingCanvas.getContext("2d", { willReadFrequently: true }),
    processedCanvas,
    thumbUrl: "",
    hasPhoto: false,
    copies: 4,
    panX: 0,
    panY: 0,
    zoom: 1,
    rot90: 0,
    tiltDeg: 0,
    brightness: 100,
    contrast: 100,
    warmth: 0,
    saturation: 100,
    skinSmooth: 0,
    sharpness: 0,
    bgRemoveEnabled: false,
    bgColor: "#ffffff",
    bgTolerance: 34,
    stampName: "",
    stampDate: "",
    dirty: true,
  };
}

const photos = [createPhotoItem("Photo 1")];
let activeIdx = 0;

let photoBorderEnabled = true;
let showGuide = true;
let enlarged = false;
let skipStartSlots = 0;
const manualSkippedSlots = new Set();
let lastSheetLayout = null;

let sheetZoom = 1;
let sheetPanX = 0;
let sheetPanY = 0;

function activePhoto() {
  return photos[activeIdx];
}

function scheduleRender(markDirty = true) {
  if (markDirty) {
    activePhoto().dirty = true;
    pendingCropRebuild = true;
  }
  if (renderRaf !== null) return;
  renderRaf = requestAnimationFrame(() => {
    renderRaf = null;
    const rebuild = pendingCropRebuild;
    pendingCropRebuild = false;
    renderCropPreview();
    if (rebuild || lastSheetLayout === null) renderSheet(false);
  });
}

// Unified single-finger pan + two-finger pinch-zoom gesture controller (prevents Android touch shaking)
function attachPinchPan(el, handlers) {
  const pts = new Map();
  let mode = null; // "pan" | "pinch"
  let moved = false;
  let startPanX = 0;
  let startPanY = 0;
  let startAnchorX = 0;
  let startAnchorY = 0;
  let startDist = 1;
  let startZoom = 1;

  function snapshotSingle() {
    const first = pts.values().next().value;
    if (!first) return;
    mode = "pan";
    startPanX = handlers.getPanX();
    startPanY = handlers.getPanY();
    startAnchorX = first.x;
    startAnchorY = first.y;
  }

  function snapshotPinch() {
    const [a, b] = Array.from(pts.values());
    mode = "pinch";
    startDist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
    startZoom = handlers.getZoom();
    startPanX = handlers.getPanX();
    startPanY = handlers.getPanY();
    startAnchorX = (a.x + b.x) / 2;
    startAnchorY = (a.y + b.y) / 2;
  }

  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    if (pts.size === 1) snapshotSingle();
    else if (pts.size >= 2) snapshotPinch();
  });

  el.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pts.size === 1 && mode === "pan") {
      const p = pts.values().next().value;
      const dx = p.x - startAnchorX;
      const dy = p.y - startAnchorY;
      if (Math.hypot(dx, dy) > 4) moved = true;
      if (moved || handlers.immediatePan) {
        handlers.setPan(startPanX + dx, startPanY + dy);
      }
    } else if (pts.size >= 2) {
      if (mode !== "pinch") snapshotPinch();
      const [a, b] = Array.from(pts.values());
      const curDist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      moved = true;
      handlers.setZoom(startZoom * (curDist / startDist));
      handlers.setPan(startPanX + (midX - startAnchorX), startPanY + (midY - startAnchorY));
    }
  });

  function endPointer(e) {
    if (!pts.has(e.pointerId)) return;
    const wasTap = pts.size === 1 && !moved;
    pts.delete(e.pointerId);
    if (pts.size === 1) {
      snapshotSingle();
    } else if (pts.size === 0) {
      mode = null;
      if (wasTap && handlers.onTap) handlers.onTap(e);
    }
  }

  el.addEventListener("pointerup", endPointer);
  el.addEventListener("pointercancel", endPointer);
}

function wrapNumberInputWithStepper(input, compact = false) {
  if (input.parentElement?.classList.contains("stepper")) return;
  const wrap = document.createElement("div");
  wrap.className = `stepper${compact ? " compact" : ""}`;
  const decBtn = document.createElement("button");
  decBtn.type = "button";
  decBtn.className = "stepper-btn dec";
  decBtn.textContent = "−";
  const incBtn = document.createElement("button");
  incBtn.type = "button";
  incBtn.className = "stepper-btn inc";
  incBtn.textContent = "+";

  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(decBtn);
  wrap.appendChild(input);
  wrap.appendChild(incBtn);

  function stepBy(dir) {
    const step = Number(input.step) || 1;
    const min = input.min !== "" ? Number(input.min) : -Infinity;
    const max = input.max !== "" ? Number(input.max) : Infinity;
    const cur = Number(input.value) || 0;
    const decimals = step < 1 ? (String(step).split(".")[1]?.length || 2) : 0;
    const next = Math.max(min, Math.min(max, Number((cur + dir * step).toFixed(decimals))));
    input.value = String(next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  decBtn.addEventListener("click", () => stepBy(-1));
  incBtn.addEventListener("click", () => stepBy(1));
}

function metricToMm(val) {
  const n = Number(val) || 0;
  return unit === "in" ? n * MM_PER_IN : n;
}

function formatDim(mmVal) {
  if (unit === "in") return (mmVal / MM_PER_IN).toFixed(2);
  return Number.isInteger(mmVal) ? String(mmVal) : mmVal.toFixed(1);
}

function switchUnit(newUnit) {
  if (newUnit === unit) return;
  const metricIds = ["photoW", "photoH", "paperW", "paperH", "gapInput", "marginInput", "innerBorderInput"];
  metricIds.forEach((id) => {
    const el = document.getElementById(id);
    const curMm = metricToMm(el.value);
    if (newUnit === "in") {
      el.step = "0.05";
      el.max = id.startsWith("paper") ? "24" : "12";
      el.value = (curMm / MM_PER_IN).toFixed(2);
    } else {
      el.step = id.startsWith("paper") ? "1" : "0.5";
      el.max = id.startsWith("paper") ? "600" : "300";
      el.value = (Math.round(curMm * 2) / 2).toString();
    }
  });

  unit = newUnit;
  document.getElementById("unitMmBtn").classList.toggle("active", unit === "mm");
  document.getElementById("unitInBtn").classList.toggle("active", unit === "in");
  document.querySelectorAll(".unit-lbl").forEach((el) => (el.textContent = unit));
  photos.forEach((p) => (p.dirty = true));
  renderAll(true);
}

function getPhotoMm() {
  const preset = document.getElementById("photoPreset").value;
  if (preset === "custom") {
    return {
      w: Math.max(5, Math.min(300, metricToMm(document.getElementById("photoW").value) || 35)),
      h: Math.max(5, Math.min(300, metricToMm(document.getElementById("photoH").value) || 45)),
    };
  }
  const [w, h] = preset.split("x").map(Number);
  return { w, h };
}

function getPaperMm() {
  const preset = document.getElementById("paperPreset").value;
  let w, h;
  if (preset === "custom") {
    w = Math.max(40, Math.min(600, metricToMm(document.getElementById("paperW").value) || 210));
    h = Math.max(40, Math.min(600, metricToMm(document.getElementById("paperH").value) || 297));
  } else {
    [w, h] = preset.split("x").map(Number);
  }
  const orient = document.getElementById("paperOrient").value;
  if (orient === "landscape" && w < h) return { w: h, h: w };
  if (orient === "portrait" && w > h) return { w: h, h: w };
  return { w, h };
}

function maxCopiesForSheet() {
  const paper = getPaperMm();
  const photo = getPhotoMm();
  const gap = Math.max(0, metricToMm(document.getElementById("gapInput").value));
  const margin = Math.max(0, metricToMm(document.getElementById("marginInput").value));
  const usableW = Math.max(1, paper.w - margin * 2);
  const usableH = Math.max(1, paper.h - margin * 2);
  const cols = Math.max(1, Math.floor((usableW + gap) / (photo.w + gap)));
  const rows = Math.max(1, Math.floor((usableH + gap) / (photo.h + gap)));
  return { cols, rows, max: Math.min(200, cols * rows) };
}

function isSlotSkipped(slotIdx) {
  return slotIdx < skipStartSlots || manualSkippedSlots.has(slotIdx);
}

function getCropTransformParams(item, w, h) {
  const imgW = item.workingCanvas.width;
  const imgH = item.workingCanvas.height;
  const totalRad = ((item.rot90 * 90 + item.tiltDeg) * Math.PI) / 180;
  const cosA = Math.abs(Math.cos(totalRad));
  const sinA = Math.abs(Math.sin(totalRad));
  const rotW = imgW * cosA + imgH * sinA;
  const rotH = imgW * sinA + imgH * cosA;
  const baseScale = Math.max(w / rotW, h / rotH);
  const scale = baseScale * item.zoom;
  const cx = w / 2 + item.panX * (w / 300);
  const cy = h / 2 + item.panY * (h / 385);
  return { cx, cy, scale, totalRad };
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16) || 255,
    parseInt(clean.slice(2, 4), 16) || 255,
    parseInt(clean.slice(4, 6), 16) || 255,
  ];
}

function applyAutoBgRemove(item, ctx, w, h) {
  if (!item.bgRemoveEnabled) return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const [newR, newG, newB] = hexToRgb(item.bgColor);

  const samples = [];
  for (let x = 2; x < w - 2; x += Math.max(4, Math.floor(w / 24))) {
    if (x < w * 0.25 || x > w * 0.75) {
      const i = (2 * w + x) * 4;
      samples.push([data[i], data[i + 1], data[i + 2]]);
    }
  }
  if (samples.length === 0) return;

  let refR = 0, refG = 0, refB = 0;
  for (const s of samples) {
    refR += s[0]; refG += s[1]; refB += s[2];
  }
  refR /= samples.length;
  refG /= samples.length;
  refB /= samples.length;

  const tol = item.bgTolerance * 2.2;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;

  function trySeed(x, y) {
    const pos = y * w + x;
    if (visited[pos]) return;
    const idx = pos * 4;
    const dist = Math.hypot(data[idx] - refR, data[idx + 1] - refG, data[idx + 2] - refB);
    if (dist <= tol) {
      visited[pos] = 1;
      queue[tail++] = pos;
    }
  }

  for (let x = 0; x < w; x++) trySeed(x, 0);
  for (let y = 0; y < Math.floor(h * 0.85); y++) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const pos = queue[head++];
    const x = pos % w;
    const y = (pos - x) / w;
    if (x > 0) trySeed(x - 1, y);
    if (x + 1 < w) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y + 1 < h) trySeed(x, y + 1);
  }

  for (let pos = 0; pos < w * h; pos++) {
    if (!visited[pos]) continue;
    const idx = pos * 4;
    const dist = Math.hypot(data[idx] - refR, data[idx + 1] - refG, data[idx + 2] - refB);
    const feather = dist > tol * 0.72 ? (tol - dist) / (tol * 0.28) : 1;
    const a = Math.max(0, Math.min(1, feather));
    data[idx] = data[idx] * (1 - a) + newR * a;
    data[idx + 1] = data[idx + 1] * (1 - a) + newG * a;
    data[idx + 2] = data[idx + 2] * (1 - a) + newB * a;
  }

  ctx.putImageData(imgData, 0, 0);
}

function applyToneAndSmooth(item, ctx, w, h) {
  if (item.warmth === 0 && item.skinSmooth === 0 && item.sharpness === 0) return;
  const imgData = ctx.getImageData(0, 0, w, h);
  const src = imgData.data;
  const len = src.length;

  if (item.warmth !== 0) {
    const rShift = item.warmth * 1.1;
    const bShift = -item.warmth * 1.1;
    for (let i = 0; i < len; i += 4) {
      src[i] = Math.max(0, Math.min(255, src[i] + rShift));
      src[i + 2] = Math.max(0, Math.min(255, src[i + 2] + bShift));
    }
  }

  if (item.skinSmooth > 0) {
    const copy = new Uint8ClampedArray(src);
    const strength = item.skinSmooth / 100;
    const rangeThreshold = 18 + strength * 26;
    const radius = strength > 0.55 ? 2 : 1;

    for (let y = radius; y < h - radius; y++) {
      for (let x = radius; x < w - radius; x++) {
        const idx = (y * w + x) * 4;
        const cr = copy[idx];
        const cg = copy[idx + 1];
        const cb = copy[idx + 2];

        const isSkin = cr > 65 && cg > 40 && cb > 20 && cr > cb && (cr - cb) > 10;
        const localWeight = isSkin ? strength : strength * 0.35;
        if (localWeight <= 0.02) continue;

        let sumR = cr, sumG = cg, sumB = cb, wSum = 1;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nIdx = ((y + dy) * w + (x + dx)) * 4;
            const dr = copy[nIdx] - cr;
            const dg = copy[nIdx + 1] - cg;
            const db = copy[nIdx + 2] - cb;
            const colorDist = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
            if (colorDist < rangeThreshold * 3) {
              const weight = 1 - colorDist / (rangeThreshold * 3);
              sumR += copy[nIdx] * weight;
              sumG += copy[nIdx + 1] * weight;
              sumB += copy[nIdx + 2] * weight;
              wSum += weight;
            }
          }
        }
        src[idx] = cr * (1 - localWeight) + (sumR / wSum) * localWeight;
        src[idx + 1] = cg * (1 - localWeight) + (sumG / wSum) * localWeight;
        src[idx + 2] = cb * (1 - localWeight) + (sumB / wSum) * localWeight;
      }
    }
  }

  if (item.sharpness > 0) {
    const copy = new Uint8ClampedArray(src);
    const amt = (item.sharpness / 100) * 0.75;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = (y * w + x) * 4;
        const top = ((y - 1) * w + x) * 4;
        const bot = ((y + 1) * w + x) * 4;
        const lft = (y * w + (x - 1)) * 4;
        const rgt = (y * w + (x + 1)) * 4;
        for (let c = 0; c < 3; c++) {
          const avg = (copy[top + c] + copy[bot + c] + copy[lft + c] + copy[rgt + c]) * 0.25;
          const v = copy[idx + c] + (copy[idx + c] - avg) * amt;
          src[idx + c] = Math.max(0, Math.min(255, v));
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

function drawStampOverlay(item, ctx, w, h) {
  const name = item.stampName.trim();
  const date = item.stampDate.trim();
  if (!name && !date) return;

  const lines = [name, date].filter(Boolean);
  const stripH = Math.round(h * (lines.length === 2 ? 0.145 : 0.095));
  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, h - stripH, w, stripH);
  ctx.strokeStyle = "#d1d5db";
  ctx.lineWidth = Math.max(1, w * 0.002);
  ctx.beginPath();
  ctx.moveTo(0, h - stripH);
  ctx.lineTo(w, h - stripH);
  ctx.stroke();

  ctx.fillStyle = "#111827";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const fontSize = Math.round(w * 0.052);
  ctx.font = `700 ${fontSize}px Inter, sans-serif`;
  if (lines.length === 1) {
    ctx.fillText(lines[0], w / 2, h - stripH / 2, w * 0.92);
  } else {
    ctx.fillText(lines[0], w / 2, h - stripH * 0.67, w * 0.92);
    ctx.font = `600 ${Math.round(fontSize * 0.9)}px Inter, sans-serif`;
    ctx.fillText(lines[1], w / 2, h - stripH * 0.29, w * 0.92);
  }
  ctx.restore();
}

function buildProcessedPhoto(item) {
  const photo = getPhotoMm();
  const w = Math.round(photo.w * MM_TO_PX);
  const h = Math.round(photo.h * MM_TO_PX);
  const target = item.processedCanvas;
  target.width = w;
  target.height = h;
  const ctx = target.getContext("2d", { willReadFrequently: true });

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  if (item.hasPhoto) {
    const { cx, cy, scale, totalRad } = getCropTransformParams(item, w, h);
    ctx.save();
    ctx.filter = `brightness(${item.brightness}%) contrast(${item.contrast}%) saturate(${item.saturation}%)`;
    ctx.translate(cx, cy);
    ctx.rotate(totalRad);
    ctx.scale(scale, scale);
    ctx.drawImage(item.workingCanvas, -item.workingCanvas.width / 2, -item.workingCanvas.height / 2);
    ctx.restore();

    applyAutoBgRemove(item, ctx, w, h);
    applyToneAndSmooth(item, ctx, w, h);
  } else {
    ctx.fillStyle = "#1a1f27";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#9aa3b2";
    ctx.font = `${Math.round(w * 0.055)}px Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(item.label, w / 2, h / 2);
  }

  drawStampOverlay(item, ctx, w, h);
  item.dirty = false;
}

function renderPeopleList() {
  peopleListEl.innerHTML = "";
  photos.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = `person-item${idx === activeIdx ? " active" : ""}`;
    row.addEventListener("click", (e) => {
      if (e.target.closest("input") || e.target.closest("button") || e.target.closest(".stepper")) return;
      selectPerson(idx);
    });

    const left = document.createElement("div");
    left.className = "person-left";

    if (item.thumbUrl) {
      const img = document.createElement("img");
      img.className = "person-thumb";
      img.src = item.thumbUrl;
      img.alt = item.label;
      left.appendChild(img);
    } else {
      const blank = document.createElement("div");
      blank.className = "person-thumb";
      left.appendChild(blank);
    }

    const meta = document.createElement("div");
    meta.className = "person-meta";
    const nameEl = document.createElement("span");
    nameEl.className = "person-name";
    nameEl.textContent = item.label;
    const subEl = document.createElement("span");
    subEl.className = "person-sub";
    subEl.textContent = item.hasPhoto ? `${item.copies} copies` : "No image";
    meta.appendChild(nameEl);
    meta.appendChild(subEl);
    left.appendChild(meta);

    const right = document.createElement("div");
    right.className = "person-right";
    const copiesIn = document.createElement("input");
    copiesIn.type = "number";
    copiesIn.min = "0";
    copiesIn.max = "120";
    copiesIn.step = "1";
    copiesIn.value = String(item.copies);
    copiesIn.title = "Copies for this photo";
    copiesIn.addEventListener("input", () => {
      item.copies = Math.max(0, Math.min(120, Number(copiesIn.value) || 0));
      subEl.textContent = item.hasPhoto ? `${item.copies} copies` : "No image";
      renderSheet(false);
    });
    right.appendChild(copiesIn);
    wrapNumberInputWithStepper(copiesIn, true);

    if (photos.length > 1) {
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "remove-btn";
      rm.textContent = "×";
      rm.title = "Remove photo";
      rm.addEventListener("click", () => {
        photos.splice(idx, 1);
        if (activeIdx >= photos.length) activeIdx = photos.length - 1;

syncControlsFromActive();
        renderPeopleList();
        renderAll(false);
      });
      right.appendChild(rm);
    }

    row.appendChild(left);
    row.appendChild(right);
    peopleListEl.appendChild(row);
  });
}

const RANGE_CONTROLS = [
  { id: "zoomRange", valId: "zoomVal", prop: "zoom", fmt: (v) => `${Number(v).toFixed(2)}x` },
  { id: "tiltRange", valId: "tiltVal", prop: "tiltDeg", fmt: (v) => `${Number(v).toFixed(1)}°` },
  { id: "brightRange", valId: "brightVal", prop: "brightness", fmt: (v) => `${v}%` },
  { id: "contrastRange", valId: "contrastVal", prop: "contrast", fmt: (v) => `${v}%` },
  { id: "warmRange", valId: "warmVal", prop: "warmth", fmt: (v) => (v > 0 ? `+${v}` : `${v}`) },
  { id: "satRange", valId: "satVal", prop: "saturation", fmt: (v) => `${v}%` },
  { id: "smoothRange", valId: "smoothVal", prop: "skinSmooth", fmt: (v) => `${v}%` },
  { id: "sharpRange", valId: "sharpVal", prop: "sharpness", fmt: (v) => `${v}%` },
  { id: "bgTolRange", valId: "bgTolVal", prop: "bgTolerance", fmt: (v) => `${v}` },
];

RANGE_CONTROLS.forEach(({ id, valId, prop, fmt }) => {
  document.getElementById(id).addEventListener("input", (e) => {
    const val = Number(e.target.value);
    activePhoto()[prop] = val;
    document.getElementById(valId).textContent = fmt(val);
    scheduleRender(true);
  });
});

function syncControlsFromActive() {
  const item = activePhoto();
  document.getElementById("cropPanelTitle").textContent = `Crop & Edit (${item.label})`;
  RANGE_CONTROLS.forEach(({ id, valId, prop, fmt }) => {
    const val = item[prop];
    document.getElementById(id).value = String(val);
    document.getElementById(valId).textContent = fmt(val);
  });

  const bgBtn = document.getElementById("bgRemoveToggleBtn");
  bgBtn.classList.toggle("active", item.bgRemoveEnabled);
  bgBtn.textContent = item.bgRemoveEnabled ? "On" : "Off";
  document.getElementById("bgColorPicker").value = item.bgColor;

  document.getElementById("stampName").value = item.stampName;
  document.getElementById("stampDate").value = item.stampDate;
}

function selectPerson(idx) {
  activeIdx = idx;

syncControlsFromActive();
  renderPeopleList();
  renderCropPreview();
}

function renderCropPreview() {
  const item = activePhoto();
  if (item.dirty) buildProcessedPhoto(item);

  const photo = getPhotoMm();
  cropStage.style.aspectRatio = `${photo.w} / ${photo.h}`;
  document.getElementById("cropDimLabel").textContent = `${formatDim(photo.w)} × ${formatDim(photo.h)} ${unit}`;

  const src = item.processedCanvas;
  cropCanvas.width = src.width;
  cropCanvas.height = src.height;
  const ctx = cropCanvas.getContext("2d");
  ctx.drawImage(src, 0, 0);

  if (showGuide) {
    ctx.save();
    ctx.strokeStyle = "rgba(245, 158, 11, 0.72)";
    ctx.lineWidth = Math.max(1.5, src.width * 0.004);
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.ellipse(src.width / 2, src.height * 0.41, src.width * 0.25, src.height * 0.25, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, src.height * 0.12);
    ctx.lineTo(src.width, src.height * 0.12);
    ctx.moveTo(0, src.height * 0.75);
    ctx.lineTo(src.width, src.height * 0.75);
    ctx.stroke();
    ctx.restore();
  }
}

function renderSheet(isExport = false, targetCanvas = sheetCanvas) {
  for (const item of photos) {
    if (item.dirty) buildProcessedPhoto(item);
  }

  const photo = getPhotoMm();
  const paper = getPaperMm();
  const sheetW = Math.round(paper.w * MM_TO_PX);
  const sheetH = Math.round(paper.h * MM_TO_PX);
  targetCanvas.width = sheetW;
  targetCanvas.height = sheetH;
  const ctx = targetCanvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, sheetW, sheetH);

  const gapPx = Math.max(0, metricToMm(document.getElementById("gapInput").value)) * MM_TO_PX;
  const marginPx = Math.max(0, metricToMm(document.getElementById("marginInput").value)) * MM_TO_PX;
  const innerPx = Math.max(0, metricToMm(document.getElementById("innerBorderInput").value)) * MM_TO_PX;
  const photoBorderPx = photoBorderEnabled ? Math.max(1.5, MM_TO_PX * 0.25) : 0;
  const photoWPx = photo.w * MM_TO_PX;
  const photoHPx = photo.h * MM_TO_PX;

  const grid = maxCopiesForSheet();
  const queue = [];
  for (const item of photos) {
    for (let c = 0; c < item.copies; c++) {
      queue.push(item);
    }
  }

  const cutStyle = document.getElementById("cutStyle").value;
  let qPtr = 0;
  let skippedCount = 0;
  let placedCount = 0;

  for (let slot = 0; slot < grid.max; slot++) {
    const col = slot % grid.cols;
    const row = Math.floor(slot / grid.cols);
    const x = marginPx + col * (photoWPx + gapPx);
    const y = marginPx + row * (photoHPx + gapPx);

    if (isSlotSkipped(slot)) {
      skippedCount++;
      if (!isExport) {
        ctx.save();
        ctx.fillStyle = "#f3f4f6";
        ctx.fillRect(x, y, photoWPx, photoHPx);
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = Math.max(1.5, MM_TO_PX * 0.2);
        ctx.setLineDash([MM_TO_PX * 1.6, MM_TO_PX * 1.4]);
        ctx.strokeRect(x, y, photoWPx, photoHPx);
        ctx.fillStyle = "#94a3b8";
        ctx.font = `700 ${Math.round(photoWPx * 0.11)}px Inter, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("CUT / SKIP", x + photoWPx / 2, y + photoHPx / 2);
        ctx.restore();
      }
      continue;
    }

    if (qPtr >= queue.length) continue;
    const item = queue[qPtr++];
    placedCount++;

    const drawX = x + innerPx;
    const drawY = y + innerPx;
    const drawW = Math.max(1, photoWPx - innerPx * 2);
    const drawH = Math.max(1, photoHPx - innerPx * 2);

    if (innerPx > 0) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, y, photoWPx, photoHPx);
    }
    ctx.drawImage(item.processedCanvas, drawX, drawY, drawW, drawH);

    if (photoBorderPx > 0) {
      ctx.save();
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = photoBorderPx;
      ctx.strokeRect(
        drawX + photoBorderPx / 2,
        drawY + photoBorderPx / 2,
        drawW - photoBorderPx,
        drawH - photoBorderPx
      );
      ctx.restore();
    }

    if (cutStyle === "dashed" || cutStyle === "solid") {
      ctx.save();
      ctx.strokeStyle = "#6b7280";
      ctx.lineWidth = Math.max(1.5, MM_TO_PX * 0.22);
      if (cutStyle === "dashed") {
        ctx.setLineDash([MM_TO_PX * 1.8, MM_TO_PX * 1.4]);
      }
      ctx.strokeRect(x, y, photoWPx, photoHPx);
      ctx.restore();
    } else if (cutStyle === "marks") {
      const m = MM_TO_PX * 2.2;
      ctx.save();
      ctx.strokeStyle = "#374151";
      ctx.lineWidth = Math.max(1.5, MM_TO_PX * 0.25);
      ctx.beginPath();
      ctx.moveTo(x - m, y); ctx.lineTo(x + m, y);
      ctx.moveTo(x, y - m); ctx.lineTo(x, y + m);
      ctx.moveTo(x + photoWPx - m, y); ctx.lineTo(x + photoWPx + m, y);
      ctx.moveTo(x + photoWPx, y - m); ctx.lineTo(x + photoWPx, y + m);
      ctx.moveTo(x - m, y + photoHPx); ctx.lineTo(x + m, y + photoHPx);
      ctx.moveTo(x, y + photoHPx - m); ctx.lineTo(x, y + photoHPx + m);
      ctx.moveTo(x + photoWPx - m, y + photoHPx); ctx.lineTo(x + photoWPx + m, y + photoHPx);
      ctx.moveTo(x + photoWPx, y + photoHPx - m); ctx.lineTo(x + photoWPx, y + photoHPx + m);
      ctx.stroke();
      ctx.restore();
    }
  }

  if (!isExport) {
    lastSheetLayout = {
      cols: grid.cols,
      rows: grid.rows,
      max: grid.max,
      marginPx,
      gapPx,
      photoWPx,
      photoHPx,
      sheetW,
      sheetH,
    };
    const freeSlots = Math.max(0, grid.max - skippedCount - placedCount);
    const overflow = Math.max(0, queue.length - placedCount);
    const infoEl = document.getElementById("sheetInfoLabel");
    const tipEl = document.getElementById("sheetTipLabel");
    infoEl.textContent = `${formatDim(paper.w)} × ${formatDim(paper.h)} ${unit} · ${placedCount} placed · ${skippedCount} skipped · ${freeSlots} free`;
    if (overflow > 0) {
      tipEl.className = "panel-sub warn";
      tipEl.textContent = `${overflow} photo(s) do not fit on this page. Increase page size, lower skips, or reduce copies.`;
    } else {
      tipEl.className = "panel-sub";
      tipEl.textContent = "Tip: Tap/click any slot on the sheet to mark it as cut / empty, or pinch/drag to zoom and pan.";
    }
    document.getElementById("dynamicPageStyle").textContent =
      `@page { size: ${paper.w}mm ${paper.h}mm; margin: 0; }`;
  }
}

function renderAll(markActiveDirty = true) {
  if (markActiveDirty) activePhoto().dirty = true;
  renderCropPreview();
  renderSheet(false);
}

function makeSmallThumb(img) {
  const c = document.createElement("canvas");
  c.width = 56;
  c.height = 68;
  const ctx = c.getContext("2d");
  const scale = Math.max(c.width / img.width, c.height / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
  return c.toDataURL("image/jpeg", 0.78);
}

function loadFilesIntoQueue(files, appendMode) {
  const valid = Array.from(files || []).filter(
    (f) =>
      f &&
      (f.type.startsWith("image/") ||
        /\.(png|jpe?g|jfif|webp|gif|bmp|avif|svg|ico)$/i.test(f.name))
  );
  if (valid.length === 0) return;

  valid.forEach((file, i) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let targetItem;
        if (!appendMode && i === 0) {
          targetItem = activePhoto();
        } else {
          const baseName = file.name.replace(/\.[^.]+$/, "").slice(0, 18) || `Photo ${photos.length + 1}`;
          targetItem = createPhotoItem(baseName);
          photos.push(targetItem);
          activeIdx = photos.length - 1;
        }

        const maxDim = 1600;
        const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
        targetItem.workingCanvas.width = Math.max(1, Math.round(img.width * ratio));
        targetItem.workingCanvas.height = Math.max(1, Math.round(img.height * ratio));
        targetItem.workingCtx.drawImage(
          img,
          0,
          0,
          targetItem.workingCanvas.width,
          targetItem.workingCanvas.height
        );
        targetItem.thumbUrl = makeSmallThumb(img);
        targetItem.hasPhoto = true;
        targetItem.panX = 0;
        targetItem.panY = 0;
        targetItem.zoom = 1;
        targetItem.rot90 = 0;
        targetItem.tiltDeg = 0;
        targetItem.dirty = true;

syncControlsFromActive();
        renderPeopleList();
        renderAll(true);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

document.querySelectorAll('input[type="number"]').forEach((el) => wrapNumberInputWithStepper(el, false));
document.getElementById("unitMmBtn").addEventListener("click", () => switchUnit("mm"));
document.getElementById("unitInBtn").addEventListener("click", () => switchUnit("in"));

dropZone.addEventListener("click", () => {
  fileInput.value = "";
  fileInput.click();
});
fileInput.addEventListener("change", () => loadFilesIntoQueue(fileInput.files, false));

document.getElementById("addPersonBtn").addEventListener("click", () => {
  addFileInput.value = "";
  addFileInput.click();
});
addFileInput.addEventListener("change", () => loadFilesIntoQueue(addFileInput.files, true));

dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("drag");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag"));
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("drag");
  loadFilesIntoQueue(e.dataTransfer.files, false);
});

const workspaceDropOverlay = document.getElementById("workspaceDropOverlay");
let windowDragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
    e.preventDefault();
    windowDragDepth++;
    workspaceDropOverlay.hidden = false;
    dropZone.classList.add("drag");
  }
});
window.addEventListener("dragover", (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) {
    e.preventDefault();
  }
});
window.addEventListener("dragleave", () => {
  windowDragDepth = Math.max(0, windowDragDepth - 1);
  if (windowDragDepth === 0) {
    workspaceDropOverlay.hidden = true;
    dropZone.classList.remove("drag");
  }
});
window.addEventListener("drop", (e) => {
  if (e.target === dropZone || dropZone.contains(e.target)) {
    windowDragDepth = 0;
    workspaceDropOverlay.hidden = true;
    return;
  }
  e.preventDefault();
  windowDragDepth = 0;
  workspaceDropOverlay.hidden = true;
  dropZone.classList.remove("drag");
  if (e.dataTransfer && e.dataTransfer.files.length) {
    loadFilesIntoQueue(e.dataTransfer.files, false);
  }
});
window.addEventListener("paste", (e) => {
  if (!e.clipboardData) return;
  const files = [];
  for (const item of e.clipboardData.items) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length) {
    e.preventDefault();
    loadFilesIntoQueue(files, false);
  }
});

attachPinchPan(cropStage, {
  immediatePan: true,
  getPanX: () => activePhoto().panX,
  getPanY: () => activePhoto().panY,
  setPan: (x, y) => {
    const item = activePhoto();
    item.panX = x;
    item.panY = y;
    scheduleRender(true);
  },
  getZoom: () => activePhoto().zoom,
  setZoom: (z) => {
    const item = activePhoto();
    item.zoom = Math.max(0.5, Math.min(3.5, z));
    document.getElementById("zoomRange").value = item.zoom.toFixed(2);
    document.getElementById("zoomVal").textContent = `${item.zoom.toFixed(2)}x`;
    scheduleRender(true);
  },
});

cropStage.addEventListener("wheel", (e) => {
  e.preventDefault();
  const item = activePhoto();
  item.zoom = Math.max(0.5, Math.min(3.5, item.zoom - e.deltaY * 0.001));
  document.getElementById("zoomRange").value = item.zoom.toFixed(2);
  document.getElementById("zoomVal").textContent = `${item.zoom.toFixed(2)}x`;
  scheduleRender(true);
}, { passive: false });

function applySheetZoom() {
  if (sheetZoom <= 1) {
    sheetPanX = 0;
    sheetPanY = 0;
  }
  sheetCanvas.style.transform = `translate(${sheetPanX}px, ${sheetPanY}px) scale(${sheetZoom})`;
  document.getElementById("sheetZoomResetBtn").textContent = `${Math.round(sheetZoom * 100)}%`;
  document.getElementById("sheetZoomOutBtn").disabled = sheetZoom <= 1;
}

document.getElementById("sheetZoomOutBtn").addEventListener("click", () => {
  sheetZoom = Math.max(1.0, Math.round((sheetZoom - 0.25) * 100) / 100);
  applySheetZoom();
});
document.getElementById("sheetZoomInBtn").addEventListener("click", () => {
  sheetZoom = Math.min(3.0, Math.round((sheetZoom + 0.25) * 100) / 100);
  applySheetZoom();
});
document.getElementById("sheetZoomResetBtn").addEventListener("click", () => {
  sheetZoom = 1;
  sheetPanX = 0;
  sheetPanY = 0;
  applySheetZoom();
});

sheetWrap.addEventListener("wheel", (e) => {
  e.preventDefault();
  sheetZoom = Math.max(1.0, Math.min(3.0, sheetZoom - e.deltaY * 0.001));
  applySheetZoom();
}, { passive: false });

attachPinchPan(sheetWrap, {
  immediatePan: false,
  getPanX: () => sheetPanX,
  getPanY: () => sheetPanY,
  setPan: (x, y) => {
    sheetPanX = x;
    sheetPanY = y;
    applySheetZoom();
  },
  getZoom: () => sheetZoom,
  setZoom: (z) => {
    sheetZoom = Math.max(1.0, Math.min(3.0, z));
    applySheetZoom();
  },
  onTap: (e) => {
    if (!lastSheetLayout) return;
    const rect = sheetCanvas.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) return;

    const sx = ((e.clientX - rect.left) / rect.width) * lastSheetLayout.sheetW;
    const sy = ((e.clientY - rect.top) / rect.height) * lastSheetLayout.sheetH;
    const { cols, rows, marginPx, gapPx, photoWPx, photoHPx } = lastSheetLayout;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = marginPx + c * (photoWPx + gapPx);
        const y = marginPx + r * (photoHPx + gapPx);
        if (sx >= x && sx <= x + photoWPx && sy >= y && sy <= y + photoHPx) {
          const slotIdx = r * cols + c;
          if (slotIdx < skipStartSlots) {
            skipStartSlots = slotIdx;
            document.getElementById("skipSlotsInput").value = String(skipStartSlots);
          } else if (manualSkippedSlots.has(slotIdx)) {
            manualSkippedSlots.delete(slotIdx);
          } else {
            manualSkippedSlots.add(slotIdx);
          }
          renderSheet(false);
          return;
        }
      }
    }
  },
});

document.getElementById("skipSlotsInput").addEventListener("input", (e) => {
  skipStartSlots = Math.max(0, Math.min(120, Number(e.target.value) || 0));
  renderSheet(false);
});
document.getElementById("clearSkipsBtn").addEventListener("click", () => {
  skipStartSlots = 0;
  manualSkippedSlots.clear();
  document.getElementById("skipSlotsInput").value = "0";
  renderSheet(false);
});

document.getElementById("enlargeBtn").addEventListener("click", (e) => {
  enlarged = !enlarged;
  workspace.classList.toggle("enlarged-crop", enlarged);
  e.target.classList.toggle("active", enlarged);
  e.target.textContent = enlarged ? "Shrink" : "Enlarge";
});

document.getElementById("bgRemoveToggleBtn").addEventListener("click", (e) => {
  const item = activePhoto();
  item.bgRemoveEnabled = !item.bgRemoveEnabled;
  e.target.classList.toggle("active", item.bgRemoveEnabled);
  e.target.textContent = item.bgRemoveEnabled ? "On" : "Off";
  renderAll(true);
});
document.getElementById("bgColorPicker").addEventListener("input", (e) => {
  activePhoto().bgColor = e.target.value;
  scheduleRender(true);
});

document.getElementById("photoBorderToggleBtn").addEventListener("click", (e) => {
  photoBorderEnabled = !photoBorderEnabled;
  e.target.classList.toggle("active", photoBorderEnabled);
  e.target.textContent = photoBorderEnabled ? "On" : "Off";
  const innerEl = document.getElementById("innerBorderInput");
  if (photoBorderEnabled && metricToMm(innerEl.value) === 0) {
    innerEl.value = unit === "in" ? (1.5 / MM_PER_IN).toFixed(2) : "1.5";
  }
  renderSheet(false);
});

document.getElementById("rotLeftBtn").addEventListener("click", () => {
  activePhoto().rot90 = (activePhoto().rot90 + 3) % 4;
  renderAll(true);
});
document.getElementById("rotRightBtn").addEventListener("click", () => {
  activePhoto().rot90 = (activePhoto().rot90 + 1) % 4;
  renderAll(true);
});

document.getElementById("autoEnhanceBtn").addEventListener("click", () => {
  const item = activePhoto();
  item.brightness = 105;
  item.contrast = 107;
  item.warmth = 4;
  item.saturation = 104;
  item.skinSmooth = 24;
  item.sharpness = 26;

syncControlsFromActive();
  renderAll(true);
});

document.getElementById("resetToneBtn").addEventListener("click", () => {
  const item = activePhoto();
  item.brightness = 100;
  item.contrast = 100;
  item.warmth = 0;
  item.saturation = 100;
  item.skinSmooth = 0;
  item.sharpness = 0;

syncControlsFromActive();
  renderAll(true);
});

document.getElementById("resetCropBtn").addEventListener("click", () => {
  const item = activePhoto();
  item.panX = 0; item.panY = 0; item.zoom = 1; item.rot90 = 0; item.tiltDeg = 0;

syncControlsFromActive();
  renderAll(true);
});

document.getElementById("toggleGuideBtn").addEventListener("click", (e) => {
  showGuide = !showGuide;
  e.target.classList.toggle("active", showGuide);
  e.target.textContent = `Guide: ${showGuide ? "On" : "Off"}`;
  renderCropPreview();
});

document.getElementById("photoPreset").addEventListener("change", (e) => {
  document.getElementById("customPhotoRow").style.display =
    e.target.value === "custom" ? "grid" : "none";
  photos.forEach((p) => (p.dirty = true));
  renderAll(true);
});
document.getElementById("paperPreset").addEventListener("change", (e) => {
  document.getElementById("customPaperRow").style.display =
    e.target.value === "custom" ? "grid" : "none";
  renderSheet(false);
});
document.getElementById("fillPageBtn").addEventListener("click", () => {
  const grid = maxCopiesForSheet();
  let skipped = 0;
  for (let s = 0; s < grid.max; s++) {
    if (isSlotSkipped(s)) skipped++;
  }
  let otherCopies = 0;
  photos.forEach((p, idx) => {
    if (idx !== activeIdx) otherCopies += p.copies;
  });
  activePhoto().copies = Math.max(0, grid.max - skipped - otherCopies);
  renderPeopleList();
  renderSheet(false);
});

document.getElementById("stampName").addEventListener("input", (e) => {
  activePhoto().stampName = e.target.value;
  scheduleRender(true);
});
document.getElementById("stampDate").addEventListener("input", (e) => {
  activePhoto().stampDate = e.target.value;
  scheduleRender(true);
});

["photoW", "photoH"].forEach((id) =>
  document.getElementById(id).addEventListener("input", () => {
    photos.forEach((p) => (p.dirty = true));
    renderAll(true);
  })
);

["paperOrient", "paperW", "paperH", "gapInput", "marginInput", "innerBorderInput", "cutStyle"]
  .forEach((id) => document.getElementById(id).addEventListener("input", () => renderSheet(false)));

document.getElementById("downloadSingleBtn").addEventListener("click", () => {
  const item = activePhoto();
  if (item.dirty) buildProcessedPhoto(item);
  const maxKb = Number(document.getElementById("singleKbSelect").value) || 0;
  const src = item.processedCanvas;

  let dataUrl = src.toDataURL("image/jpeg", 0.95);
  if (maxKb > 0) {
    const targetBytes = maxKb * 1024;
    let lo = 0.2;
    let hi = 0.95;
    let best = src.toDataURL("image/jpeg", lo);
    for (let step = 0; step < 8; step++) {
      const mid = (lo + hi) / 2;
      const candidate = src.toDataURL("image/jpeg", mid);
      const approxBytes = Math.ceil(((candidate.length - 23) * 3) / 4);
      if (approxBytes <= targetBytes) {
        best = candidate;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    dataUrl = best;
  }

  const safeName = item.label.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "photo";
  const link = document.createElement("a");
  link.download = `${safeName}-passport.jpg`;
  link.href = dataUrl;
  link.click();
});

document.getElementById("downloadBtn").addEventListener("click", () => {
  const exportCanvas = document.createElement("canvas");
  renderSheet(true, exportCanvas);
  const link = document.createElement("a");
  link.download = "passport-sheet-300dpi.png";
  link.href = exportCanvas.toDataURL("image/png");
  link.click();
});

document.getElementById("printBtn").addEventListener("click", () => {
  const exportCanvas = document.createElement("canvas");
  renderSheet(true, exportCanvas);
  const img = document.getElementById("printImage");
  img.onload = () => window.print();
  img.src = exportCanvas.toDataURL("image/png");
});

document.addEventListener("keydown", (e) => {
  const tag = e.target?.tagName;
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === "a" &&
    tag !== "INPUT" &&
    tag !== "TEXTAREA"
  ) {
    e.preventDefault();
  }
});

const themeToggleBtn = document.getElementById("themeToggleBtn");
themeToggleBtn.addEventListener("click", () => {
  const isLight = document.body.classList.toggle("light");
  document.getElementById("themeIconSun").style.display = isLight ? "none" : "block";
  document.getElementById("themeIconMoon").style.display = isLight ? "block" : "none";
  themeToggleBtn.title = isLight ? "Switch to Dark Mode" : "Switch to Light Mode";
});

syncControlsFromActive();
renderPeopleList();
renderAll(true);

(() => {
  const btn = document.getElementById("smokeBtn");
  const pop = document.getElementById("smokePopover");
  const closeBtn = document.getElementById("smokeCloseBtn");
  const qrTrigger = document.getElementById("smokeQrTrigger");
  const lb = document.getElementById("smokeLightbox");
  const lbClose = document.getElementById("smokeLightboxCloseBtn");
  if (!btn || !pop) return;
  const setOpen = (o) => { pop.hidden = !o; btn.setAttribute("aria-expanded", String(o)); };
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(pop.hidden); });
  closeBtn?.addEventListener("click", () => setOpen(false));
  qrTrigger?.addEventListener("click", () => { setOpen(false); if (lb) lb.hidden = false; });
  lbClose?.addEventListener("click", () => { if (lb) lb.hidden = true; });
  lb?.addEventListener("click", (e) => { if (e.target === lb) lb.hidden = true; });
  document.addEventListener("click", (e) => { if (!pop.hidden && !e.target.closest(".smoke-wrap")) setOpen(false); });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (lb && !lb.hidden) lb.hidden = true; else if (!pop.hidden) setOpen(false); } });
})();
