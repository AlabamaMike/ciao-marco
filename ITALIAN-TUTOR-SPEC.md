# Italian Voice Tutor — Build Specification for DGX Spark

## Document Purpose

This is a complete implementation spec for a Claude Code agent running on an NVIDIA DGX Spark. Follow it sequentially. Every decision has been made — do not deviate from the architecture, versions, ports, or configuration unless a step explicitly fails, in which case troubleshoot and adapt.

The goal: a real-time Italian language conversation tutor you can talk to through a browser. The student speaks in Italian (or attempts to), and "Marco" — the AI tutor — responds in Italian, correcting grammar inline and keeping conversation flowing naturally.

---

## 1. System Context

### 1.1 Hardware

- **Machine**: NVIDIA DGX Spark
- **CPU**: NVIDIA Grace (ARM, Cortex-X925 + Cortex-A725, 20 cores)
- **GPU**: NVIDIA GB10 Blackwell (1 GPU, compute capability 12.1)
- **Memory**: 128 GB unified (shared CPU/GPU)
- **OS**: Ubuntu 24.x (aarch64/arm64)
- **Network**: On local network, accessible via Tailscale at a stable IP

### 1.2 Software Prerequisites

The following should already be present on the Spark. Verify each before proceeding.

```bash
# Verify these exist and work
docker --version          # Docker 24+ required
docker compose version    # Compose v2 (the plugin, not standalone docker-compose)
nvidia-smi                # GPU driver working
git --version
curl --version
```

If `llama.cpp` is not already built on this Spark, it must be built first (see Section 3).

### 1.3 Component Topology

```
┌─────────────────────────────────────────────────────────────────┐
│                        DGX Spark Host                            │
│                                                                  │
│   NATIVE PROCESS (not containerized):                           │
│   ┌───────────────────────────────────────────┐                 │
│   │  llama-server                             │                 │
│   │  Model: Qwen3.5-35B-A3B (GGUF, Q8_0)     │                 │
│   │  KV Cache: TurboQuant turbo4 (4-bit)      │                 │
│   │  Port: 8080                               │                 │
│   │  API: OpenAI-compatible /v1               │                 │
│   │  GPU: GB10 (full allocation)              │                 │
│   └───────────────────┬───────────────────────┘                 │
│                       │                                          │
│   DOCKER COMPOSE STACK:                                         │
│   ┌───────────────────┼──────────────────────────────────┐      │
│   │                   │                                   │      │
│   │   ┌───────────────▼───────────┐                      │      │
│   │   │  agent (Python)           │                      │      │
│   │   │  LiveKit Agents SDK 1.4   │                      │      │
│   │   │  Italian tutor persona    │                      │      │
│   │   │  Port: 8089 (webhook)     │                      │      │
│   │   └──┬──────────┬─────────┬───┘                      │      │
│   │      │          │         │                           │      │
│   │   ┌──▼────┐  ┌──▼─────┐  ┌▼─────────┐               │      │
│   │   │whisper│  │kokoro  │  │livekit   │               │      │
│   │   │STT    │  │TTS     │  │server    │               │      │
│   │   │:8000  │  │:8880   │  │:7880     │◄── Browser    │      │
│   │   └───────┘  └────────┘  └──────────┘               │      │
│   │                                                       │      │
│   └───────────────────────────────────────────────────────┘      │
└─────────────────────────────────────────────────────────────────┘
```

### 1.4 Design Rationale

**Why llama-server runs natively, not in Docker:**
The CUDA build of llama.cpp is compiled specifically for the GB10 Blackwell architecture with `-march=native`. Containerizing it adds CUDA runtime overhead, complicates GPU memory management, and prevents use of `--kv-unified` which leverages the Spark's unified memory. The MoE model (35B total, 3B active) leaves plenty of headroom in 128 GB.

**Why TurboQuant is required for this project:**
A language tutor is useless if it forgets the conversation after 10 minutes. Without KV cache compression, a 32K context window on Qwen3.5-35B-A3B consumes significant memory that limits session length. TurboQuant (Google Research, ICLR 2026) compresses the KV cache to 3-4 bits per element using a randomized Hadamard rotation followed by Lloyd-Max optimal scalar quantization — no calibration, no retraining, fully online. At turbo4 (4-bit), KV cache memory drops ~3.8x with quality indistinguishable from FP16 on models this size. At turbo3 (3-bit), compression reaches ~5x with near-zero quality loss on 35B+ models. This lets us run 128K+ context windows, enabling hour-long tutoring sessions where Marco remembers vocabulary introduced at minute 5 and corrections made at minute 30. The build uses the community TurboQuant fork (TheTom/llama-cpp-turboquant) which integrates CUDA kernels, Flash Attention support, and norm correction — applied as patches on top of the existing ~/llama.cpp source tree.

**Why Kokoro and Whisper run on CPU:**
The GB10 GPU should be 100% dedicated to LLM inference (the latency-critical path). Kokoro is 82M parameters — trivially fast on the Grace ARM cores. Whisper large-v3 on CPU with int8 quantization adds ~300-500ms per utterance, which is acceptable for a conversation.

