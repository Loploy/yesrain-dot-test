const typeMenu = document.querySelector("#robot-type");
const partList = document.querySelector("#parts");
const previewMenu = document.querySelector("#preview-part");
const posePanel = document.querySelector("#pose");
const jointControls = document.querySelector("#joint-controls");
const resetPose = document.querySelector("#reset-pose");
const pose = new Map();
const count = document.querySelector("#count");
const canvas = document.querySelector("#robot");
const status = document.querySelector("#view-status");
const gl = canvas.getContext("webgl", { alpha: true, antialias: false });
const initialView = [0.62, 0.34];
// 면 순서는 모델 파일의 +X, -X, +Y, -Y, +Z, -Z와 일치함.
const corners = [
  [[1,0,0],[1,1,0],[1,1,1],[1,0,1]], [[0,0,0],[0,0,1],[0,1,1],[0,1,0]],
  [[0,1,0],[0,1,1],[1,1,1],[1,1,0]], [[0,0,0],[1,0,0],[1,0,1],[0,0,1]],
  [[0,0,1],[1,0,1],[1,1,1],[0,1,1]], [[0,0,0],[0,1,0],[1,1,0],[1,0,0]],
];
const light = [0.85, 0.72, 1, 0.83, 1.08, 0.63];
let robot = robotTypes[0];
let enabled = new Set();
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

// 선택된 부품만 모델을 불러와 각각의 장착 슬롯에 배치함.
function assemble() {
  const base = robot.parts.find(part => part.id === robot.base);
  const origin = base.slots[0].at;
  const vertices = [];
  let mounted = 0;
  for (const part of robot.parts) {
    if (!enabled.has(part.id)) continue;
    for (const slot of part.slots) {
      const at = slot.at.map((value, axis) => value - origin[axis]);
      const angle = pose.get(slot.joint?.id) ?? 0;
      mount(vertices, globalThis.partModels[part.model], { ...slot, at }, part.scale, angle);
      mounted += 1;
    }
  }
  count.value = `${mounted}개 장착`;
  const preview = robot.parts.find(part => part.id === previewMenu.value);
  posePanel.hidden = Boolean(preview) || !jointControls.children.length;
  viewFocus = robot.focus;
  viewSpan = robot.span;
  if (preview) {
    const model = globalThis.partModels[preview.model];
    vertices.length = 0;
    mount(vertices, model, { at: model.anchor, yaw: 0 });
    viewFocus = model.size.map(length => length / 2);
    // 대각선 길이 기준으로 크기를 잡아 어느 각도에서나 부품 전체가 들어오게 함.
    viewSpan = Math.hypot(...model.size) * 1.35;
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

// 카탈로그가 정의한 항목과 슬롯을 표시하고 기본 조립을 장착함.
function selectRobot() {
  robot = robotTypes.find(type => type.id === typeMenu.value);
  enabled = new Set(robot.parts.map(part => part.id));
  previewMenu.replaceChildren(new Option("전체 조립", ""));
  for (const part of robot.parts) previewMenu.add(new Option(part.label, part.id));
  previewMenu.value = "";
  partList.replaceChildren();
  jointControls.replaceChildren();
  pose.clear();
  for (const part of robot.parts) {
    const row = document.createElement("label");
    row.className = "part";
    const title = document.createElement("strong");
    title.textContent = part.label;
    const slots = document.createElement("span");
    slots.className = "slots";
    slots.textContent = part.slots.map(slot => slot.label).join(" · ");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = true;
    input.addEventListener("change", () => {
      if (input.checked) enabled.add(part.id);
      else enabled.delete(part.id);
      assemble();
    });
    for (const slot of part.slots) {
      if (slot.joint) addJointControl(slot, input);
    }
    row.append(title, slots, input);
    partList.append(row);
  }
  assemble();
}

// 장착 슬롯의 범위 안에서 관절을 조절하고, 부품을 떼면 슬라이더를 비활성화함.
function addJointControl(slot, partToggle) {
  const { id, min, max } = slot.joint;
  const row = document.createElement("label");
  row.className = "joint";
  const title = document.createElement("span");
  title.textContent = slot.label;
  const angle = document.createElement("output");
  angle.value = "0°";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = min;
  slider.max = max;
  slider.value = "0";
  slider.setAttribute("aria-label", slot.label + " 각도");
  slider.addEventListener("input", () => {
    pose.set(id, Number(slider.value));
    angle.value = slider.value + "°";
    assemble();
  });
  partToggle.addEventListener("change", () => { slider.disabled = !partToggle.checked; });
  row.append(title, angle, slider);
  jointControls.append(row);
}

// 정면 위아래까지 확인할 수 있도록 피치를 제한함.
function rotate(dx, dy) {
  yaw += dx;
  pitch = Math.max(-1.45, Math.min(1.45, pitch + dy));
  scheduleDraw();
}

for (const type of robotTypes) typeMenu.add(new Option(type.label, type.id));
try {
  renderer = initGL();
} catch (error) {
  console.error(error);
  status.hidden = false;
  status.textContent = "이 브라우저에서 WebGL 조립 뷰를 열 수 없습니다.";
}
typeMenu.addEventListener("change", selectRobot);
previewMenu.addEventListener("change", assemble);
resetPose.addEventListener("click", () => {
  pose.clear();
  for (const row of jointControls.children) {
    const [, angle, slider] = row.children;
    slider.value = "0";
    angle.value = "0°";
  }
  assemble();
});
document.querySelector("#restore").addEventListener("click", selectRobot);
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
selectRobot();
