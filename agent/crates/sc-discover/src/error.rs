//! Error de decodificación. Por contrato (plan §13.4, tarea 1.3) un PDU
//! malformado no es un error: todos los decoders devuelven `Ok(None)`.

/// Error reservado para el contrato de los decoders. Hoy nunca se construye:
/// todo paquete malformado devuelve `Ok(None)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeError {
    /// Paquete malformado. No se emite: se responde `Ok(None)`.
    Malformed,
}

impl std::fmt::Display for DecodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "PDU malformado")
    }
}

impl std::error::Error for DecodeError {}

/// Resultado de un decoder: `Ok(None)` si el PDU no es del protocolo o está
/// malformado.
pub type DecodeResult<T> = Result<T, DecodeError>;
