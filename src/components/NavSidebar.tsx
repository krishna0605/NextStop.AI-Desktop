import React from 'react';
import {
  Award,
  Chrome,
  FileText,
  Home,
  MonitorPlay,
  Puzzle,
  Settings,
} from 'lucide-react';
import { type UiMode } from '@/lib/uiMode';

interface NavSidebarProps {
  currentView: string;
  onNavigate: (view: string) => void;
  uiMode: UiMode;
  onModeChange: (mode: UiMode) => void;
  isRecording?: boolean;
}

const navItems = [
  { id: 'home', icon: Home, label: 'Home' },
  { id: 'meetings', icon: MonitorPlay, label: 'Recordings' },
  { id: 'integrations', icon: Puzzle, label: 'Integrations' },
  { id: 'google', icon: Chrome, label: 'Google' },
  { id: 'notion', icon: FileText, label: 'Notion' },
  { id: 'settings', icon: Settings, label: 'Settings' },
];

export const NavSidebar: React.FC<NavSidebarProps> = ({
  currentView,
  onNavigate,
  uiMode,
  onModeChange,
}) => {
  const isAdvancedMode = uiMode === 'advanced';

  return (
    <nav className="flex h-full w-[78px] shrink-0 flex-col items-center border-r border-white/[0.08] bg-black py-6">
      <button
        onClick={() => onNavigate('home')}
        className="brand-float-button flex h-12 w-12 items-center justify-center overflow-hidden rounded-[16px] border border-transparent transition-transform hover:scale-[1.02]"
        aria-label="Open home"
      >
        <img
          src="/branding/nextstop-icon-1024.png"
          alt="NextStop AI"
          className="h-12 w-12 object-contain"
        />
      </button>

      <div className="mt-14 flex flex-1 flex-col items-center gap-5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentView === item.id;

          return (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              title={item.label}
              className={`brand-nav-item flex h-12 w-12 items-center justify-center rounded-[17px] border border-transparent transition-colors ${
                isActive
                  ? 'brand-nav-item-active text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]'
                  : 'text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300'
              }`}
            >
              <Icon className="h-[18px] w-[18px]" />
            </button>
          );
        })}

        <div className="mt-1 flex flex-col items-center gap-2">
          <span className="text-[9px] font-semibold uppercase tracking-[0.22em] text-zinc-500">
            Mode
          </span>
          <button
            type="button"
            title={`Switch to ${isAdvancedMode ? 'simple' : 'advanced'} mode`}
            aria-label={`Switch to ${isAdvancedMode ? 'simple' : 'advanced'} mode`}
            aria-pressed={isAdvancedMode}
            onClick={() => onModeChange(isAdvancedMode ? 'simple' : 'advanced')}
            className="brand-mode-toggle group relative flex h-[68px] w-[42px] cursor-pointer items-center justify-center rounded-[20px] border border-white/[0.08] bg-[rgba(255,255,255,0.03)] transition-all duration-200"
          >
            <span className="pointer-events-none absolute top-2 text-[8px] font-bold uppercase tracking-[0.2em] text-zinc-500 transition-colors group-hover:text-zinc-300">
              S
            </span>
            <span className="pointer-events-none absolute bottom-2 text-[8px] font-bold uppercase tracking-[0.2em] text-zinc-500 transition-colors group-hover:text-zinc-300">
              A
            </span>
            <span
              className={`pointer-events-none absolute left-[5px] h-[26px] w-[30px] rounded-[14px] border border-[rgba(255,255,255,0.14)] bg-[linear-gradient(145deg,rgba(248,222,79,0.96),rgba(241,118,53,0.92),rgba(65,90,178,0.9))] shadow-[0_8px_24px_rgba(65,90,178,0.28),0_0_28px_rgba(241,118,53,0.18)] transition-transform duration-300 ease-out ${
                isAdvancedMode ? 'translate-y-[16px]' : 'translate-y-[-16px]'
              }`}
            />
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-col items-center gap-3">
        <button className="flex h-8 w-8 items-center justify-center rounded-full bg-[#facc15] text-black transition-colors hover:bg-[#fde047]">
          <Award className="h-4 w-4" fill="currentColor" strokeWidth={1} />
        </button>

        <button className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border border-white/[0.08] bg-[radial-gradient(circle_at_30%_30%,#fef3c7,transparent_25%),linear-gradient(135deg,#9ca3af,#e5e7eb)] text-[11px] font-semibold text-zinc-700">
          A
        </button>
      </div>
    </nav>
  );
};
