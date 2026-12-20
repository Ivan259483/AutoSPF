import { Component, type ReactNode } from 'react';

type State = 'idle' | 'listening' | 'processing' | 'generating' | 'connecting' | 'offline';
export function ConciergeMark({ state = 'idle' }: { state?: State }) {
  return (
    <svg className={'concierge-mark ' + state} width="40" height="40" viewBox="0 0 44 44" aria-hidden="true">
      <rect x="1" y="1" width="42" height="42" rx="15" fill="#202024" />
      <path d="M7 20 12 13 Q14 11 22 11 T32 13 L37 20" stroke="#85858a" fill="none" strokeWidth="1.3" />
      <g className="beams" fill="#ff8447">
        <path d="m6 20 12 3 -1 3 -8 -1zM38 20l-12 3 1 3 8-1z" />
      </g>
      <path d="M13 31Q22 34 31 31" stroke="#FFF1E8" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      <path d="M22 15v6m-3-3h6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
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
