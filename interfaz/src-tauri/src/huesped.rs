//! El huésped: la ventana de otro programa ajustada al marco central de la interfaz ampliada. No se usa SetParent: sigue
//! siendo una ventana corriente, que se mantiene justo encima de la principal sin ser «siempre visible». Otra aplicación que
//! pase delante tapa a las dos.
//!
//! Cuál es y dónde va lo dice `escritorio.ts` con una segunda ejecución: `--huesped <id> <x> <y> <ancho> <alto>`, en píxeles
//! respecto a la interfaz, y `--sin-huesped`. La página nunca elige qué ventana se mueve.

use std::sync::{Mutex, MutexGuard, PoisonError};

use tauri::{AppHandle, Manager};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::{
        Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute},
        Gdi::ClientToScreen,
    },
    UI::{
        Shell::{DefSubclassProc, SetWindowSubclass},
        WindowsAndMessaging::*,
    },
};

use crate::escritorio::{Zona, ancho, encajar, localizar, recorrer};

/// Marca la ventana principal, para que `jarvis.exe --escritorio` la encuentre y sepa que admite un huésped.
const MARCA: &str = "JarvisAmpliada";
const ACOMPANAR: u32 = WM_APP + 0x4A1;

#[derive(Clone)]
struct Huesped {
    id: String,
    hwnd: isize,
    proceso: u32,
    /// Respecto a la interfaz ampliada.
    zona: Zona,
    /// Minimizado porque la interfaz ampliada está cerrada.
    guardado: bool,
}
static HUESPED: Mutex<Option<Huesped>> = Mutex::new(None);

/// Nunca se llama a Windows con esto tomado: podría volver a entrar en la subclase.
fn estado() -> MutexGuard<'static, Option<Huesped>> {
    HUESPED.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Debug, PartialEq)]
enum Orden {
    Poner(String, Zona),
    Soltar,
}

/// Lo que piden los argumentos de una segunda ejecución. Lo que no se entienda, no vale.
fn leer(argumentos: &[String]) -> Option<Orden> {
    if argumentos.iter().any(|a| a == "--sin-huesped") {
        return Some(Orden::Soltar);
    }
    let resto = &argumentos[argumentos.iter().position(|a| a == "--huesped")? + 1..];
    let [id, x, y, ancho, alto] = resto else { return None };
    let numero = |t: &String| t.parse::<i32>().ok();
    let zona = Zona { x: numero(x)?, y: numero(y)?, ancho: numero(ancho)?, alto: numero(alto)? };
    let (ventana, proceso) = id.split_once('-')?;
    let valido = ventana.parse::<usize>().is_ok() && proceso.parse::<u32>().is_ok()
        && (0..=32768).contains(&zona.x) && (0..=32768).contains(&zona.y)
        && (100..=16384).contains(&zona.ancho) && (100..=16384).contains(&zona.alto);
    valido.then(|| Orden::Poner(id.clone(), zona))
}

fn proceso_de(hwnd: HWND) -> u32 {
    let mut proceso = 0;
    // SAFETY: solo una consulta.
    unsafe { GetWindowThreadProcessId(hwnd, &mut proceso) };
    proceso
}

/// Windows reutiliza los números de ventana: además de existir, debe seguir siendo del mismo proceso.
fn vivo(h: &Huesped) -> bool {
    let hwnd = h.hwnd as HWND;
    // SAFETY: solo consultas.
    unsafe { IsWindow(hwnd) != 0 && IsWindowVisible(hwnd) != 0 && proceso_de(hwnd) == h.proceso }
}

fn abierta(principal: HWND) -> bool {
    // SAFETY: solo consultas.
    unsafe { IsWindowVisible(principal) != 0 && IsIconic(principal) == 0 }
}

