import { useState } from 'react';
import { X } from 'lucide-react';
import ChatBottomNav from './ChatBottomNav';
import ChatConversationPreview from './ChatConversationPreview';
import { chatPillButtonClass, chatScreenHeaderClass } from './chat-theme';
import { PillChevronIcon } from './ChatIcons';
import {
    formatRelativeTime,
    getThreadPreview,
    resolveChatAgentIdentity,
    type ChatConversationThread,
    type RegistrationStep,
} from './chat-utils';

interface ChatMessagesScreenProps {
    conversations: ChatConversationThread[];
    onMore?: () => void;
    registrationStep: RegistrationStep;
    onClose: () => void;
    onSelectConversation: (conversationId: string) => void;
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
}: ChatMessagesScreenProps) {
    const [query, setQuery] = useState('');
    const visible = conversations.filter((c) =>
        [c.title, c.lastMessagePreview, c.assignedSalesName]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
    );
    return (
        <div className="history flex min-h-0 flex-1 flex-col">
            <header className={chatScreenHeaderClass}>
                <button
                    type="button"
                    onClick={onClose}
                    className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-[#6B7280] transition-colors hover:bg-[#F5F5F5] hover:text-[#15171C] cursor-pointer"
                    aria-label="Close chat"
                >
                    <X className="h-5 w-5" strokeWidth={2.1} />
                </button>
                <h2 className="text-center text-[18px] font-semibold text-[#15171C]">Messages</h2>
            </header>
            <input
                className="mx-4 my-3 rounded-xl bg-white/5 px-4 py-3"
                value={query}
                aria-label="Search conversations"
                placeholder="Search conversations"
                onChange={(e) => setQuery(e.target.value)}
            />
            {!visible.length && query && <p className="px-5">No matches</p>}

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {conversations.length > 0 ? (
                    <div className="shrink-0">
                        {visible.map((thread) => (
                            <ChatConversationPreview
                                key={thread.conversationId}
                                preview={
                                    (thread.unreadForCustomer ? 'New · ' : '') +
                                    getThreadPreview(thread, registrationStep)
                                }
                                relativeTime={formatRelativeTime(thread.lastMessageAt)}
                                agent={resolveChatAgentIdentity(thread)}
                                onClick={() => onSelectConversation(thread.conversationId)}
                                className="cursor-pointer border-b !border-gray-100 px-4 py-3 transition-colors hover:bg-[#FAFAFA]"
                            />
                        ))}
                    </div>
                ) : (
                    <div className="flex flex-1 flex-col items-center justify-center px-5 py-8">
                        <p className="max-w-[250px] text-center text-[13px] leading-relaxed text-[#9CA3AF]">
                            No conversations yet. Start a fresh thread with AutoSPF+ Concierge.
                        </p>
                    </div>
                )}

                {onMore && (
                    <button className="p-3 text-sm" onClick={onMore}>
                        Older conversations
                    </button>
                )}
                <div className="mt-auto flex flex-col items-center px-5 pb-6 pt-4">
                    <p className="mb-4 max-w-[260px] text-center text-[12px] leading-relaxed text-[#9CA3AF]">
                        Each question opens a new support thread so your context stays clean and focused.
                    </p>
                    <button type="button" onClick={onAskQuestion} className={chatPillButtonClass}>
                        Ask a question
                        <PillChevronIcon className="h-4 w-4 text-white" />
                    </button>
                </div>
            </div>

            <ChatBottomNav active="messages" onHome={onOpenHome} onMessages={() => {}} />
        </div>
    );
}
