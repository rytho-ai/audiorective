import { original, type Settings } from "./cases";
export { original };
const s = (threshold = -24, knee = 30, ratio = 12, attack = 0.003, release = 0.25): Settings => ({ threshold, knee, ratio, attack, release });
const c = (name: string, signal: string, settings: Settings, rate = 48000) => ({ name, signal, settings, rate, limit: -60 });
export const cases = [
  ...["steps", "drums", "noise", "saw", "burst", "click"].map((signal, i) => c(`usual: ${signal}`, signal, s(), [44100, 48000, 96000][i % 3])),
  c("usual: gentle bus", "drums", s(-12, 12, 2, 0.02, 0.15), 44100),
  c("usual: limiter", "steps", s(-3, 0, 20, 0.001, 0.1)),
  c("usual: deep", "saw", s(-50, 20, 8, 0.01, 0.3), 44100),
  c("usual: long release", "drums", s(-30, 10, 6, 0.005, 1)),
  c("usual: slow attack", "steps", s(-30, 10, 6, 0.3, 0.2), 96000),
  c("extreme: threshold -100", "drums", s(-100)),
  c("extreme: threshold 0", "steps", s(0)),
  c("extreme: knee 0", "steps", s(-24, 0)),
  c("extreme: knee 40", "steps", s(-24, 40)),
  c("extreme: ratio 1", "drums", s(-24, 30, 1)),
  c("extreme: ratio 20", "drums", s(-24, 30, 20)),
  c("extreme: attack 0", "drums", s(-24, 30, 12, 0)),
  c("extreme: attack 1", "steps", s(-24, 30, 12, 1)),
  c("extreme: release 0", "drums", s(-24, 30, 12, 0.003, 0)),
  c("extreme: silence", "silence", s()),
];
