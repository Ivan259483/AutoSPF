import { Component, type ReactNode } from 'react';

type State = 'idle' | 'listening' | 'processing' | 'generating' | 'connecting' | 'offline';
type LogoSize = 'sm' | 'hero';

export const AUTOSPF_LOGO_SRC = '/images/autospf-logo.png';

export function AutoSpfLogoBadge({
  size = 'sm',
  state = 'idle',
  className = '',
}: {
  size?: LogoSize;
  state?: State;
  className?: string;
}) {
  return (
    <span
      className={`autospf-logo-badge autospf-logo-badge--${size} ${state} ${className}`.trim()}
      role="img"
      aria-label="AutoSPF+"
    >
      <span className="autospf-logo-glow" aria-hidden="true" />
      <span className="autospf-logo-surface">
        <img
          src={AUTOSPF_LOGO_SRC}
          alt="AutoSPF+"
          width={388}
          height={228}
          draggable={false}
          className="autospf-logo-img"
        />
      </span>
    </span>
  );
}

export function ConciergeMark({ state = 'idle' }: { state?: State }) {
  return <AutoSpfLogoBadge size="sm" state={state} className="concierge-mark" />;
}

export class ChatBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <button
        type="button"
        style={{
          position: 'fixed',
          bottom: 20,
          right: 20,
          background: 'white',
          color: '#18181b',
          border: '1px solid #e4e4e7',
          padding: 16,
          borderRadius: 16,
          zIndex: 61,
        }}
        onClick={() => this.setState({ failed: false })}
      >
        Chat unavailable · Retry
      </button>
    ) : (
      this.props.children
    );
  }
}
