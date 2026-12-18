import type { Feature } from "../../core/features";
import { mount } from "./controller";

export const feature: Feature = {
  strings: { en: { "route.arc": "ARC-2" }, "zh-Hant": { "route.arc": "ARC-2" } },
  routes: [{ id: "arc", label: "route.arc", order: 5, mount }],
  install(app) {
    if (new URLSearchParams(location.search).has("controller")) app.route.value = "arc";
  },
};
