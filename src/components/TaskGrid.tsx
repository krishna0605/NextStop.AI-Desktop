import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { CheckSquare, Pencil, X, User, Calendar } from 'lucide-react';

interface ActionItem {
  id: string;
  description: string;
  assignee?: string | null;
  dueDate?: string | null;
  status: string;
}

interface TaskGridProps {
  actionItems: ActionItem[];
  onItemHover?: (chunkId: string | null) => void;
  onItemsChange?: () => void;
}

const statusBadgeClass: Record<string, string> = {
  done:     'text-emerald-400 border-emerald-500/20 bg-emerald-500/10',
  rejected: 'text-red-400 border-red-500/20 bg-red-500/10',
  pending:  'text-amber-400 border-amber-500/20 bg-amber-500/10',
};

export const TaskGrid: React.FC<TaskGridProps> = ({ actionItems, onItemHover, onItemsChange }) => {
  const [editingId, setEditingId] = useState<string | null>(null);

  const handleStatusToggle = async (item: ActionItem) => {
    const newStatus = item.status === 'done' ? 'pending' : 'done';
    try {
      await invoke('update_action_item', { id: item.id, status: newStatus });
      onItemsChange?.();
    } catch (e) {
      console.error('[TaskGrid] Failed to update status:', e);
    }
  };

  return (
    <TooltipProvider delay={200}>
      <Card className="glass-card border-white/[0.06] bg-white/[0.03] flex flex-col overflow-hidden">
        <CardHeader className="py-3 px-4 shrink-0 border-b border-white/5">
          <CardTitle className="text-sm font-semibold text-amber-400 flex items-center gap-2">
            <CheckSquare className="w-4 h-4" />
            Action Items
            <Badge variant="outline" className="ml-auto text-xs text-zinc-500 border-white/10">
              {actionItems.filter(i => i.status === 'done').length}/{actionItems.length}
            </Badge>
          </CardTitle>
        </CardHeader>

        <CardContent className="p-2 flex-1 overflow-hidden">
          {actionItems.length === 0 ? (
            <div className="flex items-center justify-center h-full text-zinc-600 text-sm">
              No action items detected
            </div>
          ) : (
            <ScrollArea className="h-full">
              <div className="flex flex-col gap-1.5 pr-2 py-1">
                {actionItems.map((item) => {
                  const isDone = item.status === 'done';

                  return (
                    <div
                      key={item.id}
                      onMouseEnter={() => onItemHover?.(item.id)}
                      onMouseLeave={() => onItemHover?.(null)}
                      className={`flex items-start gap-2.5 px-3 py-2.5 rounded-lg border transition-all ${
                        editingId === item.id
                          ? 'border-blue-500/30 bg-blue-500/5'
                          : 'border-white/5 bg-black/15 hover:border-white/10'
                      }`}
                    >
                      {/* Checkbox */}
                      <Checkbox
                        checked={isDone}
                        onCheckedChange={() => handleStatusToggle(item)}
                        className="mt-0.5 shrink-0 border-zinc-600 data-[state=checked]:bg-emerald-600 data-[state=checked]:border-emerald-600 cursor-pointer"
                      />

                      {/* Content */}
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm leading-relaxed ${isDone ? 'line-through text-zinc-600' : 'text-zinc-300'}`}>
                          {item.description}
                        </p>
                        <div className="flex gap-2 mt-1.5 flex-wrap items-center">
                          {item.assignee && (
                            <span className="text-xs text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded flex items-center gap-1">
                              <User className="w-3 h-3" />
                              {item.assignee}
                            </span>
                          )}
                          {item.dueDate && (
                            <span className="text-xs text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {item.dueDate}
                            </span>
                          )}
                          <Badge
                            variant="outline"
                            className={`text-xs font-semibold capitalize ${statusBadgeClass[item.status] || statusBadgeClass.pending}`}
                          >
                            {item.status}
                          </Badge>
                        </div>
                      </div>

                      {/* Edit toggle */}
                      <Tooltip>
                        <TooltipTrigger>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 w-6 p-0 text-zinc-600 hover:text-zinc-300 shrink-0 cursor-pointer"
                            onClick={() => setEditingId(editingId === item.id ? null : item.id)}
                          >
                            {editingId === item.id ? <X className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{editingId === item.id ? 'Cancel edit' : 'Edit item'}</TooltipContent>
                      </Tooltip>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </TooltipProvider>
  );
};


