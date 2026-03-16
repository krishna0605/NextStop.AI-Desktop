import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { BookOpen, Copy, ExternalLink, FileDown, Loader2, Mail } from 'lucide-react';

interface ExportBarProps {
  meetingId: string;
  hasNotion: boolean;
  draftStatus?: string;
  draftSource?: string;
  variant?: 'floating' | 'inline';
  notionAllowed?: boolean;
  emailAllowed?: boolean;
  pdfAllowed?: boolean;
  premiumGateMessage?: string;
  onOpenBillingWebsite?: () => void;
  onRefreshEntitlements?: () => void;
}

interface NotionDestination {
  id: string;
  title: string;
  kind: 'page';
  url?: string | null;
}

interface NotionConfig {
  parentPageId?: string | null;
  parentPageTitle?: string | null;
}

interface NotionPreview {
  meetingTitle: string;
  pageTitle: string;
  markdown: string;
  markdownPath: string;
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
    tags?: boolean;
    highlights: boolean;
    decisions: boolean;
    actionItems: boolean;
    risks?: boolean;
    followUpContext?: boolean;
    transcript?: boolean;
  };
  warnings: string[];
  readyToSync: boolean;
  tags: string[];
}

const NONE_VALUE = '__none__';
const REQUIRED_PARENT_PREFIX = 'NextStopAI';
const AUTO_PAGE_TITLE_TEMPLATE = '{meeting_title} - {date}';