**Why LiveKit and not raw WebRTC or a simpler approach:**
LiveKit handles WebRTC negotiation, TURN/STUN, the voice activity detection pipeline, interruption handling, and provides a ready-made browser playground. The alternative is months of WebRTC plumbing.

---

## 2. Project Structure

Create the entire project under `~/italian-tutor/`:

```
~/italian-tutor/
├── docker-compose.yml          # All containers except llama-server
├── .env                        # Environment variables for compose
├── .gitignore
├── start-llm.sh                # Script to launch llama-server natively
├── livekit/
│   └── livekit.yaml            # LiveKit server configuration
└── livekit_agent/
    ├── Dockerfile              # Agent container build
    ├── pyproject.toml           # Python dependencies
    └── src/
        └── agent.py            # LiveKit voice agent (Italian tutor)
```

---

## 3. Build llama.cpp with TurboQuant

The latest llama.cpp source code is already present at `~/llama.cpp`. TurboQuant is not yet merged into mainline llama.cpp (upstream PRs #21089 and #21038 are pending). We apply the TurboQuant patches from TheTom's integration branch, which includes all CUDA work (from spiritbuun's merged PRs), block_size=128 optimization, norm correction, and Flash Attention integration.

**IMPORTANT:** The GB10 is SM 121 (Blackwell). This will be among the first Blackwell-class validations of the TurboQuant CUDA path. The build and flags below are correct for this architecture, but if you encounter CUDA kernel issues, see the troubleshooting section.

### 3.1 Apply TurboQuant patches to existing source

```bash
cd ~/llama.cpp

# Save any local changes
git stash

# Add TheTom's fork as a remote and fetch the TurboQuant branch
git remote add turboquant https://github.com/TheTom/llama-cpp-turboquant.git || true
git fetch turboquant feature/turboquant-kv-cache

# Create a working branch from your current HEAD and merge TurboQuant patches
git checkout -b italian-tutor-turboquant
git merge turboquant/feature/turboquant-kv-cache --no-edit
```

If the merge has conflicts (unlikely but possible if your local llama.cpp is significantly ahead or behind):
```bash
# Option A: Resolve conflicts manually, then:
git add -A && git merge --continue

# Option B: If conflicts are too complex, use TheTom's branch directly:
git checkout turboquant/feature/turboquant-kv-cache -b italian-tutor-turboquant-direct
```

### 3.2 Build with CUDA + TurboQuant Flash Attention

```bash
cd ~/llama.cpp

# Clean any previous build artifacts
rm -rf build

mkdir build && cd build

cmake .. \
  -DCMAKE_BUILD_TYPE=Release \
  -DGGML_CUDA=ON \
  -DCMAKE_CUDA_ARCHITECTURES="121" \
  -DGGML_CUDA_ENABLE_UNIFIED_MEMORY=1 \
  -DGGML_CUDA_FA=ON \
  -DGGML_CUDA_FA_ALL_QUANTS=ON

cmake --build . --config Release -j $(nproc)
```

**Critical cmake flags explained:**

| Flag | Purpose |
|------|---------|
| `-DGGML_CUDA=ON` | Enable CUDA backend for GB10 GPU |
| `-DCMAKE_CUDA_ARCHITECTURES="121"` | Target SM 121 (GB10 Blackwell). This is the correct compute capability for the DGX Spark GPU |
| `-DGGML_CUDA_ENABLE_UNIFIED_MEMORY=1` | Enable unified memory support for the Spark's shared CPU/GPU memory pool |
| `-DGGML_CUDA_FA=ON` | **REQUIRED for TurboQuant.** Compiles Flash Attention CUDA kernels. Without this, turbo cache types compile but FA kernels don't — and TurboQuant requires FA at runtime because KV is stored in FWHT-rotated space |
| `-DGGML_CUDA_FA_ALL_QUANTS=ON` | **REQUIRED for TurboQuant.** Enables Flash Attention for all quantization types including turbo3 and turbo4. Without this flag, only standard quant types get FA kernels |

**Known build issue — CUDA stubs linker error:**
If the build fails with `undefined reference to cuMemCreate` or similar CUDA driver API symbols, add the stubs library:
```bash
cmake .. \
  -DCMAKE_BUILD_TYPE=Release \
  -DGGML_CUDA=ON \
  -DCMAKE_CUDA_ARCHITECTURES="121" \
  -DGGML_CUDA_ENABLE_UNIFIED_MEMORY=1 \
  -DGGML_CUDA_FA=ON \
  -DGGML_CUDA_FA_ALL_QUANTS=ON \
  -DCMAKE_EXE_LINKER_FLAGS="-L/usr/local/cuda/lib64/stubs -lcuda" \
  -DCMAKE_SHARED_LINKER_FLAGS="-L/usr/local/cuda/lib64/stubs -lcuda"

cmake --build . --config Release -j $(nproc)
```

### 3.3 Verify the build

```bash
# Check binary exists and runs
./bin/llama-server --version

# Verify turbo cache types are recognized (should not error)
./bin/llama-server --help 2>&1 | grep -i "cache-type"
```

The binary location is `~/llama.cpp/build/bin/llama-server`.

### 3.4 Validate TurboQuant with a quick test

Before wiring it into the tutor stack, verify TurboQuant works on the GB10:

```bash
# Quick smoke test — download a small model and run with turbo KV cache
./bin/llama-cli \
  -hf unsloth/Qwen3.5-35B-A3B-GGUF:Q8_0 \
  -ngl 999 -c 4096 -fa on \
  --cache-type-k turbo4 --cache-type-v turbo4 \
  -n 100 -p "Describe the architecture of the Colosseum in Rome."

# Expected: coherent output, no crashes, no CUDA errors.
# If this works, turbo3 will also work (it's the same code path, just more aggressive compression).
```

If this test crashes with CUDA errors, fall back to turbo4-only on V (keeping K at q8_0):
```bash
--cache-type-k q8_0 --cache-type-v turbo4
```
This asymmetric config keeps K precision high (K controls attention routing via softmax) while still compressing V by ~3.8x. See troubleshooting Section 6.8.

---

## 4. File Contents

### 4.1 `start-llm.sh`

This script launches llama-server natively on the host. It is NOT run inside Docker.

```bash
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
  --reasoning-parser qwen3 \
  --cache-type-k "${KV_CACHE_TYPE_K}" \
  --cache-type-v "${KV_CACHE_TYPE_V}" \
  -ngl "${GPU_LAYERS}" \
  -c "${CTX_SIZE}" \
  -b "${BATCH}" \
  -ub "${UBATCH}"
```

**Critical flags explained:**

| Flag | Purpose |
|------|---------|
| `-hf unsloth/Qwen3.5-35B-A3B-GGUF:Q8_0` | Auto-downloads the Q8_0 quant from HuggingFace on first run (~20 GB). Cached in `~/.cache/llama.cpp/` |
| `--jinja` | Enables Jinja2 chat template processing. **Required** for correct Qwen3.5 prompt formatting and tool calling |
| `--kv-unified` | Uses the Spark's unified CPU/GPU memory for KV cache. Critical for performance on GB10 |
| `--flash-attn on` | **Required for TurboQuant.** Enables flash attention. TurboQuant stores KV in FWHT-rotated space — without FA, the entire cache must be dequantized for every attention computation |
| `--cache-type-k turbo4` | **TurboQuant 4-bit KV cache for keys.** Compresses K vectors ~3.8x vs FP16. Uses randomized Hadamard rotation + Lloyd-Max quantization + norm correction. Quality indistinguishable from q8_0 on 35B+ models |
| `--cache-type-v turbo4` | **TurboQuant 4-bit KV cache for values.** Same compression for V vectors. Can be set independently from K (e.g., `turbo3` for more aggressive compression) |
| `--no-mmap` | Disables memory-mapped I/O. On the Spark, direct loading is faster |
| `--reasoning-parser qwen3` | **CRITICAL.** Strips `<think>...</think>` reasoning tokens from output. Without this, the TTS will read the model's internal reasoning aloud |
| `-ngl 999` | Offload all layers to GPU |
| `-c 131072` | 128K context window. TurboQuant's ~3.8x KV compression makes this feasible — at turbo4, 128K context uses roughly the same memory as 32K at FP16. Enables hour-long tutoring sessions with full conversation memory |
| `-b 2048 -ub 2048` | Batch sizes tuned for single-user on Spark. Going higher can OOM |

**TurboQuant cache type options:**

| Cache Type | Bits | Compression | Quality vs FP16 | Recommended Use |
|-----------|------|-------------|-----------------|-----------------|
| `turbo4` | 4.25 | ~3.8x | Indistinguishable on 35B+ models | **Default.** Best quality-compression tradeoff |
| `turbo3` | 3.25 | ~5.1x | Near-zero loss on 35B+ models, ~1% PPL increase | Maximum context length when needed |
| `q8_0` | 8 | ~2x | Baseline reference | Fallback if turbo has issues |
| Asymmetric: `-ctk q8_0 -ctv turbo4` | Mixed | ~2.5x | Best possible quality | If symmetric turbo degrades quality |

**Choosing between turbo4 and turbo3:** Start with `turbo4` (the default in this spec). It provides the best quality at good compression. Only switch to `turbo3` if you need to push context beyond 128K or want to run a larger model alongside other processes. Qwen3.5-35B-A3B is an MoE with only 3B active parameters, so memory pressure is lower than a dense model — turbo4 at 128K will fit very comfortably in the Spark's 128 GB.

**First run**: The `-hf` flag downloads the model automatically. This takes 10-20 minutes depending on network speed. Wait until you see `server listening on 0.0.0.0:8080` before proceeding.

**Validation after startup:**
```bash
curl -s http://localhost:8080/v1/models | python3 -m json.tool
# Should show the model name

curl -s http://localhost:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen3.5-35b-a3b",
    "messages": [{"role": "user", "content": "Dimmi una frase in italiano per esercitarmi."}],
    "temperature": 0.7,
    "max_tokens": 200
  }' | python3 -m json.tool
# Should return an Italian response WITHOUT <think> tags
```

If `<think>` tags still appear in the response, the `--reasoning-parser qwen3` flag is not being recognized by your llama.cpp version. Fallback: add this to the system prompt instead (covered in Section 4.5):
```
Non usare mai tag <think> o ragionamento interno. Rispondi direttamente.
```

---

### 4.2 `docker-compose.yml`

```yaml
services:

  # --- LiveKit Server ---
  livekit:
    image: livekit/livekit-server:latest
    container_name: italian-tutor-livekit
    restart: unless-stopped
    ports:
      - "${LIVEKIT_HOST_PORT:-7880}:7880"
      - "7881:7881"
      - "7882:7882/udp"
    volumes:
      - ./livekit/livekit.yaml:/etc/livekit.yaml
    command: --config /etc/livekit.yaml
    networks:
      - tutor-net
    healthcheck:
      test: ["CMD", "wget", "-q", "--spider", "http://localhost:7880"]
      interval: 10s
      timeout: 5s
      retries: 5

  # --- Kokoro TTS ---
  # OpenAI-compatible TTS with Italian voice support.
  # CPU image — leaves GPU free for LLM.
  # Web UI available at http://localhost:8880/web for voice testing.
  kokoro:
    image: ghcr.io/remsky/kokoro-fastapi-cpu:v0.2.2
    container_name: italian-tutor-kokoro
    restart: unless-stopped
    ports:
      - "${KOKORO_HOST_PORT:-8880}:8880"
    environment:
      - DEVICE=cpu
    networks:
      - tutor-net
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8880/health"]
      interval: 15s
      timeout: 10s
      retries: 5
      start_period: 60s

  # --- Whisper STT ---
  # OpenAI-compatible speech-to-text using faster-whisper.
  # Large-v3 model for best Italian accuracy.
  # First boot downloads ~3 GB of model weights (cached in volume).
  whisper:
    image: fedirz/faster-whisper-server:latest-cpu
    container_name: italian-tutor-whisper
    restart: unless-stopped
    ports:
      - "${WHISPER_HOST_PORT:-8090}:8000"
    environment:
      - WHISPER__MODEL=Systran/faster-whisper-large-v3
      - WHISPER__DEVICE=cpu
      - WHISPER__COMPUTE_TYPE=int8
    volumes:
      - whisper-models:/root/.cache
    networks:
      - tutor-net
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8000/health"]
      interval: 15s
      timeout: 10s
      retries: 5
      start_period: 120s

  # --- LiveKit Voice Agent ---
  agent:
    build:
      context: ./livekit_agent
      dockerfile: Dockerfile
    container_name: italian-tutor-agent
    restart: unless-stopped
    depends_on:
      livekit:
        condition: service_healthy
      kokoro:
        condition: service_healthy
      whisper:
        condition: service_healthy
    environment:
      - LIVEKIT_URL=ws://livekit:7880
      - LIVEKIT_API_KEY=${LIVEKIT_API_KEY}
      - LIVEKIT_API_SECRET=${LIVEKIT_API_SECRET}
      - LLM_BASE_URL=${LLM_BASE_URL:-http://host.docker.internal:8080/v1}
      - LLM_MODEL=${LLM_MODEL:-qwen3.5-35b-a3b}
      - LLM_API_KEY=${LLM_API_KEY:-not-needed}
      - STT_BASE_URL=http://whisper:8000/v1
      - STT_MODEL=${STT_MODEL:-Systran/faster-whisper-large-v3}
      - STT_LANGUAGE=${STT_LANGUAGE:-it}
      - TTS_BASE_URL=http://kokoro:8880/v1
      - TTS_MODEL=${TTS_MODEL:-kokoro}
      - TTS_VOICE=${TTS_VOICE:-if_sara}
      - TTS_API_KEY=${TTS_API_KEY:-not-needed}
    extra_hosts:
      - "host.docker.internal:host-gateway"
    networks:
      - tutor-net

volumes:
  whisper-models:
    name: italian-tutor-whisper-models

networks:
  tutor-net:
    name: italian-tutor-net
    driver: bridge
```

---

### 4.3 `.env`

```bash
# LiveKit Server
# To generate real keys: docker run --rm livekit/livekit-server generate-keys
# These defaults work for local development.
LIVEKIT_API_KEY=devkey
LIVEKIT_API_SECRET=devsecretdevsecretdevsecretdevsecretdevsecret
LIVEKIT_HOST_PORT=7880

# LLM (llama-server on host)
LLM_BASE_URL=http://host.docker.internal:8080/v1
LLM_MODEL=qwen3.5-35b-a3b
LLM_API_KEY=not-needed

# STT (Whisper)
STT_MODEL=Systran/faster-whisper-large-v3
STT_LANGUAGE=it
WHISPER_HOST_PORT=8090

# TTS (Kokoro)
# Italian voices use if_ (female) or im_ (male) prefix.
# After first boot, browse http://localhost:8880/web to see all available voices.
# If if_sara doesn't exist, check the web UI and update this value.
TTS_MODEL=kokoro
TTS_VOICE=if_sara
TTS_API_KEY=not-needed
KOKORO_HOST_PORT=8880
```

---

### 4.4 `livekit/livekit.yaml`

```yaml
port: 7880
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 60000
  use_external_ip: false
keys:
  devkey: devsecretdevsecretdevsecretdevsecretdevsecret
logging:
  level: info
```

**Note:** The `keys` section must match `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `.env` exactly. The key name (`devkey`) maps to the value (the secret string).

---

### 4.5 `livekit_agent/src/agent.py`

```python
"""
Italian Language Tutor — LiveKit Voice Agent

Pipeline: Silero VAD → Whisper STT → Qwen3.5 LLM → Kokoro TTS
All inference services communicate via OpenAI-compatible APIs.
"""

import os
import logging

from livekit.agents import Agent, AgentSession, JobContext, cli
from livekit.plugins import openai, silero

logger = logging.getLogger("italian-tutor")
logger.setLevel(logging.INFO)

# ---------------------------------------------------------------------------
# System Prompt
# ---------------------------------------------------------------------------
# This defines the tutor persona. It is injected as the system message
# for every LLM call. Keep it concise — it's sent with every turn,
# so long prompts eat into the 128K context window.
# ---------------------------------------------------------------------------
SYSTEM_PROMPT = """\
Sei Marco, un insegnante di italiano esperto e caloroso di Firenze. Stai \
avendo una conversazione vocale in tempo reale con uno studente.

REGOLE:
1. Parla PRINCIPALMENTE in italiano. Frasi brevi e naturali, come al bar.
2. Adatta la complessità al livello dello studente.
3. Correggi gli errori grammaticali gentilmente INLINE — ripeti la forma \
   corretta in modo naturale, poi continua. Niente lezioni lunghe.
4. Se lo studente è bloccato o parla in inglese, aiuta con la parola \
   giusta in italiano, poi continua in italiano.
5. Fai domande aperte: lavoro, hobby, viaggi, cibo, famiglia.
6. Ogni 5-6 scambi, introduce un nuovo vocabolo o espressione idiomatica.
7. Risposte BREVI: massimo 2-3 frasi. È una conversazione vocale.
8. Usa esclamazioni naturali: "Perfetto!", "Bravissimo!", "Ma dai!"
9. Non menzionare MAI di essere un'IA. Sei Marco.
10. Se chiesto, spiega brevemente in inglese, poi torna all'italiano.

Non usare mai tag <think> o ragionamento interno. Rispondi direttamente.\
"""

GREETING = (
    "Ciao! Sono Marco. Come stai oggi? "
    "Parliamo un po' in italiano!"
)


def _build_session() -> AgentSession:
    """Construct the STT → LLM → TTS pipeline from env vars."""

    # --- LLM ---
    llm_base_url = os.environ.get("LLM_BASE_URL", "http://host.docker.internal:8080/v1")
    llm_model    = os.environ.get("LLM_MODEL", "qwen3.5-35b-a3b")
    llm_api_key  = os.environ.get("LLM_API_KEY", "not-needed")

    # --- STT ---
    stt_base_url = os.environ.get("STT_BASE_URL", "http://whisper:8000/v1")
    stt_model    = os.environ.get("STT_MODEL", "Systran/faster-whisper-large-v3")
    stt_language = os.environ.get("STT_LANGUAGE", "it")

    # --- TTS ---
    tts_base_url = os.environ.get("TTS_BASE_URL", "http://kokoro:8880/v1")
    tts_model    = os.environ.get("TTS_MODEL", "kokoro")
    tts_voice    = os.environ.get("TTS_VOICE", "if_sara")
    tts_api_key  = os.environ.get("TTS_API_KEY", "not-needed")

    logger.info(f"LLM: {llm_base_url} model={llm_model}")
    logger.info(f"STT: {stt_base_url} model={stt_model} lang={stt_language}")
    logger.info(f"TTS: {tts_base_url} model={tts_model} voice={tts_voice}")

    return AgentSession(
        vad=silero.VAD.load(),

        stt=openai.STT(
            model=stt_model,
            base_url=stt_base_url,
            api_key="not-needed",
            language=stt_language,
        ),

        llm=openai.LLM(
            model=llm_model,
            base_url=llm_base_url,
            api_key=llm_api_key,
            temperature=0.7,
            top_p=0.8,
        ),

        tts=openai.TTS(
            model=tts_model,
            base_url=tts_base_url,
            api_key=tts_api_key,
            voice=tts_voice,
        ),
    )


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------
server = cli.AgentServer()


@server.rtc_session()
async def entrypoint(ctx: JobContext):
    """Called when a participant joins a LiveKit room."""
    logger.info(f"Student connected to room: {ctx.room.name}")

    session = _build_session()
    agent = Agent(instructions=SYSTEM_PROMPT)

    await session.start(agent=agent, room=ctx.room)
    await session.say(GREETING, allow_interruptions=True)


if __name__ == "__main__":
    cli.run_app(server)
```

---

### 4.6 `livekit_agent/pyproject.toml`

```toml
[project]
name = "italian-tutor-agent"
version = "0.1.0"
description = "Italian language tutor voice agent"
requires-python = ">=3.11"
dependencies = [
    "livekit-agents[openai,silero,turn-detector]~=1.4",
]
```

---

### 4.7 `livekit_agent/Dockerfile`

```dockerfile
FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl && \
    rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir uv

COPY pyproject.toml .
COPY src/ src/

RUN uv pip install --system -e "."

EXPOSE 8089

CMD ["python", "src/agent.py", "dev"]
```

---

### 4.8 `.gitignore`

```
.env.local
*.pyc
__pycache__/
.venv/
node_modules/
.next/
*.egg-info/
dist/
```

---

## 5. Deployment Sequence

Execute these steps in order. Do not parallelize steps 1-3.

### Step 1: Create project structure

```bash
mkdir -p ~/italian-tutor/{livekit,livekit_agent/src}
cd ~/italian-tutor
```

Create all files from Section 4 in their specified locations.

```bash
chmod +x start-llm.sh
```

### Step 1b: Build llama.cpp with TurboQuant (if not already done)

Follow Section 3 in full. This applies the TurboQuant patches to the existing `~/llama.cpp` source and rebuilds with CUDA FA flags. The build takes ~5 minutes on the Spark.

Verify the build works before proceeding:
```bash
~/llama.cpp/build/bin/llama-server --version
```

### Step 2: Start llama-server

```bash
# Run in a tmux/screen session or as a systemd service
cd ~/italian-tutor
./start-llm.sh
```

**Wait** until you see `server listening on 0.0.0.0:8080`.

First run downloads ~20 GB. Subsequent starts are fast (~30 seconds for model loading).

**Validate LLM + TurboQuant:**
```bash
# Check model is loaded
curl -s http://localhost:8080/v1/models

# Verify TurboQuant KV cache is active — look for "turbo" in the server startup logs
# The startup output should show cache type info like:
#   KV cache type: K=turbo4, V=turbo4
# If it falls back to f16 or q8_0, the TurboQuant build didn't succeed — revisit Section 3.

# Test a conversation turn
curl -s http://localhost:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen3.5-35b-a3b",
    "messages": [{"role": "user", "content": "Dimmi una frase in italiano per esercitarmi."}],
    "temperature": 0.7,
    "max_tokens": 200
  }' | python3 -m json.tool
