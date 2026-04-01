import { useCallback, useEffect, useRef, useState } from 'react';
import type { TranscriptMessage } from './TranscriptSection';

interface Suggestion {
  italian: string;
  english: string;
}

interface SuggestedPhrasesProps {
  messages: TranscriptMessage[];
}

const DEFAULT_SUGGESTIONS: Suggestion[] = [
  { italian: 'Ciao Marco, come stai?', english: 'Hi Marco, how are you?' },
  { italian: 'Puoi ripetere, per favore?', english: 'Can you repeat, please?' },
  { italian: 'Come si dice "..." in italiano?', english: 'How do you say "..." in Italian?' },
  { italian: 'Parliamo di cibo!', english: "Let's talk about food!" },
];

export function SuggestedPhrases({ messages }: SuggestedPhrasesProps) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>(DEFAULT_SUGGESTIONS);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const lastFetchedCount = useRef(0);

  const fetchSuggestions = useCallback(async (msgs: TranscriptMessage[]) => {
    setLoading(true);
    try {
      const recent = msgs.filter((m) => m.isFinal && m.text.trim()).slice(-6).map((m) => ({
        role: m.isAgent ? 'assistant' : 'user',
        content: m.text,
      }));

      const resp = await fetch('/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: recent }),
      });

      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data) && data.length > 0) {
          setSuggestions(data);
        }
      }
    } catch (e) {
      console.error('Failed to fetch suggestions:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const finalMessages = messages.filter((m) => m.isFinal && m.text.trim());
    if (finalMessages.length > lastFetchedCount.current && finalMessages.length >= 2) {
      const lastMsg = finalMessages[finalMessages.length - 1];
      if (lastMsg.isAgent) {
        lastFetchedCount.current = finalMessages.length;
        fetchSuggestions(messages);
      }
    }
  }, [messages, fetchSuggestions]);

  const handleCopy = useCallback((text: string, index: number) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopied(index);
    setTimeout(() => setCopied(null), 2000);
  }, []);

  return (
    <div className="w-[300px] flex flex-col min-h-0 border-l border-border/30 bg-card/30">
      {/* Panel header */}
      <div className="px-5 py-4 border-b border-border/30">
        <div className="flex items-center gap-2">
          <svg className="w-4 h-4 text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M12 18v-5.25m0 0a6.01 6.01 0 001.5-.189m-1.5.189a6.01 6.01 0 01-1.5-.189m3.75 7.478a12.06 12.06 0 01-4.5 0m3.75 2.383a14.406 14.406 0 01-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 10-7.517 0c.85.493 1.509 1.333 1.509 2.316V18" />
          </svg>
          <h2 className="text-sm font-semibold text-foreground/80">
            Try Saying
          </h2>
          {loading && (
            <div className="ml-auto w-3.5 h-3.5 border-[1.5px] border-muted-foreground/20 border-t-primary/60 rounded-full animate-spin" />
          )}
        </div>
      </div>

      {/* Suggestion cards */}
      <div className="flex-1 overflow-y-auto transcript-scroll p-3 space-y-2">
        {suggestions.map((s, i) => (
          <button
            key={`${s.italian}-${i}`}
            onClick={() => handleCopy(s.italian, i)}
            className="w-full text-left p-3.5 rounded-xl bg-secondary/30 hover:bg-secondary/60 border border-border/20 hover:border-primary/20 transition-all group cursor-pointer"
          >
            <p className="text-[13px] font-medium text-foreground/90 group-hover:text-primary transition-colors leading-relaxed">
              &#8220;{s.italian}&#8221;
            </p>
            <p className="text-[11px] text-muted-foreground/50 mt-1.5 flex items-center gap-1">
              {copied === i ? (
                <span className="text-primary flex items-center gap-1">
                  <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                  Copied!
                </span>
              ) : (
                s.english
              )}
            </p>
          </button>
        ))}
      </div>

      {/* Tip */}
      <div className="px-4 py-3 border-t border-border/30">
        <p className="text-[10px] text-muted-foreground/40 text-center">
          Tap a phrase to copy it
        </p>
      </div>
    </div>
  );
}
