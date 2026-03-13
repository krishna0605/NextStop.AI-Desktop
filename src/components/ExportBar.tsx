import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { BookOpen, CalendarCheck, Mail, Loader2 } from 'lucide-react';

interface ExportBarProps {
  meetingId: string;
  hasNotion: boolean;
  hasGoogle: boolean;
}

export const ExportBar: React.FC<ExportBarProps> = ({ meetingId, hasNotion, hasGoogle }) => {
  const [exporting, setExporting] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState('');

  const runExport = async (target: string, fn: () => Promise<void>) => {
    try { setExporting(target); await fn(); toast.success(`${target} export successful!`); }
    catch (e) { toast.error(`${target} export failed: ${e}`); }
    finally { setExporting(null); }
  };

  const exportToNotion = () => runExport('Notion', async () => {
    await invoke('export_to_notion', { meetingId });
  });

  const exportToCalendar = () => runExport('Calendar', async () => {
    await invoke('export_to_google_calendar', { meetingId });
  });

  const sendEmail = () => runExport('Email', async () => {
    await invoke('send_follow_up_email', { meetingId, to: emailTo });
    setEmailOpen(false);
    setEmailTo('');
  });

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
                  <Button variant="outline" size="sm" onClick={exportToCalendar}
                    disabled={!hasGoogle || exporting === 'Calendar'}
                    className="border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white cursor-pointer disabled:opacity-40 gap-2">
                    {exporting === 'Calendar' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarCheck className="w-3.5 h-3.5" />}
                    Calendar
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{!hasGoogle ? 'Connect Google Calendar first' : 'Export action items to Google Calendar'}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger>
                  <Button variant="outline" size="sm" onClick={() => setEmailOpen(true)}
                    className="border-white/10 text-zinc-300 hover:bg-white/[0.04] hover:text-white cursor-pointer gap-2">
                    <Mail className="w-3.5 h-3.5" />
                    Email
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Send meeting summary as email</TooltipContent>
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
            <div className="space-y-3 py-2">
              <div className="space-y-2">
                <Label htmlFor="email-recipient" className="text-sm font-medium text-zinc-300">Recipient Email</Label>
                <Input
                  id="email-recipient"
                  type="email"
                  value={emailTo}
                  onChange={(e) => setEmailTo(e.target.value)}
                  placeholder="team@company.com"
                  className="bg-zinc-900 border-white/10 text-sm text-zinc-300 placeholder:text-zinc-600 focus-visible:ring-purple-500/30 h-10"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setEmailOpen(false)} className="text-zinc-500 hover:text-zinc-300 cursor-pointer">
                Cancel
              </Button>
              <Button onClick={sendEmail} disabled={!emailTo || exporting === 'Email'}
                className="bg-purple-600 hover:bg-purple-500 text-white cursor-pointer gap-2">
                {exporting === 'Email' ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending...</> : <><Mail className="w-4 h-4" /> Send Email</>}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    </TooltipProvider>
  );
};
