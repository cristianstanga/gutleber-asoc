import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Marca "Gutleber & Co." — oficial según Manual de Marca V1.0 (sept. 2026):
        // SOLO 2 colores de identidad, Carbón #202020 + Blanco #FFFFFF. El resto de
        // los tokens de abajo son grises de INTERFAZ (no de marca) para jerarquía
        // visual del producto — igual que el manual aclara que sus propios grises
        // editoriales "no son colores adicionales del logo". Los nombres de los
        // tokens quedaron de la paleta azul anterior por compatibilidad con ~1000
        // usos en el código; lo que cambia acá es el valor hex, no el nombre.
        carbon:     '#202020',   // Carbón oficial — sidebar / fondos dark
        petroleo:   '#202020',   // Carbón oficial — primario (antes azul petróleo, luego negro puro)
        champagne:  '#A0A0A0',   // gris de interfaz — acento secundario (no es color de marca)
        crema:      '#E9E9E7',   // gris de interfaz — fondos claros (no es color de marca)
        blancoRoto: '#FFFFFF',   // Blanco oficial
        piedra:     '#2B2B2B',   // gris de interfaz — nav activo (no es color de marca)
        arena:      '#CFCFCF',   // gris de interfaz — texto secundario sobre fondos dark (no es color de marca)
      },
      fontFamily: {
        display: ['Poppins', 'system-ui', 'sans-serif'],
        sans: ['Poppins', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Helvetica Neue', 'sans-serif'],
      },
    },
  },
  plugins: [],
} satisfies Config
