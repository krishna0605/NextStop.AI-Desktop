import React, { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';

import {
  Settings, Plus, Calendar, FileText
} from 'lucide-react';

interface NotionDB {
  id: string;
  title: string;
}

export const IntegrationsView: React.FC = () => {
  const [notionConnected, setNotionConnected] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [notionDbs, setNotionDbs] = useState<NotionDB[]>([]);
  const [selectedDb, setSelectedDb] = useState('');
  const [followUpEmails, setFollowUpEmails] = useState(true);
  const [osNotifications, setOsNotifications] = useState(false);
  const [syncInterval, setSyncInterval] = useState('15');

  useEffect(() => {
    invoke<boolean>('is_notion_connected').then(setNotionConnected).catch(() => {});
    invoke<boolean>('is_google_connected').then(setGoogleConnected).catch(() => {});
  }, []);

  const connectNotion = async () => {
    try {
      await invoke('connect_notion');
      setNotionConnected(true);
      toast.success('Notion connected successfully');
      const dbs = await invoke<NotionDB[]>('list_notion_databases');
      setNotionDbs(dbs);
    } catch (e) { toast.error(`Failed to connect Notion: ${e}`); }
  };

  const disconnectNotion = async () => {
    try {
      await invoke('disconnect_notion');
      setNotionConnected(false);
      setNotionDbs([]);
      setSelectedDb('');
      toast.info('Notion disconnected');
    } catch (e) { toast.error(`Failed: ${e}`); }
  };

  const connectGoogle = async () => {
    try {
      await invoke('connect_google');
      setGoogleConnected(true);
      toast.success('Google Calendar connected');
    } catch (e) { toast.error(`Failed to connect Google: ${e}`); }
  };

  const disconnectGoogle = async () => {
    try {
      await invoke('disconnect_google');
      setGoogleConnected(false);
      toast.info('Google Calendar disconnected');
    } catch (e) { toast.error(`Failed: ${e}`); }
  };

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 relative">


        {/* Header */}
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          <h1 className="text-3xl font-bold tracking-tight text-white">Integrations</h1>
          <p className="text-sm mt-1.5 bg-gradient-to-r from-purple-400 to-teal-400 bg-clip-text text-transparent">
            Extend your workflow by connecting your favorite production tools.
          </p>
        </motion.div>

        {/* Connected Services */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
          className="mt-8">
          <div className="flex items-center gap-3 mb-4">
            <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Connected Services</p>
            <Separator className="flex-1 bg-white/[0.04]" />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {/* Notion Card */}
            <Card className="bg-[#1C1C1C] border-white/[0.06]">
              <CardContent className="p-6">
                <div className="flex items-start justify-between mb-5">
                  <div className="w-12 h-12 rounded-xl bg-zinc-800 border border-white/10 flex items-center justify-center">
                    <FileText className="w-5 h-5 text-white" />
                  </div>
                  <Badge className={`text-[10px] font-semibold px-2.5 py-0.5 ${
                    notionConnected
                      ? 'bg-transparent border-emerald-500/30 text-emerald-400'
                      : 'bg-transparent border-zinc-700 text-zinc-500'
                  }`}>
                    {notionConnected ? 'CONNECTED' : 'DISCONNECTED'}
                  </Badge>
                </div>

                <h3 className="text-lg font-bold text-white mb-1.5">Notion</h3>
                <p className="text-sm text-zinc-500 mb-5 leading-relaxed">
                  Sync your workspace pages and databases directly into your project context.
                </p>

                {notionConnected ? (
                  <div className="space-y-3">
                    {notionDbs.length > 0 && (
                      <div className="space-y-1.5">
                        <Label className="text-xs text-zinc-500">Target Database</Label>
                        <Select value={selectedDb} onValueChange={(val) => { if (val) setSelectedDb(val); }}>
                          <SelectTrigger className="h-9 bg-[#111] border-white/[0.06] text-sm text-zinc-300">
                            <SelectValue placeholder="Select a database" />
                          </SelectTrigger>
                          <SelectContent>
                            {notionDbs.map(db => (
                              <SelectItem key={db.id} value={db.id}>{db.title}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <Button
                      variant="outline"
                      onClick={disconnectNotion}
                      className="w-full border-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      Configure
                    </Button>
                  </div>
                ) : (
                  <Button
                    onClick={connectNotion}
                    className="w-full bg-white text-black hover:bg-zinc-200 font-semibold cursor-pointer gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    Connect
                  </Button>
                )}
              </CardContent>
            </Card>

            {/* Google Calendar Card */}
            <Card className="bg-[#1C1C1C] border-white/[0.06]">
              <CardContent className="p-6">
                <div className="flex items-start justify-between mb-5">
                  <div className="w-12 h-12 rounded-xl bg-zinc-800 border border-white/10 flex items-center justify-center">
                    <Calendar className="w-5 h-5 text-zinc-400" />
                  </div>
                  <Badge className={`text-[10px] font-semibold px-2.5 py-0.5 ${
                    googleConnected
                      ? 'bg-transparent border-emerald-500/30 text-emerald-400'
                      : 'bg-transparent border-zinc-700 text-zinc-500'
                  }`}>
                    {googleConnected ? 'CONNECTED' : 'DISCONNECTED'}
                  </Badge>
                </div>

                <h3 className="text-lg font-bold text-white mb-1.5">Google Calendar</h3>
                <p className="text-sm text-zinc-500 mb-5 leading-relaxed">
                  Automate your scheduling and synchronize deadlines with your personal calendar.
                </p>

                {googleConnected ? (
                  <Button
                    variant="outline"
                    onClick={disconnectGoogle}
                    className="w-full border-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    Configure
                  </Button>
                ) : (
                  <Button
                    onClick={connectGoogle}
                    className="w-full bg-white text-black hover:bg-zinc-200 font-semibold cursor-pointer gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    Connect
                  </Button>
                )}
              </CardContent>
            </Card>
          </div>
        </motion.div>

        {/* Global Preferences */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}
          className="mt-10">
          <div className="flex items-center gap-3 mb-4">
            <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Global Preferences</p>
            <Separator className="flex-1 bg-white/[0.04]" />
          </div>

          <Card className="bg-[#1C1C1C] border-white/[0.06]">
            <CardContent className="p-0">
              {/* Follow-up Emails */}
              <div className="flex items-center justify-between px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">Follow-up Emails</p>
                  <p className="text-xs text-zinc-500 mt-0.5 max-w-md">
                    Automatically send summary emails to your team after major integration syncs.
                  </p>
                </div>
                <Switch
                  checked={followUpEmails}
                  onCheckedChange={setFollowUpEmails}
                  className="cursor-pointer"
                />
              </div>

              <Separator className="bg-white/[0.04]" />

              {/* OS Notifications */}
              <div className="flex items-center justify-between px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">OS Notifications</p>
                  <p className="text-xs text-zinc-500 mt-0.5 max-w-md">
                    Receive desktop alerts when an integration requires manual re-authentication.
                  </p>
                </div>
                <Switch
                  checked={osNotifications}
                  onCheckedChange={setOsNotifications}
                  className="cursor-pointer"
                />
              </div>

              <Separator className="bg-white/[0.04]" />

              {/* Sync Interval */}
              <div className="flex items-center justify-between px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">Sync Interval</p>
                  <p className="text-xs text-zinc-500 mt-0.5 max-w-md">
                    Determine how often NextStop pulls data from connected services.
                  </p>
                </div>
                <Select value={syncInterval} onValueChange={(val) => { if (val) setSyncInterval(val); }}>
                  <SelectTrigger className="w-[160px] h-9 bg-[#111] border-white/[0.06] text-sm text-zinc-300 cursor-pointer">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">Every 5 minutes</SelectItem>
                    <SelectItem value="15">Every 15 minutes</SelectItem>
                    <SelectItem value="30">Every 30 minutes</SelectItem>
                    <SelectItem value="60">Every hour</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        {/* Footer */}
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}
          className="text-center mt-8 pb-8">
          <p className="text-sm text-zinc-600">
            Can't find what you're looking for?{' '}
            <button className="text-white underline underline-offset-4 hover:text-zinc-300 cursor-pointer transition-colors">
              Request an integration
            </button>
          </p>
        </motion.div>
      </div>
    </ScrollArea>
  );
};
