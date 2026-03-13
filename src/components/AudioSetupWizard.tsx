import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface AudioDeviceInfo {
  name: String;
  is_default: boolean;
}

interface Props {
  onComplete: () => void;
}

export function AudioSetupWizard({ onComplete }: Props) {
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [selectedDevice, setSelectedDevice] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    async function fetchDevices() {
      try {
        const devs = await invoke<AudioDeviceInfo[]>('get_audio_devices');
        setDevices(devs);
        const savedDevice = await invoke<string | null>('get_audio_input_device');
        const matchedSavedDevice = savedDevice ? devs.find((d) => d.name === savedDevice) : null;
        const defaultDev = devs.find(d => d.is_default);
        if (matchedSavedDevice) setSelectedDevice(matchedSavedDevice.name as string);
        else if (defaultDev) setSelectedDevice(defaultDev.name as string);
        else if (devs.length > 0) setSelectedDevice(devs[0].name as string);
      } catch (e) { console.error('Failed to get audio devices', e); }
      finally { setLoading(false); }
    }
    fetchDevices();
  }, []);

  const confirmSelection = async () => {
    if (!selectedDevice) return;
    try { setSaving(true); await invoke('set_audio_input_device', { name: selectedDevice }); onComplete(); }
    catch (e) { console.error('Failed to save audio input device', e); }
    finally { setSaving(false); }
  };

  if (loading) return <p className="text-sm text-zinc-500 animate-pulse">Loading devices...</p>;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label className="text-xs text-zinc-400">Microphone Device</Label>
        <Select value={selectedDevice} onValueChange={(val) => { if (val) setSelectedDevice(val); }}>
          <SelectTrigger className="h-9 bg-zinc-900 border-white/10 text-sm text-zinc-300">
            <SelectValue placeholder="Select a device" />
          </SelectTrigger>
          <SelectContent>
            {devices.map((d, i) => (
              <SelectItem key={i} value={d.name as string}>
                {d.name} {d.is_default ? '(Default)' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Button
        onClick={confirmSelection}
        disabled={!selectedDevice || saving}
        className="w-full h-9 bg-purple-600 hover:bg-purple-500 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Confirm & Continue'}
      </Button>
    </div>
  );
}


