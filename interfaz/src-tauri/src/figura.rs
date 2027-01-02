//! La figura en el escritorio, su panel y el haz que los une: tres ventanas transparentes, sin marco, por encima de las demás y
//! que nunca toman el foco.
//!
//! La figura y el haz dejan pasar todos los clics a lo que haya debajo; solo el panel los recibe, y solo existe mientras hace falta.
//! No se dibuja ningún fondo: el negro es el del propio escritorio, así que no hay nada que pueda tapar un programa.
//!
//! La figura está en el centro mientras su sitio esté libre. Si lo ocupa una ventana (a pantalla completa, maximizada o
//! simplemente ahí), se retira a la esquina en pequeño, para no tapar lo que el usuario esté haciendo. Desde el centro proyecta
//! el panel a su izquierda; desde la esquina, cerca del centro de la pantalla.
//!
//! Con la interfaz ampliada abierta, la figura se oculta: ya se ve en ella, y en la esquina taparía el botón «Enviar». El panel
//! también se oculta mientras la ampliada está en primer plano, porque ella muestra el mismo aviso; si está detrás de otro
//! programa, sigue saliendo. Ante la duda, se muestra.
//!
//! Con un programa en el marco de la ampliada (huesped.rs), su ventana taparía el aviso de la página: el panel sale siempre,
//! centrado sobre el hueco, y la página no ofrece allí la decisión.
//!
//! Las páginas no pueden dar órdenes a este programa: el panel solo comunica su altura, en el título de su ventana.

use std::{
    sync::{Mutex, MutexGuard, PoisonError},
    thread::{sleep, spawn},
    time::Duration,
};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, HWND_TOPMOST, IsIconic, IsWindowVisible, SW_HIDE, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos, ShowWindow,
};

use crate::{
    NAVEGADOR,
    escritorio::{COLUMNA, Zona, escala_texto, ocupada, pantalla},
    huesped,
};

/// Lado del lienzo: la figura, de 311 píxeles, con su resplandor. Debajo va el texto del consumo. No debe pasar de COLUMNA, que es
/// lo que dejan libre los programas colocados a los lados.
const LIENZO: i32 = 436;
const PIE: i32 = 24;
/// Lo mismo, retirada en la esquina: la figura mide 220 píxeles, lo bastante para distinguirla de reojo.
const LIENZO_PEQUENO: i32 = 308;
/// Parte del lienzo que debe estar libre: la figura y lo más intenso de su resplandor.
const VISIBLE: i32 = 369;
const MARGEN: i32 = 12;
/// Radio de la figura, en el centro y en la esquina: el haz empieza en su borde.
const RADIO: i32 = 141;
const RADIO_PEQUENO: i32 = 101;
/// De la figura al panel, con ella en el centro: el tramo de haz que queda a la vista.
const SEPARACION: i32 = 166;
/// Margen de la ventana del panel a cada lado de la ficha, para que quepa la placa inclinada (web/placa.ts). Bloquea los clics.
const HOLGURA: i32 = 24;
/// Dónde se proyecta la ficha desde la esquina: 0 es el centro de la pantalla y 1, el de la figura.
const ALCANCE: f64 = 0.2;
const VIGILANCIA: Duration = Duration::from_millis(300);

#[derive(Default)]
struct Sitio {
    retirada: bool,
    /// La interfaz ampliada está abierta y sin minimizar.
    ampliada: bool,
    /// La ampliada es la ventana en primer plano.
    delante: bool,
    /// Altura que pide el panel, en píxeles de la pantalla. Cero: no hay nada que mostrar.
    panel: i32,
    /// La ventana del panel está a la vista.
    a_la_vista: bool,
    /// Y centrada sobre el hueco del programa.
    sobre_hueco: bool,
}
#[derive(Default)]
pub struct Estado(Mutex<Sitio>);

