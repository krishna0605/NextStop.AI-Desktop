import React, { useState, useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { ActionItemCard } from './ActionItemCard';
import { CardHeader, CardTitle, CardContent, Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Brain, FileText, CheckCircle2, Lightbulb } from 'lucide-react';

interface ActionItem {
  id: string;
  description: string;
  assignee?: string | null;
  priority?: string | null;
  dueDate?: string | null;
  status: string;
}

interface InsightsData {
  summary: string;
  action_items: ActionItem[];
  highlights: string[];
}

interface InsightsPanelProps {
  meetingId: string | null;
}

export const InsightsPanel: React.FC<InsightsPanelProps> = ({ meetingId }) => {
  const [summary, setSummary] = useState<string>('');
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [highlights, setHighlights] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const unlisten = listen<InsightsData>('live_insights_update', (event) => {
      const data = event.payload;
      if (data.summary) setSummary(data.summary);
      if (data.action_items?.length > 0) {
        setActionItems((prev) => {
          const newItems = data.action_items.filter((item) => !prev.some((p) => p.description === item.description));
          return [...prev, ...newItems.map((item) => ({
            id: item.id || crypto.randomUUID(), description: item.description, assignee: item.assignee,
            priority: item.priority || 'Medium', dueDate: item.dueDate, status: item.status || 'pending',
          }))];
        });
      }
      if (data.highlights?.length > 0) {
        setHighlights((prev) => [...prev, ...data.highlights.filter((h) => !prev.includes(h))]);
      }
    });
    return () => { unlisten.then((fn) => fn()); };
  }, []);

  useEffect(() => {
    if (!meetingId) return;
    setIsLoading(true);
    invoke<{ summaries: any[]; highlights: any[]; action_items: any[] }>('get_meeting_insights', { meetingId })
      .then((data) => {
        if (data.summaries?.length > 0) setSummary(data.summaries[data.summaries.length - 1].summary || '');
        if (data.highlights) setHighlights(data.highlights.map((h: any) => h.content));
        if (data.action_items) setActionItems(data.action_items.map((item: any) => ({
          id: item.id, description: item.description, assignee: item.assignee,
          priority: item.priority || 'Medium', dueDate: item.dueDate, status: item.status,
        })));
      })
      .catch((e) => console.error('[InsightsPanel]', e))
      .finally(() => setIsLoading(false));
  }, [meetingId]);

  const handleStatusChange = async (id: string, newStatus: string) => {
    try {
      await invoke('update_action_item', { id, status: newStatus });
      setActionItems((prev) => prev.map((item) => item.id === id ? { ...item, status: newStatus } : item));
    }
    catch (e) { console.error('[InsightsPanel]', e); }
  };

  const hasContent = summary || actionItems.length > 0 || highlights.length > 0;

  return (
    <TooltipProvider delay={200}>
      <div className="h-full flex flex-col overflow-hidden">
        <CardHeader className="py-3 px-4 shrink-0 border-b border-white/5">
          <CardTitle className="text-sm font-semibold text-purple-400 flex items-center gap-2">
            <Brain className="w-4 h-4" />
            AI Live Insights
            {isLoading && <span className="text-zinc-600 animate-pulse ml-auto text-xs font-normal">Analyzing...</span>}
          </CardTitle>
        </CardHeader>

        <CardContent className="flex-1 overflow-y-auto p-4 space-y-5">
          {!hasContent && !isLoading && (
            <div className="text-center py-10">
              <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mx-auto mb-3">
                <Brain className="w-6 h-6 text-zinc-600" />
              </div>
              <div className="text-sm text-zinc-600">AI insights will appear here</div>
              <div className="text-xs text-zinc-700 mt-1">Analysis triggers every ~2 mins or ~500 words</div>
            </div>
          )}

          {summary && (
            <div>
              <h3 className="text-xs font-semibold text-purple-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5" /> Summary
              </h3>
              <Card className="glass-card border-white/[0.06] bg-white/[0.03]">
                <CardContent className="p-3 text-sm text-zinc-300 leading-relaxed">
                  {summary}
                </CardContent>
              </Card>
            </div>
          )}

          {actionItems.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-amber-400 uppercase tracking-widest flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Actions
                </h3>
                <Badge variant="outline" className="text-xs text-zinc-500 border-white/10">
                  {actionItems.filter((i) => i.status === 'done').length}/{actionItems.length}
                </Badge>
              </div>
              {actionItems.map((item) => (
                <ActionItemCard key={item.id} {...item} onStatusChange={handleStatusChange} />
              ))}
            </div>
          )}

          {highlights.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-yellow-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                <Lightbulb className="w-3.5 h-3.5" /> Highlights
              </h3>
              {highlights.map((h, i) => (
                <Tooltip key={i}>
                  <TooltipTrigger>
                    <div className="bg-yellow-500/5 border-l-2 border-yellow-400 rounded-r-lg px-3 py-2.5 mb-2 text-sm text-zinc-400 leading-relaxed italic cursor-default line-clamp-3">
                      &ldquo;{h}&rdquo;
                    </div>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs">
                    <p className="text-xs">{h}</p>
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
          )}
        </CardContent>
      </div>
    </TooltipProvider>
  );
};


