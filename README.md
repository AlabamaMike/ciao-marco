# Ciao, Marco!

A real-time Italian language conversation tutor powered by local AI. Speak naturally in Italian (or try to) and Marco — a warm tutor from Florence — responds in Italian, correcting grammar inline and keeping conversation flowing. The entire stack runs on a single NVIDIA DGX Spark with no cloud dependencies.

## Architecture

```
┌──────────────────────────────────────────────────────────────────────────┐
│                           DGX Spark Host                                │
│                                                                         │
│   NATIVE PROCESS (GPU-bound):                                          │
│   ┌─────────────────────────────────────────────┐                      │
│   │  llama-server                               │                      │
│   │  Qwen3.5-35B-A3B (GGUF Q8_0)               │                      │
│   │  128K context, TurboQuant turbo4 KV cache   │                      │
│   │  Port 8080 — OpenAI-compatible /v1 API      │                      │
│   └──────────────┬──────────────────────────────┘                      │
│                  │                                                       │
│   DOCKER COMPOSE STACK:                                                 │
│   ┌──────────────┼──────────────────────────────────────────────┐      │
│   │              │                                               │      │
│   │  ┌───────────▼──────────────┐                                │      │
│   │  │  LiveKit Voice Agent     │    Pipeline:                   │      │
│   │  │  (Python, SDK 1.4)       │    Silero VAD → Whisper STT   │      │
│   │  │  Italian tutor persona   │    → Qwen LLM → Kokoro TTS   │      │
│   │  └──┬──────────┬────────┬───┘                                │      │
│   │     │          │        │                                    │      │
│   │  ┌──▼─────┐ ┌──▼────┐ ┌─▼──────────┐                       │      │
│   │  │Whisper │ │Kokoro │ │ LiveKit    │                        │      │
│   │  │STT     │ │TTS    │ │ Server    │                        │      │
│   │  │:8000   │ │:8880  │ │ :7880     │                        │      │
│   │  │(CPU)   │ │(CPU)  │ │ (WebRTC)  │                        │      │
│   │  └────────┘ └───────┘ └─────┬─────┘                        │      │
│   │                              │                               │      │
│   └──────────────────────────────┼───────────────────────────────┘      │
│                                  │                                       │
│   ┌──────────────────────────────▼───────────────────────────┐          │
│   │  Caddy (TLS reverse proxy, :3000 → :3001, :7443 → :7880)│          │
│   └──────────────────────────────┬───────────────────────────┘          │
│                                  │                                       │
│   ┌──────────────────────────────▼───────────────────────────┐          │
│   │  serve-playground.py (:3001)                             │          │
│   │  API: /token, /suggest, /translate                       │          │
│   │  Static files: web/dist/                                 │          │
│   └──────────────────────────────────────────────────────────┘          │
│                                                                         │
│   ┌──────────────────────────────────────────────────────────┐          │
│   │  React Frontend (Vite + TypeScript)                      │          │
│   │  ├── Landing page (connect to session)                   │          │
│   │  ├── Live conversation transcript                        │          │
│   │  ├── Audio visualizer with agent state                   │          │
│   │  ├── Translate button (Italian → English)                │          │
│   │  └── AI-generated suggested phrases                      │          │
│   └──────────────────────────────────────────────────────────┘          │
└──────────────────────────────────────────────────────────────────────────┘
```

### Data Flow

1. **Student speaks** into the browser microphone via WebRTC
2. **Silero VAD** detects when the student stops talking
3. **Whisper Large-v3** (CPU, int8) transcribes the Italian speech
4. **Qwen3.5-35B-A3B** (GPU, 128K context) generates Marco's response
5. **Kokoro TTS** (CPU, Italian voice "if_sara") synthesizes speech
6. **LiveKit** streams audio back to the browser in real time

### Design Decisions

- **LLM runs natively** (not in Docker) to maximize GPU utilization on the GB10 Blackwell chip and leverage unified memory with `--kv-unified`
- **TurboQuant turbo4 KV cache** compresses KV cache ~3.8x, enabling 128K context windows for hour-long tutoring sessions where Marco remembers the full conversation
- **Whisper and Kokoro run on CPU**, leaving the GPU entirely dedicated to LLM inference
- **LiveKit** handles all WebRTC negotiation, TURN/STUN, voice activity detection, and interruption handling

## Features

