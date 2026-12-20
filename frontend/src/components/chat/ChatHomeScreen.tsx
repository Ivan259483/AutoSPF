import {
  ArrowUpRight,
  History,
  X,
  ChevronRight,
  Layers,
  CalendarDays,
  ScanLine,
  Headset,
  CarFront,
  MapPin,
  MessagesSquare,
} from 'lucide-react';
import { ConciergeMark } from './ConciergeIdentity';

interface HomeProps {
  onClose: () => void;
  onAskQuestion: () => void;
  onOpenMessages: () => void;
  onResume?: () => void;
  preview?: string;
  busy: boolean;
  prompt: (text: string) => void;
  vehicle?: string;
  active?: boolean;
}

export default function ChatHomeScreen({
  onClose,
  onAskQuestion,
  onOpenMessages,
  onResume,
  preview,
  busy,
  prompt,
  vehicle,
  active,
}: HomeProps) {
  const options = [
    { icon: Layers, label: 'Packages & pricing', text: 'SPF packages & pricing' },
    { icon: CalendarDays, label: 'Book a visit', text: 'Book an appointment' },
    {
      icon: active ? MapPin : vehicle ? CarFront : ScanLine,
      label: active ? 'Track my vehicle' : vehicle ? 'My garage' : 'Scratch advice',
      text: active ? 'Track my vehicle' : vehicle ? 'Show my garage' : 'Can you help with scratches?',
    },
    { icon: Headset, label: 'Talk to Sales', text: 'I’d like to speak with Sales.' },
  ];
  return (
    <div className="concierge-home">
      <header className="support-bar">
        <ConciergeMark />
        <div className="flex-1 min-w-0">
          <strong>
            AutoSPF<span className="accent">+</span>
          </strong>
          <small className="block">AI Concierge</small>
        </div>
        <button aria-label="Conversation history" onClick={onOpenMessages}>
          <History size={20} />
        </button>
        <button aria-label="Close chat" onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <div className="home-content">
        <svg
          className="coachline"
          viewBox="0 0 340 93"
          aria-hidden="true"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 72h303" stroke="#e4e4e7" />
          <g stroke="#29292d" strokeWidth="1.8">
            <path d="M48 68 34 64 32 52 40 43 83 35 Q129 8 166 12 206 13 242 37 L284 44Q300 47 305 63L294 68H276M89 68H231" />
            <path
              d="M99 36Q135 14 166 17 193 17 225 36L105 38M167 19l5 17M91 48l132-5-102 16M218 61l-87 4M44 43l-4-8h17"
              strokeWidth="1.2"
            />
            <circle cx="68" cy="55" r="17" fill="#fff" />
            <circle cx="254" cy="55" r="17" fill="#fff" />
            <circle cx="68" cy="55" r="10" strokeWidth="1" />
            <circle cx="254" cy="55" r="10" strokeWidth="1" />
          </g>
          <path d="m275 49 21 3-13 2zM36 49l14-2-10 5z" fill="#c2410c" stroke="#c2410c" />
          <path d="M192 16q21 3 50 21l41 7" stroke="#df5b25" strokeWidth="2" />
        </svg>
        <div>
          <h2>
            How can we help<span className="accent">?</span>
          </h2>
          <p>
            {vehicle
              ? 'Let’s look after your ' + vehicle + '.'
              : 'From paint protection to pickup, ask us about your vehicle.'}
          </p>
        </div>
        {onResume && (
          <button className="resume" disabled={busy} onClick={onResume}>
            <MessagesSquare size={20} />
            <span className="min-w-0 flex-1">
              Continue conversation<small className="block truncate">{preview}</small>
            </span>
            <ChevronRight size={18} />
          </button>
        )}
        <div className="home-prompts">
          {options.map(({ icon: Icon, label, text }) => (
            <button key={label} disabled={busy} onClick={() => prompt(text)}>
              <Icon size={21} strokeWidth={1.65} />
              {label}
            </button>
          ))}
        </div>
        <button onClick={onAskQuestion} disabled={busy} className="primary">
          {busy ? 'Opening chat…' : 'Ask AutoSPF+ AI'}
          <ArrowUpRight size={19} />
        </button>
      </div>
    </div>
  );
}
