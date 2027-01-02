//! Ventanas de otros programas: cuáles hay, abrir uno, colocarlos alrededor de la figura y minimizarlos.
//!
//! `servidor.ts` lo usa como un programa aparte: `jarvis.exe --escritorio` lee una orden JSON de la entrada, la cumple y
//! escribe el resultado. La ventana de Jarvis usa las mismas funciones para saber si el sitio de la figura está libre.
//! Qué se puede abrir y qué ventanas se pueden mover lo decide `escritorio.ts`, no este módulo.

use std::{
    ffi::c_void,
    io::{Read, Write},
    mem::{size_of, zeroed},
    path::Path,
    ptr::{null, null_mut},
    thread::sleep,
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use windows_sys::{
    Win32::{
        Foundation::{CloseHandle, ERROR_ACCESS_DENIED, ERROR_CANCELLED, GetLastError, HWND, LPARAM, POINT, RECT},
        Graphics::{
            Dwm::{DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute},
            Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MonitorFromPoint},
        },
        Security::{GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation},
        System::{
            Com::{COINIT_APARTMENTTHREADED, CoInitializeEx},
            Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW},
            Threading::{GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        },
        UI::{
            HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForMonitor, MDT_EFFECTIVE_DPI, SetProcessDpiAwarenessContext},
            Shell::ShellExecuteW,
            WindowsAndMessaging::*,
        },
    },
    core::BOOL,
};

use crate::huesped;

/// Ancho que se reserva en el centro, sin escalar: ahí caben la figura y, debajo, el panel.
pub const COLUMNA: i32 = 440;
/// Con menos ancho que este a cada lado, la pantalla se reparte en dos mitades y la figura se retira.
const LADO_MINIMO: i32 = 480;
const MARGEN: i32 = 10;
const ESPERA_VENTANA: Duration = Duration::from_secs(20);
/// Pasado este tiempo, si el programa se ha limitado a mostrar una ventana que ya tenía, no se espera a otra nueva.
const ESPERA_EXISTENTE: Duration = Duration::from_millis(2500);
const ESPERA_CIERRE: Duration = Duration::from_secs(3);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Zona {
    pub x: i32,
    pub y: i32,
    pub ancho: i32,
    pub alto: i32,
}

impl Zona {
    fn de(r: RECT) -> Self {
        Zona { x: r.left, y: r.top, ancho: r.right - r.left, alto: r.bottom - r.top }
    }
    pub fn toca(&self, otra: &Zona) -> bool {
        self.x < otra.x + otra.ancho && otra.x < self.x + self.ancho && self.y < otra.y + otra.alto && otra.y < self.y + self.alto
    }
    fn json(&self) -> Value {
        json!({ "x": self.x, "y": self.y, "ancho": self.ancho, "alto": self.alto })
    }
}

/* ---------- Pantalla y reparto ---------- */

/// Zona útil de la pantalla principal (sin la barra de tareas), en píxeles reales, y su escala.
pub fn pantalla() -> (Zona, f64) {
    // SAFETY: las estructuras viven durante las llamadas; la pantalla principal existe siempre.
    unsafe {
        let monitor = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let mut datos = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..zeroed() };
        GetMonitorInfoW(monitor, &mut datos);
        let (mut x, mut y) = (96, 96);
        GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y);
        (Zona::de(datos.rcWork), f64::from(x) / 96.0)
    }
}

