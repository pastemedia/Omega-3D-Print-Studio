import { importSTL } from "./stl.mjs";
onmessage = ({ data }) => {
  try {
    postMessage({ solid: importSTL(null, data) });
  } catch (error) {
    postMessage({ error: error.message || "Invalid STL" });
  }
};
