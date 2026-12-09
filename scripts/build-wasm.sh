#!/usr/bin/env bash
# Builds the solver to WebAssembly and writes the JS bindings to web/src/wasm.
# Fetches the wasm-bindgen CLI that matches Cargo.lock on first run.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(grep -A1 '^name = "wasm-bindgen"$' Cargo.lock | sed -n 's/^version = "\(.*\)"/\1/p')
bin=tools/wasm-bindgen-$version/wasm-bindgen
if [ ! -x "$bin" ] && [ ! -x "$bin.exe" ]; then
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) triple=x86_64-pc-windows-msvc ;;
    Darwin) triple=$(uname -m | sed 's/arm64/aarch64/')-apple-darwin ;;
    *) triple=x86_64-unknown-linux-musl ;;
  esac
  mkdir -p tools
  curl -sSfL "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/wasm-bindgen-$version-$triple.tar.gz" \
    | tar xz -C tools
  mv "tools/wasm-bindgen-$version-$triple" "tools/wasm-bindgen-$version"
fi
[ -x "$bin.exe" ] && bin=$bin.exe

cargo build --release -p negf-wasm --target wasm32-unknown-unknown
"$bin" --target web --out-dir web/src/wasm target/wasm32-unknown-unknown/release/negf_wasm.wasm
