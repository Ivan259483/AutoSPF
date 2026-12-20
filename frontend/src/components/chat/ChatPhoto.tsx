import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { getChatGuestKey } from '@/lib/chat-threads';

export function ChatPhoto({ thread, id, staff = false }: { thread: string; id: string; staff?: boolean }) {
  const [image, set] = useState('');
  const [attempt, retry] = useState(0);
  const [large, zoom] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    api
      .post(
        '/chat/' + (staff ? 'sales/' : '') + 'conversations/' + encodeURIComponent(thread) + '/photos/' + id,
        staff ? {} : { guestKey: getChatGuestKey() },
        { signal: request.signal },
      )
      .then(({ data }) => {
        if (!request.signal.aborted) set(data.image);
      })
      .catch(() => {
        if (!request.signal.aborted) set('failed');
      });
    return () => request.abort();
  }, [thread, id, staff, attempt]);
  if (image === 'failed')
    return (
      <button
        type="button"
        className="block underline"
        onClick={() => {
          set('');
          retry((n) => n + 1);
        }}
      >
        Photo unavailable · Retry
      </button>
    );
  return image ? (
    <button
      type="button"
      aria-label={large ? 'Reduce photo' : 'Enlarge photo'}
      className="block my-1 overflow-hidden rounded-xl max-w-full"
      onClick={() => zoom(!large)}
    >
      <img
        alt="Customer vehicle attachment"
        className={large ? 'max-w-full' : 'h-32 w-44 max-w-full object-cover'}
        src={image}
      />
    </button>
  ) : (
    <span
      role="status"
      className="my-1 flex h-32 w-44 max-w-full items-center justify-center rounded-xl bg-zinc-100 text-sm text-zinc-700"
    >
      Loading photo…
    </span>
  );
}
