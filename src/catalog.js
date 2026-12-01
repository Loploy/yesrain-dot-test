// 위치는 기준 부품의 연결점을 원점으로 한 복셀 좌표임. +Y는 전면, +Z는 위쪽임.
const robotTypes = [
  {
    id: "humanoid",
    label: "휴머노이드",
    base: "torso",
    focus: [0, 0, 7],
    span: 106,
    parts: [
      { id: "torso", label: "몸통", model: "torso", scale: [0.85, 1, 1], slots: [{ label: "중앙 프레임", at: [0, 0, 0], yaw: 0 }] },
      { id: "head", label: "머리", model: "head", slots: [{ label: "목", at: [0, 0, 29], yaw: 0 }] },
      { id: "arm", label: "팔", model: "arm", slots: [
        { label: "왼쪽 어깨", at: [-20.5, 0, 21], yaw: 0, joint: { id: "left-shoulder", min: -35, max: 95 } },
        { label: "오른쪽 어깨", at: [20.5, 0, 21], yaw: 0, joint: { id: "right-shoulder", min: -35, max: 95 } },
      ] },
      { id: "leg", label: "다리", model: "leg", scale: [1, 1, 1.18], slots: [
        { label: "왼쪽 골반", at: [-9, 0, 3], yaw: 0 },
        { label: "오른쪽 골반", at: [9, 0, 3], yaw: 0 },
      ] },
    ],
  },
];
