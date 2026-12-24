declare module 'three-bvh-csg/src/libs/cdt2d.js' {
  /** Triangulación de Delaunay restringida; devuelve ternas de índices en `points`. */
  export default function cdt2d(
    points: Array<[number, number]>,
    edges?: Array<[number, number]>,
    options?: { delaunay?: boolean; interior?: boolean; exterior?: boolean; infinity?: boolean },
  ): Array<[number, number, number]>;
}