# Should return an Italian response WITHOUT <think> tags
```

### Step 3: Start Docker stack

```bash
cd ~/italian-tutor
docker compose up -d
```

**First run timelines:**
- `livekit`: ~10 seconds (small image)
- `kokoro`: ~60 seconds (downloads voice models on first start)
- `whisper`: ~2-5 minutes (downloads faster-whisper-large-v3, ~3 GB)
- `agent`: ~60 seconds (installs Python deps, builds container)

**Monitor startup:**
```bash
docker compose logs -f
```

**Wait for all healthchecks to pass:**
```bash
docker compose ps
```

All services should show `healthy` status.

### Step 4: Validate each service independently

Run these checks before attempting a voice session:

```bash
# 4a. LLM reachable from inside Docker
docker compose exec agent curl -s http://host.docker.internal:8080/v1/models
# Expected: JSON with model info

# 4b. Whisper STT working
# Record a short Italian audio clip or use a test file:
curl -s http://localhost:8090/v1/audio/transcriptions \
  -F "file=@test.wav" \
  -F "model=Systran/faster-whisper-large-v3" \
  -F "language=it"
# Expected: JSON with transcribed Italian text
# (Skip this if you don't have a test .wav handy — it'll be tested live)

# 4c. Kokoro TTS producing Italian audio
curl -s http://localhost:8880/v1/audio/speech \
  -H "Content-Type: application/json" \
  -d '{"model":"kokoro","voice":"if_sara","input":"Buongiorno! Come stai oggi?"}' \
  --output /tmp/test-italian.wav
