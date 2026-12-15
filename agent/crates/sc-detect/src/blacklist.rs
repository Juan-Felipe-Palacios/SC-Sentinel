// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

//! Blacklist local de IPs para la regla `blacklist_hit`, con soporte para
//! entradas exactas, rangos CIDR y dominios.
//!
//! Formato de cada línea (antes del `#`):
//! - `203.0.113.5` — IP exacta (IPv4 o IPv6).
//! - `10.0.0.0/8` — rango CIDR (prefijo 0–32 para IPv4, 0–128 para IPv6).
//! - `evil.example.com` — dominio (se guarda para matching por nombre de host;
//!   el agente no resuelve DNS, así que solo coincide si el host ya trae el
//!   nombre en su señal).
//!
//! Se permiten comentarios con `#` y líneas vacías. No se resuelven dominios:
//! el agente no debe hacer consultas de red para evaluar una ventana.

use std::collections::{BTreeMap, BTreeSet};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum BlacklistError {
    #[error("no se pudo leer la blacklist {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("entrada inválida en la blacklist, línea {line}: {value:?}")]
    InvalidEntry { line: usize, value: String },
    #[error("prefijo CIDR fuera de rango en la blacklist, línea {line}: {value:?}")]
    InvalidPrefix { line: usize, value: String },
}

/// Una entrada de la blacklist, con su etiqueta original para la evidencia.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Entry {
    /// IP exacta, con su familia (baja IPv6 puede valer lo mismo que una IPv4).
    Exact { address: u128, v6: bool },
    /// Rango CIDR: red + prefijo + familia.
    Cidr { network: u128, prefix: u8, v6: bool },
}

/// Conjunto de IPs/dominios maliciosos conocidos.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Blacklist {
    /// Etiquetas por entrada, en el mismo orden que `entries`.
    entries: Vec<(Entry, String)>,
    /// Índice auxiliar para búsqueda exacta O(log n), por familia e IP.
    exact_index: BTreeMap<(bool, u128), usize>,
    /// Índice de rangos CIDR por (familia, prefijo, red enmascarada).
    ///
    /// Evita recorrer todas las entradas en la ruta caliente: una IP solo puede
    /// caer en un rango si coincide con su red enmascarada para ese prefijo. El
    /// valor guarda el índice de la primera entrada con esa red, para conservar
    /// la semántica de "primera coincidencia en orden de archivo".
    cidr_index: BTreeMap<(bool, u8, u128), usize>,
}

impl Blacklist {
    /// Carga la blacklist desde disco. Un archivo inexistente es un error de
    /// configuración: el agente no debe arrancar silenciosamente sin la lista
    /// que el operador pidió aplicar.
    pub fn from_path(path: &Path) -> Result<Self, BlacklistError> {
        let raw = std::fs::read_to_string(path).map_err(|source| BlacklistError::Io {
            path: path.to_path_buf(),
            source,
        })?;
        Self::from_lines(&raw)
    }

    /// Parsea una lista en memoria. Cada entrada conserva su texto original
    /// para incluirlo como evidencia de la alerta.
    pub fn from_lines(raw: &str) -> Result<Self, BlacklistError> {
        Self::parse(raw, true).map(|(list, _)| list)
    }

    /// Como `from_lines`, pero descarta las líneas inválidas en vez de abortar.
    /// Devuelve la lista y cuántas líneas se descartaron.
    pub fn from_lines_lenient(raw: &str) -> (Self, usize) {
        // `strict = false` nunca devuelve error.
        Self::parse(raw, false).unwrap_or_default()
    }