/// Tamaño del texto elegido en Windows (Accesibilidad), de 1 a 2,25. El navegador se lo aplica a las páginas.
pub fn escala_texto() -> f64 {
    let (clave, valor) = (ancho("Software\\Microsoft\\Accessibility"), ancho("TextScaleFactor"));
    let (mut dato, mut n) = (0u32, size_of::<u32>() as u32);
    // SAFETY: las cadenas terminan en cero y el tamaño es el del dato.
    let error = unsafe { RegGetValueW(HKEY_CURRENT_USER, clave.as_ptr(), valor.as_ptr(), RRF_RT_REG_DWORD, null_mut(), &raw mut dato as *mut c_void, &mut n) };
    if error == 0 { (f64::from(dato) / 100.0).clamp(1.0, 2.25) } else { 1.0 }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Lado {
    Izquierda,
    Derecha,
}

/// Sitio de la ventana número `n` de las `total` que comparten un lado, de arriba abajo.
fn hueco(area: Zona, escala: f64, lado: Lado, n: i32, total: i32) -> Zona {
    let px = |v: i32| (f64::from(v) * escala).round() as i32;
    let margen = px(MARGEN);
    let libre = (area.ancho - px(COLUMNA)) / 2;
    let libre = if libre >= px(LADO_MINIMO) { libre } else { area.ancho / 2 };
    let alto = (area.alto - margen * (total + 1)) / total;
    let ancho = libre - margen * 2;
    Zona {
        x: if lado == Lado::Izquierda { area.x + margen } else { area.x + area.ancho - margen - ancho },
        y: area.y + margen + n * (alto + margen),
        ancho,
        alto,
    }
}

/* ---------- Ventanas ---------- */

#[derive(Clone)]
pub struct Ventana {
    pub hwnd: HWND,
    pub proceso: u32,
    titulo: String,
    programa: String,
    /// Lo que se ve, sin los bordes invisibles que Windows añade para poder cambiar el tamaño.
    zona: Zona,
    minimizada: bool,
    /// Tiene marco o título: no es un cartel de bienvenida ni un aviso.
    normal: bool,
    /// Depende de otra ventana, como los cuadros de diálogo.
    dependiente: bool,
}

impl Ventana {
    /// Windows reutiliza los números de ventana: el del proceso evita confundir una cerrada con otra posterior.
    fn id(&self) -> String {
        format!("{}-{}", self.hwnd as usize, self.proceso)
    }
    fn json(&self) -> Value {
        json!({
            "id": self.id(), "titulo": self.titulo, "programa": self.programa, "zona": self.zona.json(),
            "minimizada": self.minimizada, "activa": self.hwnd == unsafe { GetForegroundWindow() }, "administrador": de_administrador(self.proceso),
        })
    }
}

fn texto_de(hwnd: HWND, leer: unsafe extern "system" fn(HWND, *mut u16, i32) -> i32) -> String {
    let mut letras = [0u16; 512];
    // SAFETY: el tamaño indicado es el del búfer.
    let n = unsafe { leer(hwnd, letras.as_mut_ptr(), letras.len() as i32) };
    String::from_utf16_lossy(&letras[..n.max(0) as usize])
}

fn programa_de(proceso: u32) -> String {
    let mut letras = [0u16; 1024];
    let mut n = letras.len() as u32;
    // SAFETY: el identificador se cierra y el tamaño indicado es el del búfer.
    let bien = unsafe {
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, proceso);
        if p.is_null() {
            return String::new();
        }
        let bien = QueryFullProcessImageNameW(p, 0, letras.as_mut_ptr(), &mut n);
        CloseHandle(p);
        bien != 0
    };
    let ruta = if bien { String::from_utf16_lossy(&letras[..n as usize]) } else { String::new() };
    Path::new(&ruta).file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Si un programa se ejecuta con permisos de administrador. Windows no deja que uno corriente mueva sus ventanas.
fn de_administrador(proceso: u32) -> bool {
    // SAFETY: los identificadores abiertos se cierran y el tamaño es el de la estructura.
    unsafe {
        let elevado = |p| {
            let mut ficha = null_mut();
            if OpenProcessToken(p, TOKEN_QUERY, &mut ficha) == 0 {
                return None; // Windows tampoco deja consultarlo desde un programa corriente
            }
            let (mut dato, mut n) = (TOKEN_ELEVATION { TokenIsElevated: 0 }, 0);
            let bien = GetTokenInformation(ficha, TokenElevation, &raw mut dato as *mut c_void, size_of::<TOKEN_ELEVATION>() as u32, &mut n);
            CloseHandle(ficha);
            (bien != 0).then_some(dato.TokenIsElevated != 0)
        };
        if elevado(GetCurrentProcess()) == Some(true) {
            return false; // Jarvis también lo es: no hay límite
        }
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, proceso);
        if p.is_null() {
            return GetLastError() == ERROR_ACCESS_DENIED;
        }
        let r = elevado(p).unwrap_or(true);
        CloseHandle(p);
        r
    }
}