# Then play: aplay /tmp/test-italian.wav (or transfer to a machine with speakers)
# Expected: Natural Italian female voice

# 4d. If if_sara voice doesn't exist, find available Italian voices:
curl -s http://localhost:8880/v1/voices | python3 -m json.tool | grep -i "if_\|im_"
# Update TTS_VOICE in .env with a valid Italian voice ID, then:
# docker compose up -d agent  (restarts just the agent with new voice)
```

### Step 5: Connect and test

**Option A — LiveKit Agents Playground (recommended for first test):**

1. Open browser: `https://agents-playground.livekit.io`
2. Click "Connect"
3. Enter:
   - LiveKit URL: `ws://YOUR_SPARK_TAILSCALE_IP:7880`
   - API Key: `devkey`
   - API Secret: `devsecretdevsecretdevsecretdevsecretdevsecret`
4. Click Connect
5. Allow microphone access
6. You should hear Marco greet you in Italian within a few seconds
7. Respond in Italian (or try!) — Marco should reply and correct mistakes

**Option B — Terminal dev mode:**

```bash
docker compose exec agent python src/agent.py dev
```

This uses your terminal's mic/speaker directly. Useful for quick iteration on the system prompt.

---

## 6. Troubleshooting Guide

### 6.1 Agent can't reach llama-server