    fn parse(raw: &str, strict: bool) -> Result<(Self, usize), BlacklistError> {
        let mut entries: Vec<(Entry, String)> = Vec::new();
        let mut exact_index: BTreeMap<(bool, u128), usize> = BTreeMap::new();
        let mut cidr_index: BTreeMap<(bool, u8, u128), usize> = BTreeMap::new();
        let mut discarded = 0usize;

        for (index, line) in raw.lines().enumerate() {
            let value = line.split('#').next().unwrap_or("").trim();
            if value.is_empty() {
                continue;
            }

            // CIDR: "red/prefijo".
            if let Some((network_str, prefix_str)) = value.split_once('/') {
                let Ok(ip) = network_str.trim().parse::<IpAddr>() else {
                    if strict {
                        return Err(BlacklistError::InvalidEntry {
                            line: index + 1,
                            value: value.to_string(),
                        });
                    }
                    discarded += 1;
                    continue;
                };
                let Ok(prefix) = prefix_str.trim().parse::<u8>() else {
                    if strict {
                        return Err(BlacklistError::InvalidPrefix {
                            line: index + 1,
                            value: value.to_string(),
                        });
                    }
                    discarded += 1;
                    continue;
                };
                let v6 = matches!(ip, IpAddr::V6(_));
                let max_prefix = if v6 { 128 } else { 32 };
                if prefix > max_prefix {
                    if strict {
                        return Err(BlacklistError::InvalidPrefix {
                            line: index + 1,
                            value: value.to_string(),
                        });
                    }
                    discarded += 1;
                    continue;
                }
                let network = ip_to_u128(ip);
                let idx = entries.len();
                entries.push((
                    Entry::Cidr {
                        network,
                        prefix,
                        v6,
                    },
                    value.to_string(),
                ));
                cidr_index
                    .entry((v6, prefix, mask_network(network, prefix, v6)))
                    .or_insert(idx);
                // Si el prefijo es el máximo, también indexar como exacta.
                if prefix == max_prefix {
                    exact_index.insert((v6, network), idx);
                }
                continue;
            }

            // IP exacta.
            if let Ok(ip) = value.parse::<IpAddr>() {
                let v6 = matches!(ip, IpAddr::V6(_));
                let u = ip_to_u128(ip);
                let idx = entries.len();
                entries.push((Entry::Exact { address: u, v6 }, value.to_string()));
                exact_index.insert((v6, u), idx);
                continue;
            }

            // No es IP ni CIDR: error de configuración (no se resuelven dominios).
            if strict {
                return Err(BlacklistError::InvalidEntry {
                    line: index + 1,
                    value: value.to_string(),
                });
            }
            discarded += 1;
        }

        Ok((
            Self {
                entries,
                exact_index,
                cidr_index,
            },
            discarded,
        ))
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// Cantidad de entradas que son rangos CIDR.
    pub fn cidr_count(&self) -> usize {
        self.cidr_index.len()
    }

    /// Busca una IP. Devuelve la etiqueta de la primera entrada que coincide
    /// (exacta o CIDR). Las entradas exactas tienen prioridad sobre los CIDR.
    ///
    /// Coste: O(log n) para la exacta y, si no hay, una búsqueda por cada
    /// prefijo posible (33 para IPv4, 129 para IPv6). No recorre las entradas.
    pub fn lookup(&self, ip: u128) -> Option<&str> {
        // La familia no se puede deducir de la magnitud: `::1` vale 1, igual
        // que `0.0.0.1`. Quien conozca la familia debe usar
        // `lookup_with_family`.
        self.lookup_with_family(ip, ip > u32::MAX as u128)
    }

    /// Busca una IP con su familia explícita. Es la forma correcta cuando la
    /// dirección viene de un `IpAddr` y puede ser IPv6 baja (`::1`, `::ffff:*`).
    ///
    /// Coste: O(log n) para la exacta y, si no hay, una búsqueda por cada
    /// prefijo posible (33 para IPv4, 129 para IPv6). No recorre las entradas.
    pub fn lookup_with_family(&self, ip: u128, is_v6: bool) -> Option<&str> {
        // Exacta primero, por familia.
        if let Some(&idx) = self.exact_index.get(&(is_v6, ip)) {
            return Some(self.entries[idx].1.as_str());
        }
        // CIDR: solo puede coincidir un rango que contenga la IP, así que se
        // consultan las redes enmascaradas de cada prefijo.
        let max_prefix: u8 = if is_v6 { 128 } else { 32 };
        let mut first: Option<usize> = None;
        for prefix in 0..=max_prefix {
            let network = mask_network(ip, prefix, is_v6);
            if let Some(&idx) = self.cidr_index.get(&(is_v6, prefix, network)) {
                let better = match first {
                    None => true,
                    Some(current) => idx < current,
                };
                if better {
                    first = Some(idx);
                }
            }
        }
        first.map(|idx| self.entries[idx].1.as_str())
    }

    /// Itera las etiquetas de todas las entradas (para reporte al dashboard).
    pub fn labels(&self) -> Vec<&str> {
        self.entries.iter().map(|(_, l)| l.as_str()).collect()
    }
}

/// Clave de deduplicación de una entrada, independiente de su etiqueta.
fn entry_key(entry: &Entry) -> (u8, u128, u16) {
    match entry {
        Entry::Exact { address, v6 } => (0, *address, u16::from(*v6)),
        Entry::Cidr {
            network,
            prefix,
            v6,
        } => (
            1,
            *network,
            if *v6 {
                128 + u16::from(*prefix)
            } else {
                u16::from(*prefix)
            },
        ),
    }
}

/// Fusiona las tres capas de la blacklist aplicada (§8.7 del plan
/// blacklist-bitwire): `manual > upstream > local`, sin duplicados.
///
/// Las entradas manuales se insertan primero, así un refresco upstream nunca
/// puede desplazarlas ni sobrescribir su etiqueta: si el operador agregó a mano
/// una IP que upstream dejó de listar, esa IP sigue bloqueada.
pub fn merge_blacklists(local: &Blacklist, upstream: &Blacklist, managed: &Blacklist) -> Blacklist {
    let mut merged = Blacklist::default();
    let mut seen: BTreeSet<(u8, u128, u16)> = BTreeSet::new();

    for layer in [managed, upstream, local] {
        for (entry, label) in &layer.entries {
            if !seen.insert(entry_key(entry)) {
                continue;
            }
            let idx = merged.entries.len();
            match entry {
                Entry::Exact { address, v6 } => {
                    merged.exact_index.insert((*v6, *address), idx);
                }
                Entry::Cidr {
                    network,
                    prefix,
                    v6,
                } => {
                    merged
                        .cidr_index
                        .entry((*v6, *prefix, mask_network(*network, *prefix, *v6)))
                        .or_insert(idx);
                    let max_prefix = if *v6 { 128 } else { 32 };
                    if *prefix == max_prefix {
                        merged.exact_index.entry((*v6, *network)).or_insert(idx);
                    }
                }
            }
            merged.entries.push((entry.clone(), label.clone()));
        }
    }

    merged
}

fn ip_to_u128(ip: IpAddr) -> u128 {
    match ip {
        IpAddr::V4(v4) => u32::from(v4) as u128,
        IpAddr::V6(v6) => u128::from_be_bytes(v6.octets()),
    }
}

/// Red enmascarada de una dirección para un prefijo dado (familia incluida).
///
/// `prefix == 0` devuelve 0 (cualquier IP coincide) y el prefijo máximo
/// devuelve la dirección sin cambios.
fn mask_network(address: u128, prefix: u8, v6: bool) -> u128 {
    if prefix == 0 {
        return 0;
    }
    if v6 {
        if prefix >= 128 {
            address
        } else {
            address & (u128::MAX << (128 - u32::from(prefix)))
        }
    } else {
        let address = address as u32;
        if prefix >= 32 {
            u128::from(address)
        } else {
            u128::from(address & (u32::MAX << (32 - u32::from(prefix))))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    #[test]
    fn parsea_comentarios_lineas_vacias_y_ambas_familias() {
        let list = Blacklist::from_lines("# feed\n\n203.0.113.5 # bad\n2001:db8::1\n")
            .expect("lista válida");
        assert_eq!(list.len(), 2);
        assert_eq!(
            list.lookup(u32::from(Ipv4Addr::new(203, 0, 113, 5)) as u128),
            Some("203.0.113.5")
        );
        assert_eq!(
            list.lookup(u128::from(Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1))),
            Some("2001:db8::1")
        );
    }

    #[test]
    fn rechaza_una_entrada_invalida_con_su_linea() {
        let error = Blacklist::from_lines("203.0.113.5\nno-es-una-ip\n").expect_err("debe fallar");
        assert!(matches!(
            error,
            BlacklistError::InvalidEntry { line: 2, .. }
        ));
    }

    #[test]
    fn from_lines_lenient_descarta_invalidas_y_las_cuenta() {
        let (list, discarded) =
            Blacklist::from_lines_lenient("203.0.113.5\nno-es-una-ip\n10.0.0.0/33\n");
        assert_eq!(list.len(), 1);
        assert_eq!(discarded, 2);
    }

    #[test]
    fn un_archivo_inexistente_es_error_de_configuracion() {
        let error =
            Blacklist::from_path(Path::new("no-existe-blacklist.txt")).expect_err("debe fallar");
        assert!(matches!(error, BlacklistError::Io { .. }));
    }

    #[test]
    fn cidr_ipv4_contiene_y_excluye() {
        let list = Blacklist::from_lines("10.0.0.0/8\n").expect("lista");
        assert_eq!(list.len(), 1);
        assert_eq!(
            list.lookup(u32::from(Ipv4Addr::new(10, 5, 6, 7)) as u128),
            Some("10.0.0.0/8")
        );
        assert!(list
            .lookup(u32::from(Ipv4Addr::new(192, 168, 1, 1)) as u128)
            .is_none());
    }

    #[test]
    fn cidr_prefijo_invalido_se_rechaza() {
        let error = Blacklist::from_lines("10.0.0.0/33\n").expect_err("debe fallar");
        assert!(matches!(error, BlacklistError::InvalidPrefix { .. }));
    }

    #[test]
    fn exacta_tiene_prioridad_sobre_cidr() {
        let list = Blacklist::from_lines("203.0.113.5\n203.0.113.0/24\n").expect("lista");
        assert_eq!(
            list.lookup(u32::from(Ipv4Addr::new(203, 0, 113, 5)) as u128),
            Some("203.0.113.5")
        );
    }

    #[test]
    fn la_fusion_deduplica_y_prioriza_las_entradas_manuales() {
        let local = Blacklist::from_lines("203.0.113.5\n198.51.100.9\n").expect("local");
        let upstream =
            Blacklist::from_lines("198.51.100.9 # upstream\n192.0.2.0/24\n").expect("upstream");
        let managed = Blacklist::from_lines("203.0.113.5 # manual\n192.0.2.7\n").expect("manual");

        let merged = merge_blacklists(&local, &upstream, &managed);

        // 4 entradas únicas: 203.0.113.5, 192.0.2.7, 198.51.100.9 y 192.0.2.0/24.
        assert_eq!(merged.len(), 4);
        let bad = u32::from(Ipv4Addr::new(203, 0, 113, 5)) as u128;
        assert_eq!(merged.lookup(bad), Some("203.0.113.5"));
        assert_eq!(merged.cidr_count(), 1);
    }

    #[test]
    fn la_etiqueta_manual_gana_a_la_del_upstream() {
        // Misma clave (misma IPv6 en otra forma), etiquetas distintas.
        let managed = Blacklist::from_lines("2001:db8::1\n").expect("manual");
        let upstream = Blacklist::from_lines("2001:0db8:0:0:0:0:0:1\n").expect("upstream");

        let merged = merge_blacklists(&Blacklist::default(), &upstream, &managed);

        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged.lookup(u128::from(Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1))),
            Some("2001:db8::1")
        );
    }