/// La ventana principal de Jarvis, si está abierta. Vale también desde otro proceso.
pub fn principal_abierta() -> Option<HWND> {
    let marca = ancho(MARCA);
    // SAFETY: la cadena termina en cero.
    recorrer().into_iter().find(|h| unsafe { !GetPropW(*h, marca.as_ptr()).is_null() }).filter(|h| abierta(*h))
}

/// Un hueco de la interfaz, en píxeles de la pantalla.
pub fn en_pantalla(principal: HWND, zona: Zona) -> Zona {
    let mut origen = POINT { x: 0, y: 0 };
    // SAFETY: el punto vive durante la llamada.
    unsafe { ClientToScreen(principal, &mut origen) };
    Zona { x: origen.x + zona.x, y: origen.y + zona.y, ..zona }
}

fn por_encima_siempre(hwnd: HWND) -> bool {
    // SAFETY: solo una consulta.
    unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0 }
}

/// Si una ventana tapa de verdad a las de debajo.
fn a_la_vista(hwnd: HWND) -> bool {
    // SAFETY: las estructuras viven durante las llamadas.
    unsafe {
        let (mut oculta, mut r) = (0u32, RECT::default());
        DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&raw mut oculta).cast(), size_of::<u32>() as u32);
        GetWindowRect(hwnd, &mut r);
        IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 && oculta == 0 && r.right > r.left && r.bottom > r.top
            && GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & (WS_EX_TRANSPARENT | WS_EX_NOACTIVATE) == 0
    }
}

/// El huésped está justo encima de la principal: entre los dos no hay ventanas de otros programas.
fn pegados(huesped: HWND, principal: HWND) -> bool {
    let suyo = proceso_de(huesped);
    let mut w = principal;
    for _ in 0..1000 {
        // SAFETY: solo una consulta.
        w = unsafe { GetWindow(w, GW_HWNDPREV) };
        if w == huesped {
            return true;
        }
        // Las de su propio proceso, como sus cuadros de diálogo, pueden quedar en medio.
        if w.is_null() || (a_la_vista(w) && proceso_de(w) != suyo) {
            return false;
        }
    }
    false
}

const SIN_TOCAR: u32 = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;

/// Pone la principal justo debajo del huésped.
fn debajo(principal: HWND, huesped: HWND) {
    // Detrás de una «siempre visible», la principal pasaría a serlo.
    if !por_encima_siempre(huesped) {
        // SAFETY: las dos ventanas acaban de comprobarse; si alguna desaparece, solo da error.
        unsafe { SetWindowPos(principal, huesped, 0, 0, 0, 0, SIN_TOCAR) };
    }
}

/// Trae delante a los dos: el huésped, arriba, y la principal, debajo.
fn elevar(principal: HWND, huesped: HWND) {
    // SAFETY: como arriba.
    unsafe {
        if IsHungAppWindow(huesped) == 0 && !por_encima_siempre(huesped) {
            // Subirlo un instante a «siempre visible» lo trae delante sin darle el foco.
            SetWindowPos(huesped, HWND_TOPMOST, 0, 0, 0, 0, SIN_TOCAR);
            SetWindowPos(huesped, HWND_NOTOPMOST, 0, 0, 0, 0, SIN_TOCAR);
        }
    }
    debajo(principal, huesped);
}

/// El huésped a la vista, si lo hay.
fn presente() -> Option<Huesped> {
    let h = estado().clone()?;
    // SAFETY: solo una consulta.
    (!h.guardado && vivo(&h) && unsafe { IsIconic(h.hwnd as HWND) } == 0).then_some(h)
}