pub fn zona_visible(hwnd: HWND) -> Zona {
    // SAFETY: la estructura vive durante las llamadas.
    unsafe {
        let mut r: RECT = zeroed();
        if DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS as u32, &raw mut r as *mut c_void, size_of::<RECT>() as u32) != 0 {
            GetWindowRect(hwnd, &mut r);
        }
        Zona::de(r)
    }
}

/// Describe una ventana, o nada si no es de las que el usuario ve como tales: escritorio, barra de tareas, superposiciones…
fn describir(hwnd: HWND) -> Option<Ventana> {
    // SAFETY: solo consultas; una ventana que ya no exista da valores vacíos.
    unsafe {
        if IsWindowVisible(hwnd) == 0 {
            return None;
        }
        let (estilo, extra) = (GetWindowLongPtrW(hwnd, GWL_STYLE) as u32, GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32);
        // Las superposiciones, también la figura de Jarvis, dejan pasar los clics o no toman el foco.
        if extra & (WS_EX_TRANSPARENT | WS_EX_NOACTIVATE) != 0 || (extra & WS_EX_TOOLWINDOW != 0 && extra & WS_EX_APPWINDOW == 0) {
            return None;
        }
        let mut oculta = 0u32; // en otro escritorio virtual, o una aplicación suspendida
        DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, &raw mut oculta as *mut c_void, size_of::<u32>() as u32);
        if oculta != 0 {
            return None;
        }
        let clase = texto_de(hwnd, GetClassNameW);
        if ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow"].contains(&clase.as_str()) {
            return None;
        }
        let (titulo, zona, minimizada) = (texto_de(hwnd, GetWindowTextW), zona_visible(hwnd), IsIconic(hwnd) != 0);
        if titulo.is_empty() || (!minimizada && (zona.ancho < 40 || zona.alto < 40)) {
            return None;
        }
        let mut proceso = 0;
        GetWindowThreadProcessId(hwnd, &mut proceso);
        Some(Ventana {
            hwnd, proceso, titulo, zona, minimizada,
            programa: programa_de(proceso),
            normal: estilo & (WS_CAPTION | WS_THICKFRAME) != 0,
            dependiente: !GetWindow(hwnd, GW_OWNER).is_null(),
        })
    }
}

pub fn recorrer() -> Vec<HWND> {
    unsafe extern "system" fn anotar(hwnd: HWND, lista: LPARAM) -> BOOL {
        // SAFETY: `lista` es el vector de la función que llama, que espera a que esto termine.
        unsafe { (*(lista as *mut Vec<HWND>)).push(hwnd) };
        1
    }
    let mut lista: Vec<HWND> = Vec::new();
    // SAFETY: EnumWindows no conserva el puntero.
    unsafe { EnumWindows(Some(anotar), &raw mut lista as LPARAM) };
    lista
}

/// Ventanas del usuario, de la que está más a la vista a la que menos.
fn ventanas() -> Vec<Ventana> {
    recorrer().into_iter().filter_map(describir).collect()
}

/// Si alguna ventana ocupa esa zona, aunque sea en parte.
pub fn ocupada(zona: Zona) -> bool {
    recorrer().into_iter().any(|h| {
        // Lo barato primero: esto se consulta varias veces por segundo.
        // SAFETY: solo consultas.
        let a_la_vista = unsafe { IsWindowVisible(h) != 0 && IsIconic(h) == 0 };
        a_la_vista && zona_visible(h).toca(&zona) && describir(h).is_some()
    })
}

pub fn localizar(id: &str) -> Option<Ventana> {
    let (hwnd, _) = id.split_once('-')?;
    describir(hwnd.parse::<usize>().ok()? as HWND).filter(|v| v.id() == id)
}

const ES_ADMIN: &str = "es de un programa abierto como administrador y Windows no deja moverla";
const NO_RESPONDE: &str = "su programa no responde";