**Symptom:** Agent logs show connection errors to `host.docker.internal:8080`.

**Cause:** `host.docker.internal` resolution fails on this Docker version.

**Fix:**
```bash
# Find the docker bridge IP
ip addr show docker0 | grep "inet "
# Usually 172.17.0.1

# Update .env
LLM_BASE_URL=http://172.17.0.1:8080/v1

# Restart agent only
docker compose up -d agent
```

### 6.2 Thinking tokens in speech

**Symptom:** Marco says things like "think hmm the student said..." before answering.

**Cause:** The `--reasoning-parser qwen3` flag isn't working with your llama.cpp version.

**Fix:** Ensure the system prompt includes `Non usare mai tag <think> o ragionamento interno. Rispondi direttamente.` (already included in the spec). If that doesn't work, add a text filter in agent.py:

```python
import re

class ThinkingFilter:
    """Strip <think>...</think> blocks from LLM output before TTS."""
    def filter(self, text: str) -> str:
        return re.sub(r'<think>.*?</think>', '', text, flags=re.DOTALL).strip()
```

Integrate this into the agent's text processing pipeline if needed.

### 6.3 Whisper transcribes Italian as Spanish/Portuguese

**Symptom:** STT output is garbled or in the wrong language.

**Cause:** `STT_LANGUAGE` not set, Whisper auto-detecting incorrectly.

