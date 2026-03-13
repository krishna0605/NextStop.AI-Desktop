import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { BookOpen, Mail, Loader2, Copy } from 'lucide-react';

interface ExportBarProps {
  meetingId: string;
  hasNotion: boolean;
}

export const ExportBar: React.FC<ExportBarProps> = ({ meetingId, hasNotion }) => {
  const [exporting, setExporting] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailDraft, setEmailDraft] = useState<{ subject: string; body: string; suggestedRecipients: string[] } | null>(null);

  const runExport = async (target: string, fn: () => Promise<void>) => {
    try { setExporting(target); await fn(); toast.success(`${target} export successful!`); }
    catch (e) { toast.error(`${target} export failed: ${e}`); }
    finally { setExporting(null); }
  };

  const exportToNotion = () => runExport('Notion', async () => {
    await invoke('export_to_notion', { meetingId });
  });

  const openEmailDraft = async () => {
    try {
      setExporting('Email');
      const draft = await invoke<{ subject: string; body: string; suggestedRecipients: string[] }>('generate_email_draft', { meetingId });
      setEmailDraft(draft);
      setEmailOpen(true);
    } catch (e) {
      toast.error(`Failed to generate email draft: ${e}`);
    } finally {
      setExporting(null);
    }
  };

  const sendEmail = async () => {
    if (!emailDraft) return;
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
    } catch (e) {
      toast.error(`Failed to open email client: ${e}`);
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
    } catch (e) {
      toast.error(`Failed to copy: ${e}`);
    } finally {
      setExporting(null);
    }
  };

  return (
    <TooltipProvider delay={300}>
      <>
        <Card className="glass-card border-white/[0.06] bg-white/[0.03]">
          <div className="h-px bg-gradient-to-r from-transparent via-purple-500/30 to-transparent" />

          <CardHeader className="py-3 px-5">
            <CardTitle className="text-sm font-semibold text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-pink-400">
              Export & Share
            </CardTitle>
          </CardHeader>

          <CardContent className="px-5 pb-4">
            <div className="flex gap-2 flex-wrap">
              <Tooltip>
                <TooltipTrigger>
                  <Button variant="outline" size="sm" onClick={exportToNotion}
                    disabled={!hasNotion || exporting === 'Notion'}
                    className="border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white cursor-pointer disabled:opacity-40 gap-2">
                    {exporting === 'Notion' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookOpen className="w-3.5 h-3.5" />}
                    Notion
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{!hasNotion ? 'Connect Notion in Integrations first' : 'Export meeting notes to Notion'}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger>
                  <Button variant="outline" size="sm" onClick={openEmailDraft}
                    disabled={exporting === 'Email'}
                    className="border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white cursor-pointer disabled:opacity-40 gap-2">
                    {exporting === 'Email' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                    Email
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Generate and send a follow-up email</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger>
                  <Button variant="outline" size="sm" onClick={copyMarkdown}
                    disabled={exporting === 'Copy'}
                    className="border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white cursor-pointer disabled:opacity-40 gap-2">
                    {exporting === 'Copy' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy meeting notes as Markdown to clipboard</TooltipContent>
              </Tooltip>
            </div>
          </CardContent>
        </Card>

        <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
          <DialogContent className="bg-zinc-950 border-white/10 max-w-md">
            <div className="h-px bg-gradient-to-r from-transparent via-purple-500/30 to-transparent -mt-6 mb-2" />
            <DialogHeader>
              <DialogTitle className="text-lg font-semibold text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-pink-400">
                Send Follow-Up Email
              </DialogTitle>
            </DialogHeader>
            {emailDraft && (
              <div className="space-y-3 py-2">
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-zinc-300">Subject</Label>
                  <Input
                    value={emailDraft.subject}
                    onChange={(e) => setEmailDraft({ ...emailDraft, subject: e.target.value })}
                    className="bg-zinc-900 border-white/10 text-sm text-zinc-300 h-10"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-zinc-300">Recipients</Label>
                  <p className="text-xs text-zinc-500">
                    {emailDraft.suggestedRecipients.length > 0
                      ? emailDraft.suggestedRecipients.join(', ')
                      : 'No recipients detected — they will be editable in your email client.'}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-zinc-300">Preview</Label>
                  <div className="bg-zinc-900 border border-white/10 rounded-lg p-3 max-h-48 overflow-y-auto">
                    <p className="text-xs text-zinc-400 whitespace-pre-wrap">{emailDraft.body}</p>
                  </div>
                </div>
              </div>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={() => setEmailOpen(false)} className="text-zinc-500 hover:text-zinc-300 cursor-pointer">
                Cancel
              </Button>
              <Button onClick={sendEmail} disabled={exporting === 'Email'}
                className="bg-purple-600 hover:bg-purple-500 text-white cursor-pointer gap-2">
                {exporting === 'Email' ? <><Loader2 className="w-4 h-4 animate-spin" /> Opening...</> : <><Mail className="w-4 h-4" /> Open in Email Client</>}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    </TooltipProvider>
  );
};
