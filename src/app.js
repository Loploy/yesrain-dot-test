const canvas = document.querySelector("#robot");
const status = document.querySelector("#view-status");
const slots = document.querySelector("#slots");
const count = document.querySelector("#count");
const selection = document.querySelector("#selection");
const previewButton = document.querySelector("#preview");
const posePanel = document.querySelector("#pose");
const jointControls = document.querySelector("#joint-controls");
const resetPose = document.querySelector("#reset-pose");
const byId = new Map(parts.map(part => [part.id, part]));
const cards = new Map();
const angles = new Map();
const equipped = new Map(assembly.slots.map(slot => [slot.id, slot.initial]));
let selected;
let preview = false;
const gl = canvas.getContext("webgl", { alpha: true, antialias: false });
const initialView = [0.62, 0.34];
// 면 순서는 모델 파일의 +X, -X, +Y, -Y, +Z, -Z와 일치함.
const corners = [
  [[1,0,0],[1,1,0],[1,1,1],[1,0,1]], [[0,0,0],[0,0,1],[0,1,1],[0,1,0]],
  [[0,1,0],[0,1,1],[1,1,1],[1,1,0]], [[0,0,0],[1,0,0],[1,0,1],[0,0,1]],
  [[0,0,1],[1,0,1],[1,1,1],[0,1,1]], [[0,0,0],[0,1,0],[1,1,0],[1,0,0]],
];
const light = [0.85, 0.72, 1, 0.83, 1.08, 0.63];
let [yaw, pitch] = initialView;
let drag;
let renderer;
let vertexCount = 0;
let viewFocus;
let viewSpan;
let frame = 0;

