import { useState, useRef, useEffect, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Download, ImagePlus, X, Layers, Pencil, LayoutGrid, ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '../lib/api'

// ── Paleta de marca (monocromática — "Gutleber & Co.", 2 colores oficiales del
//    manual + grises de interfaz, ver brand/brand.config.json) ────────────────
const C = {
  carbon:   '#202020',
  white:    '#FFFFFF',
  acero:    '#A0A0A0',
  crema:    '#E9E9E7',
  atribBg:  '#EDEDEA',
  atribTx:  '#121212',
}

const FONT_SANS = 'Poppins'

// ── Catálogos ─────────────────────────────────────────────────────────────────
const TIPOS   = ['Casa', 'Departamento', 'Dúplex', 'PH', 'Local', 'Oficina', 'Terreno']
const TIPO_MAP: Record<string, string> = {
  CASA: 'Casa', DEPARTAMENTO: 'Departamento', LOCAL: 'Local', TERRENO: 'Terreno', OFICINA: 'Oficina',
}
const CARACTS = ['Garage', 'Cochera', 'Pileta', 'Jardín', 'Terraza', 'Balcón', 'Parrilla', 'Seguridad', 'Amueblado']

// Ícono (archivo real en /icons-placas) para cada característica
const ICON_CARACT: Record<string, string> = {
  Garage: 'cochera', Cochera: 'cochera', Pileta: 'pileta', Jardín: 'jardin',
  Terraza: 'balcon', Balcón: 'balcon', Parrilla: 'parrilla', Seguridad: 'seguridad', Amueblado: 'amueblado',
}
const ICON_NAMES = ['casa', 'superficie', 'dormitorio', 'bano', 'cochera', 'pileta', 'jardin', 'balcon', 'parrilla', 'seguridad', 'amueblado']

type Formato   = '1:1' | '9:16'
type Operacion = 'alquiler' | 'venta' | 'ambas'
type Moneda    = 'ARS' | 'USD'
type Vista     = 'portada' | number

interface CardState {
  formato:      Formato
  operacion:    Operacion
  tipo:         string
  direccion:    string
  barrio:       string
  superficie:   string
  precio:       string
  moneda:       Moneda
  habitaciones: string
  banos:        string
  caracts:      Set<string>
  fotos:        string[]
}

const CANVAS_W: Record<Formato, number> = { '1:1': 1080, '9:16': 1080 }
const CANVAS_H: Record<Formato, number> = { '1:1': 1080, '9:16': 1920 }
const DISPLAY_W = 420 // ancho CSS del preview

// ── Font loading ──────────────────────────────────────────────────────────────
let fontsLoaded = false
async function ensureFonts() {
  if (fontsLoaded) return
  try {
    await Promise.all([
      new FontFace('Poppins', 'url(/fonts/Poppins-Regular.ttf)').load().then(f => document.fonts.add(f)),
      new FontFace('Poppins', 'url(/fonts/Poppins-Bold.ttf)', { weight: 'bold' }).load().then(f => document.fonts.add(f)),
    ])
    fontsLoaded = true
  } catch { /* usa sistema si falla */ }
}

// ── Helpers de dibujo ─────────────────────────────────────────────────────────
function fitFont(ctx: CanvasRenderingContext2D, text: string, family: string, weight: string, maxWidth: number, maxSize: number, minSize: number) {
  let size = maxSize
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${family}`
    if (ctx.measureText(text).width <= maxWidth) return size
    size -= 1
  }
  // minSize preferido no alcanzó — seguir achicando hasta que entre de verdad.
  // Preferimos texto chico a texto recortado.
  while (size > 9) {
    ctx.font = `${weight} ${size}px ${family}`
    if (ctx.measureText(text).width <= maxWidth) break
    size -= 1
  }
  return size
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(' ')
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const test = line ? `${line} ${w}` : w
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w }
    else line = test
  }
  if (line) lines.push(line)
  return lines
}

// Grilla de fotos: filas de 3, la última fila reparte el ancho entre lo que sobre (1 o 2).
// Con 1 sola imagen da, naturalmente, una única celda a pantalla completa — así se reusa
// la misma función tanto para la "portada" (todas las fotos) como para cada placa individual.
function drawPhotoGrid(ctx: CanvasRenderingContext2D, images: (HTMLImageElement | null)[], x: number, y: number, w: number, h: number, gap = 4) {
  const n = images.length
  if (n === 0) {
    ctx.fillStyle = '#1A1A1A'
    ctx.fillRect(x, y, w, h)
    return
  }
  const rows: number[] = []
  let remaining = n
  while (remaining > 3) { rows.push(3); remaining -= 3 }
  rows.push(remaining)

  const rowH = (h - gap * (rows.length - 1)) / rows.length
  let idx = 0
  let cy = y
  rows.forEach(count => {
    const cellW = (w - gap * (count - 1)) / count
    let cx = x
    for (let i = 0; i < count; i++) {
      const img = images[idx++]
      ctx.save()
      ctx.beginPath(); ctx.rect(cx, cy, cellW, rowH); ctx.clip()
      if (img && img.complete && img.naturalWidth > 0) {
        const ia = img.naturalWidth / img.naturalHeight, ca = cellW / rowH
        let bw: number, bh: number
        if (ia > ca) { bh = rowH; bw = bh * ia } else { bw = cellW; bh = bw / ia }
        ctx.drawImage(img, cx + (cellW - bw) / 2, cy + (rowH - bh) / 2, bw, bh)
      } else {
        ctx.fillStyle = '#1A1A1A'
        ctx.fillRect(cx, cy, cellW, rowH)
      }
      ctx.restore()
      cx += cellW + gap
    }
    cy += rowH + gap
  })
}

// Mismo path de pin (teardrop + agujero) que usa el resto del sistema (Layout.tsx, etc.)
const PIN_PATH = new Path2D('M12 21s7-7.2 7-12a7 7 0 1 0-14 0c0 4.8 7 12 7 12z')
const PIN_HOLE = new Path2D('M12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z')
function drawPin(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string) {
  ctx.save()
  ctx.translate(cx - size / 2, cy - size / 2)
  ctx.scale(size / 24, size / 24)
  ctx.fillStyle = color
  ctx.fill(PIN_PATH)
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fill(PIN_HOLE)
  ctx.restore()
}

// ── Función principal de dibujo ───────────────────────────────────────────────
function drawCard(
  ctx: CanvasRenderingContext2D,
  W: number, H: number,
  s: CardState,
  heroImg: HTMLImageElement | null,
  gridImgs: (HTMLImageElement | null)[],
  embImg: HTMLImageElement | null,
  icons: Record<string, HTMLImageElement>,
) {
  ctx.clearRect(0, 0, W, H)
  ctx.fillStyle = C.white
  ctx.fillRect(0, 0, W, H)

  const HERO_H   = Math.round(H * 0.27)
  const heroLeftW = 345
  const M = 20

  // ── HERO — panel izquierdo con datos ──────────────────────────────────────
  ctx.fillStyle = C.carbon
  ctx.fillRect(0, 0, heroLeftW, HERO_H)

  const vineW = 12
  const vine = ctx.createLinearGradient(0, 0, 0, HERO_H)
  vine.addColorStop(0, '#2f4a30'); vine.addColorStop(0.5, '#4a6b4b'); vine.addColorStop(1, '#2f4a30')
  ctx.fillStyle = vine
  ctx.fillRect(0, 0, vineW, HERO_H)

  const padL = 55, padR = 18
  const contentW = heroLeftW - padL - padR
  let cy = 58

  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
  ctx.font = `700 19px ${FONT_SANS}`
  ctx.fillStyle = '#EDEDEA'
  ctx.fillText((s.barrio || 'POSADAS').toUpperCase(), padL, cy)
  cy += 24
  ctx.fillStyle = '#6A6A6A'
  ctx.fillRect(padL, cy, 74, 1)
  cy += 34

  const opLabel = s.operacion === 'ambas' ? 'ALQUILER / VENTA' : s.operacion === 'alquiler' ? 'EN ALQUILER' : 'EN VENTA'
  const tipoTxt = (s.tipo || 'Propiedad').toUpperCase()

  // minSize bajo a propósito: con palabras largas (ej. "DEPARTAMENTO") el título
  // tiene que poder achicarse lo que haga falta — nunca debe quedar recortado.
  const t1Size = fitFont(ctx, tipoTxt, FONT_SANS, '700', contentW, 92, 20)
  ctx.font = `700 ${t1Size}px ${FONT_SANS}`; ctx.fillStyle = C.white
  ctx.fillText(tipoTxt, padL, cy + t1Size * 0.78)
  cy += t1Size * 0.9

  const t2Size = fitFont(ctx, opLabel, FONT_SANS, '700', contentW, Math.round(t1Size * 0.56), 20)
  ctx.font = `700 ${t2Size}px ${FONT_SANS}`
  ctx.fillText(opLabel, padL, cy + t2Size * 0.8)
  cy += t2Size * 1.05 + 30

  if (s.direccion) {
    const dirSize = fitFont(ctx, s.direccion, FONT_SANS, '700', contentW - 30, 33, 15)
    const pinSize = Math.max(18, Math.round(dirSize * 0.72))
    drawPin(ctx, padL + pinSize / 2, cy - dirSize * 0.34, pinSize, C.white)
    ctx.font = `700 ${dirSize}px ${FONT_SANS}`; ctx.fillStyle = C.white
    ctx.fillText(s.direccion, padL + pinSize + 8, cy)
    cy += dirSize * 0.75
  }
  if (s.barrio) {
    ctx.font = `600 13px ${FONT_SANS}`
    ctx.fillStyle = '#B5B5B2'
    const subLines = wrapText(ctx, s.barrio.toUpperCase(), contentW)
    subLines.slice(0, 2).forEach((line, i) => ctx.fillText(line, padL, cy + 16 + i * 17))
  }

  // ── HERO — foto de portada + precio ───────────────────────────────────────
  const heroRightX = heroLeftW
  const heroRightW = W - heroLeftW
  ctx.save()
  ctx.beginPath(); ctx.rect(heroRightX, 0, heroRightW, HERO_H); ctx.clip()
  if (heroImg && heroImg.complete && heroImg.naturalWidth > 0) {
    const ia = heroImg.naturalWidth / heroImg.naturalHeight, ca = heroRightW / HERO_H
    let bw: number, bh: number
    if (ia > ca) { bh = HERO_H; bw = bh * ia } else { bw = heroRightW; bh = bw / ia }
    ctx.drawImage(heroImg, heroRightX + (heroRightW - bw) / 2, (HERO_H - bh) / 2, bw, bh)
  } else {
    const g = ctx.createLinearGradient(heroRightX, 0, heroRightX + heroRightW, HERO_H)
    g.addColorStop(0, '#2A2A2A'); g.addColorStop(1, '#141414')
    ctx.fillStyle = g; ctx.fillRect(heroRightX, 0, heroRightW, HERO_H)
  }
  ctx.restore()

  const hasPrecio = !!(s.precio && +s.precio > 0)
  if (hasPrecio) {
    const pFmt = s.moneda === 'ARS'
      ? `$ ${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }).format(+s.precio)}`
      : `USD ${new Intl.NumberFormat('es-AR').format(+s.precio)}`
    const suffix = s.operacion !== 'venta' ? '.-  / mes' : '.-'
    const priceTxt = `${pFmt}${suffix}`
    const badgePadX = 22, badgePadY = 16
    const priceSize = fitFont(ctx, priceTxt, FONT_SANS, '700', heroRightW - badgePadX * 2 - 90, 38, 18)
    ctx.font = `700 ${priceSize}px ${FONT_SANS}`
    const priceW = ctx.measureText(priceTxt).width
    ctx.font = `700 13px ${FONT_SANS}`
    const labelW = ctx.measureText('VALOR').width
    const badgeW = Math.max(priceW, labelW + 78) + badgePadX * 2
    const badgeH = priceSize + 46
    const bx = W - badgeW, by = HERO_H - badgeH
    ctx.fillStyle = 'rgba(18,18,18,0.90)'
    ctx.fillRect(bx, by, badgeW, badgeH)
    ctx.textAlign = 'right'
    ctx.font = `700 13px ${FONT_SANS}`; ctx.fillStyle = C.acero
    ctx.fillText('VALOR', W - badgePadX, by + 22)
    ctx.fillStyle = '#6A6A6A'; ctx.fillRect(W - badgePadX - labelW - 66, by + 22 - 4, 48, 1)
    ctx.font = `700 ${priceSize}px ${FONT_SANS}`; ctx.fillStyle = C.white
    ctx.fillText(priceTxt, W - badgePadX, by + badgeH - badgePadY)
    ctx.textAlign = 'left'
  }

  // ── ATRIBUTOS — franja clara con íconos reales ────────────────────────────
  type Atrib = { icon: string; label: string }
  const atribs: Atrib[] = [{ icon: 'casa', label: s.tipo || 'Propiedad' }]
  if (s.superficie)   atribs.push({ icon: 'superficie', label: `${s.superficie} m²` })
  if (s.habitaciones) atribs.push({ icon: 'dormitorio', label: +s.habitaciones === 1 ? '1 dormitorio' : `${s.habitaciones} dormitorios` })
  if (s.banos)        atribs.push({ icon: 'bano', label: +s.banos === 1 ? '1 baño' : `${s.banos} baños` })
  s.caracts.forEach(c => atribs.push({ icon: ICON_CARACT[c] ?? 'casa', label: c }))

  const COLS = 5
  const rows = Math.ceil(atribs.length / COLS)
  const iconSize = 44
  const rowH = 104
  const ATRIBS_H = rows * rowH + 36
  const atribsY = HERO_H
  ctx.fillStyle = C.atribBg
  ctx.fillRect(0, atribsY, W, ATRIBS_H)

  const cellW = (W - M * 2) / COLS
  atribs.forEach((a, i) => {
    const col = i % COLS, row = Math.floor(i / COLS)
    const cx = M + col * cellW + cellW / 2
    const iy = atribsY + 22 + row * rowH
    const icon = icons[a.icon]
    if (icon && icon.complete) ctx.drawImage(icon, cx - iconSize / 2, iy, iconSize, iconSize)
    ctx.font = `700 20px ${FONT_SANS}`; ctx.fillStyle = C.atribTx
    ctx.textAlign = 'center'
    const lines = wrapText(ctx, a.label, cellW - 10)
    lines.slice(0, 2).forEach((line, li) => ctx.fillText(line, cx, iy + iconSize + 26 + li * 22))
    ctx.textAlign = 'left'
  })

  // ── FOOTER — logo real ────────────────────────────────────────────────────
  const FOOTER_H = Math.round(H * 0.105)
  const footerY = H - FOOTER_H

  // ── GRILLA DE FOTOS — separadas por bordes blancos bien visibles ──────────
  const gridY = atribsY + ATRIBS_H
  const gridH = footerY - gridY
  ctx.save()
  ctx.shadowColor = 'rgba(255,255,255,0.85)'; ctx.shadowBlur = 10
  ctx.fillStyle = C.white
  ctx.fillRect(0, gridY, W, gridH)
  ctx.restore()
  drawPhotoGrid(ctx, gridImgs, 6, gridY + 6, W - 12, gridH - 12, 8)

  ctx.fillStyle = C.carbon
  ctx.fillRect(0, footerY, W, FOOTER_H)
  if (embImg && embImg.complete && embImg.naturalWidth > 0) {
    const eh = Math.round(FOOTER_H * 0.60)
    const ew = Math.round(eh * embImg.naturalWidth / embImg.naturalHeight)
    const lineW = Math.min(160, (W - ew - 80) / 2)
    const cyF = footerY + FOOTER_H / 2
    ctx.fillStyle = 'rgba(160,160,160,0.5)'
    ctx.fillRect(W / 2 - ew / 2 - 24 - lineW, cyF, lineW, 1)
    ctx.fillRect(W / 2 + ew / 2 + 24, cyF, lineW, 1)
    ctx.drawImage(embImg, W / 2 - ew / 2, cyF - eh / 2, ew, eh)
  }
}

// ── Componente principal ──────────────────────────────────────────────────────
export default function TarjetaBuilder() {
  const [s, setS] = useState<CardState>({
    formato: '1:1', operacion: 'alquiler', tipo: 'Departamento',
    direccion: '', barrio: '', superficie: '', precio: '', moneda: 'ARS',
    habitaciones: '', banos: '', caracts: new Set(),
    fotos: [],
  })
  const [vista, setVista] = useState<Vista>('portada')

  const canvasRef  = useRef<HTMLCanvasElement>(null)
  const embRef     = useRef<HTMLImageElement | null>(null)
  const iconsRef   = useRef<Record<string, HTMLImageElement>>({})
  const imgsRef    = useRef<HTMLImageElement[]>([])
  const [fontsOk, setFontsOk]       = useState(false)
  const [imgsVersion, setImgsVersion] = useState(0)
  const [phase, setPhase]           = useState<1 | 2 | 3>(1)
  const [propNombre, setPropNombre] = useState<string>('')
  const [searchParams] = useSearchParams()

  const CW = CANVAS_W[s.formato]
  const CH = CANVAS_H[s.formato]
  const displayH = Math.round(DISPLAY_W * CH / CW)

  // Fuentes + logo + set de íconos, una vez
  useEffect(() => {
    ensureFonts().then(() => setFontsOk(true))
    const e = new Image()
    e.onload = () => { embRef.current = e; redraw() }
    e.src = '/emblema_oscuro.svg'

    ICON_NAMES.forEach(name => {
      const im = new Image()
      im.onload = () => { iconsRef.current[name] = im; redraw() }
      im.src = `/icons-placas/${name}.svg`
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pre-fill from property when ?propId is present
  useEffect(() => {
    const propId = searchParams.get('propId')
    if (!propId) return
    api.get(`/propiedades/${propId}`).then(r => {
      const p = r.data
      const operacion: Operacion = p.enAlquiler && p.enVenta ? 'ambas' : p.enAlquiler ? 'alquiler' : 'venta'
      const precio = p.enAlquiler ? (p.alquilerBase ?? '') : (p.valorVenta ?? '')
      const fotos: string[] = (p.imagenes ?? []).map((img: { url: string }) => {
        try {
          const u = new URL(img.url, window.location.href)
          if (u.hostname === window.location.hostname) return u.pathname + u.search
          return img.url
        } catch { return img.url }
      })
      setPropNombre(p.direccion ?? '')
      setS(prev => ({
        ...prev,
        direccion:    p.direccion ?? prev.direccion,
        barrio:       p.barrio ?? prev.barrio,
        tipo:         TIPO_MAP[p.tipo] ?? prev.tipo,
        operacion,
        superficie:   p.superficie != null ? String(p.superficie) : prev.superficie,
        habitaciones: p.dormitorios != null ? String(p.dormitorios) : prev.habitaciones,
        banos:        p.banos != null ? String(p.banos) : prev.banos,
        precio:       precio != null && precio !== '' ? String(precio) : prev.precio,
        fotos,
      }))
      setVista('portada')
    }).catch(() => {/* ignore — propId might be invalid */})
  }, [searchParams])

  // Cargar TODAS las fotos (necesario para la portada con grilla completa)
  useEffect(() => {
    imgsRef.current = s.fotos.map((url, i) => {
      const prev = imgsRef.current[i]
      if (prev && prev.src === url) return prev
      const im = new Image()
      im.onload  = () => { setImgsVersion(v => v + 1) }
      im.onerror = () => { setImgsVersion(v => v + 1) }
      im.src = url
      return im
    })
    if (typeof vista === 'number' && vista >= s.fotos.length) setVista('portada')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.fotos])

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const heroImg = imgsRef.current[typeof vista === 'number' ? vista : 0] ?? null
    const gridImgs = vista === 'portada' ? imgsRef.current : [imgsRef.current[vista]]
    drawCard(ctx, CW, CH, s, heroImg, gridImgs, embRef.current, iconsRef.current)
  }, [s, CW, CH, vista])

  useEffect(() => { if (fontsOk) redraw() }, [s, fontsOk, vista, imgsVersion, redraw])

  // Subida de fotos
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (!files.length) return
    const urls = files.map(f => URL.createObjectURL(f))
    setS(p => ({ ...p, fotos: [...p.fotos, ...urls] }))
    setVista('portada')
    e.target.value = ''
  }

  const removeFoto = (idx: number) => {
    URL.revokeObjectURL(s.fotos[idx])
    setS(p => ({ ...p, fotos: p.fotos.filter((_, i) => i !== idx) }))
  }

  // Descarga de la vista actual
  const downloadCurrent = (label: string) => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.toBlob(blob => {
      if (!blob) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `gutleber-placa-${label}-${Date.now()}.jpg`
      a.click()
    }, 'image/jpeg', 0.92)
  }

  // Descarga en lote: portada + una por cada foto
  const [descargandoTodas, setDescargandoTodas] = useState(false)
  const downloadTodas = async () => {
    if (!s.fotos.length || descargandoTodas) return
    setDescargandoTodas(true)
    const secuencia: Vista[] = ['portada', ...s.fotos.map((_, i) => i)]
    for (const v of secuencia) {
      setVista(v)
      await new Promise(r => setTimeout(r, 60)) // deja re-renderizar el canvas
      const label = v === 'portada' ? 'portada' : `foto-${(v as number) + 1}`
      downloadCurrent(label)
      await new Promise(r => setTimeout(r, 350)) // evita que el navegador bloquee descargas seguidas
    }
    setDescargandoTodas(false)
  }

  // Navegación portada → foto 1 → foto 2 → ... con flechas
  const secuenciaVistas: Vista[] = s.fotos.length ? ['portada', ...s.fotos.map((_, i) => i)] : []
  const vistaIdx = secuenciaVistas.findIndex(v => v === vista)
  const irAnterior = () => { if (vistaIdx > 0) setVista(secuenciaVistas[vistaIdx - 1]) }
  const irSiguiente = () => { if (vistaIdx >= 0 && vistaIdx < secuenciaVistas.length - 1) setVista(secuenciaVistas[vistaIdx + 1]) }

  const toggleCaract = (c: string) => {
    setS(p => {
      const caracts = new Set(p.caracts)
      caracts.has(c) ? caracts.delete(c) : caracts.add(c)
      return { ...p, caracts }
    })
  }

  const up = (k: keyof CardState) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setS(p => ({ ...p, [k]: e.target.value }))

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="h-screen flex flex-col bg-[#111] text-white overflow-hidden">

      {/* Topbar */}
      <div className="flex items-center gap-4 px-6 py-3 border-b border-white/10 bg-[#0d0d0d] shrink-0">
        <Layers size={16} className="text-arena" />
        <span className="font-semibold text-sm text-arena">Generador de Placas</span>
        <span className="text-white/50 text-sm">—</span>
        {propNombre ? (
          <span className="flex items-center gap-1.5 text-xs bg-white/8 border border-white/15 rounded-full px-2.5 py-1 text-white/80">
            <Pencil size={10} className="text-arena" />
            {propNombre}
          </span>
        ) : (
          <span className="text-arena/70 text-xs">Gutleber &amp; Co.</span>
        )}
        <div className="ml-auto flex gap-2">
          {([1, 2, 3] as const).map(n => (
            <button
              key={n}
              onClick={() => setPhase(n)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                phase === n ? 'bg-arena text-carbon' : 'bg-white/10 text-white/65 hover:bg-white/20 hover:text-white'
              }`}
            >
              <span className="w-4 h-4 rounded-full border border-current flex items-center justify-center text-[10px]">{n}</span>
              {n === 1 ? 'TARJETAS' : n === 2 ? 'UBICACIÓN' : 'DESCRIPCIÓN'}
            </button>
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-1 overflow-hidden">

        {/* ── Panel izquierdo: formulario ── */}
        <div className="w-80 shrink-0 overflow-y-auto bg-[#161616] border-r border-white/15 p-4 space-y-5">

          {/* Formato */}
          <section>
            <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Formato</p>
            <div className="flex gap-2">
              {(['1:1', '9:16'] as Formato[]).map(f => (
                <button
                  key={f}
                  onClick={() => setS(p => ({ ...p, formato: f }))}
                  className={`flex-1 py-2.5 rounded-lg text-xs font-bold border transition-colors ${
                    s.formato === f
                      ? 'bg-arena text-carbon border-arena'
                      : 'border-white/25 text-white/70 hover:border-arena/60'
                  }`}
                >
                  {f === '1:1' ? '⬛ FEED 1:1' : '📱 HISTORIA 9:16'}
                </button>
              ))}
            </div>
          </section>

          {/* Operación */}
          <section>
            <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Operación</p>
            <div className="flex gap-2 flex-wrap">
              {(['alquiler', 'venta', 'ambas'] as Operacion[]).map(op => (
                <button
                  key={op}
                  onClick={() => setS(p => ({ ...p, operacion: op }))}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                    s.operacion === op
                      ? 'bg-piedra text-white border-piedra'
                      : 'border-white/25 text-white/70 hover:border-arena/60'
                  }`}
                >
                  {op === 'alquiler' ? 'Alquiler' : op === 'venta' ? 'Venta' : 'Ambas'}
                </button>
              ))}
            </div>
          </section>

          {/* Tipo */}
          <section>
            <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Tipo de propiedad</p>
            <div className="flex gap-1.5 flex-wrap">
              {TIPOS.map(t => (
                <button
                  key={t}
                  onClick={() => setS(p => ({ ...p, tipo: t }))}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                    s.tipo === t
                      ? 'bg-carbon text-crema border-piedra'
                      : 'border-white/25 text-white/70 hover:border-arena/60'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </section>

          {/* Dirección + Barrio/ciudad */}
          <section>
            <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Dirección</p>
            <input
              value={s.direccion}
              onChange={up('direccion')}
              placeholder="Ej: San Martín 1234"
              className="w-full bg-white/5 border border-white/20 rounded-lg px-3 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:border-arena mb-2"
            />
            <input
              value={s.barrio}
              onChange={up('barrio')}
              placeholder="Barrio / ciudad — ej: Posadas"
              className="w-full bg-white/5 border border-white/20 rounded-lg px-3 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:border-arena"
            />
          </section>

          {/* Superficie + Precio */}
          <section className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Superficie</p>
              <div className="relative">
                <input
                  value={s.superficie}
                  onChange={up('superficie')}
                  placeholder="90"
                  type="number"
                  className="w-full bg-white/5 border border-white/20 rounded-lg px-3 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:border-arena pr-8"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 text-xs">m²</span>
              </div>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Precio</p>
              <div className="flex gap-1">
                <button
                  onClick={() => setS(p => ({ ...p, moneda: p.moneda === 'ARS' ? 'USD' : 'ARS' }))}
                  className="shrink-0 px-2 py-2 bg-white/10 border border-white/20 rounded-lg text-xs font-bold text-arena hover:bg-white/20 transition-colors"
                >
                  {s.moneda}
                </button>
                <input
                  value={s.precio}
                  onChange={up('precio')}
                  placeholder="700.000"
                  type="number"
                  className="w-full bg-white/5 border border-white/20 rounded-lg px-3 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:border-arena"
                />
              </div>
            </div>
          </section>

          {/* Habitaciones + Baños */}
          <section className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Habitaciones</p>
              <input
                value={s.habitaciones}
                onChange={up('habitaciones')}
                placeholder="2"
                type="number"
                className="w-full bg-white/5 border border-white/20 rounded-lg px-3 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:border-arena"
              />
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Baños</p>
              <input
                value={s.banos}
                onChange={up('banos')}
                placeholder="1"
                type="number"
                className="w-full bg-white/5 border border-white/20 rounded-lg px-3 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:border-arena"
              />
            </div>
          </section>

          {/* Características */}
          <section>
            <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">Características</p>
            <div className="flex flex-wrap gap-1.5">
              {CARACTS.map(c => (
                <button
                  key={c}
                  onClick={() => toggleCaract(c)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                    s.caracts.has(c)
                      ? 'bg-piedra text-white border-piedra'
                      : 'border-white/25 text-white/70 hover:border-arena/60'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </section>

          {/* Fotos */}
          <section>
            <p className="text-[10px] font-bold uppercase tracking-widest text-arena mb-2">
              Fotos
              {s.fotos.length > 0 && <span className="ml-1 text-arena">({s.fotos.length})</span>}
            </p>
            <label className="flex flex-col items-center gap-2 border border-dashed border-white/20 rounded-xl py-4 cursor-pointer hover:border-arena/60 transition-colors">
              <ImagePlus size={20} className="text-white/50" />
              <span className="text-xs text-white/70">Subir fotos</span>
              <span className="text-[10px] text-white/45">JPG · PNG · WEBP — varias a la vez</span>
              <input type="file" accept="image/*" multiple onChange={onFileChange} className="hidden" />
            </label>
            {s.fotos.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  onClick={() => setVista('portada')}
                  title="Portada — todas las fotos"
                  className={`w-12 h-12 rounded-lg border-2 flex items-center justify-center transition-colors ${
                    vista === 'portada' ? 'border-arena bg-white/10' : 'border-transparent opacity-60 bg-white/5'
                  }`}
                >
                  <LayoutGrid size={18} className="text-arena" />
                </button>
                {s.fotos.map((url, i) => (
                  <div key={i} className="relative group">
                    <button
                      onClick={() => setVista(i)}
                      className={`w-12 h-12 rounded-lg overflow-hidden border-2 transition-colors ${
                        vista === i ? 'border-arena' : 'border-transparent opacity-60'
                      }`}
                    >
                      <img src={url} className="w-full h-full object-cover" />
                    </button>
                    <button
                      onClick={() => removeFoto(i)}
                      className="absolute -top-1 -right-1 w-4 h-4 bg-red-600 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X size={8} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* ── Panel derecho: canvas ── */}
        <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 overflow-auto">

          <p className="text-xs text-white/60">
            Viendo: <span className="text-arena font-semibold">{vista === 'portada' ? 'Portada (todas las fotos)' : `Foto ${(vista as number) + 1} de ${s.fotos.length}`}</span>
          </p>

          {/* Canvas */}
          <div className="relative">
            <canvas
              ref={canvasRef}
              width={CW}
              height={CH}
              style={{ width: DISPLAY_W, height: displayH }}
              className="rounded-xl shadow-2xl"
            />
            {secuenciaVistas.length > 1 && (
              <>
                <button
                  onClick={irAnterior}
                  disabled={vistaIdx <= 0}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 flex items-center justify-center text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  onClick={irSiguiente}
                  disabled={vistaIdx < 0 || vistaIdx >= secuenciaVistas.length - 1}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 border border-white/20 flex items-center justify-center text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronRight size={18} />
                </button>
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-black/60 rounded-full px-3 py-1 text-xs text-white/80">
                  {vistaIdx + 1} / {secuenciaVistas.length}
                </div>
              </>
            )}
          </div>

          {/* Controles */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => downloadCurrent(vista === 'portada' ? 'portada' : `foto-${(vista as number) + 1}`)}
              className="flex items-center gap-2 bg-arena hover:bg-[#d4c0aa] text-carbon font-bold text-sm px-5 py-2.5 rounded-xl transition-colors"
            >
              <Download size={15} /> Descargar esta placa
            </button>
            {s.fotos.length > 1 && (
              <button
                onClick={downloadTodas}
                disabled={descargandoTodas}
                className="flex items-center gap-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-sm px-5 py-2.5 rounded-xl transition-colors disabled:opacity-50"
              >
                <Download size={15} /> {descargandoTodas ? 'Descargando…' : `Descargar todas (${s.fotos.length + 1})`}
              </button>
            )}
          </div>

          <p className="text-white/45 text-xs">
            {CW} × {CH} px — JPEG 92% · Portada + una placa por cada foto, mismo formato
          </p>
        </div>
      </div>
    </div>
  )
}
