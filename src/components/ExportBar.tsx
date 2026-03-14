import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { BookOpen, Copy, ExternalLink, Loader2, Mail } from 'lucide-react';

interface ExportBarProps {
  meetingId: string;
  hasNotion: boolean;
}

interface NotionPreview {
  meetingTitle: string;
  markdown: string;
  markdownPath: string;
  syncMode: string;
  destinationSummary: string;
  structuredSummary: string;
  stats: {
    metadata_count: number;
    highlight_count: number;
    decision_count: number;
    action_item_count: number;
  };
  sectionPresence: {
    metadata: boolean;
    highlights: boolean;
    decisions: boolean;
    actionItems: boolean;
  };
  warnings: string[];
  readyToSync: boolean;
  validation: Array<{
    scope: string;
    status: string;
    messages: string[];
  }>;
  mappingSummary: {
    meeting: Array<{ field: string; property: string }>;
    task: Array<{ field: string; property: string }>;
    decision: Array<{ field: string; property: string }>;
  };
}

const getValidationBadgeClassName = (status: string) => {
  if (status === 'valid') {
    return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300';
  }
  if (status === 'invalid') {
    return 'border-red-500/20 bg-red-500/10 text-red-300';
  }
  return 'border-amber-500/20 bg-amber-500/10 text-amber-200';
};

