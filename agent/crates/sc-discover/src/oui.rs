//! Parser del registro OUI de IEEE (ADR-0042, tarea 1.2).
//!
//! El archivo se descarga en runtime en el nodo; este módulo solo parsea texto
//! ya leído y hace búsquedas puras. No hay acceso a red ni a disco.
//!
//! Formatos aceptados: MA-L (24 bits), MA-M (28 bits), MA-S (36 bits) e IAB
//! (36 bits), con la cabecera IEEE
//! `Registry,Assignment,Organization Name,Organization Address`.
//!
//! Reglas:
//! - La búsqueda usa el prefijo más largo que coincide (36 > 28 > 24).
//! - Si la MAC tiene el bit U/L en 1 (primer octeto `& 0x02`), es una
//!   dirección de administración local: no hay fabricante en el registro
//!   (ADR-0042 punto 5). Se responde `LocalAdministered`, no `Unknown`.

/// Cabecera exacta de los CSV del registro IEEE (sin BOM).
pub const CSV_HEADER: &str = "Registry,Assignment,Organization Name,Organization Address";

/// Resultado de una consulta OUI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OuiLookup<'a> {
    /// Prefijo encontrado en el registro.
    Vendor {
        /// Nombre de la organización tal como figura en el CSV.
        organization: &'a str,
        /// Bits del prefijo que coincidió: 24, 28 o 36.
        prefix_bits: u8,
    },
    /// MAC con bit U/L = 1: dirección de administración local.
    LocalAdministered,
    /// MAC con bit U/L = 0 pero sin prefijo en la tabla.
    Unknown,
}

/// Error de parseo del registro.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OuiError {
    /// La primera línea no coincide con [`CSV_HEADER`].
    MissingHeader,
    /// El CSV no tiene ninguna fila válida.
    NoEntries,
}

impl std::fmt::Display for OuiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OuiError::MissingHeader => write!(f, "cabecera del registro OUI ausente o incorrecta"),
            OuiError::NoEntries => write!(f, "el registro OUI no tiene filas válidas"),
        }
    }
}

impl std::error::Error for OuiError {}

/// Entrada normalizada: prefijo de `bits` bits y razón social.
#[derive(Debug, Clone, PartialEq, Eq)]
struct OuiEntry {
    prefix: u64,
    bits: u8,
    organization: String,
}

/// Tabla OUI construida desde uno o más CSV sintéticos o descargados.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OuiTable {
    entries: Vec<OuiEntry>,
    skipped_rows: usize,
}

impl OuiTable {
    /// Parsea un CSV del registro IEEE. Filas inválidas se omiten y se
    /// cuentan en [`OuiTable::skipped_rows`]; si no queda ninguna fila válida
    /// devuelve error para no reemplazar una caché válida (ADR-0042 punto 3).
    pub fn parse_csv(input: &str) -> Result<Self, OuiError> {
        let mut lines = input.lines().map(|l| l.trim_end_matches('\r'));
        let first = loop {
            match lines.next() {
                Some(line) if line.trim().is_empty() => continue,
                Some(line) => break line.trim_start_matches('\u{feff}').trim(),
                None => return Err(OuiError::MissingHeader),
            }
        };
        if !header_matches(first) {
            return Err(OuiError::MissingHeader);
        }

        let mut table = OuiTable::default();
        for line in lines {
            if line.trim().is_empty() {
                continue;
            }
            let fields = split_csv_line(line);
            if fields.len() != 4 {
                table.skipped_rows += 1;
                continue;
            }
            let Some((prefix, bits)) = parse_assignment(&fields[1]) else {
                table.skipped_rows += 1;
                continue;
            };
            let organization = fields[2].trim();
            if organization.is_empty() {
                table.skipped_rows += 1;
                continue;
            }
            table.entries.push(OuiEntry {
                prefix,
                bits,
                organization: organization.to_string(),
            });
        }

        if table.entries.is_empty() {
            return Err(OuiError::NoEntries);
        }
        table.sort_entries();
        Ok(table)
    }

    /// Agrega las entradas de otra tabla (por ejemplo, otro archivo del
    /// registro: `oui.csv`, `mam.csv`, `oui36.csv`, `iab.csv`).
    pub fn merge(&mut self, other: OuiTable) {
        self.entries.extend(other.entries);
        self.skipped_rows += other.skipped_rows;
        self.sort_entries();
    }

    /// Número de entradas válidas.
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// `true` si no hay entradas.
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Filas omitidas durante el parseo.
    pub fn skipped_rows(&self) -> usize {
        self.skipped_rows
    }

