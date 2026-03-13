import React, { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { PenLine, Check, Calendar } from 'lucide-react';

interface SummaryEditorProps {
  meetingTitle: string;
  meetingDate: string;
  summaries: Array<{ summary: string; chunkIndex: number }>;
  editableSummary: string;
  onSummaryChange: (summary: string) => void;
}

export const SummaryEditor: React.FC<SummaryEditorProps> = ({
  meetingTitle,
  meetingDate,
  summaries,
  editableSummary,
  onSummaryChange,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(editableSummary);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraft(editableSummary);
  }, [editableSummary]);

  const handleDraftChange = (value: string) => {
    setDraft(value);
    // Debounced auto-save
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      onSummaryChange(value);
    }, 1000);
  };

  // Auto-grow textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = textareaRef.current.scrollHeight + 'px';
    }
  }, [draft, isEditing]);

  const combinedSummary = summaries.map((s) => s.summary).join(' ') || 'No AI summary generated yet.';

  return (
    <Card className="bg-[#1C1C1C] border-white/[0.06] h-full flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold text-white flex items-center gap-2">
            <PenLine className="w-4 h-4 text-zinc-400" /> Meeting Summary
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsEditing(!isEditing)}
            className="h-7 px-3 text-xs text-zinc-400 hover:text-white border border-white/[0.06] rounded-md cursor-pointer gap-1.5"
          >
            {isEditing ? <><Check className="w-3 h-3" /> Save</> : <><PenLine className="w-3 h-3" /> Edit</>}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col gap-3 overflow-auto">
        {/* Meeting info */}
        <div>
          <h2 className="text-base font-semibold text-zinc-200 mb-1">{meetingTitle}</h2>
          <p className="text-xs text-zinc-600 flex items-center gap-1.5">
            <Calendar className="w-3 h-3" />
            {new Date(meetingDate).toLocaleString()}
          </p>
        </div>

        {/* Summary content */}
        <div className="flex-1">
          {isEditing ? (
            <Textarea
              ref={textareaRef}
              value={draft || combinedSummary}
              onChange={(e) => handleDraftChange(e.target.value)}
              placeholder="Edit the meeting summary..."
              className="min-h-[120px] bg-black/20 border-white/[0.06] text-zinc-300 text-sm leading-relaxed resize-y"
            />
          ) : (
            <div className="text-sm leading-relaxed text-zinc-400 p-3 bg-black/10 rounded-lg min-h-[80px]">
              {draft || combinedSummary}
            </div>
          )}
        </div>

        {/* AI-generated chunk summaries */}
        {summaries.length > 1 && (
          <div>
            <p className="text-[11px] text-zinc-600 mb-2 font-semibold uppercase tracking-wider">
              AI Chunk Summaries ({summaries.length}):
            </p>
            <div className="flex flex-col gap-1.5">
              {summaries.map((s, i) => (
                <div
                  key={i}
                  className="text-xs text-zinc-500 py-1.5 px-3 bg-black/10 rounded-md border-l-2 border-white/[0.06]"
                >
                  <Badge variant="outline" className="text-[10px] text-zinc-600 border-white/[0.06] mr-2 px-1.5 py-0">
                    #{s.chunkIndex + 1}
                  </Badge>
                  {s.summary}
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
