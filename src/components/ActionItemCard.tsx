import React from 'react';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { User, Calendar } from 'lucide-react';

interface ActionItemCardProps {
  id: string;
  description: string;
  assignee?: string | null;
  priority?: string | null;
  dueDate?: string | null;
  status: string;
  onStatusChange: (id: string, status: string) => void;
}

const priorityStyles: Record<string, string> = {
  High:   'text-red-400 border-red-500/20 bg-red-500/10',
  Medium: 'text-amber-400 border-amber-500/20 bg-amber-500/10',
  Low:    'text-emerald-400 border-emerald-500/20 bg-emerald-500/10',
};

export const ActionItemCard: React.FC<ActionItemCardProps> = ({
  id, description, assignee, priority, dueDate, status, onStatusChange,
}) => {
  const isDone = status === 'done';

  return (
    <div className={`glass-card p-3.5 mb-2 flex items-start gap-3 transition-all ${isDone ? 'opacity-50' : ''}`}>
      <Checkbox
        checked={isDone}
        onCheckedChange={() => onStatusChange(id, isDone ? 'pending' : 'done')}
        className="mt-0.5 shrink-0 border-zinc-600 data-[state=checked]:bg-purple-600 data-[state=checked]:border-purple-600 cursor-pointer"
      />
      <div className="flex-1 min-w-0">
        <p className={`text-sm text-zinc-300 leading-relaxed break-words ${isDone ? 'line-through text-zinc-600' : ''}`}>
          {description}
        </p>
        <div className="flex gap-2 mt-2 flex-wrap items-center">
          {priority && (
            <Badge variant="outline" className={`text-xs font-semibold ${priorityStyles[priority] || 'text-zinc-500 border-white/5'}`}>
              {priority}
            </Badge>
          )}
          {assignee && (
            <TooltipProvider delay={200}>
              <Tooltip>
                <TooltipTrigger>
                  <Badge variant="outline" className="text-xs text-purple-400 border-purple-500/20 bg-purple-500/10 gap-1 cursor-default">
                    <User className="w-3 h-3" />
                    {assignee}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>Assigned to {assignee}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {dueDate && (
            <span className="text-xs text-zinc-500 flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              {dueDate}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};


