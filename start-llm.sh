#!/usr/bin/env bash
# Launch llama-server for the Italian tutor on DGX Spark
# Run this BEFORE docker compose up
# Requires: llama.cpp built with TurboQuant patches (see Section 3)

set -euo pipefail

LLAMA_SERVER="${LLAMA_SERVER:-$(command -v llama-server || echo ~/llama.cpp/build/bin/llama-server)}"
HF_REPO="${HF_REPO:-unsloth/Qwen3.5-35B-A3B-GGUF:Q8_0}"
HOST="${LLM_HOST:-0.0.0.0}"
PORT="${LLM_PORT:-8080}"
CTX_SIZE="${CTX_SIZE:-131072}"
BATCH="${BATCH:-2048}"
UBATCH="${UBATCH:-2048}"
GPU_LAYERS="${GPU_LAYERS:-999}"
KV_CACHE_TYPE_K="${KV_CACHE_TYPE_K:-turbo4}"
KV_CACHE_TYPE_V="${KV_CACHE_TYPE_V:-turbo4}"

echo "============================================="
echo " Italian Tutor — LLM Server"
echo "============================================="
echo " Binary:    ${LLAMA_SERVER}"
echo " Model:     ${HF_REPO}"
echo " Listen:    ${HOST}:${PORT}"
echo " Context:   ${CTX_SIZE} tokens"
echo " KV Cache:  K=${KV_CACHE_TYPE_K} V=${KV_CACHE_TYPE_V}"
echo "============================================="

exec "${LLAMA_SERVER}" \
  -hf "${HF_REPO}" \
  --host "${HOST}" \
  --port "${PORT}" \
  --jinja \
  --kv-unified \
  --flash-attn on \
  --no-mmap \
  --cache-type-k "${KV_CACHE_TYPE_K}" \
  --cache-type-v "${KV_CACHE_TYPE_V}" \
  -ngl "${GPU_LAYERS}" \
  -c "${CTX_SIZE}" \
  -b "${BATCH}" \
  -ub "${UBATCH}"
