const water = `
<defs>
  <radialGradient id="water" cx=".42" cy=".78" r=".76">
    <stop stop-color="#d4ffff"/><stop offset=".26" stop-color="#42eaff"/><stop offset=".64" stop-color="#0074ca"/><stop offset="1" stop-color="#64faff"/>
  </radialGradient>
</defs>
<path fill="url(#water)" stroke="#9bfaff" stroke-width="1.4" d="M32 3C30 11 11 28 11 40a21 20 0 0 0 42 0C53 27 36 13 32 3Z"/>
<path fill="#c7ffff" opacity=".42" d="M14 41Q14 32 31 12Q24 30 31 32T48 29Q51 36 50 41Q42 32 29 39T14 41"/>
<path d="M19 37Q20 32 25 26M40 53Q46 50 48 44" stroke="#edffff" stroke-width="3.6" fill="none"/>
<circle cx="18" cy="42" r="1.8" fill="white"/>`;

const honey = `
<defs>
  <linearGradient id="honey" x2=".3" y2="1">
    <stop stop-color="#fff5a6"/><stop offset=".34" stop-color="#ffcc32"/><stop offset=".76" stop-color="#f58404"/><stop offset="1" stop-color="#ffcc3c"/>
  </linearGradient>
  <g id="cell">
    <path fill="url(#honey)" stroke="#ffcf55" d="M0 -15L13 -7.5V7.5L0 15L-13 7.5V-7.5Z"/>
    <path fill="#ab4103" d="M0 -10L9 -5V5L0 10L-9 5V-5Z"/>
    <path fill="#f79005" d="M0 -6L9 -1V5L0 10L-9 5V-1Z"/>
    <path stroke="#fff7ac" stroke-width="2" d="M-10 -7L-2 -11.5"/>
  </g>
</defs>
<use href="#cell" x="19" y="19"/><use href="#cell" x="45" y="19"/><use href="#cell" x="32" y="41.5"/>
<path fill="url(#honey)" stroke="#ffba2a" d="M7 26Q12 25 16 29V39C16 43 20 47 15 50Q9 52 9 45V33ZM48 31L57 26V42Q57 48 53 48T49 42Z"/>
<path stroke="#fff4b5" stroke-width="2.4" d="M12 42V46M52 35V41"/>`;

const mercury = `
<defs>
  <linearGradient id="silver" x1=".42" x2=".59" y2="1">
    <stop stop-color="#fff"/><stop offset=".22" stop-color="#9baec6"/><stop offset=".39" stop-color="#52637a"/><stop offset=".47" stop-color="#142034"/><stop offset=".53" stop-color="#f8ffff"/><stop offset=".72" stop-color="#96a9bb"/><stop offset=".91" stop-color="#344156"/><stop offset="1" stop-color="#e6f8ff"/>
  </linearGradient>
</defs>
<g fill="url(#silver)" stroke="#e4f3ff" stroke-width="1.2">
  <path d="M4 44C4 32 16 32 19 24C25 8 44 13 45 28C45 37 58 33 58 44C58 53 45 56 32 56S4 55 4 44Z"/>
  <circle cx="52" cy="13" r="7"/><circle cx="10" cy="23" r="4"/>
</g>
<path fill="#101f34" d="M5 44Q12 41 17 34Q26 23 43 29Q25 32 23 42T5 44"/>
<path fill="none" stroke="white" stroke-width="3" d="M24 25Q26 19 34 18M10 40L14 37M50 11L52 10M35 51Q47 51 52 45"/>`;

const lava = `
<defs>
 <linearGradient id="basalt" x2=".8" y2=".4"><stop stop-color="#ec7150"/><stop offset=".52" stop-color="#743539"/><stop offset="1" stop-color="#321e2a"/></linearGradient>
 <linearGradient id="molten" x2="0" y2="1"><stop stop-color="#fff480"/><stop offset=".32" stop-color="#ff9316"/><stop offset="1" stop-color="#ff2808"/></linearGradient>
</defs>
<path fill="url(#basalt)" stroke="#ed6441" d="M3 54L15 39L23 21L42 21L49 38L61 54Q33 60 3 54Z"/>
<path fill="#301e29" d="M10 54L23 36L20 44L24 51L31 37L26 56ZM42 54L45 41L54 53Z"/>
<path fill="url(#molten)" d="M16 37L22 21Q31 16 42 21L50 40L40 31L39 40L34 33L37 45L45 56H31L27 46L30 36L27 29L20 45L22 33Z"/>
<ellipse cx="32" cy="22" rx="10" ry="3" fill="#fff8a7"/>
<path fill="url(#molten)" d="M28 21Q29 10 19 9Q27 5 32 15Q38 2 47 9Q37 9 36 22Z"/>
<path stroke="#ffc84a" stroke-width="2" fill="none" d="M31 26L34 37L31 45L36 53M14 17L16 19M48 15L51 12M31 6V3"/>`;

const plasma = `
<defs>
 <radialGradient id="plasma"><stop stop-color="white"/><stop offset=".19" stop-color="#fc93ff"/><stop offset=".4" stop-color="#7420cc"/><stop offset=".78" stop-color="#2c116e"/><stop offset="1" stop-color="#bb77ff"/></radialGradient>
</defs>
<circle cx="32" cy="32" r="27" fill="url(#plasma)" stroke="#e1bbff" stroke-width="1.4"/>
<g fill="none" stroke="#f3cbff" stroke-width="2">
 <path d="M32 32L25 19L26 15L19 9M32 32L39 21L45 20L50 12M32 32L46 30L43 34L58 37M32 32L41 41L39 46L46 54M32 32L24 43L27 46L20 56M32 32L19 31L16 35L6 32"/>
 <path stroke="#ff74f1" d="M24 43L14 45L11 49M39 21L37 13L40 7M25 19L18 19L13 15"/>
</g>
<circle cx="32" cy="32" r="6" fill="white"/><path fill="none" d="M10 26Q11 20 16 16" stroke="#fff" stroke-width="3" opacity=".7"/>`;

const icons = [water, honey, mercury, lava, plasma];
export function materialIcon(id) {
  return `<svg class="sample" aria-hidden="true" viewBox="0 0 64 64" stroke-linejoin="round" stroke-linecap="round"><g class="contents">${icons[id]}</g></svg>`;
}
