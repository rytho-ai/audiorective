import type { SkinName } from "./types";

export interface Skin {
  label: string;
  glow: boolean;
  plate: { color: number; metalness: number; roughness: number };
  shell: number;
  rubber: number;
  pad: number;
  ink: string;
  inkAlt: string;
  padInk: string;
  rec: number;
  resample: number;
  recInk: string;
  bank: number;
  bankInk: string;
  print: string;
  printDim: string;
  model: string;
  box: string;
  boxInk: string;
}

export const SKINS: Record<SkinName, Skin> = {
  field: {
    label: "Olive Drab",
    glow: true,
    plate: { color: 0x4a5236, metalness: 0.45, roughness: 0.48 },
    shell: 0x16170f,
    rubber: 0x1f2118,
    pad: 0x1c1e16,
    ink: "#f1e7c6",
    inkAlt: "#f1e7c6",
    padInk: "#ffc24a",
    rec: 0xe0482c,
    resample: 0xb8893c,
    recInk: "#1a0c05",
    bank: 0xd9c48c,
    bankInk: "#1f1d10",
    print: "#f3ecd4",
    printDim: "#d6cfb2",
    model: "#2a2e1c",
    box: "#bdb593",
    boxInk: "#e6dfc2",
  },
  gunmetal: {
    label: "Gunmetal",
    glow: true,
    plate: { color: 0x6c6c74, metalness: 0.6, roughness: 0.42 },
    shell: 0x141416,
    rubber: 0x1b1b1d,
    pad: 0x1b1b1d,
    ink: "#ff9f3a",
    inkAlt: "#f2f1ed",
    padInk: "#ff9f3a",
    rec: 0xe0392f,
    resample: 0xe84a86,
    recInk: "#2a0805",
    bank: 0xf2902a,
    bankInk: "#2a1606",
    print: "#ecebe6",
    printDim: "#d4d3ce",
    model: "#3d3d42",
    box: "#b8b7b2",
    boxInk: "#dedcd7",
  },
  vintage: {
    label: "Milk Tea Retro",
    glow: false,
    plate: { color: 0xd8c8a8, metalness: 0.05, roughness: 0.62 },
    shell: 0x5a3f2c,
    rubber: 0x3d2c22,
    pad: 0x8a6f58,
    ink: "#ffb35c",
    inkAlt: "#f3e8d2",
    padInk: "#fff1dc",
    rec: 0xc8372b,
    resample: 0x2f7a6b,
    recInk: "#ffffff",
    bank: 0xe8833a,
    bankInk: "#2a1406",
    print: "#3d2c22",
    printDim: "#6b5442",
    model: "#c8372b",
    box: "#8a7560",
    boxInk: "#5a4636",
  },
  pearl: {
    label: "Pearl White",
    glow: true,
    plate: { color: 0xe6e3dc, metalness: 0.28, roughness: 0.38 },
    shell: 0x2a2927,
    rubber: 0x1f1f21,
    pad: 0x1c1c1e,
    ink: "#f6f3ec",
    inkAlt: "#f6f3ec",
    padInk: "#ff7a2f",
    rec: 0xff5a1f,
    resample: 0xa39d92,
    recInk: "#1c0a03",
    bank: 0xa39d92,
    bankInk: "#1c1b19",
    print: "#202020",
    printDim: "#56544f",
    model: "#ff5a1f",
    box: "#8a867f",
    boxInk: "#3a3835",
  },
};
