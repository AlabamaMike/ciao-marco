import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useRoomContext,
  useRemoteParticipants,
  useTracks,
} from '@livekit/components-react';
import {
  RoomEvent,
  Track,
  ParticipantKind,
  type TranscriptionSegment,
  type Participant,
} from 'livekit-client';
import type { AgentState, TrackReferenceOrPlaceholder } from '@livekit/components-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuraSection } from '@/components/AuraSection';
import { TranscriptSection, type TranscriptMessage } from '@/components/TranscriptSection';
import { SuggestedPhrases } from '@/components/SuggestedPhrases';
import { LandingPage } from '@/components/LandingPage';

const LIVEKIT_URL = `wss://${window.location.hostname}:8443`;

// Error boundary to catch React rendering errors
class ErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { hasError: boolean; error?: Error }> {
  constructor(props: { children: ReactNode; fallback: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center h-screen gap-4 p-8 text-center">
          <p className="text-lg text-destructive">Something went wrong</p>
          <p className="text-sm text-muted-foreground max-w-md">{this.state.error?.message}</p>
          <button onClick={() => window.location.reload()} className="px-4 py-2 text-sm bg-secondary rounded-lg hover:bg-secondary/80">
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function useAgentState(): { state: AgentState; audioTrack?: TrackReferenceOrPlaceholder } {
  const remoteParticipants = useRemoteParticipants();
  const agentParticipant = remoteParticipants.find(
    (p) => p.kind === ParticipantKind.AGENT || p.identity.startsWith('agent-')
  );

  const tracks = useTracks([Track.Source.Microphone]);
  const audioTrack = tracks.find(
    (t) => t.participant?.identity === agentParticipant?.identity
  );

  const [state, setState] = useState<AgentState>('connecting');

  useEffect(() => {
    if (!agentParticipant) {
      setState('connecting');
      return;
    }

    const updateState = () => {
      const attrs = agentParticipant.attributes;
      const sdkState = attrs?.['lk.agent.state'];
      if (sdkState === 'listening' || sdkState === 'thinking' || sdkState === 'speaking') {
        setState(sdkState);
      } else if (agentParticipant.isSpeaking) {
        setState('speaking');
      } else {
        setState('listening');
      }
    };

    updateState();
    agentParticipant.on('attributesChanged', updateState);
    agentParticipant.on('isSpeakingChanged', updateState);

    return () => {
      agentParticipant.off('attributesChanged', updateState);
      agentParticipant.off('isSpeakingChanged', updateState);
    };
  }, [agentParticipant]);

  return { state, audioTrack: audioTrack };
}

function TutorRoom({ onDisconnect }: { onDisconnect: () => void }) {
  const { state, audioTrack } = useAgentState();
  const room = useRoomContext();
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);

  useEffect(() => {
    const handleTranscription = (
      segments: TranscriptionSegment[],
      participant?: Participant,
    ) => {
      const isAgent = participant?.identity !== room.localParticipant.identity;

      for (const seg of segments) {
        const msg: TranscriptMessage = {
          id: seg.id,
          text: seg.text,
          isAgent,
          isFinal: seg.final,
          timestamp: Date.now(),
        };

        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === seg.id);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = msg;
            return updated;
          }
          return [...prev, msg];
        });
      }
    };

    room.on(RoomEvent.TranscriptionReceived, handleTranscription);
    return () => {
      room.off(RoomEvent.TranscriptionReceived, handleTranscription);
    };
  }, [room]);

  return (
    <div className="flex flex-col h-screen bg-background">
      <header className="flex items-center justify-between px-6 py-3 border-b border-border/50 backdrop-blur-sm bg-background/80 z-10">
        <div className="flex items-center gap-3">
          <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
          <span className="text-sm font-medium text-muted-foreground">
            Session with Marco
          </span>
        </div>
        <button
          onClick={onDisconnect}
          className="px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-destructive bg-secondary/50 hover:bg-destructive/10 rounded-md border border-border/50 hover:border-destructive/30 transition-all"
        >
          End Session
        </button>
      </header>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <TranscriptSection agentState={state} messages={messages} />
        <AuraSection state={state} audioTrack={audioTrack} />
        <SuggestedPhrases messages={messages} />
      </div>
    </div>
  );
}

function App() {
  const [token, setToken] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const connect = useCallback(async () => {
    setIsConnecting(true);
    try {
      const resp = await fetch('/token');
      if (!resp.ok) throw new Error('Failed to get token');
      setToken(await resp.text());
    } catch (e) {
      console.error(e);
      setIsConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    setToken(null);
    setIsConnecting(false);
  }, []);

  if (!token) {
    return <LandingPage onConnect={connect} isConnecting={isConnecting} />;
  }

  return (
    <ErrorBoundary fallback={null}>
      <TooltipProvider>
        <LiveKitRoom
          serverUrl={LIVEKIT_URL}
          token={token}
          connect={true}
          audio={true}
          onDisconnected={disconnect}
        >
          <RoomAudioRenderer />
          <TutorRoom onDisconnect={disconnect} />
        </LiveKitRoom>
      </TooltipProvider>
    </ErrorBoundary>
  );
}

export default App;
