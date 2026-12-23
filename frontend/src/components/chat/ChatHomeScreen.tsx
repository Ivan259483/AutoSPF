import { ArrowUpRight, MessagesSquare, X } from 'lucide-react';

interface HomeProps {
    onClose: () => void;
    onAskQuestion: () => void;
    onOpenMessages: () => void;
    onResume?: () => void;
    preview?: string;
}
export default function ChatHomeScreen({ onClose, onAskQuestion, onOpenMessages, onResume, preview }: HomeProps) {
    return (
        <div className="concierge-home">
            <header>
                <b>
                    AutoSPF<span>+</span>
                </b>
                <button aria-label="Close chat" onClick={onClose}>
                    <X size={20} />
                </button>
            </header>
            <div className="mt-auto">
                <div aria-hidden className="reflection">
                    +
                </div>
                <h2>How can we help?</h2>
                <p>Explore protection packages, plan a visit or follow up with our team.</p>
                <button onClick={onAskQuestion} className="primary">
                    Ask AutoSPF+ AI <ArrowUpRight size={19} />
                </button>
                {onResume && (
                    <button className="resume" onClick={onResume}>
                        Continue conversation<small className="truncate">{preview}</small>
                    </button>
                )}
                <button onClick={onOpenMessages}>
                    <MessagesSquare size={18} /> Conversation history
                </button>
            </div>
        </div>
    );
}
