//! La figura en el escritorio y su panel: dos ventanas transparentes, sin marco, por encima de las demás y que nunca toman el foco.
//!
//! La figura deja pasar todos los clics a lo que haya debajo; solo el panel los recibe, y solo existe mientras hace falta.
//! No se dibuja ningún fondo: el negro es el del propio escritorio, así que no hay nada que pueda tapar un programa.
//!
//! La figura está en el centro mientras su sitio esté libre. Si lo ocupa una ventana (a pantalla completa, maximizada o
//! simplemente ahí), se retira a la esquina en pequeño, para no tapar lo que el usuario esté haciendo.
//!
//! Con la interfaz ampliada abierta, la figura se oculta: ya se ve en ella, y en la esquina taparía el botón «Enviar». El panel
//! sigue saliendo, porque es el único sitio con botones para los permisos y la ampliada puede estar detrás de otro programa.
//!
//! Las páginas no pueden dar órdenes a este programa: el panel solo comunica su altura, en el título de su ventana.

use std::{
    sync::{Mutex, MutexGuard, PoisonError},
    thread::{sleep, spawn},
    time::Duration,
};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::UI::WindowsAndMessaging::{HWND_TOPMOST, IsIconic, IsWindowVisible, SW_HIDE, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos, ShowWindow};

use crate::{
    NAVEGADOR,
    escritorio::{COLUMNA, Zona, escala_texto, ocupada, pantalla},
};

/// Lado del lienzo: la figura, de 260 píxeles, con su resplandor y el aro. Debajo va el texto del consumo.
const LIENZO: i32 = 364;
const PIE: i32 = 24;
/// Lo mismo, retirada en la esquina.
const LIENZO_PEQUENO: i32 = 168;
/// Parte del lienzo que de verdad se ve, hasta el aro: es la que debe estar libre.
const VISIBLE: i32 = 308;
const MARGEN: i32 = 12;
const VIGILANCIA: Duration = Duration::from_millis(300);

