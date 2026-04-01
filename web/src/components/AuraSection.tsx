import type { AgentState, TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { AgentAudioVisualizerAura } from '@/components/agents-ui/agent-audio-visualizer-aura';

interface AuraSectionProps {
  state: AgentState;
  audioTrack?: TrackReferenceOrPlaceholder;
}

const STATE_CONFIG: Record<string, { label: string; color: string }> = {
  disconnected: { label: 'Connecting to Marco...', color: 'text-muted-foreground' },
  connecting: { label: 'Connecting...', color: 'text-muted-foreground' },
  'pre-connect-buffering': { label: 'Getting ready...', color: 'text-muted-foreground' },
  listening: { label: 'Listening', color: 'text-primary' },
  thinking: { label: 'Marco is thinking...', color: 'text-amber-400' },
  speaking: { label: 'Marco is speaking', color: 'text-primary' },
  failed: { label: 'Connection lost', color: 'text-destructive' },
};

export function AuraSection({ state, audioTrack }: AuraSectionProps) {
  const config = STATE_CONFIG[state] ?? { label: state, color: 'text-muted-foreground' };
  const isActive = state === 'listening' || state === 'speaking' || state === 'thinking';

  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-8 min-w-0 relative">
      {/* Subtle background radial */}
      <div className="absolute inset-0 pointer-events-none">
        <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[400px] h-[400px] rounded-full transition-opacity duration-1000 ${isActive ? 'opacity-100' : 'opacity-0'} bg-primary/5 blur-[100px]`} />
      </div>

      <div className="relative z-10 flex flex-col items-center gap-6">
        {/* Aura visualizer */}
        <div className="relative">
          <AgentAudioVisualizerAura
            state={state}
            audioTrack={audioTrack}
            size="lg"
            color="#4ade80"
            colorShift={0.2}
          />
        </div>

        {/* Status */}
        <div className="flex flex-col items-center gap-2">
          <div className="flex items-center gap-2">
            {state === 'listening' && (
              <div className="relative">
                <div className="w-2 h-2 rounded-full bg-primary" />
                <div className="absolute inset-0 w-2 h-2 rounded-full bg-primary pulse-ring" />
              </div>
            )}
            {state === 'thinking' && (
              <svg className="w-4 h-4 text-amber-400 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" className="opacity-25" />
                <path d="M4 12a8 8 0 018-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            )}
            <span className={`text-sm font-medium tracking-wide ${config.color} transition-colors`}>
              {config.label}
            </span>
          </div>

          {state === 'listening' && (
            <p className="text-xs text-muted-foreground/50">
              Speak in Italian — Marco is listening
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
