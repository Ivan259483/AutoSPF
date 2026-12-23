import { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Wand2, X } from 'lucide-react';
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
  taglish: 'Translate to Taglish',
  compare:'Compare available packages',
  unanswered:'Identify unanswered questions',
  missing:'Identify missing booking details',
  summary: 'Summarize conversation',
};

type Props = {
  conversation: ConciergeConversation;
  draft: string;
  onDraft: (conversationId: string, value: string) => void;
  onRefresh: () => void;
  transferOnly: boolean;
};

export default function ConciergeTools({
  conversation,
  draft,
  onDraft,
  onRefresh,
  transferOnly,
}: Props) {
  const [mode, setMode] = useState<'assist' | 'transfer' | ''>('');
  const [busy, setBusy] = useState(false);
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([]);
  const [targetId, setTarget] = useState('');
  const [tool, setTool] = useState('suggest');
  const [result, setResult] = useState('');
  const [revision,setRevision]=useState('');
  const [fallback,setFallback]=useState(false);
  const report=['summary','unanswered','compare','missing'].includes(tool);
  const stale=result && revision && conversation.copilot?.revision!==revision;
  const activeIdRef = useRef(conversation.id);

  useEffect(() => {
    activeIdRef.current = conversation.id;
    setMode('');
    setResult('');
    setTarget('');
  }, [conversation.id]);

  async function run(action: 'agents' | 'transfer' | 'assist') {
    if (busy) return;
    const boundConversationId = conversation.id;
    const base = '/chat/sales/conversations/' + boundConversationId;
    setBusy(true);
    try {
      if (action === 'agents') {
        const { data } = await api.get('/chat/sales/agents');
        if (activeIdRef.current !== boundConversationId) return;
        setAgents(
          (data.agents || []).filter(
            (a: { id: string }) => a.id !== conversation.assignedSalesId,
          ),
        );
        setTarget('');
        setMode('transfer');
      } else if (action === 'transfer') {
        await api.post(base + '/transfer', { targetId });
        if (activeIdRef.current === boundConversationId) setMode('');
        onRefresh();
        toast.success('Conversation transferred');
      } else {
        const { data } = await api.post(base + '/assist', {tool,draft:report||tool==='suggest'?undefined:draft,revision:conversation.copilot?.revision,previous:tool==='suggest'?result:undefined});
        if (activeIdRef.current !== boundConversationId) return;
        setRevision(data.revision);setFallback(data.source==='rules');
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
    <div className="flex items-center gap-1">
      {!transferOnly ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => setMode((curr) => (curr === 'assist' ? '' : 'assist'))}
          className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:opacity-50"
        >
          <Wand2 size={13} />
          AI tools
        </button>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => void run('agents')}
        className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:opacity-50"
      >
        <ArrowLeftRight size={13} />
        Transfer
      </button>

      {mode ? (
        <div className="absolute bottom-full left-0 z-30 grid max-h-[48dvh] w-full max-w-[310px] gap-2.5 overflow-auto rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-xl">
          <div className="flex items-center justify-between">
            <strong className="font-bold text-slate-800">
              {mode === 'transfer' ? 'Transfer conversation' : 'AI reply assistant'}
            </strong>
            <button
              type="button"
              onClick={() => setMode('')}
              aria-label="Close tool panel"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X size={14} />
            </button>
          </div>
          {mode === 'transfer' ? (
            <>
              <label className="font-semibold text-slate-600">
                Representative
                <select
                  value={targetId}
                  onChange={(e) => setTarget(e.target.value)}
                  className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                >
                  <option value="">
                    {agents.length
                      ? 'Choose a representative'
                      : 'No other representatives available'}
                  </option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy || !targetId}
                onClick={() => void run('transfer')}
                className="rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400"
              >
                Confirm transfer
              </button>
            </>
          ) : (
            <>
              <select
                aria-label="AI tool"
                disabled={busy}
                value={tool}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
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
                type="button"
                disabled={busy || (!report && tool!=='suggest' && !draft.trim())}
                onClick={() => void run('assist')}
                className="rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400"
              >
                {busy ? 'Preparing…' : report?'Review details':'Generate draft'}
              </button>
              {result ? (
                <>
                  <textarea
                    aria-label="Private draft"
                    rows={4}
                    className="rounded-lg border border-slate-200 p-2 font-normal leading-5 text-slate-800"
                    value={result}
                    onChange={(e) => setResult(e.target.value)}
                  />
                  {stale&&<p role="status" className="text-amber-800">New messages arrived. Generate again to use the latest details.</p>}
                  {fallback&&<p>AI unavailable · Using conversation details</p>}
                  {report||stale?null:(
                    <div className="flex gap-2">
                    {draft.trim()&&<button className="rounded-lg border px-3 py-2" onClick={()=>{onDraft(conversation.id,draft.trimEnd()+'\n'+result);setMode('')}}>Append</button>}
                    <button
                      type="button"
                      onClick={() => {
                        onDraft(conversation.id, result);
                        setMode('');
                      }}
                      className="rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white hover:bg-blue-700"
                    >
                      {draft.trim()?'Replace draft':'Use as reply draft'}
                    </button>
                    </div>
                  )}
                </>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