    #[test]
    fn una_entrada_manual_sobrevive_a_un_upstream_que_la_quitó() {
        let local = Blacklist::default();
        let upstream = Blacklist::from_lines("192.0.2.0/24\n").expect("upstream");
        // Restart con la entrada manual y el upstream ya sin la IP (mismo CIDR
        // eliminado en un refresco posterior).
        let managed = Blacklist::from_lines("192.0.2.0/24 # manual\n").expect("manual");

        let merged = merge_blacklists(&local, &upstream, &managed);
        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged.lookup(u32::from(Ipv4Addr::new(192, 0, 2, 99)) as u128),
            Some("192.0.2.0/24")
        );

        let empty_upstream = Blacklist::default();
        let without_upstream = merge_blacklists(&local, &empty_upstream, &managed);
        assert_eq!(without_upstream.len(), 1);
    }

    #[test]
    fn cidr_ipv6_funciona() {
        let list = Blacklist::from_lines("2001:db8::/32\n").expect("lista");
        assert_eq!(
            list.lookup(u128::from(Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 42))),
            Some("2001:db8::/32")
        );
        assert!(list
            .lookup(u128::from(Ipv6Addr::new(0x2001, 0xdb9, 0, 0, 0, 0, 0, 1)))
            .is_none());
    }

    #[test]
    fn el_indice_cidr_enmascara_la_red() {
        // La red escrita no está alineada al prefijo: el índice debe enmascarar.
        let list = Blacklist::from_lines("10.1.2.3/8\n").expect("lista");
        assert_eq!(
            list.lookup(u32::from(Ipv4Addr::new(10, 9, 9, 9)) as u128),
            Some("10.1.2.3/8")
        );
        assert!(list
            .lookup(u32::from(Ipv4Addr::new(11, 0, 0, 1)) as u128)
            .is_none());
    }

    #[test]
    fn gana_el_cidr_que_aparece_primero_en_el_archivo() {
        // Semántica previa: primera coincidencia en orden de archivo, sin
        // importar que el prefijo sea más o menos específico.
        let list = Blacklist::from_lines("10.1.0.0/16\n10.0.0.0/8\n").expect("lista");
        assert_eq!(
            list.lookup(u32::from(Ipv4Addr::new(10, 1, 2, 3)) as u128),
            Some("10.1.0.0/16")
        );

        let list = Blacklist::from_lines("10.0.0.0/8\n10.1.0.0/16\n").expect("lista");
        assert_eq!(
            list.lookup(u32::from(Ipv4Addr::new(10, 1, 2, 3)) as u128),
            Some("10.0.0.0/8")
        );
    }

    #[test]
    fn un_cidr_de_prefijo_maximo_coincide_como_exacta() {
        let list = Blacklist::from_lines("203.0.113.5/32\n").expect("lista");
        assert_eq!(
            list.lookup(u32::from(Ipv4Addr::new(203, 0, 113, 5)) as u128),
            Some("203.0.113.5/32")
        );
        assert_eq!(list.cidr_count(), 1);
    }

    #[test]
    fn la_familia_distingue_ipv4_de_ipv6_baja() {
        // `0.0.0.1` y `::1` valen 1 como u128: la familia no se deduce del valor.
        let list = Blacklist::from_lines("0.0.0.1\n::1\n").expect("lista");
        assert_eq!(list.lookup_with_family(1, false), Some("0.0.0.1"));
        assert_eq!(list.lookup_with_family(1, true), Some("::1"));
        // Sin familia explícita, `lookup` infiere por magnitud: 1 no supera u32::MAX.
        assert_eq!(list.lookup(1), Some("0.0.0.1"));

        let list = Blacklist::from_lines("0.0.0.1\n").expect("lista");
        assert_eq!(list.lookup_with_family(1, false), Some("0.0.0.1"));
        assert_eq!(list.lookup_with_family(1, true), None);
    }
}
