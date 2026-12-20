import type { ChatMessageRecord } from '@/services/api/chatbotService';

const GROUP_WINDOW = 5 * 60 * 1000;

function timestamp(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function dateLabel(date: Date, today: Date) {
  if (date.toDateString() === today.toDateString()) return 'Today';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function clockLabel(date: Date) {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// Keep undated records readable without borrowing a neighbouring message's time.
export function chatRows(messages: readonly ChatMessageRecord[], today = new Date()) {
  const dates = messages.map((message) => timestamp(message.createdAt));
  const starts = messages.map((message, index) => {
    const previous = messages[index - 1];
    if (
      !previous ||
      previous.sender !== message.sender ||
      previous.senderId !== message.senderId ||
      previous.senderName !== message.senderName
    )
      return true;
    const a = dates[index - 1];
    const b = dates[index];
    if (!a || !b) return a !== b;
    const gap = b.getTime() - a.getTime();
    return a.toDateString() !== b.toDateString() || gap < 0 || gap > GROUP_WINDOW;
  });
  let lastDate: string | undefined;
  return messages.map((message, index) => {
    const date = dates[index];
    const day = date?.toDateString();
    const divider = date && day !== lastDate ? dateLabel(date, today) : null;
    if (day) lastDate = day;
    const ends = index === messages.length - 1 || starts[index + 1];
    return {
      message,
      divider,
      starts: starts[index],
      time: ends && date ? clockLabel(date) : null,
    };
  });
}
