import { useState } from 'react';
import { ChevronLeft, Plus, X, Search } from 'lucide-react';
import {
  formatRelativeTime,
  getThreadPreview,
  resolveChatAgentIdentity,
  type ChatConversationThread,
  type RegistrationStep,
} from './chat-utils';
import { ConciergeMark } from './ConciergeIdentity';
import ChatAgentAvatar from './ChatAgentAvatar';

interface Props {
  conversations: ChatConversationThread[];
  onMore?: () => void;
  registrationStep: RegistrationStep;
  onClose: () => void;
  onSelectConversation: (id: string) => void;
  onAskQuestion: () => void;
  onOpenHome: () => void;
}
export default function ChatMessagesScreen({
  conversations,
  onMore,
  registrationStep,
  onClose,
  onSelectConversation,
  onAskQuestion,
  onOpenHome,
}: Props) {
  const [query, search] = useState('');
  const [filter, select] = useState('All');
  const visible = conversations.filter((c) => {
    const closed = ['resolved', 'converted', 'closed'].includes(c.status || '');
    return (
      (filter === 'All' || (filter === 'Resolved') === closed) &&
      [c.title, c.lastMessagePreview, c.assignedSalesName]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  return (
    <div className="history flex min-h-0 flex-1 flex-col">
      <header className="concierge-topbar docked">
        <div className="topbar-left">
          <button className="floating-icon-btn" aria-label="Back" title="Back" onClick={onOpenHome}>
            <ChevronLeft size={18} strokeWidth={1.8} />
          </button>
          <strong className="flex-1 text-[15.5px] font-semibold text-[#18181b]">Conversations</strong>
        </div>
        <div className="floating-pill" role="toolbar" aria-label="History controls">
          <button aria-label="New conversation" title="New conversation" onClick={onAskQuestion}>
            <Plus size={18} strokeWidth={1.8} />
          </button>
          <button onClick={onClose} aria-label="Close chat" title="Close chat">
            <X size={18} strokeWidth={1.8} />
          </button>
        </div>
      </header>
      <label>
        <Search size={18} />
        <input
          value={query}
          aria-label="Search conversations"
          placeholder="Search conversations"
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <nav>
        {['All', 'Active', 'Resolved'].map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => select(f)}>
            {f}
          </button>
        ))}
      </nav>
      <div className="min-h-0 overflow-y-auto flex-1">
        {!visible.length && (
          <p className="support-info p-6">
            {query || conversations.length
              ? 'No matches in loaded history.'
              : 'Your conversations will appear here.'}
          </p>
        )}
        {visible.map((c) => {
          const identity = resolveChatAgentIdentity(c);
          const human = identity.kind === 'human' && c.status !== 'needs_sales' && c.status !== 'ai_handling';
          return (
            <button
              className="history-entry"
              key={c.conversationId}
              onClick={() => onSelectConversation(c.conversationId)}
            >
              {human ? <ChatAgentAvatar size="sm" identity={identity} /> : <ConciergeMark />}
              <div className="min-w-0 flex-1">
                <strong className="block truncate">
                  {c.unreadForCustomer && <span className="accent">New · </span>}
                  {human
                    ? identity.displayName
                    : c.status === 'needs_sales'
                      ? 'Waiting for Sales'
                      : 'AutoSPF+ AI'}
                </strong>
                <small className="block truncate">{getThreadPreview(c, registrationStep)}</small>
              </div>
              <small>{formatRelativeTime(c.lastMessageAt)}</small>
            </button>
          );
        })}
        {onMore && (
          <button className="chip m-4" onClick={onMore}>
            Older conversations
          </button>
        )}
      </div>
      <button className="primary m-4" onClick={onAskQuestion}>
        <Plus size={18} />
        New conversation
      </button>
    </div>
  );
}