impl Estado {
    fn sitio(&self) -> MutexGuard<'_, Sitio> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

struct Medidas {
    figura: Zona,
    panel: Zona,
    /// Lo que necesita libre la figura para estar en el centro.
    centro: Zona,
}

/// Dónde van la figura y el panel en esta pantalla. En el centro, el panel va a la izquierda de la figura, porque el primer
/// programa que se abre ocupa la derecha; en la esquina, encima. «texto» es la ampliación del texto: agranda el panel y el pie, no la figura.
/// La ventana del panel tiene «holgura» a cada lado de la ficha; si no hay sitio para las dos, se estrecha la ficha.
fn medir(area: Zona, escala: f64, texto: f64, retirada: bool, panel: i32, holgura: i32) -> Medidas {
    let px = |v: i32| (f64::from(v) * escala).round() as i32;
    let con_texto = |v: i32| (f64::from(v) * escala * texto).round() as i32;
    let margen = px(MARGEN);
    let (medio_x, medio_y) = (area.x + area.ancho / 2, area.y + area.alto / 2);
    let centro = Zona { x: medio_x - px(VISIBLE) / 2, y: medio_y - px(VISIBLE) / 2, ancho: px(VISIBLE), alto: px(VISIBLE) / 2 + px(LIENZO) / 2 + con_texto(PIE) };
    let lado = con_texto(holgura);
    let ancho = con_texto(COLUMNA - MARGEN * 2).min(area.ancho - margen * 2) + lado * 2;
    let (figura, panel) = if retirada {
        let (w, h) = (px(LIENZO_PEQUENO), px(LIENZO_PEQUENO) + con_texto(PIE));
        let figura = Zona { x: area.x + area.ancho - w, y: area.y + area.alto - h, ancho: w, alto: h };
        let alto = panel.min(figura.y - area.y - margen);
        let ancho = ancho.min(area.ancho);
        let x = (area.x + area.ancho - margen + lado - ancho).min(area.x + area.ancho - ancho);
        (figura, Zona { x, y: figura.y - alto, ancho, alto })
    } else {
        let figura = Zona { x: medio_x - px(LIENZO) / 2, y: medio_y - px(LIENZO) / 2, ancho: px(LIENZO), alto: px(LIENZO) + con_texto(PIE) };
        let alto = panel.min(area.alto - margen * 2);
        let ancho = ancho.min(figura.x - area.x);
        let x = (medio_x - px(RADIO + SEPARACION) + lado - ancho).min(figura.x - ancho).max(area.x);
        (figura, Zona { x, y: medio_y - alto / 2, ancho, alto })
    };
    Medidas { figura, panel, centro }
}

/// El centro de la figura. Debajo del lienzo, que es cuadrado, va el pie.
fn foco(figura: Zona) -> (i32, i32) {
    (figura.x + figura.ancho / 2, figura.y + figura.ancho / 2)
}

/// Dónde queda el panel al proyectarlo desde la esquina.
fn alejar(area: Zona, escala: f64, figura: Zona, panel: Zona, pedido: i32) -> Zona {
    let margen = (f64::from(MARGEN) * escala).round() as i32;
    let (x, y) = foco(figura);
    let hacia = |medio: i32, fin: i32| medio + (f64::from(fin - medio) * ALCANCE).round() as i32;
    let alto = pedido.min(area.alto - margen * 2);
    let izquierda = (hacia(area.x + area.ancho / 2, x) - panel.ancho / 2).min(figura.x - panel.ancho).max(area.x);
    let arriba = (hacia(area.y + area.alto / 2, y) - alto / 2).clamp(area.y + margen, area.y + area.alto - margen - alto);
    Zona { x: izquierda, y: arriba, ancho: panel.ancho, alto }
}

/// El haz entre la figura y la ventana del panel, que abarca toda la proyección: qué zona ocupa y, dentro de ella, el centro de la
/// figura, el radio de esta y dónde empieza la ventana del panel. Las esquinas a las que llega la luz las da el propio panel.
fn iluminar(escala: f64, figura: Zona, panel: Zona, radio: i32) -> (Zona, [i32; 5]) {
    let (x, y) = foco(figura);
    let (izquierda, arriba) = (panel.x.min(x), panel.y.min(y));
    let haz = Zona { x: izquierda, y: arriba, ancho: x.max(panel.x + panel.ancho) - izquierda, alto: y.max(panel.y + panel.alto) - arriba };
    let radio = (f64::from(radio) * escala).round() as i32;
    (haz, [x - haz.x, y - haz.y, radio, panel.x - haz.x, panel.y - haz.y])
}

/// El panel, centrado sobre el hueco del programa y sin salirse de la pantalla.
fn centrar(area: Zona, escala: f64, panel: Zona, pedido: i32, hueco: Zona) -> Zona {
    let margen = (f64::from(MARGEN) * escala).round() as i32;
    let alto = pedido.min(area.alto - margen * 2);
    let dentro = |p: i32, medida: i32, inicio: i32, tope: i32| p.min(inicio + tope - medida).max(inicio);
    Zona {
        x: dentro(hueco.x + (hueco.ancho - panel.ancho) / 2, panel.ancho, area.x, area.ancho),
        y: dentro(hueco.y + (hueco.alto - alto) / 2, alto, area.y, area.alto),
        ancho: panel.ancho,
        alto,
    }
}

fn poner(ventana: &WebviewWindow, z: Zona) {
    let Ok(hwnd) = ventana.hwnd() else { return };
    // SAFETY: la ventana es de este programa. Se muestra sin activarla: no quita el foco a nadie.
    unsafe { SetWindowPos(hwnd.0 as _, HWND_TOPMOST, z.x, z.y, z.ancho, z.alto, SWP_NOACTIVATE | SWP_SHOWWINDOW) };
}

fn ocultar(ventana: &WebviewWindow) {
    let Ok(hwnd) = ventana.hwnd() else { return };
    // SAFETY: la ventana es de este programa.
    unsafe { ShowWindow(hwnd.0 as _, SW_HIDE) };
}

fn colocar(app: &AppHandle) {
    let (area, escala) = pantalla();
    let (retirada, ampliada, delante, alto) = {
        let sitio = app.state::<Estado>();
        let sitio = sitio.sitio();
        (sitio.retirada, sitio.ampliada, sitio.delante, sitio.panel)
    };
    let texto = escala_texto();
    // Sin figura a la vista la ficha va de frente, y le basta el margen hasta el borde de la pantalla.
    let holgura = if ampliada { MARGEN } else { HOLGURA };
    let mut medidas = medir(area, escala, texto, retirada, alto, holgura);
    // Sin figura a la vista, no hay de dónde salga el haz.
    let (lado, radio) = if ampliada { ("", 0) } else if retirada { ("lejos", RADIO_PEQUENO) } else { ("cerca", RADIO) };
    if lado == "lejos" {
        medidas.panel = alejar(area, escala, medidas.figura, medidas.panel, alto);
    }
    let principal = app.get_webview_window("principal").and_then(|v| v.hwnd().ok()).map(|h| h.0 as isize);
    let hueco = if ampliada { principal.and_then(huesped::hueco) } else { None };
    if let Some(hueco) = hueco {
        medidas.panel = centrar(area, escala, medidas.panel, alto, hueco);
    }
    // El haz se coloca primero: cada ventana queda encima de la anterior.
    if let Some(ventana) = app.get_webview_window("haz") {
        if !ampliada && alto > 0 {
            let (zona, puntos) = iluminar(escala, medidas.figura, medidas.panel, radio);
            let _ = ventana.eval(format!("window.situar?.(...{puntos:?})"));
            poner(&ventana, zona);
        } else {
            ocultar(&ventana);
        }
    }
    if let Some(figura) = app.get_webview_window("figura") {
        if ampliada { ocultar(&figura) } else { poner(&figura, medidas.figura) }
    }
    let Some(panel) = app.get_webview_window("panel") else { return };
    // Aunque no vaya a verse, se le dice dónde está: sin figura detiene su vaivén.
    if alto > 0 {
        let _ = panel.eval(format!("window.situar?.('{lado}', {holgura})"));
    }
    let visible = panel_a_la_vista(alto, ampliada, delante, hueco.is_some());
    let estaba = std::mem::replace(&mut app.state::<Estado>().sitio().a_la_vista, visible);
    let saltaba = std::mem::replace(&mut app.state::<Estado>().sitio().sobre_hueco, hueco.is_some());
    // Antes de mostrarlo, o de cambiarlo de sitio, «Permitir» vuelve a esperar su pausa. Oculto se repite siempre: la página
    // puede no haber cargado a la primera, y así nunca lo habilita sin que se vea.
    if !visible || !estaba || saltaba != hueco.is_some() {
        let _ = panel.eval(format!("window.aLaVista?.({visible})"));
    }
    if visible {
        poner(&panel, medidas.panel);
    } else {
        ocultar(&panel);
    }
}

/// El panel sale si pide sitio, salvo que la ampliada, que enseña lo mismo, esté abierta y en primer plano. Con un programa
/// en su marco no lo enseña, y sale siempre.
fn panel_a_la_vista(alto: i32, ampliada: bool, delante: bool, huesped: bool) -> bool {
    alto > 0 && (huesped || !(ampliada && delante))
}

/// Vuelve a colocar las ventanas cuando cambia el huésped.
pub fn actualizar(app: &AppHandle) {
    if app.try_state::<Estado>().is_some() {
        colocar(app);
    }
}

/// La interfaz ampliada está abierta y sin minimizar, aunque la tape otro programa.
fn abierta(principal: isize) -> bool {
    // SAFETY: solo consultas; si la ventana ya no existe, responden que no.
    unsafe { IsWindowVisible(principal as _) != 0 && IsIconic(principal as _) == 0 }
}

/// La interfaz ampliada es la ventana con la que se está trabajando. Si Windows no lo sabe, responde que no.
fn en_primer_plano(principal: isize) -> bool {
    // SAFETY: solo una consulta.
    unsafe { GetForegroundWindow() as isize == principal }
}

/// Crea las tres ventanas y vigila si el sitio de la figura sigue libre.
pub fn crear(app: &AppHandle, direccion: &str) -> Result<(), Box<dyn std::error::Error>> {
    app.manage(Estado::default());
    let ventana = |nombre: &str| -> Result<_, Box<dyn std::error::Error>> {
        Ok(WebviewWindowBuilder::new(app, nombre, WebviewUrl::External(format!("{direccion}{nombre}").parse()?))
            .title(format!("Jarvis: {nombre}"))
            .inner_size(f64::from(LIENZO), f64::from(LIENZO + PIE))
            .visible(false)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .additional_browser_args(NAVEGADOR))
    };
    ventana("haz")?.build()?.set_ignore_cursor_events(true)?;
    ventana("figura")?.build()?.set_ignore_cursor_events(true)?;
    ventana("panel")?
        .on_document_title_changed(|panel, titulo| {
            let app = panel.app_handle();
            if titulo == "conversacion" {
                return crate::mostrar(app);
            }
            let Some(alto) = titulo.strip_prefix("panel ").and_then(|n| n.parse().ok()) else { return };
            app.state::<Estado>().sitio().panel = alto;
            colocar(app);
        })
        .build()?;

    let principal = app.get_webview_window("principal").ok_or("No se encuentra la ventana principal")?.hwnd()?.0 as isize;
    let (area, escala) = pantalla();
    {
        let estado = app.state::<Estado>();
        let mut sitio = estado.sitio();
        sitio.retirada = ocupada(medir(area, escala, escala_texto(), false, 0, HOLGURA).centro);
        sitio.ampliada = abierta(principal);
        sitio.delante = en_primer_plano(principal);
    }
    colocar(app);
    let app = app.clone();
    spawn(move || {
        let medidas = || (pantalla(), escala_texto());
        let (mut antes, mut pantalla_antes) = (false, medidas());
        let mut hueco_antes = None;
        loop {
            sleep(VIGILANCIA);
            if let Some(id) = huesped::vigilar(principal) {
                huesped::perdido(&app, &id);
            }
            let hueco = huesped::hueco(principal);
            let ahora @ ((area, escala), texto) = medidas();
            let ocupado = ocupada(medir(area, escala, texto, false, 0, HOLGURA).centro);
            let ampliada = abierta(principal);
            let delante = en_primer_plano(principal);
            let (retirada, ampliada_antes, delante_antes) = {
                let estado = app.state::<Estado>();
                let sitio = estado.sitio();
                (sitio.retirada, sitio.ampliada, sitio.delante)
            };
            // Dos lecturas iguales: mientras se abre o se arrastra una ventana, la figura no va y viene.
            // Al abrir o cerrar la ampliada no se espera: la figura debe reaparecer ya en su sitio. Tampoco al cambiar de ventana:
            // detrás de otro programa, el panel es lo único que enseña el aviso.
            let cambia = ampliada != ampliada_antes || delante != delante_antes || ahora != pantalla_antes || hueco != hueco_antes;
            hueco_antes = hueco;
            if (ocupado != retirada && ocupado == antes) || cambia {
                {
                    let estado = app.state::<Estado>();
                    let mut sitio = estado.sitio();
                    (sitio.retirada, sitio.ampliada, sitio.delante) = (ocupado, ampliada, delante);
                }
                // En el hilo principal, como al cambiar la altura del panel: dos colocaciones a la vez podrían cruzar el aviso a
                // la página con la orden de mostrarlo.
                let otra = app.clone();
                let _ = app.run_on_main_thread(move || colocar(&otra));
                if ampliada != ampliada_antes && let Some(figura) = app.get_webview_window("figura") {
                    let _ = figura.eval(format!("window.mostrada?.({})", !ampliada)); // oculta, no se dibuja
                }
            }
            (antes, pantalla_antes) = (ocupado, ahora);
        }
    });
    Ok(())
}

#[cfg(test)]
mod pruebas {
    use super::*;