    /// Busca el fabricante del NIC para una MAC de 6 octetos.
    ///
    /// Comprueba primero el bit U/L: si es 1, responde `LocalAdministered`.
    /// Si es 0, recorre los prefijos de mayor a menor longitud y devuelve la
    /// primera coincidencia (36, 28 o 24 bits).
    pub fn lookup(&self, mac: [u8; 6]) -> OuiLookup<'_> {
        if mac[0] & 0x02 != 0 {
            return OuiLookup::LocalAdministered;
        }
        let value = u64::from_be_bytes([0, 0, mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]]);
        for entry in &self.entries {
            let shift = 48u32.saturating_sub(u32::from(entry.bits));
            if (value >> shift) == entry.prefix {
                return OuiLookup::Vendor {
                    organization: &entry.organization,
                    prefix_bits: entry.bits,
                };
            }
        }
        OuiLookup::Unknown
    }

    fn sort_entries(&mut self) {
        // Prefijo más largo primero; a igual longitud, prefijo ascendente.
        self.entries.sort_by(|a, b| {
            b.bits
                .cmp(&a.bits)
                .then_with(|| a.prefix.cmp(&b.prefix))
                .then_with(|| a.organization.cmp(&b.organization))
        });
    }
}

fn header_matches(line: &str) -> bool {
    let normalized = line.replace("\u{feff}", "");
    normalized.trim().eq_ignore_ascii_case(CSV_HEADER)
}

/// Parte una línea CSV respetando comillas dobles y comas internas.
/// No asigna si la línea está vacía. Es tolerante a comillas sin cerrar:
/// el campo llega hasta el final de la línea.
fn split_csv_line(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if in_quotes => {
                if chars.peek() == Some(&'"') {
                    current.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            }
            '"' if current.trim().is_empty() => {
                current.clear();
                in_quotes = true;
            }
            ',' if !in_quotes => {
                fields.push(std::mem::take(&mut current));
            }
            other => current.push(other),
        }
    }
    fields.push(current);
    fields
}

