/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Marca "Gutleber & Co." — oficial según Manual de Marca V1.0 (sept. 2026):
        // SOLO 2 colores de identidad, Carbón #202020 + Blanco #FFFFFF. acero/crema
        // son grises de INTERFAZ (no de marca), igual criterio que el manual aplica
        // a sus propios grises editoriales.
        petroleo:   '#202020',  // Carbón oficial — primario
        acero:      '#8A8A8A',  // gris de interfaz — acento (no es color de marca)
        crema:      '#E9E9E7',  // gris de interfaz — fondo neutro (no es color de marca)
        blancoRoto: '#FFFFFF',  // Blanco oficial
      },
      fontFamily: {
        display: ['Poppins', 'system-ui', 'sans-serif'],
        sans: ['Poppins', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Helvetica Neue', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