/// Pone una ventana en una zona sin darle el foco; «orden» añade opciones, como no cambiar su altura respecto a las demás.
/// Devuelve lo que ha quedado a la vista, que no coincide si su programa impone otro tamaño.
fn situar(v: &Ventana, destino: Zona, orden: u32) -> Result<Zona, &'static str> {
    // SAFETY: las estructuras viven durante las llamadas y una ventana que ya no exista solo da error.
    unsafe {
        if IsHungAppWindow(v.hwnd) != 0 {
            return Err(NO_RESPONDE);
        }
        if de_administrador(v.proceso) {
            return Err(ES_ADMIN);
        }
        if IsIconic(v.hwnd) != 0 || IsZoomed(v.hwnd) != 0 {
            ShowWindow(v.hwnd, if IsIconic(v.hwnd) != 0 { SW_SHOWNOACTIVATE } else { SW_RESTORE });
            if IsZoomed(v.hwnd) != 0 {
                ShowWindow(v.hwnd, SW_RESTORE); // estaba maximizada antes de minimizarse
            }
        }
        let fija = GetWindowLongPtrW(v.hwnd, GWL_STYLE) as u32 & WS_THICKFRAME == 0;
        let mut marco: RECT = zeroed();
        GetWindowRect(v.hwnd, &mut marco);
        let (marco, visible) = (Zona::de(marco), zona_visible(v.hwnd));
        let (ancho, alto) = if fija { (visible.ancho, visible.alto) } else { (destino.ancho, destino.alto) };
        let hecho = SetWindowPos(
            v.hwnd, HWND_TOP,
            destino.x - (visible.x - marco.x), destino.y - (visible.y - marco.y),
            ancho + marco.ancho - visible.ancho, alto + marco.alto - visible.alto,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER | orden | if fija { SWP_NOSIZE } else { 0 },
        ) != 0;
        if !hecho {
            return Err(if GetLastError() == ERROR_ACCESS_DENIED { ES_ADMIN } else { "Windows no ha dejado moverla" });
        }
        Ok(zona_visible(v.hwnd))
    }
}

/// Mueve sin cambiar el tamaño que haya quedado.
fn desplazar(v: &Ventana, x: i32, y: i32, orden: u32) {
    let (visible, mut marco) = (zona_visible(v.hwnd), RECT::default());
    // SAFETY: la estructura vive durante las llamadas.
    unsafe {
        GetWindowRect(v.hwnd, &mut marco);
        SetWindowPos(v.hwnd, HWND_TOP, x - (visible.x - marco.left), y - (visible.y - marco.top), 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | orden);
    }
}

/// Lleva una ventana a su sitio junto a la figura.
fn mover(v: &Ventana, destino: Zona) -> Result<Zona, &'static str> {
    let real = situar(v, destino, 0)?;
    // Si su tamaño mínimo es mayor que el hueco, se arrima al borde de la pantalla para no tapar la figura.
    let sobra = real.ancho - destino.ancho;
    let (area, _) = pantalla();
    if sobra != 0 && destino.x > area.x + area.ancho / 2 {
        desplazar(v, destino.x - sobra, destino.y, 0);
    }
    Ok(zona_visible(v.hwnd))
}

/// Dónde queda una ventana que no ocupa justo el hueco: centrada en él, sin que su barra de título salga de la pantalla.
/// También dice si sobresale.
pub fn centrada(real: Zona, hueco: Zona, area: Zona) -> (Zona, bool) {
    let dentro = |p: i32, medida: i32, inicio: i32, tope: i32| p.min(inicio + tope - medida).max(inicio);
    let x = dentro(hueco.x + (hueco.ancho - real.ancho) / 2, real.ancho, area.x, area.ancho);
    let y = dentro(hueco.y + (hueco.alto - real.alto) / 2, real.alto, area.y, area.alto);
    (Zona { x, y, ..real }, real.ancho > hueco.ancho || real.alto > hueco.alto)
}

/// Ajusta una ventana al marco de la interfaz ampliada, en píxeles de la pantalla. Devuelve si sobresale de él.
pub fn encajar(v: &Ventana, hueco: Zona, orden: u32) -> Result<bool, &'static str> {
    let real = situar(v, hueco, orden)?;
    if real == hueco {
        return Ok(false);
    }
    let (destino, sobresale) = centrada(real, hueco, pantalla().0);
    desplazar(v, destino.x, destino.y, orden);
    Ok(sobresale)
}

