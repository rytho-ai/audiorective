// The meniscus and inclusions distinguish the liquids even at small sizes.
const samples = [
  [
    "#99ffff #06c6ef #006597 #31e4ff",
    "M0 20 Q12 11 28 18 T58 17 T88 17 T120 19",
    '<g fill="none" stroke="#d2ffff"><circle cx="32" cy="25" r="2"/><circle cx="39" cy="21" r="1"/><circle cx="81" cy="26" r="1.6"/></g>',
  ],
  [
    "#ffe997 #ffac15 #a84b00 #ffc53b",
    "M0 13 C23 10 26 14 31 19 S52 26 62 17 S78 7 94 13 S106 16 120 13",
    '<path fill="none" stroke="#ffec89" stroke-width="2" d="M19 19 Q48 40 71 19 Q79 13 91 18"/><circle fill="#fff2b2" cx="85" cy="22" r="2.5"/>',
  ],
  [
    "#fff #bacbdb #273648 #f8ffff",
    "M0 22 Q10 26 23 21 C32 16 32 9 44 9 C58 9 57 23 74 22 Q88 22 97 18 T120 20",
    '<ellipse fill="url(#liquid2)" stroke="white" stroke-width=".7" cx="78" cy="14" rx="5" ry="4"/><circle fill="white" cx="64" cy="17" r="1.6"/>',
  ],
  [
    "#ffcf60 #ff4713 #991602 #ff6721",
    "M0 19 L16 14 L23 17 L34 12 L44 18 L55 16 L68 20 L84 11 L96 16 L105 14 L120 19",
    '<path fill="#671715" d="M13 21L29 18 38 23 33 31 22 27ZM43 24L57 19 67 24 54 29ZM76 21L86 16 101 22 91 26Z"/><path stroke="#ffe574" fill="none" d="M22 14L42 22 36 30 M62 18L72 25 82 26 90 32"/>',
  ],
  [
    "#f7d8ff #bc52ff #5421ad #da87ff",
    "M0 19 Q22 30 40 16 T73 16 T105 17 L120 20",
    '<path fill="none" stroke="#ffdeff" stroke-width="1.6" d="M8 23L28 19 37 23 54 12 50 19 69 15 79 23 94 18 113 20 M50 19L63 22 73 28"/>',
  ],
];

export function sampleTube(id) {
  const [colors, surface, detail] = samples[id];
  const gradient = (name, palette, offsets) =>
    `<linearGradient id="${name}${id}" x2="0" y2="1">${palette
      .split(" ")
      .map((color, i) => `<stop offset="${offsets[i]}" stop-color="${color}"/>`)
      .join("")}</linearGradient>`;
  const cap = `<rect x="5" y="1" width="10" height="38" rx="3" fill="url(#metal${id})"/><path stroke="#030a11" stroke-width="2" d="M8 2v36M14 3v34"/><path stroke="var(--c)" d="M16 6v28"/>`;
  return `<svg class="sample" aria-hidden="true" viewBox="0 0 120 40">
 <defs>
 ${gradient("liquid", colors, [0, 0.24, 0.7, 1])}
 ${gradient("metal", "#384755 #fafafa #516474 #10151a #10171e #a1b2bc #27313a", [0, 0.14, 0.23, 0.44, 0.7, 0.88, 1])}
 <clipPath id="tube${id}"><rect x="10" y="6" width="100" height="28" rx="6"/></clipPath>
 </defs>
 <rect x="2" y="4" width="116" height="32" rx="6" fill="#0c1a23" stroke="#8997a1"/>
 <g clip-path="url(#tube${id})">
 <g class="contents">
 <path fill="url(#liquid${id})" d="${surface} V36H0Z"/>
 <path stroke="white" opacity=".8" fill="none" d="${surface}"/>
 ${detail}
 </g>
 <rect width="120" height="40" fill="url(#metal${id})" opacity=".19"/>
 <path stroke="white" opacity=".7" d="M17 8H103M19 32H101"/>
 <path stroke="white" stroke-width="2" opacity=".58" d="M21 10H39M42 10H47"/>
 </g>
 ${cap}<g transform="translate(120) scale(-1 1)">${cap}</g></svg>`;
}
