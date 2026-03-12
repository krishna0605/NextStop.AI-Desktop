import React from 'react';

interface NavSidebarProps {
  currentView: string;
  onNavigate: (view: string) => void;
  isRecording: boolean;
}

const navItems = [
  { id: 'home', icon: '🏠', label: 'Home' },
  { id: 'live', icon: '🎤', label: 'Live Meeting' },
  { id: 'integrations', icon: '🔗', label: 'Integrations' },
  { id: 'settings', icon: '⚙️', label: 'Settings' },
];

export const NavSidebar: React.FC<NavSidebarProps> = ({ currentView, onNavigate, isRecording }) => {
  return (
    <nav
      style={{
        width: '64px',
        background: 'linear-gradient(180deg, #0d1117 0%, #161b22 100%)',
        borderRight: '1px solid rgba(255, 255, 255, 0.06)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        paddingTop: '16px',
        gap: '4px',
        flexShrink: 0,
      }}
    >
      {/* Logo */}
      <div
        style={{
          width: '36px',
          height: '36px',
          borderRadius: '10px',
          background: 'linear-gradient(135deg, #8ab4f8, #bb86fc)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '18px',
          fontWeight: 700,
          color: '#fff',
          marginBottom: '20px',
          cursor: 'pointer',
        }}
        onClick={() => onNavigate('home')}
        title="Dory AI"
      >
        D
      </div>

      {navItems.map((item) => {
        const isActive = currentView === item.id || 
          (item.id === 'live' && currentView === 'live') ||
          (item.id === 'home' && currentView.startsWith('review'));
        
        return (
          <button
            key={item.id}
            onClick={() => onNavigate(item.id)}
            title={item.label}
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '12px',
              border: 'none',
              background: isActive
                ? 'rgba(138, 180, 248, 0.15)'
                : 'transparent',
              color: isActive ? '#8ab4f8' : '#666',
              fontSize: '18px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.2s ease',
              position: 'relative',
            }}
          >
            {item.icon}
            {/* Live indicator */}
            {item.id === 'live' && isRecording && (
              <span
                style={{
                  position: 'absolute',
                  top: '6px',
                  right: '6px',
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: '#ff4444',
                  animation: 'pulse 1.5s infinite',
                }}
              />
            )}
          </button>
        );
      })}

      {/* Spacer */}
      <div style={{ flex: 1 }} />

      {/* Status indicator */}
      <div
        style={{
          marginBottom: '16px',
          fontSize: '10px',
          color: isRecording ? '#ff4444' : '#444',
          fontWeight: 600,
          textAlign: 'center',
          letterSpacing: '0.5px',
        }}
      >
        {isRecording ? 'LIVE' : 'IDLE'}
      </div>
    </nav>
  );
};
