//! Lector de nombres DNS con compresión de punteros y guarda de bucles.
//! Lo comparten `mdns` y `netbios`.

/// Longitud máxima de un nombre DNS en wire format (RFC 1035).
const MAX_NAME_LEN: usize = 255;

/// Saltos de puntero permitidos por nombre.
const MAX_JUMPS: u8 = 16;

/// Etiquetas máximas por nombre.
const MAX_LABELS: usize = 32;

/// Lee un nombre DNS en `buf` desde `start`.
///
/// Devuelve el nombre con etiquetas separadas por `.` y el offset siguiente a
/// la representación original. Los punteros solo pueden apuntar hacia atrás y
/// se limitan para impedir bucles. Cualquier byte inválido devuelve `None`.
pub(crate) fn read_name(buf: &[u8], start: usize) -> Option<(String, usize)> {
    let mut labels: Vec<String> = Vec::new();
    let mut total = 0usize;
    let mut pos = start;
    let mut next_after: Option<usize> = None;
    let mut jumps = 0u8;

    loop {
        let len = *buf.get(pos)?;
        if len == 0 {
            let next = next_after.unwrap_or(pos + 1);
            return Some((labels.join("."), next));
        }
        match len & 0xC0 {
            0x00 => {
                let label_len = len as usize;
                if label_len > 63 || labels.len() >= MAX_LABELS {
                    return None;
                }
                let s = pos + 1;
                let e = s.checked_add(label_len)?;
                let bytes = buf.get(s..e)?;
                total = total.checked_add(label_len + 1)?;
                if total > MAX_NAME_LEN {
                    return None;
                }
                labels.push(label_string(bytes)?);
                pos = e;
            }
            0xC0 => {
                let second = *buf.get(pos + 1)?;
                let target = (((len & 0x3F) as usize) << 8) | second as usize;
                // Solo punteros hacia atrás: impide ciclos sin tabla de visitados.
                if target >= pos {
                    return None;
                }
                jumps = jumps.checked_add(1)?;
                if jumps > MAX_JUMPS {
                    return None;
                }
                if next_after.is_none() {
                    next_after = Some(pos + 2);
                }
                pos = target;
            }
            _ => return None,
        }
    }
}

/// Convierte una etiqueta DNS en texto ASCII imprimible. Cualquier byte fuera
/// de `0x20..=0x7E` invalida el nombre.
fn label_string(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() || !bytes.iter().all(|b| (0x20..=0x7E).contains(b)) {
        return None;
    }
    let s = std::str::from_utf8(bytes).ok()?;
    Some(s.to_string())
}
