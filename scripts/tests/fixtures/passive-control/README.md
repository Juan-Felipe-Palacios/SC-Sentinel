# Controles negativos del gate pasivo (ADR-0022 regla 3)

Fixtures que **deben** hacer fallar el gate pasivo. Nunca se compilan en el
binario ni entran al workspace real.

- `udp-send/`: usa `UdpSocket::bind` y `UdpSocket::send_to`. La capa 2 (clippy
  con `sc-discover/.clippy.toml`) y la capa 3 (grep) lo detectan.
- `sendarp/`: crate que se coloca como `sc-discover` en un workspace temporal
  con `windows-sys` y llama a `SendARP`. La capa 4 (grafo de dependencias) lo
  rechaza.

Se ejecuta con `bash scripts/tests/passive-negative-control.sh`.