unsafe extern "system" fn subclase(principal: HWND, mensaje: u32, w: WPARAM, l: LPARAM, _: usize, _: usize) -> LRESULT {
    match mensaje {
        // Al pulsar en la interfaz, Windows la subiría por encima del huésped.
        WM_WINDOWPOSCHANGING => {
            // SAFETY: en este mensaje, «l» apunta a la posición pedida.
            let pos = unsafe { &mut *(l as *mut WINDOWPOS) };
            if pos.flags & SWP_NOZORDER == 0
                && let Some(h) = presente().map(|h| h.hwnd as HWND).filter(|h| !por_encima_siempre(*h) && pegados(*h, principal))
            {
                pos.hwndInsertAfter = h;
            }
        }
        // Venía de detrás de otro programa: se trae también al huésped, una vez acabada la activación.
        WM_ACTIVATE if w & 0xffff != WA_INACTIVE as usize => {
            // SAFETY: la ventana es de este programa.
            unsafe { PostMessageW(principal, ACOMPANAR, 0, 0) };
        }
        // Aunque sigan juntos: los dos pueden haber quedado debajo de otra ventana, y arriba se sube antes al huésped.
        ACOMPANAR => {
            if let Some(h) = presente() {
                elevar(principal, h.hwnd as HWND);
            }
            return 0;
        }
        _ => {}
    }
    // SAFETY: se pasa el mensaje tal cual al procedimiento anterior.
    unsafe { DefSubclassProc(principal, mensaje, w, l) }
}

/// Prepara la ventana principal. Debe llamarse desde su hilo.
pub fn preparar(principal: HWND) {
    let marca = ancho(MARCA);
    // SAFETY: la ventana es de este programa; la propiedad no guarda ningún puntero que liberar.
    unsafe {
        SetPropW(principal, marca.as_ptr(), 1 as _);
        SetWindowSubclass(principal, Some(subclase), 1, 0);
    }
}

fn principal_de(app: &AppHandle) -> Option<HWND> {
    Some(app.get_webview_window("principal")?.hwnd().ok()?.0 as HWND)
}

/// Avisa a la página de que su huésped ya no está, para que recoja el marco.
pub fn perdido(app: &AppHandle, id: &str) {
    if let Some(ventana) = app.get_webview_window("principal") {
        // El identificador son solo cifras y un guion: lo comprueba «leer».
        let _ = ventana.eval(format!("window.sinHuesped?.('{id}')"));
    }
}

fn minimizar(h: &Huesped) {
    // SAFETY: solo cambia la presentación. Si su programa no responde, no se le espera.
    unsafe {
        if vivo(h) && IsHungAppWindow(h.hwnd as HWND) == 0 {
            ShowWindow(h.hwnd as HWND, SW_SHOWMINNOACTIVE);
        }
    }
}

/// Atiende una segunda ejecución que trae órdenes sobre el huésped. Devuelve si lo eran.
pub fn recibir(app: &AppHandle, argumentos: &[String]) -> bool {
    if !argumentos.iter().any(|a| a == "--huesped" || a == "--sin-huesped") {
        return false;
    }
    match leer(argumentos) {
        Some(Orden::Poner(id, zona)) => poner(app, id, zona),
        Some(Orden::Soltar) => {
            if let Some(h) = estado().take() {
                minimizar(&h);
            }
        }
        None => {}
    }
    crate::figura::actualizar(app);
    true
}

fn poner(app: &AppHandle, id: String, zona: Zona) {
    let Some(principal) = principal_de(app) else { return };
    let anterior = estado().clone();
    let nuevo = anterior.as_ref().is_none_or(|h| h.id != id);
    // Uno a la vez: el anterior se aparta sin cerrarlo.
    if let Some(h) = anterior.as_ref().filter(|_| nuevo) {
        minimizar(h);
        *estado() = None;
    }
    let Some(v) = localizar(&id).filter(|v| v.proceso != std::process::id()) else {
        *estado() = None;
        return perdido(app, &id);
    };
    let guardado = !abierta(principal);
    let h = Huesped { id: id.clone(), hwnd: v.hwnd as isize, proceso: v.proceso, zona, guardado };
    if guardado {
        minimizar(&h);
    } else if encajar(&v, en_pantalla(principal, zona), if nuevo { 0 } else { SWP_NOZORDER }).is_err() {
        *estado() = None;
        return perdido(app, &id);
    }
    *estado() = Some(h);
    if nuevo && !guardado {
        elevar(principal, v.hwnd);
    }
}