- **Real-time voice conversation** — talk to Marco like a real person, interrupt him mid-sentence, and he adapts
- **Live transcript** — see the conversation as text in real time as both you and Marco speak
- **Translate button** — tap to see an English translation of Marco's latest message (beginner-friendly)
- **Suggested phrases** — AI-generated Italian phrases you can say next, with English translations
- **Gentle corrections** — Marco corrects grammar inline without breaking conversation flow
- **Long memory** — 128K context window means Marco remembers vocabulary and corrections from earlier in the session

## Prerequisites

- NVIDIA DGX Spark (or similar ARM + Blackwell GPU setup)
- Docker and Docker Compose v2
- llama.cpp built with TurboQuant patches (see `ITALIAN-TUTOR-SPEC.md` Section 3)
- Caddy (for TLS reverse proxy)
- Node.js 18+ (for building the frontend)

## Quick Start

### 1. Start the LLM server

```bash
./start-llm.sh
```

This launches `llama-server` natively with Qwen3.5-35B-A3B, 128K context, and TurboQuant turbo4 KV cache compression. Wait for it to finish loading the model before proceeding.

### 2. Start the Docker services

```bash
docker compose up -d
```

This brings up LiveKit, Whisper STT, Kokoro TTS, and the voice agent. The agent waits for Whisper and Kokoro health checks before starting.

### 3. Build the frontend

```bash
cd web && npm install && npm run build && cd ..
```

### 4. Start the API server

```bash
python3 serve-playground.py
```

Serves the frontend and API endpoints (token generation, phrase suggestions, translation) on port 3001.

### 5. Start Caddy

```bash
caddy run
```

Provides TLS termination and proxies `:3000` to the API server and `:7443` to LiveKit.

### 6. Open the app

Navigate to `https://<your-host>:3000` in your browser. Click **Start Conversation** and allow microphone access.

## Project Structure

```
ciao-marco/
├── docker-compose.yml          # LiveKit, Whisper, Kokoro, Agent containers
├── Caddyfile                   # TLS reverse proxy configuration
├── serve-playground.py         # API server (/token, /suggest, /translate)
├── start-llm.sh                # Native llama-server launch script
├── ITALIAN-TUTOR-SPEC.md       # Detailed build specification
├── CLAUDE.md                   # Frontend design constraints
├── livekit/
│   └── livekit.yaml            # LiveKit server configuration
├── livekit_agent/
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── src/
│       └── agent.py            # Voice agent (Marco persona + pipeline)
└── web/                        # React frontend (Vite + TypeScript)
    └── src/
        ├── App.tsx             # LiveKit room connection and state
        └── components/
            ├── LandingPage.tsx       # Welcome screen
            ├── AuraSection.tsx       # Audio visualizer + agent status
            ├── TranscriptSection.tsx  # Live transcript + translate
            └── SuggestedPhrases.tsx   # AI phrase suggestions
```

## Tech Stack

| Layer | Technology | Role |
|-------|-----------|------|
| LLM | Qwen3.5-35B-A3B (Q8_0 GGUF) | Conversation intelligence |
| LLM Server | llama.cpp + TurboQuant | GPU inference, 128K context |
| STT | Whisper Large-v3 (faster-whisper, CPU) | Italian speech recognition |
| TTS | Kokoro 82M (CPU, voice "if_sara") | Italian speech synthesis |
| VAD | Silero VAD | Voice activity detection |
| WebRTC | LiveKit Server + Agents SDK 1.4 | Real-time audio transport |
| Frontend | React 19, Vite, TypeScript, Tailwind CSS, shadcn/ui | Browser UI |
| API Server | Python stdlib (http.server) | Token gen, suggestions, translation |
| Reverse Proxy | Caddy | TLS termination |

## Environment Variables

The Docker Compose stack reads from `.env`:

| Variable | Default | Description |
|----------|---------|-------------|
| `LIVEKIT_API_KEY` | — | LiveKit API key |
| `LIVEKIT_API_SECRET` | — | LiveKit API secret |
| `LLM_BASE_URL` | `http://host.docker.internal:8080/v1` | LLM server endpoint |
| `LLM_MODEL` | `qwen3.5-35b-a3b` | Model name |
| `STT_MODEL` | `Systran/faster-whisper-large-v3` | Whisper model |
| `STT_LANGUAGE` | `it` | Speech recognition language |
| `TTS_VOICE` | `if_sara` | Kokoro voice ID |
| `KOKORO_HOST_PORT` | `8880` | Kokoro host port mapping |
| `WHISPER_HOST_PORT` | `8090` | Whisper host port mapping |

## License

MIT