/// La orden «encajar»: el hueco llega respecto a la interfaz ampliada.
fn encajar_orden(orden: &Value) -> Value {
    let Some(principal) = huesped::principal_abierta() else { return json!({ "error": "la interfaz ampliada está cerrada", "oculta": true }) };
    let Some(v) = orden["id"].as_str().and_then(localizar) else { return json!({ "error": "esa ventana ya no está abierta" }) };
    let mut jarvis = 0;
    // SAFETY: solo una consulta.
    unsafe { GetWindowThreadProcessId(principal, &mut jarvis) };
    if v.proceso == jarvis {
        return json!({ "error": "es una ventana de Jarvis" });
    }
    let n = |c: &str| orden["zona"][c].as_i64().and_then(|n| i32::try_from(n).ok());
    let (Some(x), Some(y), Some(ancho), Some(alto)) = (n("x"), n("y"), n("ancho"), n("alto")) else { return json!({ "error": "hueco no válido" }) };
    let hueco = huesped::en_pantalla(principal, Zona { x, y, ancho, alto });
    let mut resultado = encajar(&v, hueco, 0);
    // Algunos programas recuperan su posición anterior al acabar de abrirse.
    sleep(Duration::from_millis(400));
    if resultado.is_ok() && zona_visible(v.hwnd) != hueco {
        resultado = encajar(&v, hueco, 0);
    }
    match resultado {
        Ok(sobresale) => json!({ "sobresale": sobresale }),
        Err(e) => json!({ "error": e }),
    }
}

/// Pide a una ventana que se cierre, como con su botón: si tiene algo sin guardar, su programa pregunta. Nunca a la fuerza.
fn cerrar(orden: &Value) -> Value {
    let Some(v) = orden["id"].as_str().and_then(localizar) else { return json!({ "error": "esa ventana ya no está abierta" }) };
    if de_administrador(v.proceso) {
        return json!({ "error": "es de un programa abierto como administrador y Windows no deja cerrarla" });
    }
    // SAFETY: solo se envía un mensaje; una ventana que ya no exista da error.
    if unsafe { PostMessageW(v.hwnd, WM_CLOSE, 0, 0) } == 0 {
        return json!({ "error": "Windows no ha dejado cerrarla" });
    }
    let inicio = Instant::now();
    while inicio.elapsed() < ESPERA_CIERRE {
        sleep(Duration::from_millis(100));
        // SAFETY: solo una consulta.
        if unsafe { IsWindowVisible(v.hwnd) } == 0 {
            return json!({ "cerrada": true });
        }
    }
    json!({ "cerrada": false })
}

fn colocar(orden: &Value) -> Value {
    let (area, escala) = pantalla();
    let pedidas: Vec<(String, Lado)> = orden["ventanas"].as_array().into_iter().flatten()
        .filter_map(|v| Some((v["id"].as_str()?.to_owned(), if v["lado"] == "izquierda" { Lado::Izquierda } else { Lado::Derecha })))
        .collect();
    // Las que no se pueden mover no ocupan un hueco.
    let (movibles, resto): (Vec<_>, Vec<_>) = pedidas.into_iter().partition(|(id, _)| localizar(id).is_some_and(|v| !de_administrador(v.proceso)));
    let mut resultado: Vec<Value> = resto.iter()
        .map(|(id, _)| json!({ "id": id, "error": if localizar(id).is_some() { ES_ADMIN } else { "ya no está abierta" } }))
        .collect();
    // Algunos programas recuperan su posición anterior al acabar de abrirse: se comprueba una segunda vez.
    for vuelta in 0..2 {
        if vuelta == 1 {
            sleep(Duration::from_millis(500));
        }
        for lado in [Lado::Derecha, Lado::Izquierda] {
            let suyas: Vec<_> = movibles.iter().filter(|(_, l)| *l == lado).collect();
            for (n, (id, _)) in suyas.iter().enumerate() {
                let destino = hueco(area, escala, lado, n as i32, suyas.len() as i32);
                let Some(v) = localizar(id) else { continue };
                if vuelta == 1 && zona_visible(v.hwnd) == destino {
                    resultado.push(json!({ "id": id, "zona": destino.json() }));
                    continue;
                }
                let r = mover(&v, destino);
                if vuelta == 1 {
                    resultado.push(match r {
                        Ok(zona) => json!({ "id": id, "zona": zona.json() }),
                        Err(e) => json!({ "id": id, "error": e }),
                    });
                }
            }
        }
    }
    json!({ "ventanas": resultado })
}