/// Convierte `Assignment` en (prefijo alineado a la izquierda de 48 bits, bits).
/// Acepta 6, 7 o 9 dígitos hexadecimales; quita separadores `-`, `:` y espacios.
fn parse_assignment(raw: &str) -> Option<(u64, u8)> {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| !matches!(c, '-' | ':' | ' ' | '\t'))
        .collect();
    let bits: u8 = match cleaned.len() {
        6 => 24,
        7 => 28,
        9 => 36,
        _ => return None,
    };
    if !cleaned.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let value = u64::from_str_radix(&cleaned, 16).ok()?;
    Some((value, bits))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Registro sintético propio: no se usa ni se copia el registro real.
    const SYNTHETIC: &str = concat!(
        "Registry,Assignment,Organization Name,Organization Address\r\n",
        "MA-L,000000,\"Synthetic Org Zero, Inc.\",\"1 Test Street\"\r\n",
        "MA-L,001A2B,SynthNet Labs,\"2 Test Avenue\"\r\n",
        "MA-M,001A2C0,SynthNet Mobile,\"3 Test Road\"\r\n",
        "MA-M,001A2D0,SynthNet Industrial,\"4 Test Lane\"\r\n",
        "MA-S,001A2D800,SynthNet Camera,\"5 Test Plaza\"\r\n",
        "IAB,001A2E000,SynthNet IAB,\"6 Test Way\"\r\n",
    );

    fn mac(bytes: [u8; 6]) -> [u8; 6] {
        bytes
    }

    #[test]
    fn parsea_cabecera_y_filas() {
        let table = OuiTable::parse_csv(SYNTHETIC).expect("CSV sintético válido");
        assert_eq!(table.len(), 6);
        assert_eq!(table.skipped_rows(), 0);
    }

    #[test]
    fn lookup_por_prefijo_mas_largo() {
        let table = OuiTable::parse_csv(SYNTHETIC).unwrap();

        // Solo MA-L.
        assert_eq!(
            table.lookup(mac([0x02, 0x1a, 0x2b, 0x00, 0x00, 0x01])),
            OuiLookup::LocalAdministered
        );
        assert_eq!(
            table.lookup(mac([0x00, 0x1a, 0x99, 0x11, 0x22, 0x33])),
            OuiLookup::Unknown
        );
        assert_eq!(
            table.lookup(mac([0x02, 0x00, 0x00, 0x00, 0x00, 0x01])),
            OuiLookup::LocalAdministered
        );

        // U/L = 0: MA-L genérica.
        assert_eq!(
            table.lookup(mac([0x00, 0x00, 0x00, 0xaa, 0xbb, 0xcc])),
            OuiLookup::Vendor {
                organization: "Synthetic Org Zero, Inc.",
                prefix_bits: 24
            }
        );

        // 001A2B tiene MA-L; 001A2C0/001A2D0 son MA-M bajo 001A2B.
        // Se usa el prefijo de 28 bits cuando coincide.
        assert_eq!(
            table.lookup(mac([0x00, 0x1a, 0x2c, 0x00, 0x11, 0x22])),
            OuiLookup::Vendor {
                organization: "SynthNet Mobile",
                prefix_bits: 28
            }
        );
        // 021A2D8 (MA-S, 36 bits) gana a 021A2D0 (MA-M, 28 bits).
        assert_eq!(
            table.lookup(mac([0x00, 0x1a, 0x2d, 0x80, 0x01, 0x02])),
            OuiLookup::Vendor {
                organization: "SynthNet Camera",
                prefix_bits: 36
            }
        );
        // Prefijo bajo MA-L pero sin MA-M/MA-S que coincida: cae al MA-L 001A2B.
        assert_eq!(
            table.lookup(mac([0x00, 0x1a, 0x2b, 0xd1, 0x01, 0x02])),
            OuiLookup::Vendor {
                organization: "SynthNet Labs",
                prefix_bits: 24
            }
        );
    }

    #[test]
    fn bit_ul_gana_aunque_el_prefijo_exista() {
        let table = OuiTable::parse_csv(SYNTHETIC).unwrap();
        // 0x02 en el primer octeto activa U/L aunque el resto coincida.
        assert_eq!(
            table.lookup(mac([0x02, 0x1a, 0x2b, 0x00, 0x00, 0x02])),
            OuiLookup::LocalAdministered
        );
        // Bit multicast sin U/L: se busca en la tabla.
        assert_eq!(
            table.lookup(mac([0x00, 0x00, 0x00, 0xaa, 0xbb, 0xcc])),
            OuiLookup::Vendor {
                organization: "Synthetic Org Zero, Inc.",
                prefix_bits: 24
            }
        );
    }

    #[test]
    fn merge_conserva_el_prefijo_mas_largo() {
        let mut a = OuiTable::parse_csv(
            "Registry,Assignment,Organization Name,Organization Address\nMA-L,001A2B,Base Org,X\n",
        )
        .unwrap();
        let b = OuiTable::parse_csv(
            "Registry,Assignment,Organization Name,Organization Address\nMA-S,001A2BFFF,Specific Org,X\n",
        )
        .unwrap();
        a.merge(b);
        assert_eq!(a.len(), 2);
        assert_eq!(
            a.lookup(mac([0x00, 0x1a, 0x2b, 0xff, 0xff, 0x01])),
            OuiLookup::Vendor {
                organization: "Specific Org",
                prefix_bits: 36
            }
        );
        assert_eq!(
            a.lookup(mac([0x00, 0x1a, 0x2b, 0x10, 0x00, 0x01])),
            OuiLookup::Vendor {
                organization: "Base Org",
                prefix_bits: 24
            }
        );
    }

    #[test]
    fn omite_filas_invalidas_y_falla_si_no_hay_validas() {
        let table = OuiTable::parse_csv(
            "Registry,Assignment,Organization Name,Organization Address\n\
             MA-L,ZZZZZZ,Bad Hex,X\n\
             MA-L,001A2B,Good Org,\"Street, with comma\"\n\
             MA-L,12345,Short,X\n",
        )
        .unwrap();
        assert_eq!(table.len(), 1);
        assert_eq!(table.skipped_rows(), 2);
        assert_eq!(
            table.lookup(mac([0x00, 0x1a, 0x2b, 0x00, 0x00, 0x01])),
            OuiLookup::Vendor {
                organization: "Good Org",
                prefix_bits: 24
            }
        );
    }

    #[test]
    fn errores_de_cabecera_y_vacio() {
        assert_eq!(OuiTable::parse_csv(""), Err(OuiError::MissingHeader));
        assert_eq!(
            OuiTable::parse_csv("Other,Header\n"),
            Err(OuiError::MissingHeader)
        );
        assert_eq!(
            OuiTable::parse_csv(
                "Registry,Assignment,Organization Name,Organization Address\nMA-L,ZZZZZZ,Bad,X\n"
            ),
            Err(OuiError::NoEntries)
        );
    }

    #[test]
    fn acepta_bom_y_minusculas_en_cabecera() {
        let table = OuiTable::parse_csv(
            "\u{feff}registry,assignment,organization name,organization address\nMA-L,00-1A-2B,Org,X\n",
        )
        .unwrap();
        assert_eq!(table.len(), 1);
    }
}
