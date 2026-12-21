const DEFAULT_TEMPERATURE_PALETTE = [
  "#e4e7a0",
  "#d6d677",
  "#e4c569",
  "#e6a45c",
  "#d98359",
];

const LAYER_PALETTES: Record<string, string[]> = {
  radar: ["#2775cb", "#27a6b8", "#51bb54", "#e5d63a", "#ee6338", "#b82844"],
  satellite: ["#60758c", "#9caec0", "#d3dce5", "#f4f6f8", "#ffffff"],
  rainfall: ["#cee9ff", "#72c3eb", "#2e91d1", "#1864b0", "#25449b"],
  wind: ["#f4e7d4", "#f0bf84", "#e98952", "#c54640", "#792b56"],
  humidity: ["#edf6fb", "#b9dfef", "#78bde0", "#398fc7", "#145b9d"],
  warning: ["#f5f4df", "#f4d54c", "#f29b38", "#e65335", "#a9203a"],
  simulation: ["#d8e6f6", "#a5c4e6", "#7c9ed0", "#675da8", "#413779"],
  forecast: ["#4467a8", "#64a5ca", "#e1d981", "#e99a56", "#bd4c55"],
};

export function getLayerPalette(layerId: string): string[] {
  return LAYER_PALETTES[layerId] ?? DEFAULT_TEMPERATURE_PALETTE;
}

export function gridCellValueRange(layerId: string): number {
  if (layerId === "radar") return 70;
  if (layerId === "wind") return 25;
  if (layerId === "forecast") return 45;
  if (layerId === "warning") return 4;
  return 100;
}