/// Deja a la vista una ventana y minimiza las indicadas. No cierra ninguna.
fn dejar_solo(orden: &Value) -> Value {
    let Some(elegida) = orden["id"].as_str().and_then(localizar) else { return json!({ "error": "esa ventana ya no está abierta" }) };
    let otras: Vec<Ventana> = orden["otras"].as_array().into_iter().flatten()
        .filter_map(|id| localizar(id.as_str()?)).filter(|v| v.hwnd != elegida.hwnd && !v.minimizada).collect();
    // SAFETY: solo cambian la presentación de las ventanas.
    unsafe {
        for v in &otras {
            ShowWindowAsync(v.hwnd, SW_SHOWMINNOACTIVE);
        }
        if elegida.minimizada {
            ShowWindowAsync(elegida.hwnd, SW_SHOWNOACTIVATE);
        }
        sleep(Duration::from_millis(400));
        let siguen: Vec<Value> = otras.iter().filter(|v| IsWindowVisible(v.hwnd) != 0 && IsIconic(v.hwnd) == 0)
            .map(|v| json!({ "titulo": v.titulo, "error": if de_administrador(v.proceso) { "es de un programa abierto como administrador y Windows no deja minimizarla" } else { "no ha querido minimizarse" } }))
            .collect();
        json!({ "minimizadas": otras.len() - siguen.len(), "siguen": siguen })
    }
}

/* ---------- Abrir ---------- */

pub fn ancho(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// Si la ventana parece del programa pedido, por su título o por el nombre de su ejecutable.
fn corresponde(v: &Ventana, nombre: &str) -> bool {
    let nombre = nombre.to_lowercase();
    !nombre.is_empty() && (v.titulo.to_lowercase().contains(&nombre) || (v.programa.len() > 2 && nombre.contains(&v.programa.to_lowercase())))
}

/// Abre algo como si se hubiera pulsado dos veces sobre ello y espera a que aparezca su ventana.
fn abrir(orden: &Value) -> Value {
    let (Some(destino), nombre) = (orden["destino"].as_str(), orden["nombre"].as_str().unwrap_or("")) else { return json!({ "error": "falta qué abrir" }) };
    let antes: Vec<String> = ventanas().iter().map(Ventana::id).collect();
    let activa = unsafe { GetForegroundWindow() };
    let (verbo, ruta) = (ancho("open"), ancho(destino));
    // SAFETY: las cadenas terminan en cero y viven durante la llamada.
    let codigo = unsafe {
        CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32);
        ShellExecuteW(null_mut(), verbo.as_ptr(), ruta.as_ptr(), null(), null(), SW_SHOWNORMAL) as isize
    };
    if codigo <= 32 {
        let cancelado = unsafe { GetLastError() } == ERROR_CANCELLED;
        return json!({ "error": if cancelado { "se ha cancelado el permiso de administrador".into() } else { format!("Windows no ha podido abrirlo (código {codigo})") } });
    }
    let inicio = Instant::now();
    let nuevas = |solo_normales: bool| -> Vec<Ventana> {
        ventanas().into_iter().filter(|v| !v.dependiente && (v.normal || !solo_normales) && !antes.contains(&v.id())).collect()
    };
    while inicio.elapsed() < ESPERA_VENTANA {
        sleep(Duration::from_millis(150));
        if !nuevas(true).is_empty() {
            sleep(Duration::from_millis(600)); // un cartel de bienvenida ya se habría retirado
            let estables = nuevas(true);
            // Si entretanto se ha abierto algo ajeno, se prefiere lo que se parece a lo pedido.
            let suya = estables.iter().find(|v| corresponde(v, nombre)).or(estables.first());
            if let Some(v) = suya {
                return json!({ "ventana": v.json() });
            }
        }
        if inicio.elapsed() > ESPERA_EXISTENTE {
            let ahora = unsafe { GetForegroundWindow() };
            if let Some(v) = describir(ahora).filter(|v| ahora != activa && antes.contains(&v.id()) && corresponde(v, nombre)) {
                return json!({ "existente": v.json() });
            }
        }
    }
    match nuevas(false).first() {
        Some(v) => json!({ "ventana": v.json() }),
        None => json!({ "sin_ventana": true }),
    }
}

