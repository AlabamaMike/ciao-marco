import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentState } from '@livekit/components-react';

export interface TranscriptMessage {
  id: string;
  text: string;
  isAgent: boolean;
  isFinal: boolean;
  timestamp: number;
}

interface TranscriptSectionProps {
  agentState: AgentState;
  messages: TranscriptMessage[];
}

export function TranscriptSection({ agentState, messages }: TranscriptSectionProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [translation, setTranslation] = useState<string | null>(null);
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, translation]);

  // Clear translation when Marco sends a new message
  const visibleMessages = messages.filter((m) => m.text.trim());
  const lastAgentMsg = [...visibleMessages].reverse().find((m) => m.isAgent && m.isFinal);

  useEffect(() => {
    if (lastAgentMsg && lastAgentMsg.id !== translatingId) {
      setTranslation(null);
      setTranslatingId(null);
    }
  }, [lastAgentMsg?.id]);

  const handleTranslate = useCallback(async () => {
    if (!lastAgentMsg || loading) return;

    setLoading(true);
    setTranslatingId(lastAgentMsg.id);
    try {
      const resp = await fetch('/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: lastAgentMsg.text }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.translation) {
          setTranslation(data.translation);
        }
      }
    } catch (e) {
      console.error('Translation failed:', e);
    } finally {
      setLoading(false);
    }
  }, [lastAgentMsg, loading]);

  return (
    <div className="w-[340px] flex flex-col min-h-0 border-r border-border/30 bg-card/30">
      {/* Panel header */}
      <div className="px-5 py-4 border-b border-border/30">
        <div className="flex items-center gap-2">
          <svg className="w-4 h-4 text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 01.865-.501 48.172 48.172 0 003.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z" />
          </svg>
          <h2 className="text-sm font-semibold text-foreground/80">
            Conversation
          </h2>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto transcript-scroll px-4 py-4 space-y-4">
        {visibleMessages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center px-4">
            <p className="text-sm text-muted-foreground/60">
              Your conversation with Marco will appear here
            </p>
          </div>
        )}

        {visibleMessages.map((msg) => {
          const isLastAgent = lastAgentMsg?.id === msg.id;
          return (
            <div key={msg.id} className={`flex flex-col gap-1 ${msg.isAgent ? '' : 'items-end'}`}>
              <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/40 px-1">
                {msg.isAgent ? 'Marco' : 'You'}
              </span>
              <div
                className={`px-3.5 py-2.5 rounded-2xl text-[13px] leading-relaxed max-w-[88%] transition-opacity ${
                  msg.isAgent
                    ? 'bg-primary/10 text-primary/90 rounded-tl-md'
                    : 'bg-secondary text-secondary-foreground rounded-tr-md'
                } ${!msg.isFinal ? 'opacity-50' : 'opacity-100'}`}
              >
                {msg.text}
              </div>
              {/* Translation for the latest agent message */}
              {isLastAgent && msg.isFinal && (
                <>
                  {translation && translatingId === msg.id ? (
                    <div className="px-3.5 py-2 rounded-xl text-[12px] leading-relaxed max-w-[88%] bg-muted/40 text-muted-foreground border border-border/20">
                      {translation}
                    </div>
                  ) : (
                    <button
                      onClick={handleTranslate}
                      disabled={loading}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] text-muted-foreground/50 hover:text-primary/70 hover:bg-primary/5 transition-colors w-fit cursor-pointer disabled:opacity-50"
                    >
                      {loading ? (
                        <div className="w-3 h-3 border-[1.5px] border-muted-foreground/20 border-t-primary/60 rounded-full animate-spin" />
                      ) : (
                        <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M10.5 21l5.25-11.25L21 21m-9-3h7.5M3 5.621a48.474 48.474 0 016-.371m0 0c1.12 0 2.233.038 3.334.114M9 5.25V3m3.334 2.364V3M3 11.25h4.5m0 0a14.842 14.842 0 014.278 6.153M7.5 11.25a14.841 14.841 0 01-1.635-3.068M12.75 11.25h4.5" />
                        </svg>
                      )}
                      Translate
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}

        {agentState === 'thinking' && (
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/40 px-1">
              Marco
            </span>
            <div className="bg-primary/10 rounded-2xl rounded-tl-md px-4 py-3 inline-flex gap-1.5 w-fit">
              <span className="w-1.5 h-1.5 bg-primary/40 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-1.5 h-1.5 bg-primary/40 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1.5 h-1.5 bg-primary/40 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
