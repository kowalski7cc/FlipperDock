# MFKey32v2 source

These files are from [equipter/mfkey32v2](https://github.com/equipter/mfkey32v2)
at commit `62dcd25a71e90269360ac070b09f16d831f384fe`, under GPL-3.0-or-later.
See `LICENSE.txt`, `AUTHORS.md`, and the copyright notices in the source files.
The source is unmodified.

The checked-in runtime and WebAssembly were built with Emscripten 7.0.1:

```sh
emcc third_party/mfkey/mfkey32v2.c \
  third_party/mfkey/include/crypto1.c \
  third_party/mfkey/include/crypto01.c \
  third_party/mfkey/include/bucketsort.c \
  -O2 -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker \
  -sINVOKE_RUN=0 -sEXPORTED_RUNTIME_METHODS=callMain \
  -sALLOW_MEMORY_GROWTH=1 -o src/workers/mfkey-runtime.mjs
```

`src/workers/mfkey.js` validates input, invokes this runtime, and extracts
the recovered key from its output.