/// Al cerrar la interfaz ampliada, el huésped se minimiza con ella.
pub fn guardar() {
    let h = estado().as_mut().map(|h| {
        h.guardado = true;
        h.clone()
    });
    if let Some(h) = h {
        minimizar(&h);
    }
}

/// Al volver a la interfaz ampliada, el huésped vuelve a su hueco.
pub fn recuperar(app: &AppHandle) {
    let (Some(principal), Some(h)) = (principal_de(app), estado().clone().filter(|h| h.guardado)) else { return };
    let Some(v) = localizar(&h.id) else {
        *estado() = None;
        perdido(app, &h.id);
        return;
    };
    if encajar(&v, en_pantalla(principal, h.zona), 0).is_err() {
        *estado() = None;
        perdido(app, &h.id);
        return;
    }
    if let Some(h) = estado().as_mut() {
        h.guardado = false;
    }
    elevar(principal, v.hwnd);
}

/// La vigilancia de cada pocas décimas (figura.rs): si se ha cerrado o minimizado, lo olvida y devuelve cuál era.
pub fn vigilar(principal: isize) -> Option<String> {
    let principal = principal as HWND;
    let h = estado().clone()?;
    let hwnd = h.hwnd as HWND;
    // SAFETY: solo consultas.
    let (minimizado, delante) = unsafe { (IsIconic(hwnd) != 0, GetForegroundWindow()) };
    // Con la principal minimizada, como al mostrar el escritorio, no cuenta que él también lo esté.
    if !vivo(&h) || (minimizado && !h.guardado && abierta(principal)) {
        let mut actual = estado();
        if actual.as_ref().is_some_and(|a| a.id == h.id) {
            *actual = None;
            return Some(h.id);
        }
        return None;
    }
    // Se ha pulsado en uno de los dos cuando había algo en medio.
    if !h.guardado && !minimizado && abierta(principal) && !pegados(hwnd, principal) {
        if delante == hwnd {
            debajo(principal, hwnd);
        } else if delante == principal {
            elevar(principal, hwnd);
        }
    }
    None
}

/// El hueco que ocupa en la pantalla, mientras esté a la vista sobre la interfaz ampliada.
pub fn hueco(principal: isize) -> Option<Zona> {
    let principal = principal as HWND;
    presente().filter(|_| abierta(principal)).map(|h| en_pantalla(principal, h.zona))
}