    const ULTRA: Zona = Zona { x: 0, y: 0, ancho: 3440, alto: 1392 };

    #[test]
    fn en_el_centro_el_panel_queda_a_la_izquierda() {
        let m = medir(ULTRA, 1.0, 1.0, false, 300, HOLGURA);
        assert_eq!(foco(m.figura), (1720, 696));
        // La ficha, sin contar la holgura, no se mueve.
        assert_eq!((m.panel.x + m.panel.ancho - HOLGURA, m.panel.y, m.panel.alto), (1720 - RADIO - SEPARACION, 546, 300));
        assert_eq!(m.panel.ancho - HOLGURA * 2, COLUMNA - MARGEN * 2);
    }

    #[test]
    fn sin_figura_la_ficha_no_se_mueve() {
        let m = medir(ULTRA, 1.0, 1.0, true, 300, MARGEN);
        assert_eq!((m.panel.x + m.panel.ancho, m.panel.ancho), (ULTRA.ancho, COLUMNA));
    }

    #[test]
    fn un_panel_alto_cabe() {
        let m = medir(ULTRA, 1.0, 1.43, false, 5000, HOLGURA);
        assert!(!m.panel.toca(&m.figura) && m.panel.y >= 0 && m.panel.y + m.panel.alto <= ULTRA.alto);
        assert_eq!(m.figura.ancho, LIENZO); // la ampliación del texto no cambia la figura
    }

