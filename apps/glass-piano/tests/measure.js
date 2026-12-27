/** What the tests look at: where the parts of him that move are, and how far they go from one picture to the next. */
const FINGERS = ["thumb", "index", "middle", "ring", "pinky"];

export function parts(human) {
  const p = {};
  for (const side of ["L", "R"]) {
    for (const f of FINGERS) p[`${side} ${f}`] = human.pad(side, f);
    p[`${side} wrist`] = human.at(`wrist.${side}`);
    p[`${side} elbow`] = human.at(`lowerarm01.${side}`);
    p[`${side} knee`] = human.at(`lowerleg01.${side}`);
  }
  p.head = human.at("head");
  return p;
}

/**
 * Follows the pictures, in metres. `most` is the longest way any part went between two of them, `twitch` the largest change of a wrist's way
 * from one pair of pictures to the next.
 */
export function follow(human) {
  let last = null,
    before = null;
  const most = { far: 0, part: "", when: "" },
    twitch = { far: 0, part: "", when: "" };
  return {
    most,
    twitch,
    see(when) {
      const now = parts(human);
      if (last)
        for (const k in now) {
          const d = now[k].distanceTo(last[k]);
          if (d > most.far) Object.assign(most, { far: d, part: k, when });
          if (!before || !k.endsWith("wrist")) continue;
          const change = now[k].clone().add(before[k]).addScaledVector(last[k], -2).length();
          if (change > twitch.far) Object.assign(twitch, { far: change, part: k, when });
        }
      before = last;
      last = now;
    },
  };
}

export const mm = (metres) => (metres * 1000).toFixed(2) + " mm";
