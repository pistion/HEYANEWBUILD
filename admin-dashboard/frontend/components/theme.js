// Theme colour helper for places CSS variables can't reach (Chart.js canvases,
// colour maths like `color + "18"`). Reads the active theme's palette from the
// --c-<name>-rgb variables defined in scss/abstracts/_palette.scss.
//   themeColor("primary")        -> "#1b3a6b"
//   themeColor("primary", 0.12)  -> "rgba(27, 58, 107, 0.12)"
window.themeColor = function themeColor(name, alpha) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--c-" + name + "-rgb").trim();
  const rgb = raw ? raw.split(/[\s,]+/).map(Number) : [0, 0, 0];
  if (typeof alpha === "number") return "rgba(" + rgb.join(", ") + ", " + alpha + ")";
  return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
};