    #[test]
    fn desde_el_centro_el_haz_abarca_el_panel() {
        let m = medir(ULTRA, 1.0, 1.0, false, 300, HOLGURA);
        let (haz, [x, y, radio, px, py]) = iluminar(1.0, m.figura, m.panel, RADIO);
        assert_eq!((haz.x + x, haz.y + y, radio), (1720, 696, RADIO));
        assert_eq!((haz.x + px, haz.y + py), (m.panel.x, m.panel.y));
        assert_eq!((haz.x, haz.y, haz.x + haz.ancho, haz.y + haz.alto), (m.panel.x, 546, 1720, 846));
    }

    #[test]
    fn desde_la_esquina_se_proyecta_cerca_del_centro() {
        let m = medir(ULTRA, 1.0, 1.0, true, 300, HOLGURA);
        let panel = alejar(ULTRA, 1.0, m.figura, m.panel, 300);
        let (haz, [x, y, _, px, py]) = iluminar(1.0, m.figura, panel, RADIO_PEQUENO);
        assert!((1720..2100).contains(&(panel.x + panel.ancho / 2)) && !panel.toca(&m.figura));
        assert_eq!((haz.x + x, haz.y + y), (3440 - LIENZO_PEQUENO / 2, m.figura.y + LIENZO_PEQUENO / 2));
        assert_eq!((haz.x + px, haz.y + py), (panel.x, panel.y));
    }