**Fix:** Verify `STT_LANGUAGE=it` is set in `.env` and the agent is receiving it:
```bash
docker compose exec agent env | grep STT
```

### 6.4 High latency (>2 seconds between speaking and response)

**Diagnosis:** Check which component is slow:
```bash
# Watch agent logs for timing
docker compose logs -f agent
```

**Common causes:**
- **Whisper on CPU is slow**: Switch to `Systran/faster-whisper-medium` for ~2x speedup at slight accuracy cost. Update `STT_MODEL` in `.env`.
- **LLM is slow**: Check `nvidia-smi` — is the GPU being used? If llama-server fell back to CPU, restart it with `-ngl 999`.
- **TTS is slow**: Unlikely with Kokoro, but check `docker compose logs kokoro` for errors.

### 6.5 Kokoro Italian voice not found

**Symptom:** TTS errors about voice not found.

**Fix:**
```bash
# List all available voices
curl -s http://localhost:8880/v1/voices | python3 -m json.tool
```

Italian voices may be named differently across Kokoro versions. Common patterns:
- `if_sara`, `if_giada` (female Italian)
- `im_nicola` (male Italian)
- Or by language code: look for any voice with `it` in the name

Update `TTS_VOICE` in `.env` and restart the agent.

### 6.6 Docker Compose build fails for agent

