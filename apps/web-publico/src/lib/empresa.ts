import type { Propiedad } from './api'
import { TIPO_LABEL } from './api'

/** Datos institucionales de Gutleber & Co. (fuente única para el sitio público) */
export const EMPRESA = {
  nombre: 'Gutleber & Co.',
  direccion: 'Alvear 1545',
  ciudad: 'Posadas, Misiones',
  cp: '3300',
  cuit: '27-31110567-7',
  email: 'contacto@gutleberyco.com',
  responsable: 'Cintia Gutleber',
  matricula: 'Mat. CCPIM N° 56',
  mapsUrl: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Alvear 1545, Posadas, Misiones, Argentina'),
  defensaConsumidor: 'https://www.argentina.gob.ar/produccion/defensadelconsumidor/formulario',
}

const slugify = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** Título descriptivo: "Departamento 2 dormitorios en alquiler — Villa Sarita" */
export function tituloPropiedad(p: Pick<Propiedad, 'tipo' | 'dormitorios' | 'enAlquiler' | 'enVenta' | 'barrio'>): string {
  const op = p.enAlquiler && p.enVenta ? 'en alquiler y venta' : p.enVenta ? 'en venta' : 'en alquiler'
  const dorm = p.dormitorios ? ` ${p.dormitorios} ${p.dormitorios === 1 ? 'dormitorio' : 'dormitorios'}` : ''
  return `${TIPO_LABEL[p.tipo]}${dorm} ${op}${p.barrio ? ` — ${p.barrio}` : ''}`
}

/** Dirección legible de la ficha: /propiedad/departamento-2-dormitorios-en-alquiler-villa-sarita-<id> */
export function urlPropiedad(p: Pick<Propiedad, 'id' | 'tipo' | 'dormitorios' | 'enAlquiler' | 'enVenta' | 'barrio'>): string {
  return `/propiedad/${slugify(tituloPropiedad(p))}-${p.id}`
}

/** El id va siempre al final del slug (los id no tienen guiones) */
export const idDesdeSlug = (slug: string) => slug.split('-').pop() ?? slug