    #[test]
    fn la_proyeccion_cabe_en_cualquier_pantalla() {
        for (area, escala, texto) in [(ULTRA, 1.5, 2.25), (Zona { x: 0, y: 0, ancho: 1280, alto: 680 }, 1.0, 1.0), (Zona { x: 0, y: 40, ancho: 1920, alto: 1040 }, 1.25, 1.43)] {
            for (alto, retirada) in [(200, true), (5000, true), (200, false), (5000, false)] {
                let m = medir(area, escala, texto, retirada, alto, HOLGURA);
                let p = if retirada { alejar(area, escala, m.figura, m.panel, alto) } else { m.panel };
                let (haz, puntos) = iluminar(escala, m.figura, p, if retirada { RADIO_PEQUENO } else { RADIO });
                assert!(p.x >= area.x && p.x + p.ancho <= area.x + area.ancho && p.y >= area.y && p.y + p.alto <= area.y + area.alto && !p.toca(&m.figura));
                assert!(haz.x >= area.x && haz.y >= area.y && haz.x + haz.ancho <= area.x + area.ancho && haz.y + haz.alto <= area.y + area.alto);
                assert!(puntos.iter().all(|v| *v >= 0));
            }
        }
    }

    #[test]
    fn el_panel_solo_se_oculta_con_la_ampliada_delante_y_sin_programa() {
        assert!(panel_a_la_vista(300, false, false, false));
        assert!(panel_a_la_vista(300, true, false, false)); // detrás de otro programa
        assert!(panel_a_la_vista(300, false, true, false)); // minimizada o cerrada, aunque Windows aún la dé por activa
        assert!(!panel_a_la_vista(300, true, true, false));
        assert!(panel_a_la_vista(300, true, true, true)); // el programa del marco taparía el aviso de la página
        assert!(!panel_a_la_vista(0, false, false, false)); // nada que mostrar
        assert!(!panel_a_la_vista(0, true, true, true));
    }

    #[test]
    fn con_un_programa_el_panel_se_centra_en_su_hueco() {
        let m = medir(ULTRA, 1.0, 1.0, false, 300, MARGEN);
        let hueco = Zona { x: 900, y: 200, ancho: 1200, alto: 800 };
        let p = centrar(ULTRA, 1.0, m.panel, 300, hueco);
        assert_eq!((p.x + p.ancho / 2, p.y + p.alto / 2, p.alto), (1500, 600, 300));
        let p = centrar(ULTRA, 1.0, m.panel, 5000, Zona { x: 3300, y: 0, ancho: 100, alto: 100 });
        assert!(p.x + p.ancho <= ULTRA.ancho && p.y >= 0 && p.y + p.alto <= ULTRA.alto);
    }

    #[test]
    fn retirada_el_panel_queda_encima_y_cabe() {
        let m = medir(ULTRA, 1.5, 1.0, true, 5000, HOLGURA);
        assert_eq!((m.figura.x + m.figura.ancho, m.figura.y + m.figura.alto), (3440, 1392));
        assert!(!m.panel.toca(&m.figura) && m.panel.y >= 0 && m.panel.x + m.panel.ancho <= 3440);
    }
}