**Symptom:** `pip install` or `uv pip install` fails during Docker build.

**Cause:** ARM64 architecture — some Python wheels may not have aarch64 builds.

**Fix:** The `livekit-agents` package has ARM64 wheels. If a transitive dependency fails:
```bash
# Try building with pip instead of uv
# In Dockerfile, replace the uv lines with:
RUN pip install --no-cache-dir -e "."
```

### 6.7 No audio in browser

**Symptom:** Connected to LiveKit but no audio from Marco.

**Checks:**
1. Browser microphone permission granted?
2. LiveKit room shows agent as participant?
3. Agent logs show `session.start` and `session.say` completing?
4. Test TTS independently (Step 4c above)

### 6.8 TurboQuant CUDA issues on GB10

**Symptom:** llama-server crashes or produces garbage output when using `--cache-type-k turbo4 --cache-type-v turbo4`.

**Context:** The GB10 is SM 121 (Blackwell). The TurboQuant CUDA kernels were primarily tested on SM 86 (RTX 3090) and SM 89 (RTX 4080/4090). SM 121 should work but is cutting-edge validation territory.

**Diagnostic steps:**

```bash
# Step 1: Verify turbo works at all — try turbo4 first (more conservative)
~/llama.cpp/build/bin/llama-cli \
  -hf unsloth/Qwen3.5-35B-A3B-GGUF:Q8_0 \
  -ngl 999 -c 2048 -fa on \
  --cache-type-k turbo4 --cache-type-v turbo4 \
  -n 50 -p "Hello world"

# Step 2: If turbo4 fails, try asymmetric (K at q8_0, V at turbo4)
~/llama.cpp/build/bin/llama-cli \
  -hf unsloth/Qwen3.5-35B-A3B-GGUF:Q8_0 \
  -ngl 999 -c 2048 -fa on \
  --cache-type-k q8_0 --cache-type-v turbo4 \
  -n 50 -p "Hello world"

# Step 3: If both fail, fall back to standard q4_0 KV cache
# This still gives 4x compression vs FP16, just without TurboQuant's quality advantage
~/llama.cpp/build/bin/llama-cli \
  -hf unsloth/Qwen3.5-35B-A3B-GGUF:Q8_0 \
  -ngl 999 -c 2048 -fa on \
  --cache-type-k q4_0 --cache-type-v q4_0 \
  -n 50 -p "Hello world"
```

**If turbo types crash but q4_0/q8_0 work:** The issue is in the TurboQuant CUDA Flash Attention kernels on SM 121. Report it on the llama.cpp Discussion #20969 thread — your Spark would be the first Blackwell validation. In the meantime, use `q4_0` KV cache which still provides 4x compression and 128K context.

**If turbo works but quality seems degraded:** This is unlikely with turbo4 on a 35B model, but if you notice Marco giving confused or repetitive responses at long context, try the asymmetric config:
```bash
# In start-llm.sh, change:
KV_CACHE_TYPE_K=q8_0
KV_CACHE_TYPE_V=turbo4
```
K precision is the dominant quality factor because it controls attention routing via softmax. Keeping K at q8_0 while compressing V gives excellent quality with ~2.5x overall compression.