export const ExportBar: React.FC<ExportBarProps> = ({ meetingId, hasNotion }) => {
  const [exporting, setExporting] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [notionPreviewOpen, setNotionPreviewOpen] = useState(false);
  const [notionPreview, setNotionPreview] = useState<NotionPreview | null>(null);
  const [emailDraft, setEmailDraft] = useState<{ subject: string; body: string; suggestedRecipients: string[] } | null>(null);

  const loadNotionPreview = async () => {
    try {
      setExporting('Notion');
      const preview = await invoke<NotionPreview>('preview_notion_export', { meetingId });
      setNotionPreview(preview);
      setNotionPreviewOpen(true);
    } catch (error) {
      toast.error(`Failed to prepare Notion preview: ${error}`);
    } finally {
      setExporting(null);
    }
  };

  const exportToNotion = async () => {
    try {
      setExporting('Notion');
      const result = await invoke<{ externalUrl?: string | null; message: string }>('export_to_notion', {
        meetingId,
      });
      toast.success(result.message || 'Notion export successful!');
      if (result.externalUrl) {
        await invoke('open_external_url', { url: result.externalUrl });
      }
      setNotionPreviewOpen(false);
    } catch (error) {
      toast.error(`Notion export failed: ${error}`);
    } finally {
      setExporting(null);
    }
  };

  const openEmailDraft = async () => {
    try {
      setExporting('Email');
      const draft = await invoke<{ subject: string; body: string; suggestedRecipients: string[] }>('generate_email_draft', { meetingId });
      setEmailDraft(draft);
      setEmailOpen(true);
    } catch (error) {
      toast.error(`Failed to generate email draft: ${error}`);
    } finally {
      setExporting(null);
    }
  };

  const sendEmail = async () => {
    if (!emailDraft) {
      return;
    }

    try {
      setExporting('Email');
      await invoke('open_mailto', {
        recipients: emailDraft.suggestedRecipients,
        subject: emailDraft.subject,
        body: emailDraft.body,
      });
      setEmailOpen(false);
      setEmailDraft(null);
      toast.success('Email client opened!');
    } catch (error) {
      toast.error(`Failed to open email client: ${error}`);
    } finally {
      setExporting(null);
    }
  };

  const copyMarkdown = async () => {
    try {
      setExporting('Copy');
      const markdown = await invoke<string>('export_meeting_markdown', { meetingId });
      await navigator.clipboard.writeText(markdown);
      toast.success('Meeting notes copied to clipboard!');
    } catch (error) {
      toast.error(`Failed to copy: ${error}`);
    } finally {
      setExporting(null);
    }
  };

  return (
    <TooltipProvider delay={300}>
      <>
        <Card className="glass-card border-white/[0.06] bg-white/[0.03]">
          <div className="h-px bg-gradient-to-r from-transparent via-purple-500/30 to-transparent" />

          <CardHeader className="px-5 py-3">
            <CardTitle className="bg-gradient-to-r from-purple-400 to-pink-400 bg-clip-text text-sm font-semibold text-transparent">
              Export & Share
            </CardTitle>
          </CardHeader>

          <CardContent className="px-5 pb-4">
            <div className="flex flex-wrap gap-2">
              <Tooltip>
                <TooltipTrigger>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={loadNotionPreview}
                    disabled={!hasNotion || exporting === 'Notion'}
                    className="cursor-pointer gap-2 border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white disabled:opacity-40"
                  >
                    {exporting === 'Notion' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <BookOpen className="h-3.5 w-3.5" />
                    )}
                    Notion
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {!hasNotion
                    ? 'Connect Notion in Integrations first'
                    : 'Preview the markdown export before syncing to Notion'}
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={openEmailDraft}
                    disabled={exporting === 'Email'}
                    className="cursor-pointer gap-2 border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white disabled:opacity-40"
                  >
                    {exporting === 'Email' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Mail className="h-3.5 w-3.5" />
                    )}
                    Email
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Generate and send a follow-up email</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={copyMarkdown}
                    disabled={exporting === 'Copy'}
                    className="cursor-pointer gap-2 border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white disabled:opacity-40"
                  >
                    {exporting === 'Copy' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy meeting notes as Markdown to clipboard</TooltipContent>
              </Tooltip>
            </div>
          </CardContent>
        </Card>

        <Dialog open={notionPreviewOpen} onOpenChange={setNotionPreviewOpen}>
          <DialogContent className="max-w-[calc(100%-2rem)] border-white/10 bg-zinc-950 sm:max-w-3xl">
            <div className="mb-2 -mt-6 h-px bg-gradient-to-r from-transparent via-purple-500/30 to-transparent" />
            <DialogHeader>
              <DialogTitle className="bg-gradient-to-r from-purple-400 to-pink-400 bg-clip-text text-lg font-semibold text-transparent">
                Preview Notion Export
              </DialogTitle>
            </DialogHeader>

            {notionPreview && (
              <div className="w-full space-y-4 py-2">
                <div className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3">
                  <p className="text-sm font-semibold text-white">{notionPreview.meetingTitle}</p>
                  <p className="mt-1 text-xs text-zinc-500">{notionPreview.destinationSummary}</p>
                  <p className="mt-2 text-xs text-zinc-300">{notionPreview.structuredSummary}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                      Metadata {notionPreview.stats.metadata_count}
                    </Badge>
                    <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-200">
                      Highlights {notionPreview.stats.highlight_count}
                    </Badge>
                    <Badge className="border-amber-500/20 bg-amber-500/10 text-amber-200">
                      Decisions {notionPreview.stats.decision_count}
                    </Badge>
                    <Badge className="border-fuchsia-500/20 bg-fuchsia-500/10 text-fuchsia-200">
                      Action Items {notionPreview.stats.action_item_count}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-600">
                    Markdown artifact: {notionPreview.markdownPath}
                  </p>
                </div>

                <div className="w-full rounded-xl border border-white/10 bg-zinc-900/70 px-4 py-3">
                  <p className="text-sm font-semibold text-white">Structured Sections</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge
                      className={
                        notionPreview.sectionPresence.metadata
                          ? 'border-sky-500/20 bg-sky-500/10 text-sky-200'
                          : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                      }
                    >
                      Metadata
                    </Badge>
                    <Badge
                      className={
                        notionPreview.sectionPresence.highlights
                          ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200'
                          : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                      }
                    >
                      Highlights
                    </Badge>
                    <Badge
                      className={
                        notionPreview.sectionPresence.decisions
                          ? 'border-amber-500/20 bg-amber-500/10 text-amber-200'
                          : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                      }
                    >
                      Decisions
                    </Badge>
                    <Badge
                      className={
                        notionPreview.sectionPresence.actionItems
                          ? 'border-fuchsia-500/20 bg-fuchsia-500/10 text-fuchsia-200'
                          : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                      }
                    >
                      Action Items
                    </Badge>
                  </div>
                </div>

                {notionPreview.warnings.length > 0 && (
                  <div className="w-full rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3">
                    <p className="text-sm font-semibold text-amber-200">Before syncing</p>
                    <div className="mt-2 space-y-1">
                      {notionPreview.warnings.map((warning) => (
                        <p key={warning} className="text-xs text-amber-100/80">
                          {warning}
                        </p>
                      ))}
                    </div>
                  </div>
                )}

                {notionPreview.validation.length > 0 && (
                  <div className="w-full rounded-xl border border-white/10 bg-zinc-900/70 px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-white">Schema Validation</p>
                      <Badge
                        className={
                          notionPreview.validation.some((item) => item.status === 'invalid')
                            ? 'border-red-500/20 bg-red-500/10 text-red-300'
                            : notionPreview.validation.some((item) => item.status === 'warning')
                              ? 'border-amber-500/20 bg-amber-500/10 text-amber-200'
                              : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                        }
                      >
                        {notionPreview.validation.some((item) => item.status === 'invalid')
                          ? 'Needs attention'
                          : notionPreview.validation.some((item) => item.status === 'warning')
                            ? 'Ready with warnings'
                            : 'Ready to sync'}
                      </Badge>
                    </div>

                    <div className="mt-3 space-y-3">
                      {notionPreview.validation.map((item) => (
                        <div
                          key={item.scope}
                          className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-3"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                              {item.scope}
                            </p>
                            <Badge className={getValidationBadgeClassName(item.status)}>
                              {item.status}
                            </Badge>
                          </div>
                          <div className="mt-2 space-y-1">
                            {item.messages.map((message) => (
                              <p key={message} className="text-xs text-zinc-400">
                                {message}
                              </p>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="w-full rounded-xl border border-white/10 bg-zinc-900/70 px-4 py-3">
                  <p className="text-sm font-semibold text-white">Property Mapping Summary</p>
                  <div className="mt-3 grid gap-3 lg:grid-cols-3">
                    {([
                      {
                        label: 'Meetings',
                        items: notionPreview.mappingSummary.meeting,
                        className: 'border-sky-500/20 bg-sky-500/10 text-sky-200',
                      },
                      {
                        label: 'Tasks',
                        items: notionPreview.mappingSummary.task,
                        className: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200',
                      },
                      {
                        label: 'Decisions',
                        items: notionPreview.mappingSummary.decision,
                        className: 'border-amber-500/20 bg-amber-500/10 text-amber-200',
                      },
                    ] as const).map((group) => (
                      <div
                        key={group.label}
                        className="rounded-lg border border-white/[0.06] bg-black/20 px-3 py-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge className={group.className}>{group.label}</Badge>
                          <span className="text-[11px] text-zinc-500">
                            {group.items.length} mapped
                          </span>
                        </div>
                        {group.items.length > 0 ? (
                          <div className="mt-2 space-y-1">
                            {group.items.map((item) => (
                              <p key={`${group.label}-${item.field}`} className="text-xs text-zinc-400">
                                {item.field}: <span className="text-zinc-200">{item.property}</span>
                              </p>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-zinc-600">No mapped fields for this destination.</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium text-zinc-300">Markdown Preview</Label>
                  <div className="w-full max-h-[360px] overflow-y-auto rounded-xl border border-white/10 bg-zinc-900 p-4">
                    <pre className="whitespace-pre-wrap font-mono text-xs leading-6 text-zinc-300">
                      {notionPreview.markdown}
                    </pre>
                  </div>
                </div>
              </div>
            )}

            <DialogFooter>
              <Button
                variant="ghost"
                onClick={() => setNotionPreviewOpen(false)}
                className="cursor-pointer text-zinc-500 hover:text-zinc-300"
              >
                Close
              </Button>
              {notionPreview?.markdownPath && (
                <Button
                  variant="outline"
                  onClick={() => void invoke('open_external_url', { url: notionPreview.markdownPath })}
                  className="cursor-pointer gap-2 border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open Markdown
                </Button>
              )}
              <Button
                onClick={exportToNotion}
                disabled={exporting === 'Notion' || !notionPreview?.readyToSync}
                className="cursor-pointer gap-2 bg-purple-600 text-white hover:bg-purple-500 disabled:opacity-60"
              >
                {exporting === 'Notion' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Syncing...
                  </>
                ) : (
                  <>
                    <BookOpen className="h-4 w-4" />
                    Sync To Notion
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
          <DialogContent className="max-w-md border-white/10 bg-zinc-950">
            <div className="mb-2 -mt-6 h-px bg-gradient-to-r from-transparent via-purple-500/30 to-transparent" />
            <DialogHeader>
              <DialogTitle className="bg-gradient-to-r from-purple-400 to-pink-400 bg-clip-text text-lg font-semibold text-transparent">
                Send Follow-Up Email
              </DialogTitle>
            </DialogHeader>
            {emailDraft && (
              <div className="space-y-3 py-2">
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-zinc-300">Subject</Label>
                  <Input
                    value={emailDraft.subject}
                    onChange={(event) => setEmailDraft({ ...emailDraft, subject: event.target.value })}
                    className="h-10 border-white/10 bg-zinc-900 text-sm text-zinc-300"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-zinc-300">Recipients</Label>
                  <p className="text-xs text-zinc-500">
                    {emailDraft.suggestedRecipients.length > 0
                      ? emailDraft.suggestedRecipients.join(', ')
                      : 'No recipients detected - they will be editable in your email client.'}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-zinc-300">Preview</Label>
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-white/10 bg-zinc-900 p-3">
                    <p className="whitespace-pre-wrap text-xs text-zinc-400">{emailDraft.body}</p>
                  </div>
                </div>
              </div>
            )}
            <DialogFooter>
              <Button
                variant="ghost"
                onClick={() => setEmailOpen(false)}
                className="cursor-pointer text-zinc-500 hover:text-zinc-300"
              >
                Cancel
              </Button>
              <Button
                onClick={sendEmail}
                disabled={exporting === 'Email'}
                className="cursor-pointer gap-2 bg-purple-600 text-white hover:bg-purple-500"
              >
                {exporting === 'Email' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Opening...
                  </>
                ) : (
                  <>
                    <Mail className="h-4 w-4" />
                    Open in Email Client
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    </TooltipProvider>
  );
};