#[derive(Default)]
struct Sitio {
    retirada: bool,
    /// La interfaz ampliada está abierta y sin minimizar.
    ampliada: bool,
    /// Altura que pide el panel, en píxeles de la pantalla. Cero: no hay nada que mostrar.
    panel: i32,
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

/// Dónde van la figura y el panel en esta pantalla. En el centro, el panel va debajo de la figura o, si no cabe, a su derecha;
/// en la esquina, encima. «texto» es la ampliación del texto: agranda el panel y el pie, no la figura.
fn medir(area: Zona, escala: f64, texto: f64, retirada: bool, panel: i32) -> Medidas {
    let px = |v: i32| (f64::from(v) * escala).round() as i32;
    let con_texto = |v: i32| (f64::from(v) * escala * texto).round() as i32;
    let margen = px(MARGEN);
    let (medio_x, medio_y) = (area.x + area.ancho / 2, area.y + area.alto / 2);
    let centro = Zona { x: medio_x - px(VISIBLE) / 2, y: medio_y - px(VISIBLE) / 2, ancho: px(VISIBLE), alto: px(VISIBLE) / 2 + px(LIENZO) / 2 + con_texto(PIE) };
    let ancho = con_texto(COLUMNA - MARGEN * 2).min(area.ancho - margen * 2);
    let (figura, panel) = if retirada {
        let (w, h) = (px(LIENZO_PEQUENO), px(LIENZO_PEQUENO) + con_texto(PIE));
        let figura = Zona { x: area.x + area.ancho - w, y: area.y + area.alto - h, ancho: w, alto: h };
        let alto = panel.min(figura.y - area.y - margen);
        (figura, Zona { x: area.x + area.ancho - margen - ancho, y: figura.y - alto, ancho, alto })
    } else {
        let figura = Zona { x: medio_x - px(LIENZO) / 2, y: medio_y - px(LIENZO) / 2, ancho: px(LIENZO), alto: px(LIENZO) + con_texto(PIE) };
        let debajo = figura.y + figura.alto;
        if panel <= area.y + area.alto - debajo - margen {
            (figura, Zona { x: medio_x - ancho / 2, y: debajo, ancho, alto: panel })
        } else {
            let alto = panel.min(area.alto - margen * 2);
            let x = (figura.x + figura.ancho).min(area.x + area.ancho - margen - ancho);
            (figura, Zona { x, y: (medio_y - alto / 2).max(area.y + margen), ancho, alto })
        }
    };
    Medidas { figura, panel, centro }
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
    let (retirada, ampliada, alto) = {
        let sitio = app.state::<Estado>();
        let sitio = sitio.sitio();
        (sitio.retirada, sitio.ampliada, sitio.panel)
    };
    let medidas = medir(area, escala, escala_texto(), retirada, alto);
    if let Some(figura) = app.get_webview_window("figura") {
        if ampliada { ocultar(&figura) } else { poner(&figura, medidas.figura) }
    }
    let Some(panel) = app.get_webview_window("panel") else { return };
    if alto > 0 {
        let (lado, x) = if ampliada { ("", 0) } else { haz(&medidas) }; // sin figura a la vista, no hay de dónde salga
        let _ = panel.eval(format!("window.situar?.('{lado}', {x})"));
        poner(&panel, medidas.panel);
    } else {
        ocultar(&panel);
    }
}

/// De dónde sale el haz que une la figura con el panel: en qué lado de este queda la figura y a qué distancia de su borde
/// izquierdo tiene el centro. Al lado no hay haz.
fn haz(m: &Medidas) -> (&'static str, i32) {
    let x = m.figura.x + m.figura.ancho / 2 - m.panel.x;
    if m.panel.y >= m.figura.y + m.figura.alto {
        ("arriba", x)
    } else if m.panel.y + m.panel.alto <= m.figura.y {
        ("abajo", x)
    } else {
        ("", 0)
    }
}

/// La interfaz ampliada está abierta y sin minimizar, aunque la tape otro programa.
fn abierta(principal: isize) -> bool {
    // SAFETY: solo consultas; si la ventana ya no existe, responden que no.
    unsafe { IsWindowVisible(principal as _) != 0 && IsIconic(principal as _) == 0 }
}

/// Crea las dos ventanas y vigila si el sitio de la figura sigue libre.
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
        sitio.retirada = ocupada(medir(area, escala, escala_texto(), false, 0).centro);
        sitio.ampliada = abierta(principal);
    }
    colocar(app);
    let app = app.clone();
    spawn(move || {
        let medidas = || (pantalla(), escala_texto());
        let (mut antes, mut pantalla_antes) = (false, medidas());
        loop {
            sleep(VIGILANCIA);
            let ahora @ ((area, escala), texto) = medidas();
            let ocupado = ocupada(medir(area, escala, texto, false, 0).centro);
            let ampliada = abierta(principal);
            let (retirada, ampliada_antes) = {
                let estado = app.state::<Estado>();
                let sitio = estado.sitio();
                (sitio.retirada, sitio.ampliada)
            };
            // Dos lecturas iguales: mientras se abre o se arrastra una ventana, la figura no va y viene.
            // Al abrir o cerrar la ampliada no se espera: la figura debe reaparecer ya en su sitio.
            if (ocupado != retirada && ocupado == antes) || ampliada != ampliada_antes || ahora != pantalla_antes {
                {
                    let estado = app.state::<Estado>();
                    let mut sitio = estado.sitio();
                    (sitio.retirada, sitio.ampliada) = (ocupado, ampliada);
                }
                colocar(&app);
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
    fn en_el_centro_el_panel_queda_debajo() {
        let m = medir(ULTRA, 1.0, 1.0, false, 300);
        assert_eq!(m.figura.x + m.figura.ancho / 2, 1720);
        assert_eq!((m.panel.y, m.panel.alto), (m.figura.y + m.figura.alto, 300));
        assert!(m.panel.ancho <= COLUMNA);
    }

    #[test]
    fn un_panel_alto_va_al_lado_y_cabe() {
        let m = medir(ULTRA, 1.0, 1.43, false, 5000);
        assert!(!m.panel.toca(&m.figura) && m.panel.y >= 0 && m.panel.y + m.panel.alto <= ULTRA.alto);
        assert_eq!(m.figura.ancho, LIENZO); // la ampliación del texto no cambia la figura
    }

    #[test]
    fn el_haz_sale_de_la_figura() {
        let centro = medir(ULTRA, 1.0, 1.0, false, 300);
        assert_eq!(haz(&centro), ("arriba", centro.panel.ancho / 2));
        let esquina = medir(ULTRA, 1.0, 1.0, true, 300);
        assert_eq!(haz(&esquina), ("abajo", esquina.panel.ancho + MARGEN - LIENZO_PEQUENO / 2));
        assert_eq!(haz(&medir(ULTRA, 1.0, 1.0, false, 5000)).0, "");
    }

    #[test]
    fn retirada_el_panel_queda_encima_y_cabe() {
        let m = medir(ULTRA, 1.5, 1.0, true, 5000);
        assert_eq!((m.figura.x + m.figura.ancho, m.figura.y + m.figura.alto), (3440, 1392));
        assert!(!m.panel.toca(&m.figura) && m.panel.y >= 0 && m.panel.x + m.panel.ancho <= 3440);
    }
}
