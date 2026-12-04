import { plan } from "./planner.js";

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ id: data.id, plan: plan(data.part, data.machine, data.options) });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