/// Cumple la orden que llega por la entrada y escribe el resultado.
pub fn atender() {
    // SAFETY: se llama antes de crear ninguna ventana. Sin esto, las medidas vendrían falseadas por la escala.
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let mut entrada = String::new();
    let _ = std::io::stdin().read_to_string(&mut entrada);
    let orden: Value = serde_json::from_str(&entrada).unwrap_or_default();
    let resultado = match orden["orden"].as_str() {
        Some("ventanas") => json!({ "ventanas": ventanas().iter().filter(|v| !v.dependiente).map(Ventana::json).collect::<Vec<_>>(), "pantalla": pantalla().0.json() }),
        Some("abrir") => abrir(&orden),
        Some("colocar") => colocar(&orden),
        Some("dejar_solo") => dejar_solo(&orden),
        // Solo responde que sí una ventana principal de esta versión, que sabe tener un huésped.
        Some("consulta") => json!({ "ampliada": huesped::principal_abierta().is_some() }),
        Some("encajar") => encajar_orden(&orden),
        Some("cerrar") => cerrar(&orden),
        _ => json!({ "error": "orden desconocida" }),
    };
    let _ = writeln!(std::io::stdout(), "{resultado}");
}

#[cfg(test)]
mod pruebas {
    use super::*;

    const ULTRA: Zona = Zona { x: 0, y: 0, ancho: 3440, alto: 1392 };

    #[test]
    fn los_lados_dejan_libre_el_centro() {
        let (i, d) = (hueco(ULTRA, 1.0, Lado::Izquierda, 0, 1), hueco(ULTRA, 1.0, Lado::Derecha, 0, 1));
        let centro = Zona { x: (3440 - COLUMNA) / 2, y: 0, ancho: COLUMNA, alto: 1392 };
        assert_eq!((i.ancho, d.ancho), (1480, 1480));
        assert!(!i.toca(&centro) && !d.toca(&centro));
        assert_eq!(d.x + d.ancho, 3430);
    }

    #[test]
    fn varias_en_un_lado_se_reparten_la_altura() {
        let (a, b) = (hueco(ULTRA, 1.0, Lado::Derecha, 0, 2), hueco(ULTRA, 1.0, Lado::Derecha, 1, 2));
        assert_eq!((a.x, a.alto), (b.x, b.alto));
        assert!(!a.toca(&b) && b.y + b.alto <= ULTRA.alto);
    }

    #[test]
    fn en_el_marco_lo_que_no_cabe_se_centra_y_avisa() {
        let hueco = Zona { x: 900, y: 200, ancho: 1000, alto: 700 };
        // Fija y menor: centrada, sin sobresalir.
        assert_eq!(centrada(Zona { x: 0, y: 0, ancho: 400, alto: 300 }, hueco, ULTRA), (Zona { x: 1200, y: 400, ancho: 400, alto: 300 }, false));
        // Con un mínimo mayor que el hueco: centrada, y sobresale por los dos lados.
        assert_eq!(centrada(Zona { x: 0, y: 0, ancho: 1200, alto: 800 }, hueco, ULTRA), (Zona { x: 800, y: 150, ancho: 1200, alto: 800 }, true));
        // Más alta que la pantalla: la barra de título se queda dentro.
        assert_eq!(centrada(Zona { x: 0, y: 0, ancho: 1000, alto: 1600 }, hueco, ULTRA).0.y, 0);
    }

    #[test]
    fn en_una_pantalla_estrecha_se_reparte_en_mitades() {
        let area = Zona { x: 0, y: 0, ancho: 1280, alto: 720 };
        assert_eq!(hueco(area, 1.0, Lado::Izquierda, 0, 1).ancho, 620);
    }
}
