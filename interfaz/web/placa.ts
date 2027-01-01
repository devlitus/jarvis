/**
 * Geometría de la ficha proyectada: una placa inclinada, con canto, vista en perspectiva. Calcula cuánto sobresale de su sitio
 * para que la ventana que la contiene no la recorte. Todo en píxeles de la página.
 */
export const CANTO = 32; // fondo de la placa
export const PERSPECTIVA = 1300;
export const ORIGEN = { x: -40, y: -170 }; // punto de vista, desde el centro de la ficha
const VAIVEN = { x: 1.2, y: 2 }; // grados a cada lado
export type Sitio = "cerca" | "lejos" | "";
/** Grados de la placa en reposo. Sin figura (""), de frente y quieta. */
export type Giro = { x: number; y: number };
export const giroDe = (sitio: Sitio): Giro | undefined => sitio ? { x: sitio === "lejos" ? -9 : 0, y: 23 } : undefined;

/** Los grados en un instante, en segundos. «factor» reduce a la vez la inclinación y el vaivén. */
export const enInstante = (giro: Giro | undefined, factor: number, t: number): Giro => giro
  ? { x: factor * (giro.x + VAIVEN.x * Math.sin(t * .47 + 1)), y: factor * (giro.y + VAIVEN.y * Math.sin(t * .6)) }
  : { x: 0, y: 0 };

/** Lo que las ocho esquinas, en los extremos del vaivén, se salen del rectángulo de la ficha: a los lados y por arriba o abajo. */
export function sobresale(ancho: number, alto: number, giro: Giro | undefined, factor = 1) {
  let x = 0, y = 0;
  for (const vx of giro ? [-1, 1] : [0]) for (const vy of giro ? [-1, 1] : [0]) {
    const a = giro ? factor * (giro.x + vx * VAIVEN.x) * Math.PI / 180 : 0;
    const b = giro ? factor * (giro.y + vy * VAIVEN.y) * Math.PI / 180 : 0;
    for (const px of [-ancho / 2, ancho / 2]) for (const py of [-alto / 2, alto / 2]) for (const pz of [0, -CANTO]) {
      // Como en CSS con «rotateX() rotateY()»: primero se gira sobre el eje vertical.
      const x1 = px * Math.cos(b) + pz * Math.sin(b), z1 = pz * Math.cos(b) - px * Math.sin(b);
      const y2 = py * Math.cos(a) - z1 * Math.sin(a), z2 = py * Math.sin(a) + z1 * Math.cos(a);
      const s = PERSPECTIVA / (PERSPECTIVA - z2);
      x = Math.max(x, Math.abs(ORIGEN.x + (x1 - ORIGEN.x) * s) - ancho / 2);
      y = Math.max(y, Math.abs(ORIGEN.y + (y2 - ORIGEN.y) * s) - alto / 2);
    }
  }
  return { x, y };
}

/** Margen que hace falta arriba y abajo, igual en los dos para que la ficha no cambie de sitio. */
export const margen = (ancho: number, alto: number, giro: Giro | undefined, factor = 1) => Math.ceil(sobresale(ancho, alto, giro, factor).y) + 1;

/**
 * Cómo cabe en una ventana de alto «disponible», con «holgura» a cada lado, una ficha que querría medir «natural». Si no cabe
 * entera, su contenido se desplaza; y se inclina menos hasta que los márgenes no le quiten más de una décima parte del alto.
 */
export function encajar(ancho: number, natural: number, disponible: number, holgura: number, giro: Giro | undefined) {
  for (let paso = 20; ; paso--) {
    const factor = paso / 20;
    let alto = Math.min(natural, disponible);
    for (let i = 0; i < 3; i++) alto = Math.min(natural, disponible - 2 * margen(ancho, alto, giro, factor));
    if (paso === 0 || (sobresale(ancho, alto, giro, factor).x <= holgura && (alto >= natural || alto >= disponible * .9))) return { alto, factor };
  }
}