/// Al salir de Jarvis, el programa queda abierto y a la vista.
pub fn liberar() {
    if let Some(h) = estado().take().filter(|h| h.guardado && vivo(h)) {
        // SAFETY: solo cambia la presentación.
        unsafe { ShowWindowAsync(h.hwnd as HWND, SW_SHOWNOACTIVATE) };
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn de(args: &[&str]) -> Option<Orden> {
        leer(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn solo_valen_los_argumentos_completos_y_con_medidas_posibles() {
        let zona = Zona { x: 900, y: 200, ancho: 1000, alto: 700 };
        assert_eq!(de(&["jarvis.exe", "--huesped", "123-456", "900", "200", "1000", "700"]), Some(Orden::Poner("123-456".into(), zona)));
        assert_eq!(de(&["jarvis.exe", "--sin-huesped"]), Some(Orden::Soltar));
        for malos in [
            &["--huesped"][..], &["--huesped", "123-456", "900", "200", "1000"], &["--huesped", "123-456", "900", "200", "1000", "700", "1"],
            &["--huesped", "a'-1", "900", "200", "1000", "700"], &["--huesped", "123", "900", "200", "1000", "700"],
            &["--huesped", "1-2", "-5", "200", "1000", "700"], &["--huesped", "1-2", "0", "0", "99", "700"],
            &["--huesped", "1-2", "0", "0", "1000", "99999"], &["--huesped", "1-2", "0", "0", "1e3", "700"], &["--compactar"],
        ] {
            assert_eq!(de(malos), None, "{malos:?}");
        }
    }

    /* Con ventanas de verdad, que aparecen unos segundos en la esquina superior izquierda: «cargo test -- --ignored».
    La principal es de este proceso; el huésped y «otra aplicación», de dos procesos hijos. No toca ninguna otra. */
    use std::{
        io::{BufRead, BufReader, Read},
        process::{Child, Command, Stdio},
        ptr::{null, null_mut},
        thread::sleep,
        time::Duration,
    };
    use windows_sys::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};

    use crate::escritorio::zona_visible;

    const VARIABLE: &str = "JARVIS_PRUEBA_VENTANA";

    unsafe extern "system" fn procedimiento(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        // SAFETY: los punteros del mensaje son válidos mientras dura.
        unsafe {
            if m == WM_GETMINMAXINFO {
                let minimo = GetWindowLongPtrW(h, GWLP_USERDATA);
                if minimo > 0 {
                    (*(l as *mut MINMAXINFO)).ptMinTrackSize = POINT { x: minimo as i32, y: minimo as i32 };
                    return 0;
                }
            }
            DefWindowProcW(h, m, w, l)
        }
    }

    fn crear(titulo: &str, x: i32, minimo: isize) -> HWND {
        let (clase, titulo) = (ancho("JarvisPrueba"), ancho(titulo));
        // SAFETY: las cadenas terminan en cero y viven durante las llamadas.
        unsafe {
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let datos = WNDCLASSW { lpfnWndProc: Some(procedimiento), lpszClassName: clase.as_ptr(), ..std::mem::zeroed() };
            RegisterClassW(&datos);
            let h = CreateWindowExW(0, clase.as_ptr(), titulo.as_ptr(), WS_OVERLAPPEDWINDOW, x, 0, 500, 400, null_mut(), null_mut(), null_mut(), null());
            SetWindowLongPtrW(h, GWLP_USERDATA, minimo);
            ShowWindow(h, SW_SHOWNOACTIVATE);
            h
        }
    }

    fn atender() {
        // SAFETY: bucle de mensajes corriente.
        unsafe {
            let mut m: MSG = std::mem::zeroed();
            while PeekMessageW(&mut m, null_mut(), 0, 0, PM_REMOVE) != 0 {
                DispatchMessageW(&m);
            }
        }
    }

    /// El proceso hijo: una ventana que atiende mensajes hasta que se cierra su entrada. Sin la variable, no hace nada.
    #[test]
    #[ignore]
    fn ventana_de_prueba() {
        let Ok(minimo) = std::env::var(VARIABLE) else { return };
        let h = crear("Prueba de Jarvis: ajena", 40, minimo.parse().unwrap());
        println!("\nventana {}", h as usize);
        let fin = std::thread::spawn(|| std::io::stdin().read_to_end(&mut Vec::new()));
        while !fin.is_finished() {
            atender();
            sleep(Duration::from_millis(5));
        }
    }

    struct Ajena(Child, HWND);
    impl Drop for Ajena {
        fn drop(&mut self) {
            drop(self.0.stdin.take());
            let _ = self.0.wait();
        }
    }
    fn lanzar(minimo: u32) -> Ajena {
        let mut hijo = Command::new(std::env::current_exe().unwrap())
            .args(["huesped::pruebas::ventana_de_prueba", "--exact", "--ignored", "--nocapture"])
            .env(VARIABLE, minimo.to_string()).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let lineas = BufReader::new(hijo.stdout.take().unwrap()).lines();
        let h = lineas.map_while(Result::ok).find_map(|l| l.strip_prefix("ventana ")?.parse::<usize>().ok()).unwrap();
        Ajena(hijo, h as HWND)
    }

    /// Si «a» está por encima de «b».
    fn encima(a: HWND, b: HWND) -> bool {
        let todas = recorrer();
        todas.iter().position(|h| *h == a) < todas.iter().position(|h| *h == b)
    }
    fn reposar() {
        for _ in 0..40 {
            atender();
            sleep(Duration::from_millis(5));
        }
    }

    #[test]
    #[ignore]
    fn con_ventanas_de_verdad_se_encaja_y_se_mantiene_encima() {
        let principal = crear("Prueba de Jarvis: principal", 0, 0);
        preparar(principal);
        reposar();
        assert_eq!(principal_abierta(), Some(principal));

        let (huesped, otra) = (lanzar(0), lanzar(0));
        let (h, x) = (huesped.1, otra.1);
        reposar();
        let id = format!("{}-{}", h as usize, proceso_de(h));
        let v = localizar(&id).expect("el huésped se reconoce");
        let zona = Zona { x: 40, y: 60, ancho: 700, alto: 500 };
        let en = en_pantalla(principal, zona);
        assert_eq!(encajar(&v, en, 0), Ok(false));
        assert_eq!(zona_visible(h), en);

        *estado() = Some(Huesped { id: id.clone(), hwnd: h as isize, proceso: v.proceso, zona, guardado: false });
        elevar(principal, h);
        reposar();
        assert!(encima(h, principal) && pegados(h, principal), "queda justo encima");
        assert!(!por_encima_siempre(h) && !por_encima_siempre(principal), "sin «siempre visible»");
        assert_eq!(hueco(principal as isize), Some(en));

        // Como al pulsar en la interfaz: la principal pide subir y se queda debajo.
        // SAFETY: las ventanas son de la prueba.
        unsafe { SetWindowPos(principal, HWND_TOP, 0, 0, 0, 0, SIN_TOCAR) };
        reposar();
        assert!(encima(h, principal), "pulsar en la interfaz no tapa al huésped");

        // Otra aplicación pasa delante: tapa a los dos.
        // SAFETY: como arriba.
        unsafe {
            SetWindowPos(x, HWND_TOPMOST, 0, 0, 0, 0, SIN_TOCAR);
            SetWindowPos(x, HWND_NOTOPMOST, 0, 0, 0, 0, SIN_TOCAR);
        }
        reposar();
        assert!(encima(x, h) && encima(h, principal), "otra aplicación tapa a los dos");

        // Al volver a la interfaz, los dos delante.
        // SAFETY: como arriba.
        unsafe { SendMessageW(principal, ACOMPANAR, 0, 0) };
        reposar();
        assert!(encima(h, x) && encima(principal, x) && encima(h, principal), "vuelven los dos");

        // Con un tamaño mínimo mayor que el hueco, centrado y sobresaliendo.
        let grande = lanzar(900);
        reposar();
        let g = localizar(&format!("{}-{}", grande.1 as usize, proceso_de(grande.1))).unwrap();
        let chico = en_pantalla(principal, Zona { x: 300, y: 300, ancho: 500, alto: 400 });
        assert_eq!(encajar(&g, chico, 0), Ok(true));
        let real = zona_visible(grande.1);
        assert!(real.ancho > chico.ancho && real.alto > chico.alto);
        assert_eq!(real, crate::escritorio::centrada(real, chico, crate::escritorio::pantalla().0).0);

        // Minimizado o cerrado, se olvida.
        assert_eq!(vigilar(principal as isize), None);
        // SAFETY: como arriba.
        unsafe { ShowWindow(h, SW_SHOWMINNOACTIVE) };
        reposar();
        assert_eq!(vigilar(principal as isize), Some(id.clone()));
        *estado() = Some(Huesped { id: id.clone(), hwnd: h as isize, proceso: v.proceso, zona, guardado: true });
        assert_eq!(vigilar(principal as isize), None, "guardado, no cuenta que esté minimizado");
        drop(huesped);
        reposar();
        assert_eq!(vigilar(principal as isize), Some(id));
        // SAFETY: la ventana es de la prueba.
        unsafe { DestroyWindow(principal) };
    }
}
