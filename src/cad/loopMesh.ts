import cdt2d from 'three-bvh-csg/src/libs/cdt2d.js';

/** Contorno cerrado en XY, antihorario visto desde +Z. */
export type Loop = ReadonlyArray<readonly [number, number]>;

export function roundedRectLoop(width: number, depth: number, radius: number, segments = 5): Loop {
  const hx = width / 2;
  const hy = depth / 2;
  const r = Math.max(0.05, Math.min(radius, hx - 0.01, hy - 0.01));
  const out: Array<[number, number]> = [];
  const corners = [
    [hx - r, -hy + r, -Math.PI / 2],
    [hx - r, hy - r, 0],
    [-hx + r, hy - r, Math.PI / 2],
    [-hx + r, -hy + r, Math.PI],
  ];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= segments; i++) {
      const a = start + (i / segments) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  }
  return out;
}

export function circleLoop(radius: number, segments = 48): Loop {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return [Math.cos(a) * radius, Math.sin(a) * radius] as const;
  });
}

/** Contorno de 12 vértices de una cruz `+`, un único polígono sin solapes. */
export function crossLoop(length: number, width: number): Loop {
  const a = length / 2;
  const b = width / 2;
  return [
    [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b],
    [-a, b], [-a, -b], [-b, -b], [-b, -a], [b, -a], [b, -b],
  ];
}

/**
 * Triangula la región par-impar delimitada por los contornos conservando todos sus vértices
 * (un triangulador por orejas descarta los colineales y abre costuras contra las paredes).
 * Los índices recorren los contornos concatenados.
 */
export function triangulateRegion(loops: ReadonlyArray<Loop>): Array<[number, number, number]> {
  const points: Array<[number, number]> = [];
  const edges: Array<[number, number]> = [];
  for (const loop of loops) {
    const start = points.length;
    loop.forEach(([x, y], i) => {
      points.push([x, y]);
      edges.push([start + i, start + ((i + 1) % loop.length)]);
    });
  }
  return cdt2d(points, edges, { delaunay: false, exterior: false }).map(([a, b, c]) => {
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const [cx, cy] = points[c];
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) >= 0 ? [a, b, c] : [a, c, b];
  });
}

/** Acumula triángulos en un Float32Array creciente. */
export class TriangleSink {
  private data = new Float32Array(9 * 512);
  private length = 0;
  /** Invierte la orientación de todo lo que se emita a continuación. */
  flipped = false;

  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void {
    if (this.length + 9 > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    const d = this.data;
    const o = this.length;
    d[o] = ax; d[o + 1] = ay; d[o + 2] = az;
    if (this.flipped) {
      d[o + 3] = cx; d[o + 4] = cy; d[o + 5] = cz;
      d[o + 6] = bx; d[o + 7] = by; d[o + 8] = bz;
    } else {
      d[o + 3] = bx; d[o + 4] = by; d[o + 5] = bz;
      d[o + 6] = cx; d[o + 7] = cy; d[o + 8] = cz;
    }
    this.length = o + 9;
  }

  /**
   * Pared entre dos contornos con el mismo número de vértices, de `zLow` a `zHigh`, con las
   * normales alejándose del interior del contorno (`out`) o hacia él (`in`).
   */
  wall(low: Loop, zLow: number, high: Loop, zHigh: number, facing: 'out' | 'in'): void {
    const keep = this.flipped;
    if (facing === 'in') this.flipped = !keep;
    const n = low.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [ax, ay] = low[i];
      const [bx, by] = low[j];
      const [cx, cy] = high[j];
      const [dx, dy] = high[i];
      this.tri(ax, ay, zLow, bx, by, zLow, cx, cy, zHigh);
      this.tri(ax, ay, zLow, cx, cy, zHigh, dx, dy, zHigh);
    }
    this.flipped = keep;
  }

  /** Cara plana de la región par-impar de `loops` mirando a `up`. */
  flat(loops: ReadonlyArray<Loop>, z: number, up: boolean): void {
    const pts = loops.flat();
    const keep = this.flipped;
    if (!up) this.flipped = !keep;
    for (const [a, b, c] of triangulateRegion(loops)) {
      this.tri(pts[a][0], pts[a][1], z, pts[b][0], pts[b][1], z, pts[c][0], pts[c][1], z);
    }
    this.flipped = keep;
  }

  toPositions(): Float32Array {
    return this.data.slice(0, this.length);
  }
}
