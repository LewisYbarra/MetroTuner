# MetroTuner

Tuner cromático y metrónomo en formato PWA, hecho con HTML, CSS y JavaScript sin dependencias.

## Qué incluye

**Tuner**
- Detección de nota y frecuencia en tiempo real desde el micrófono.
- Vista en nota (cents) o en Hz.
- Referencia de A4 ajustable entre 415 Hz y 466 Hz.

**Metrónomo**
- Rango de 30 a 240 BPM con botones, deslizador, teclado y tap tempo.
- Compases de 1 a 12 pulsos con acento, normal o silencio por pulso.
- Subdivisiones: ninguna, 1/8, 1/12, 1/16, 1/24 y 1/32.
- Tres sonidos sintetizados con Web Audio API (click, madera y bip).

Funciona offline como PWA y guarda los ajustes en el navegador.

## Desarrollo local

Requisitos: Node.js 18+.

```bash
npm run dev
```

Abre `http://127.0.0.1:3000`. En móvil, el acceso al micrófono requiere servir la app por HTTPS (o `localhost`).

Para ejecutar las pruebas:

```bash
npm test
```
