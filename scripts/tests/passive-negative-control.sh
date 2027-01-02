#!/usr/bin/env bash
# Controles negativos del gate pasivo (ADR-0022 regla 3).
#
# Valida al validador:
#   (a) capa 2 y capa 3: un crate aparte, fuera del workspace, con
#       UdpSocket::send_to debe hacer fallar clippy (con el .clippy.toml de
#       sc-discover) y el grep del gate.
#   (b) capa 4: un fixture con SendARP y windows-sys colocado como
#       sc-discover en un workspace temporal debe hacer fallar el gate.
#
# Devuelve 0 si el gate detecta ambos controles. Los fixtures nunca se
# compilan en el binario.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FIXTURES="$ROOT/scripts/tests/fixtures/passive-control"
GATE="$ROOT/scripts/verify-passive.sh"
FAILURES=0

ok() { printf '  [ OK ] %s\n' "$*"; }
bad() { printf '  [FALLO] %s\n' "$*"; FAILURES=$((FAILURES + 1)); }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo '== Control (a): capa 2 (clippy) y capa 3 (grep) =='
UD="$TMP/udp-send"
cp -R "$FIXTURES/udp-send" "$UD"
cp "$ROOT/agent/crates/sc-discover/.clippy.toml" "$UD/.clippy.toml"
if (cd "$UD" && cargo clippy --all-targets -- -D warnings) >"$TMP/clippy.log" 2>&1; then
  bad 'clippy NO detectó UdpSocket::send_to en el fixture de control'
else
  if grep -qE 'UdpSocket|send_to|disallowed' "$TMP/clippy.log"; then
    ok 'clippy detecta UdpSocket::send_to (capa 2)'
  else
    bad 'clippy falló pero sin mención a UdpSocket/send_to'
    tail -10 "$TMP/clippy.log"
  fi
fi

if grep -rInE -- 'UdpSocket|send_to' "$UD/src" >/dev/null 2>&1; then
  ok 'el grep del gate detecta el fixture (capa 3)'
else
  bad 'el grep del gate NO detecta el fixture de control'
fi

echo '== Control (b): capa 4 (grafo de dependencias con SendARP) =='
WS="$TMP/ws"
mkdir -p "$WS/ci" "$WS/agent/crates"
cp "$ROOT/ci/passive-allowlist.txt" "$WS/ci/passive-allowlist.txt"
cat >"$WS/agent/Cargo.toml" <<'EOF'
[workspace]
resolver = "2"
members = ["crates/*"]
EOF
for stub in sc-ot sc-capture; do
  mkdir -p "$WS/agent/crates/$stub/src"
  cat >"$WS/agent/crates/$stub/Cargo.toml" <<EOF
[package]
name = "$stub"
version = "0.1.19"
edition = "2021"
publish = false
EOF
  printf '#![forbid(unsafe_code)]\npub fn control_stub() {}\n' >"$WS/agent/crates/$stub/src/lib.rs"
done
cp -R "$FIXTURES/sendarp" "$WS/agent/crates/sc-discover"
cp "$ROOT/agent/crates/sc-discover/.clippy.toml" "$WS/agent/crates/sc-discover/.clippy.toml"

GATE_LOG="$TMP/gate.log"
if SC_PASSIVE_ROOT="$WS" bash "$GATE" >"$GATE_LOG" 2>&1; then
  bad 'el gate aceptó un sc-discover con windows-sys y SendARP (capa 4)'
else
  if grep -q 'depende directamente de windows-sys/windows' "$GATE_LOG" && grep -q 'windows-sys v' "$GATE_LOG"; then
    ok 'el gate rechaza windows-sys en sc-discover (capa 4)'
  else
    bad 'el gate falló pero sin el hallazgo de capa 4 esperado'
    tail -20 "$GATE_LOG"
  fi
  if grep -q 'SendARP' "$GATE_LOG"; then
    ok 'el gate detecta SendARP (capa 2/3)'
  else
    bad 'el gate no menciona SendARP en el fixture de control'
  fi
fi

echo
if [ "$FAILURES" -eq 0 ]; then
  echo 'Controles negativos OK: el gate rechaza ambos fixtures.'
  exit 0
fi
echo "Controles negativos FALLARON: $FAILURES hallazgo(s)."
exit 1