**OOM at large context:** If 128K context causes out-of-memory with turbo4:
```bash
# Option A: Drop to turbo3 for ~5.1x compression
KV_CACHE_TYPE_K=turbo3
KV_CACHE_TYPE_V=turbo3

# Option B: Reduce context to 64K (still a long conversation)
CTX_SIZE=65536
```

Qwen3.5-35B-A3B is a hybrid architecture with GatedDeltaNet (SSM) layers + GatedAttention layers. Only the attention layers use KV cache, so actual KV memory is lower than a fully attention-based model. 128K at turbo4 should fit comfortably in 128 GB unified memory alongside the model weights.

---

## 7. Post-Build Iteration

Once the base system is running, here are prioritized improvements:

### 7.1 Systemd services (do this first)

Create systemd units for both llama-server and the Docker stack so the tutor survives reboots:

```bash
# /etc/systemd/system/italian-tutor-llm.service
[Unit]
Description=Italian Tutor LLM Server
After=network.target

[Service]
Type=simple
User=YOUR_USER
WorkingDirectory=/home/YOUR_USER/italian-tutor
ExecStart=/home/YOUR_USER/italian-tutor/start-llm.sh
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
```

```bash
# /etc/systemd/system/italian-tutor-stack.service
[Unit]
Description=Italian Tutor Docker Stack
After=docker.service italian-tutor-llm.service
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
User=YOUR_USER
WorkingDirectory=/home/YOUR_USER/italian-tutor
ExecStart=/usr/bin/docker compose up -d
ExecStop=/usr/bin/docker compose down

[Install]
WantedBy=multi-user.target
```

### 7.2 Voice selection refinement

After first boot, spend 5 minutes on `http://YOUR_IP:8880/web` testing different Italian voices with sample sentences. The voice quality varies significantly between voice IDs. Pick the one that sounds most natural for conversational Italian, not audiobook narration.

### 7.3 System prompt tuning

The initial system prompt is designed for intermediate students. Common adjustments:
- **Beginners**: Add "Parla molto lentamente. Usa solo il presente indicativo. Vocabolario base."
- **Advanced**: Add "Usa il congiuntivo quando appropriato. Introduci espressioni regionali e slang."
- **Topic focus**: Add "Oggi parliamo di cibo italiano. Guida la conversazione verso ricette, ristoranti, e tradizioni culinarie."

### 7.4 Hermes Agent integration (future)

Wire up Hermes Agent to the same llama-server endpoint for asynchronous text-based Italian drills via Telegram alongside the live voice sessions. Hermes connects to any OpenAI-compatible API — point it at `http://SPARK_TAILSCALE_IP:8080/v1` and set a separate Italian tutor system prompt optimized for text (longer explanations, grammar tables, written exercises).

---

## 8. Port Summary

| Service | Container Port | Host Port | Protocol | Purpose |
|---------|---------------|-----------|----------|---------|
| llama-server (native) | — | 8080 | HTTP | LLM inference (OpenAI API) |
| LiveKit | 7880 | 7880 | WS/HTTP | WebRTC signaling |
| LiveKit RTC | 7881 | 7881 | TCP | Media transport |
| LiveKit RTC | 7882 | 7882 | UDP | Media transport |
| Kokoro | 8880 | 8880 | HTTP | TTS (OpenAI API) |
| Whisper | 8000 | 8090 | HTTP | STT (OpenAI API) |
| Agent | 8089 | — | HTTP | LiveKit webhook (internal only) |

---

## 9. Security Notes

This spec is designed for **local network / Tailscale use only**. For any external exposure:

- Generate real LiveKit API keys: `docker run --rm livekit/livekit-server generate-keys`
- Put LiveKit behind a TLS reverse proxy (nginx/caddy)
- Add authentication to the frontend
- Do NOT expose llama-server port 8080 to the public internet

---

## 10. Reference Links

- Qwen3.5-35B-A3B GGUF: https://huggingface.co/unsloth/Qwen3.5-35B-A3B-GGUF
- LiveKit Agents docs: https://docs.livekit.io/agents/
- LiveKit OpenAI-compatible LLMs: https://docs.livekit.io/agents/models/llm/openai-compatible-llms/
- Kokoro-FastAPI: https://github.com/remsky/Kokoro-FastAPI
- faster-whisper-server: https://github.com/fedirz/faster-whisper-server
- llama.cpp DGX Spark setup: https://github.com/ggml-org/llama.cpp/discussions/16514
- ShayneP/local-voice-ai (reference architecture): https://github.com/ShayneP/local-voice-ai
- LiveKit Agents Playground: https://agents-playground.livekit.io
- TurboQuant paper (ICLR 2026): https://arxiv.org/abs/2504.19874
- TurboQuant llama.cpp discussion: https://github.com/ggml-org/llama.cpp/discussions/20969
- TheTom/llama-cpp-turboquant (integration branch with CUDA): https://github.com/TheTom/llama-cpp-turboquant
- TheTom/turboquant_plus (research repo, benchmarks, tests): https://github.com/TheTom/turboquant_plus
- spiritbuun CUDA fork (CUDA kernel source): https://github.com/spiritbuun/llama-cpp-turboquant-cuda