export const ExportBar: React.FC<ExportBarProps> = ({
  meetingId,
  hasNotion,
  draftStatus,
  draftSource,
  variant = 'floating',
  notionAllowed = true,
  emailAllowed = true,
  pdfAllowed = true,
  premiumGateMessage,
  onOpenBillingWebsite,
  onRefreshEntitlements,
}) => {
  const [exporting, setExporting] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [notionPreviewOpen, setNotionPreviewOpen] = useState(false);
  const [notionPreview, setNotionPreview] = useState<NotionPreview | null>(null);
  const [pageDestinations, setPageDestinations] = useState<NotionDestination[]>([]);
  const [selectedParentPageId, setSelectedParentPageId] = useState('');
  const [selectedParentPageTitle, setSelectedParentPageTitle] = useState('');
  const [pageTitleDraft, setPageTitleDraft] = useState('');
  const [emailDraft, setEmailDraft] = useState<{ subject: string; body: string; suggestedRecipients: string[]; source?: string } | null>(null);

  const findDestinationTitle = (id: string) =>
    pageDestinations.find((destination) => destination.id === id)?.title ?? '';

  const loadNotionPreview = async () => {
    try {
      setExporting('Notion');
      const [config, destinations] = await Promise.all([
        invoke<NotionConfig>('get_notion_config'),
        invoke<NotionDestination[]>('list_notion_destinations'),
      ]);
      const nextPages = destinations.filter((destination) => destination.kind === 'page');

      const configuredParentPageId = config.parentPageId?.trim() ?? '';
      const nextParentPageId = nextPages.some((page) => page.id === configuredParentPageId)
        ? configuredParentPageId
        : nextPages.length === 1
          ? nextPages[0].id
          : '';
      const nextParentPageTitle = nextParentPageId
        ? nextPages.find((destination) => destination.id === nextParentPageId)?.title ||
          config.parentPageTitle?.trim() ||
          ''
        : '';

      const preview = await invoke<NotionPreview>('preview_notion_export', {
        meetingId,
        parentPageId: nextParentPageId || null,
        parentPageTitle: nextParentPageTitle || null,
        pageTitle: null,
      });

      setPageDestinations(nextPages);
      setSelectedParentPageId(nextParentPageId);
      setSelectedParentPageTitle(nextParentPageTitle);
      setPageTitleDraft(preview.pageTitle);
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
        parentPageId: selectedParentPageId || null,
        parentPageTitle: selectedParentPageTitle || null,
        pageTitle: pageTitleDraft || null,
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
      const draft = await invoke<{ subject: string; body: string; suggestedRecipients: string[]; source?: string }>('generate_email_draft', { meetingId });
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

  const exportPdf = async () => {
    try {
      setExporting('PDF');
      const pdfPath = await invoke<string>('export_meeting_pdf', { meetingId });
      await invoke('open_external_url', { url: pdfPath });
      toast.success('PDF exported to your local meeting archive');
    } catch (error) {
      toast.error(`Failed to export PDF: ${error}`);
    } finally {
      setExporting(null);
    }
  };

  const containerClassName =
    variant === 'inline'
      ? 'flex flex-wrap items-center gap-3'
      : 'pointer-events-none fixed bottom-6 right-6 z-40 flex flex-col gap-3 sm:flex-row';
  const chipClassName =
    variant === 'inline'
      ? 'mb-1 flex flex-wrap gap-2'
      : 'pointer-events-auto mb-1 flex flex-wrap justify-end gap-2 sm:absolute sm:-top-10 sm:right-0';
  const buttonClassName =
    variant === 'inline'
      ? 'h-11 cursor-pointer gap-2 rounded-2xl border-white/10 bg-black/40 px-4 text-sm font-semibold text-zinc-200 hover:bg-white/[0.08] hover:text-white disabled:opacity-40'
      : 'pointer-events-auto h-12 cursor-pointer gap-2 rounded-2xl border-white/10 bg-black/85 px-5 text-sm font-semibold text-zinc-200 shadow-[0_20px_60px_rgba(0,0,0,0.35)] backdrop-blur-xl hover:bg-white/[0.08] hover:text-white disabled:opacity-40';
  const anyPremiumExportLocked = !notionAllowed || !emailAllowed || !pdfAllowed;

  return (
    <>
      <div className={containerClassName}>
        {(draftStatus || draftSource) && (
          <div className={chipClassName}>
            {draftStatus ? (
              <Badge className="border-white/10 bg-black/80 text-zinc-300">
                Draft {draftStatus.replace('_', ' ')}
              </Badge>
            ) : null}
            {draftSource ? (
              <Badge className="border-white/10 bg-black/80 text-zinc-300">
                {draftSource}
              </Badge>
            ) : null}
          </div>
        )}
        <Button
          variant="outline"
          onClick={loadNotionPreview}
          disabled={!hasNotion || !notionAllowed || exporting === 'Notion'}
          className={`brand-float-button ${buttonClassName}`}
          title={
            !hasNotion
              ? 'Connect Notion in Integrations first'
              : !notionAllowed
                ? premiumGateMessage || 'Upgrade on the website to unlock Notion export'
              : 'Preview the meeting page before syncing it to Notion'
          }
        >
          {exporting === 'Notion' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <BookOpen className="h-4 w-4" />
          )}
          Notion
        </Button>

        <Button
          variant="outline"
          onClick={openEmailDraft}
          disabled={!emailAllowed || exporting === 'Email'}
          className={`brand-float-button-gold ${buttonClassName}`}
          title={emailAllowed ? 'Generate and send a follow-up email' : premiumGateMessage || 'Upgrade on the website to unlock email export'}
        >
          {exporting === 'Email' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Mail className="h-4 w-4" />
          )}
          Email
        </Button>

        <Button
          variant="outline"
          onClick={copyMarkdown}
          disabled={exporting === 'Copy'}
          className={`brand-float-button ${buttonClassName}`}
          title="Copy meeting notes as Markdown to clipboard"
        >
          {exporting === 'Copy' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
          Copy
        </Button>

        <Button
          variant="outline"
          onClick={exportPdf}
          disabled={!pdfAllowed || exporting === 'PDF'}
          className={`brand-float-button ${buttonClassName}`}
          title={pdfAllowed ? 'Export this meeting as a local PDF' : premiumGateMessage || 'Upgrade on the website to unlock PDF export'}
        >
          {exporting === 'PDF' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <FileDown className="h-4 w-4" />
          )}
          PDF
        </Button>
      </div>

      {anyPremiumExportLocked ? (
        <div
          data-testid="export-premium-gate"
          className="mt-3 rounded-2xl border border-amber-500/20 bg-amber-500/10 px-4 py-3"
        >
          <p className="text-sm font-medium text-amber-100">Premium exports are website-plan controlled.</p>
          <p className="mt-1 text-xs leading-5 text-amber-50/80">
            {premiumGateMessage ||
              'Upgrade on the website and then refresh entitlements here to unlock Notion, email, and PDF export.'}
          </p>
          {(onOpenBillingWebsite || onRefreshEntitlements) ? (
            <div className="mt-3 flex flex-wrap gap-3">
              {onOpenBillingWebsite ? (
                <Button
                  variant="outline"
                  onClick={onOpenBillingWebsite}
                  className="h-9 cursor-pointer border-amber-300/30 bg-transparent px-3 text-xs text-amber-100 hover:bg-amber-300/10 hover:text-white"
                >
                  Upgrade On Website
                </Button>
              ) : null}
              {onRefreshEntitlements ? (
                <Button
                  variant="ghost"
                  onClick={onRefreshEntitlements}
                  className="h-9 cursor-pointer px-3 text-xs text-amber-100 hover:text-white"
                >
                  Refresh Entitlements
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <>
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
                <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
                  <div className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3">
                    <Label className="text-xs text-zinc-500">Destination Page</Label>
                    <Select
                      value={selectedParentPageId || NONE_VALUE}
                      onValueChange={(value) => {
                        const nextValue = !value || value === NONE_VALUE ? '' : value;
                        setSelectedParentPageId(nextValue);
                        setSelectedParentPageTitle(nextValue ? findDestinationTitle(nextValue) : '');
                      }}
                    >
                      <SelectTrigger className="mt-2 h-10 w-full border-white/[0.06] bg-zinc-900 text-sm text-zinc-300">
                        <SelectValue placeholder={`Select a ${REQUIRED_PARENT_PREFIX} page`}>
                          {selectedParentPageId ? findDestinationTitle(selectedParentPageId) : undefined}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>No page selected</SelectItem>
                        {pageDestinations.map((page) => (
                          <SelectItem key={page.id} value={page.id}>
                            {page.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="mt-2 text-[11px] text-zinc-600">
                      Only pages whose title starts with {REQUIRED_PARENT_PREFIX} are available here.
                    </p>
                  </div>

                  <div className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3">
                    <Label className="text-xs text-zinc-500">Page Title</Label>
                    <Input
                      value={pageTitleDraft}
                      onChange={(event) => setPageTitleDraft(event.target.value)}
                      className="mt-2 h-10 border-white/[0.06] bg-zinc-900 text-sm text-zinc-300"
                    />
                    <p className="mt-2 text-[11px] text-zinc-600">
                      This defaults to {AUTO_PAGE_TITLE_TEMPLATE} using the saved meeting title and date.
                    </p>
                  </div>
                </div>

                <div className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3">
                  <p className="text-sm font-semibold text-white">{notionPreview.meetingTitle}</p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {selectedParentPageTitle
                      ? `Parent page: ${selectedParentPageTitle}`
                      : notionPreview.destinationSummary}
                  </p>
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
                  {!!notionPreview.tags.length && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {notionPreview.tags.map((tag) => (
                        <Badge
                          key={`preview-tag-${tag}`}
                          className="border-sky-500/20 bg-sky-500/10 text-sky-200"
                        >
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <p className="mt-2 text-[11px] text-zinc-600">
                    Markdown artifact: {notionPreview.markdownPath}
                  </p>
                </div>

                <div className="w-full rounded-xl border border-white/10 bg-zinc-900/70 px-4 py-3">
                  <p className="text-sm font-semibold text-white">Structured Sections</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {([
                      ['metadata', 'Metadata', 'border-sky-500/20 bg-sky-500/10 text-sky-200'],
                      ['tags', 'Tags', 'border-cyan-500/20 bg-cyan-500/10 text-cyan-200'],
                      ['highlights', 'Highlights', 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200'],
                      ['decisions', 'Decisions', 'border-amber-500/20 bg-amber-500/10 text-amber-200'],
                      ['actionItems', 'Action Items', 'border-fuchsia-500/20 bg-fuchsia-500/10 text-fuchsia-200'],
                      ['risks', 'Risks / Blockers', 'border-rose-500/20 bg-rose-500/10 text-rose-200'],
                      ['followUpContext', 'Follow-Up', 'border-violet-500/20 bg-violet-500/10 text-violet-200'],
                      ['transcript', 'Transcript', 'border-zinc-600 bg-zinc-800 text-zinc-300'],
                    ] as const).map(([key, label, activeClass]) => (
                      <Badge
                        key={key}
                        className={
                          notionPreview.sectionPresence[key]
                            ? activeClass
                            : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                        }
                      >
                        {label}
                      </Badge>
                    ))}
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
                  <p className="text-[11px] text-zinc-600">
                    Draft source: {emailDraft.source === 'ai' ? 'AI Draft' : 'Fallback Draft'}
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
    </>
  );
};
