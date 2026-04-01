"""
Italian Language Tutor — LiveKit Voice Agent

Pipeline: Silero VAD → Whisper STT → Qwen3.5 LLM → Kokoro TTS
All inference services communicate via OpenAI-compatible APIs.
"""

import os
import logging

import httpx
import openai as openai_client
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, cli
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
11. NON usare mai asterischi, markdown, o formattazione. Questo è parlato, non scritto.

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
            extra_body={"chat_template_kwargs": {"enable_thinking": False}},
        ),

        tts=openai.TTS(
            model="tts-1",
            base_url=tts_base_url,
            api_key=tts_api_key,
            voice=tts_voice,
            client=openai_client.AsyncClient(
                base_url=tts_base_url,
                api_key=tts_api_key,
                timeout=httpx.Timeout(connect=5.0, read=30.0, write=30.0, pool=30.0),
            ),
        ),
    )


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------
server = AgentServer()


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