// 복셀 면을 삼각형으로 그리며 깊이 버퍼로 앞뒤를 판정함.
function initGL() {
  if (!gl) throw new Error("WebGL을 사용할 수 없습니다.");
  const program = gl.createProgram();
  const sources = [
    [gl.VERTEX_SHADER, `
      attribute vec3 point;
      attribute vec3 color;
      uniform vec3 right;
      uniform vec3 up;
      uniform vec3 toward;
      uniform vec3 focus;
      uniform vec2 scale;
      varying vec3 paint;
      void main() {
        vec3 p = point - focus;
        gl_Position = vec4(dot(p,right)*scale.x, dot(p,up)*scale.y, -dot(p,toward)/240.0, 1.0);
        paint = color;
      }`],
    [gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec3 paint;
      void main() { gl_FragColor = vec4(paint, 1.0); }`],
  ];
  for (const [type, source] of sources) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [name, offset] of [["point",0],["color",12]]) {
    const input = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(input);
    gl.vertexAttribPointer(input, 3, gl.FLOAT, false, 24, offset);
  }
  return Object.fromEntries(["right","up","toward","focus","scale"].map(name => [name,gl.getUniformLocation(program,name)]));
}

// 모델 자체의 연결점이 슬롯 원점과 일치하도록 회전 후 이동함.
function mount(vertices, model, slot, scale = [1, 1, 1], angle = 0) {
  const [ax, ay, az] = model.anchor;
  const [tx, ty, tz] = slot.at;
  const cos = Math.cos(slot.yaw);
  const sin = Math.sin(slot.yaw);
  const bend = angle * Math.PI / 180;
  const bendCos = Math.cos(bend);
  const bendSin = Math.sin(bend);
  for (const [x,y,z,face,color] of model.faces) {
    const factor = light[face] / 255;
    const r = Math.min(1, (color >> 16) * factor);
    const g = Math.min(1, ((color >> 8) & 255) * factor);
    const b = Math.min(1, (color & 255) * factor);
    for (const index of [0,1,2,0,2,3]) {
      const [dx,dy,dz] = corners[face][index];
      const px = (x + dx - ax) * scale[0];
      const py = (y + dy - ay) * scale[1];
      const pz = (z + dz - az) * scale[2];
      // 부품 연결점을 원점으로 두고 로컬 X축을 기준으로 앞뒤 회전함.
      const bentY = py*bendCos - pz*bendSin;
      const bentZ = py*bendSin + pz*bendCos;
      vertices.push(tx + px*cos - bentY*sin, ty + px*sin + bentY*cos, tz + bentZ, r,g,b);
    }
  }
}

// 장착 슬롯의 방향을 적용하고 각 부품의 원래 모습도 같은 렌더러로 확인함.
function assemble() {
  const vertices = [];
  viewFocus = assembly.focus;
  viewSpan = assembly.span;
  if (preview && selected) {
    const model = globalThis.partModels[selected.id];
    mount(vertices, model, { at: model.anchor, yaw: 0 });
    viewFocus = model.size.map(length => length / 2);
    viewSpan = Math.hypot(...model.size) * 1.35;
  } else {
    for (const slot of assembly.slots) {
      const part = byId.get(equipped.get(slot.id));
      if (!part) continue;
      const placement = { yaw: 0, at: slot.at, ...slot.mounts?.[part.id] };
      // 뒤집어 매단 부품의 월드 회전 방향을 일반 팔과 일치시킴.
      const angle = (angles.get(slot.id) ?? 0) * (placement.yaw === Math.PI ? -1 : 1);
      mount(vertices, globalThis.partModels[part.id], placement, part.scale, (placement.pitch ?? 0) + angle);
    }
  }
  vertexCount = vertices.length / 6;
  if (renderer) gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  scheduleDraw();
}

// 화면 크기와 카메라 각도에 맞춰 직교 투영을 갱신함.
function draw() {
  frame = 0;
  if (!renderer) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  // 도트 윤곽을 살리기 위해 실제 출력은 CSS 표시 크기보다 낮은 해상도로 그림.
  const ratio = width > 600 ? 0.7 : 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const size = Math.min(width,height) * 2 / viewSpan;
  const [c,s,cp,sp] = [Math.cos(yaw),Math.sin(yaw),Math.cos(pitch),Math.sin(pitch)];
  gl.viewport(0,0,canvas.width,canvas.height);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.uniform3f(renderer.right,c,-s,0);
  gl.uniform3f(renderer.up,-s*sp,-c*sp,cp);
  gl.uniform3f(renderer.toward,s*cp,c*cp,sp);
  gl.uniform3fv(renderer.focus,viewFocus);
  gl.uniform2f(renderer.scale,size/width,size/height);
  gl.drawArrays(gl.TRIANGLES,0,vertexCount);
}

// 드래그와 크기 변경은 화면 갱신 한 번으로 묶음.
function scheduleDraw() {
  if (!frame) frame = requestAnimationFrame(draw);
}

// 등록된 부품은 몸통이 제공하는 슬롯 규격과 일치할 때 장착 가능함.
function compatible(part, slot) {
  return part.fits === slot.fits && (slot.id === "body" || equipped.has("body"));
}

// 카드의 호환 상태와 현재 장착 수량을 갱신함.
function updateInventory() {
  for (const part of parts) {
    const card = cards.get(part.id);
    const available = assembly.slots.some(slot => compatible(part, slot));
    const amount = [...equipped.values()].filter(id => id === part.id).length;
    card.button.setAttribute("aria-disabled", String(!available));
    card.button.setAttribute("aria-pressed", String(selected?.id === part.id));
    card.detail.textContent = available ? (amount ? amount + "개 장착" : "장착 가능") : "호환 슬롯 없음";
  }
  selection.value = selected ? selected.label + " 선택됨" : "선택한 부품 없음";
  count.value = equipped.size + "개 장착";
  previewButton.disabled = !selected;
  previewButton.textContent = preview ? "전체 조립 보기" : "부품 단독 보기";
}

// 몸통을 떼면 몸통에 달린 부품도 함께 해제됨.
function detach(slot) {
  if (slot.id === "body") {
    equipped.clear();
    angles.clear();
    if (selected?.fits !== "body") selected = null;
  } else {
    equipped.delete(slot.id);
    angles.delete(slot.id);
  }
  preview = false;
  refresh();
}

// 선택된 부품을 슬롯 하나에 장착하거나 교체하고 해당 관절을 0도로 돌림.
function attach(slot) {
  if (!selected || !compatible(selected, slot) || equipped.get(slot.id) === selected.id) return;
  equipped.set(slot.id, selected.id);
  angles.delete(slot.id);
  preview = false;
  refresh();
}

// 슬롯의 장착 부품과 선택 부품에 가능한 행동을 표시함.
function renderSlots() {
  slots.replaceChildren();
  for (const slot of assembly.slots) {
    const mounted = byId.get(equipped.get(slot.id));
    const canAttach = selected && compatible(selected, slot) && mounted?.id !== selected.id;
    const row = document.createElement("div");
    row.className = "slot";
    row.classList.toggle("can-attach", Boolean(canAttach));
    const title = document.createElement("strong");
    title.textContent = slot.label;
    const current = document.createElement("span");
    current.className = "hint";
    current.textContent = mounted?.label ?? (slot.id === "body" || equipped.has("body") ? "비어 있음" : "몸통 필요");
    const actions = document.createElement("div");
    actions.className = "slot-actions";
    if (canAttach) {
      const mountButton = document.createElement("button");
      mountButton.type = "button";
      mountButton.textContent = mounted ? "교체" : "장착";
      mountButton.setAttribute("aria-label", slot.label + "에 " + selected.label + " " + mountButton.textContent);
      mountButton.addEventListener("click", () => attach(slot));
      actions.append(mountButton);
    }
    if (mounted) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "해제";
      remove.setAttribute("aria-label", slot.label + " 해제" + (slot.id === "body" ? " 및 전체 부품 분리" : ""));
      remove.addEventListener("click", () => detach(slot));
      actions.append(remove);
    }
    row.append(title, current, actions);
    slots.append(row);
  }
}

// 현재 어깨에 장착된 부품마다 관절 입력을 제공함.
function renderJoints() {
  jointControls.replaceChildren();
  for (const slot of assembly.slots) {
    if (!slot.joint || !equipped.has(slot.id)) continue;
    const { min, max } = slot.joint;
    const row = document.createElement("label");
    row.className = "joint";
    const title = document.createElement("span");
    title.textContent = slot.label;
    const angle = document.createElement("output");
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = min;
    slider.max = max;
    slider.value = String(angles.get(slot.id) ?? 0);
    angle.value = slider.value + "°";
    slider.setAttribute("aria-label", slot.label + " 각도");
    slider.addEventListener("input", () => {
      angles.set(slot.id, Number(slider.value));
      angle.value = slider.value + "°";
      assemble();
    });
    row.append(title, angle, slider);
    jointControls.append(row);
  }
  posePanel.hidden = preview || !jointControls.children.length;
}

// 선택, 슬롯 및 렌더를 같은 조립 상태에 맞춤.
function refresh() {
  updateInventory();
  renderSlots();
  renderJoints();
  assemble();
}

// 인벤토리 카드는 한 번 만들고 선택해도 포커스를 유지함.
function createInventory() {
  for (const part of parts) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "part-card";
    const model = document.createElement("span");
    model.className = "part-thumbnail";
    model.setAttribute("aria-hidden", "true");
    const path = ["wheel", "robot-arm"].includes(part.id) ? part.id : "humanoid/" + part.id;
    model.style.backgroundImage = 'url("assets/parts/' + path + '/turntable.png")';
    const name = document.createElement("strong");
    name.textContent = part.label;
    const detail = document.createElement("span");
    detail.className = "hint";
    button.append(model, name, detail);
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-disabled") === "true") return;
      selected = part;
      refresh();
    });
    cards.set(part.id, { button, detail });
    document.querySelector("#parts").append(button);
  }
}

// 장착 부품과 선택 상태를 비워 새 조립을 시작함.
function resetAssembly() {
  equipped.clear();
  angles.clear();
  selected = null;
  preview = false;
  refresh();
}

// 정면 위아래까지 확인할 수 있도록 피치를 제한함.
function rotate(dx, dy) {
  yaw += dx;
  pitch = Math.max(-1.45, Math.min(1.45, pitch + dy));
  scheduleDraw();
}

createInventory();
try {
  renderer = initGL();
} catch (error) {
  console.error(error);
  status.hidden = false;
  status.textContent = "이 브라우저에서 WebGL 조립 뷰를 열 수 없습니다.";
}
previewButton.addEventListener("click", () => {
  preview = !preview;
  refresh();
});
resetPose.addEventListener("click", () => {
  angles.clear();
  renderJoints();
  assemble();
});
document.querySelector("#reset-assembly").addEventListener("click", resetAssembly);
document.querySelector("#reset").addEventListener("click", () => {
  [yaw,pitch] = initialView;
  scheduleDraw();
});
canvas.addEventListener("pointerdown", event => {
  if (drag || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { id:event.pointerId, x:event.clientX, y:event.clientY };
});
canvas.addEventListener("pointermove", event => {
  if (drag?.id !== event.pointerId) return;
  rotate((event.clientX-drag.x)*0.012,(event.clientY-drag.y)*0.012);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
canvas.addEventListener("lostpointercapture", () => { drag = undefined; });
canvas.addEventListener("keydown", event => {
  const delta = {ArrowLeft:[-0.12,0],ArrowRight:[0.12,0],ArrowUp:[0,0.12],ArrowDown:[0,-0.12]}[event.key];
  if (!delta) return;
  event.preventDefault();
  rotate(...delta);
});
new ResizeObserver(scheduleDraw).observe(canvas);
refresh();
