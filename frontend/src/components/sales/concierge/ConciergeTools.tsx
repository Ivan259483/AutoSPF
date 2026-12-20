import { useState } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { ConciergeConversation } from './conciergeTypes';

const tools = {
  suggest: 'Suggest reply',
  grammar: 'Improve grammar',
  professional: 'Make more professional',
  friendly: 'Make more friendly',
  shorten: 'Shorten response',
  english: 'Translate to English',
  filipino: 'Translate to Filipino',
  taglish: 'Generate Taglish response',
  summary: 'Summarize conversation',
};
type Props = {
  conversation: ConciergeConversation;
  draft: string;
  onDraft: (value: string) => void;
  onRefresh: () => void;
  transferOnly: boolean;
};
export default function ConciergeTools({ conversation, draft, onDraft, onRefresh, transferOnly }: Props) {
  const [mode, setMode] = useState('');
  const [busy, setBusy] = useState(false);
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([]);
  const [targetId, setTarget] = useState('');
  const [tool, setTool] = useState('suggest');
  const [result, setResult] = useState('');
  const base = '/chat/sales/conversations/' + conversation.id;
  async function run(action: string) {
    if (busy) return;
    setBusy(true);
    try {
      if (action === 'agents') {
        const { data } = await api.get('/chat/sales/agents');
        setAgents(data.agents.filter((a: { id: string }) => a.id !== conversation.assignedSalesId));
        setTarget('');
        setMode('transfer');
      } else if (action === 'transfer') {
        await api.post(base + '/transfer', { targetId });
        setMode('');
        onRefresh();
        toast.success('Conversation transferred');
      } else {
        const { data } = await api.post(base + '/assist', { tool, draft });
        setResult(data.text);
      }
    } catch {
      toast.error(
        action === 'assist'
          ? 'AI assistance unavailable. Your draft is unchanged.'
          : 'Transfer unavailable. Check the current assignment.',
      );
      onRefresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="relative flex items-center gap-2 text-xs font-semibold text-slate-700">
      {!transferOnly && (
        <button disabled={busy} onClick={() => setMode('assist')}>
          AI tools
        </button>
      )}
      <button disabled={busy} onClick={() => run('agents')}>
        Transfer
      </button>
      {mode && (
        <div className="absolute bottom-9 -left-20 z-20 grid max-h-[45dvh] w-[min(300px,78vw)] gap-3 overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
          {mode === 'transfer' ? (
            <>
              <label>
                Transfer conversation to
                <select
                  value={targetId}
                  onChange={(e) => setTarget(e.target.value)}
                  className="mt-2 w-full rounded-lg border p-2"
                >
                  <option value="">
                    {agents.length ? 'Choose a representative' : 'No other representatives available'}
                  </option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={busy || !targetId} onClick={() => run('transfer')}>
                Confirm transfer
              </button>
            </>
          ) : (
            <>
              <select
                aria-label="AI tool"
                disabled={busy}
                value={tool}
                className="rounded-lg border p-2"
                onChange={(e) => {
                  setTool(e.target.value);
                  setResult('');
                }}
              >
                {Object.entries(tools).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                disabled={busy || (!['summary', 'suggest'].includes(tool) && !draft.trim())}
                onClick={() => run('assist')}
              >
                {busy ? 'Preparing…' : 'Generate draft'}
              </button>
              {result && (
                <>
                  <textarea
                    aria-label="Private draft"
                    rows={5}
                    className="p-2 font-normal"
                    value={result}
                    onChange={(e) => setResult(e.target.value)}
                  />
                  {tool !== 'summary' && (
                    <button
                      onClick={() => {
                        onDraft(result);
                        setMode('');
                      }}
                    >
                      Use as reply draft
                    </button>
                  )}
                </>
              )}
            </>
          )}
          <button onClick={() => setMode('')}>Close</button>
        </div>
      )}
    </div>
  );
}
