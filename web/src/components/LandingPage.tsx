interface LandingPageProps {
  onConnect: () => void;
  isConnecting: boolean;
}

export function LandingPage({ onConnect, isConnecting }: LandingPageProps) {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen px-6 relative overflow-hidden">
      {/* Background glow */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full bg-primary/5 blur-[120px]" />
        <div className="absolute top-1/3 left-1/3 w-[300px] h-[300px] rounded-full bg-emerald-500/3 blur-[80px]" />
      </div>

      <div className="relative z-10 flex flex-col items-center gap-8 max-w-lg text-center">
        {/* Italian flag accent */}
        <div className="flex gap-1 mb-2">
          <div className="w-3 h-8 rounded-full bg-green-500/80" />
          <div className="w-3 h-8 rounded-full bg-white/80" />
          <div className="w-3 h-8 rounded-full bg-red-500/80" />
        </div>

        <div>
          <h1 className="text-6xl font-bold tracking-tight text-foreground mb-3">
            Ciao, Marco!
          </h1>
          <p className="text-xl text-muted-foreground leading-relaxed">
            Practice Italian with your AI conversation tutor.
            <br />
            <span className="text-muted-foreground/70">
              Speak naturally — Marco will guide you.
            </span>
          </p>
        </div>

        <div className="flex flex-col items-center gap-4 mt-4">
          <button
            onClick={onConnect}
            disabled={isConnecting}
            className="group relative px-10 py-4 text-lg font-semibold text-primary-foreground bg-primary rounded-2xl hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg shadow-primary/20 hover:shadow-primary/30 hover:scale-[1.02] active:scale-[0.98]"
          >
            {isConnecting ? (
              <span className="flex items-center gap-3">
                <svg className="w-5 h-5 animate-spin" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="opacity-25" />
                  <path d="M4 12a8 8 0 018-8" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
                Connecting...
              </span>
            ) : (
              <span className="flex items-center gap-3">
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" x2="12" y1="19" y2="22" />
                </svg>
                Start Conversation
              </span>
            )}
          </button>

          <p className="text-xs text-muted-foreground/50">
            Microphone access required
          </p>
        </div>

        {/* Feature hints */}
        <div className="grid grid-cols-3 gap-6 mt-8 pt-8 border-t border-border/30 w-full">
          <div className="flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-secondary flex items-center justify-center text-muted-foreground">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z" />
              </svg>
            </div>
            <span className="text-xs text-muted-foreground text-center">Natural<br/>conversation</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-secondary flex items-center justify-center text-muted-foreground">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M4.26 10.147a60.438 60.438 0 0 0-.491 6.347A48.62 48.62 0 0 1 12 20.904a48.62 48.62 0 0 1 8.232-4.41 60.46 60.46 0 0 0-.491-6.347m-15.482 0a23.54 23.54 0 0 0-2.688 6.671A12.02 12.02 0 0 1 12 2.25a12.02 12.02 0 0 1 10.419 14.568A23.54 23.54 0 0 0 19.74 10.147m-15.482 0A23.54 23.54 0 0 1 12 2.25a23.54 23.54 0 0 1 7.74 7.897" />
              </svg>
            </div>
            <span className="text-xs text-muted-foreground text-center">Gentle<br/>corrections</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-secondary flex items-center justify-center text-muted-foreground">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z" />
              </svg>
            </div>
            <span className="text-xs text-muted-foreground text-center">Real-time<br/>suggestions</span>
          </div>
        </div>
      </div>
    </div>
  );
}
