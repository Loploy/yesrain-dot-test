// 슬롯은 공용 규격으로 분류함. 좌표는 몸통 연결점 기준이며 +Y는 전면, +Z는 위쪽임.
const parts = [
  { id: "torso", label: "휴머노이드 몸통", fits: "body", scale: [0.85, 1, 1] },
  { id: "head", label: "휴머노이드 머리", fits: "neck" },
  { id: "arm", label: "일반 팔", fits: "shoulder" },
  { id: "leg", label: "다리", fits: "hip", scale: [1, 1, 1.18] },
  { id: "wheel", label: "바퀴", fits: "hip", scale: [0.45, 0.45, 0.45] },
  { id: "robot-arm", label: "로봇 팔", fits: "shoulder", scale: [0.57, 0.57, 0.57] },
];
const assembly = {
  focus: [0, 0, 7],
  span: 106,
  slots: [
    { id: "body", label: "몸통", fits: "body", at: [0,0,0], initial: "torso" },
    { id: "neck", label: "목", fits: "neck", at: [0,0,29], initial: "head" },
    { id: "left-shoulder", label: "왼쪽 어깨", fits: "shoulder", at: [-20.5,0,21], initial: "arm",
      joint: { min: -35, max: 95 }, mounts: { "robot-arm": { at: [-20.5,0,22], pitch: 180, yaw: Math.PI } } },
    { id: "right-shoulder", label: "오른쪽 어깨", fits: "shoulder", at: [20.5,0,21], initial: "arm",
      joint: { min: -35, max: 95 }, mounts: { "robot-arm": { at: [20.5,0,22], pitch: 180, yaw: Math.PI } } },
    { id: "left-hip", label: "왼쪽 골반", fits: "hip", at: [-9,0,3], initial: "leg",
      mounts: { wheel: { at: [-12,0,-5] } } },
    { id: "right-hip", label: "오른쪽 골반", fits: "hip", at: [9,0,3], initial: "leg",
      mounts: { wheel: { at: [12,0,-5] } } },
  ],
};
