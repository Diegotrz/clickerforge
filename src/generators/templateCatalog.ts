import type { TemplateId } from '../types/clicker';

export interface TemplateMeta {
  id: TemplateId;
  name: string;
  description: string;
  defaultColors: {
    base: string;
    primary: string;
    accent: string;
    detail: string;
  };
  defaultScaleMm: number;
}

export const TEMPLATE_CATALOG: TemplateMeta[] = [
  {
    id: 'kawaii-paw',
    name: 'Patita Kawaii',
    description: 'Silueta de patita con almohadillas en relieve de 2 colores.',
    defaultColors: {
      base: '#f1f5f9',
      primary: '#ffffff',
      accent: '#f472b6',
      detail: '#fbcfe8',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'retro-controller',
    name: 'Control Retro',
    description: 'Mini mando clásico con cruceta y botones A/B en relieve.',
    defaultColors: {
      base: '#334155',
      primary: '#cbd5e1',
      accent: '#1e293b',
      detail: '#ef4444',
    },
    defaultScaleMm: 38,
  },
  {
    id: 'soft-heart',
    name: 'Corazón Suave',
    description: 'Corazón redondeado con borde perimetral y brillo en relieve.',
    defaultColors: {
      base: '#881337',
      primary: '#e11d48',
      accent: '#fda4af',
      detail: '#fff1f2',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'bicolor-capsule',
    name: 'Cápsula Bicolor',
    description: 'Esfera estilo cápsula con aro central y botón elevado.',
    defaultColors: {
      base: '#1e293b',
      primary: '#f8fafc',
      accent: '#0f172a',
      detail: '#ef4444',
    },
    defaultScaleMm: 33,
  },
  {
    id: 'mushroom',
    name: 'Honguito',
    description: 'Hongo tierno con sombrero contrastante y puntitos en relieve.',
    defaultColors: {
      base: '#78350f',
      primary: '#fef3c7',
      accent: '#dc2626',
      detail: '#ffffff',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'custom-initials',
    name: 'Iniciales / Texto',
    description: '1–3 caracteres gruesos procedurales sobre insignia o escudo.',
    defaultColors: {
      base: '#0f172a',
      primary: '#1e293b',
      accent: '#38bdf8',
      detail: '#f8fafc',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'frosted-donut',
    name: 'Dona Glaseada',
    description: 'Dona con glaseado ondulado y chispas de colores en relieve.',
    defaultColors: {
      base: '#92400e',
      primary: '#d97706',
      accent: '#ec4899',
      detail: '#fde047',
    },
    defaultScaleMm: 34,
  },
  {
    id: 'classic-keycap',
    name: 'Tecla Clásica',
    description: 'Perfil esculpido limpio tipo keycap mecánico de escritorio.',
    defaultColors: {
      base: '#1e293b',
      primary: '#334155',
      accent: '#0ea5e9',
      detail: '#e0f2fe',
    },
    defaultScaleMm: 28,
  },
];

/** Caracteres que la fuente vectorial sabe dibujar en relieve. */
export const INITIALS_CHARSET = 'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ0123456789&?-+.!';

/** Hasta `maxLength` caracteres imprimibles (3 por defecto; hasta 4 en Multi-Switch): quita tildes (Á → A), conserva la Ñ y descarta el resto. */
export function filterInitials(rawText: string, maxLength = 3): string {
  const limit = Math.max(1, Math.min(4, Math.round(maxLength || 3)));
  return Array.from((rawText ?? '').normalize('NFC').toUpperCase())
    .map((ch) => (ch === 'Ñ' ? ch : ch.normalize('NFD')[0]))
    .filter((ch) => INITIALS_CHARSET.includes(ch))
    .slice(0, limit)
    .join('');
}

/** Texto que se imprime de verdad: un campo vacío o sin nada imprimible cae a "CF". */
export function sanitizeInitials(rawText: string, maxLength = 3): string {
  return filterInitials(rawText, maxLength) || 'CF';
}
