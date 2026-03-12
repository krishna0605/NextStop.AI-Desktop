import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';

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
        const matchedSavedDevice = savedDevice
          ? devs.find((d) => d.name === savedDevice)
          : null;
        const defaultDev = devs.find(d => d.is_default);
        if (matchedSavedDevice) {
            setSelectedDevice(matchedSavedDevice.name as string);
        } else if (defaultDev) {
            setSelectedDevice(defaultDev.name as string);
        } else if (devs.length > 0) {
            setSelectedDevice(devs[0].name as string);
        }
      } catch (e) {
        console.error('Failed to get audio devices', e);
      } finally {
        setLoading(false);
      }
    }
    fetchDevices();
  }, []);

  const confirmSelection = async () => {
    if (!selectedDevice) return;

    try {
      setSaving(true);
      await invoke('set_audio_input_device', { name: selectedDevice });
      onComplete();
    } catch (e) {
      console.error('Failed to save audio input device', e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ padding: '20px', background: '#222', borderRadius: '8px', marginBottom: '20px' }}>
      <h2>Audio Setup Wizard</h2>
      <p style={{ color: '#aaa' }}>Select your primary microphone before starting the meeting.</p>
      
      {loading ? (
        <p>Loading devices...</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          <select 
            value={selectedDevice}
            onChange={(e) => setSelectedDevice(e.target.value)}
            style={{ padding: '10px', background: '#333', color: '#fff', border: '1px solid #444', borderRadius: '4px' }}
          >
            {devices.map((d, i) => (
              <option key={i} value={d.name as string}>
                {d.name} {d.is_default ? '(Default)' : ''}
              </option>
            ))}
          </select>

          <button 
            onClick={confirmSelection}
            disabled={!selectedDevice || saving}
            style={{ background: '#4CAF50', color: '#fff', border: 'none', padding: '10px 20px', borderRadius: '4px', cursor: selectedDevice && !saving ? 'pointer' : 'not-allowed' }}
          >
            {saving ? 'Saving...' : 'Confirm & Continue'}
          </button>
        </div>
      )}
    </div>
  );
}
