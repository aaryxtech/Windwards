/**
 * Offscreen procedural textures cached once to give the canvas a tactile,
 * hand-painted cold-press watercolor paper & limestone grain finish.
 */
export interface ProceduralTextures {
  paperPattern: CanvasPattern | null;
  stoneSpeckPattern: CanvasPattern | null;
}

export function createProceduralTextures(ctx: CanvasRenderingContext2D): ProceduralTextures {
  // 1. Subtle cold-press watercolor paper grain (192x192 tile)
  const paper = document.createElement('canvas');
  paper.width = 192;
  paper.height = 192;
  const pCtx = paper.getContext('2d');
  if (pCtx) {
    const img = pCtx.createImageData(192, 192);
    const data = img.data;
    // Deterministic pseudo-random generator for clean, non-flickering grain
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let y = 0; y < 192; y++) {
      const fiberWave = Math.sin(y * 0.16) * 5;
      for (let x = 0; x < 192; x++) {
        const i = (y * 192 + x) * 4;
        const n = (rand() - 0.5) * 42 + fiberWave + Math.cos(x * 0.14) * 3;
        const shade = n > 0 ? 255 : 28;
        data[i] = shade;
        data[i + 1] = shade > 128 ? 250 : 24;
        data[i + 2] = shade > 128 ? 240 : 20;
        data[i + 3] = Math.min(28, Math.abs(n) * 0.85);
      }
    }
    pCtx.putImageData(img, 0, 0);
  }

  // 2. Weathered limestone speck texture for aqueduct columns (96x96 tile)
  const stone = document.createElement('canvas');
  stone.width = 96;
  stone.height = 96;
  const sCtx = stone.getContext('2d');
  if (sCtx) {
    let seed = 9187;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let k = 0; k < 220; k++) {
      const x = rand() * 96;
      const y = rand() * 96;
      const r = 0.6 + rand() * 1.4;
      sCtx.fillStyle = rand() > 0.45 ? 'rgba(65, 48, 32, 0.08)' : 'rgba(255, 248, 234, 0.09)';
      sCtx.beginPath();
      sCtx.arc(x, y, r, 0, Math.PI * 2);
      sCtx.fill();
    }
  }

  return {
    paperPattern: ctx.createPattern(paper, 'repeat'),
    stoneSpeckPattern: ctx.createPattern(stone, 'repeat'),
  };
}
