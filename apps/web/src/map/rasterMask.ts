import { parseAdministrativePolygons } from "../administrativeBoundary";

/** 用区划多边形生成透明蒙版；逐面采用 evenodd，内环会正确露出底图。 */
export function clipRasterToBoundary(
  canvas: HTMLCanvasElement,
  bounds: [number, number, number, number],
  polygons: ReturnType<typeof parseAdministrativePolygons>,
) {
  const mask = document.createElement("canvas");
  mask.width = canvas.width;
  mask.height = canvas.height;
  const maskContext = mask.getContext("2d");
  const context = canvas.getContext("2d");
  if (!maskContext || !context) throw new Error("浏览器无法创建行政边界蒙版");
  maskContext.fillStyle = "#fff";
  for (const rings of polygons) {
    maskContext.beginPath();
    for (const ring of rings) {
      ring.forEach(([lon, lat], index) => {
        const x = ((lon - bounds[0]) / (bounds[2] - bounds[0])) * canvas.width;
        const y = ((bounds[3] - lat) / (bounds[3] - bounds[1])) * canvas.height;
        if (index === 0) maskContext.moveTo(x, y);
        else maskContext.lineTo(x, y);
      });
      maskContext.closePath();
    }
    maskContext.fill("evenodd");
  }
  context.globalCompositeOperation = "destination-in";
  context.drawImage(mask, 0, 0);
  context.globalCompositeOperation = "source-over";
}
