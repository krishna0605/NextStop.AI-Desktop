import fs from 'node:fs';
import path from 'node:path';
import type { DeviceRecord, JobRecord, StoreData } from '../types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function emptyStore(): StoreData {
  return {
    devices: {},
    jobs: {},
    meetingJobs: {},
  };
}

export class Store {
  private data: StoreData;

  constructor() {
    this.data = this.load();
  }

  private load(): StoreData {
    fs.mkdirSync(DATA_DIR, { recursive: true });

    if (!fs.existsSync(STORE_PATH)) {
      const seed = emptyStore();
      fs.writeFileSync(STORE_PATH, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }

    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      return {
        devices: parsed.devices ?? {},
        jobs: parsed.jobs ?? {},
        meetingJobs: parsed.meetingJobs ?? {},
      };
    } catch {
      const seed = emptyStore();
      fs.writeFileSync(STORE_PATH, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }
  }

  private persist() {
    fs.writeFileSync(STORE_PATH, JSON.stringify(this.data, null, 2), 'utf8');
  }

  upsertDevice(record: DeviceRecord) {
    this.data.devices[record.deviceId] = record;
    this.persist();
  }

  getDevice(deviceId: string): DeviceRecord | null {
    return this.data.devices[deviceId] ?? null;
  }

  findDeviceByRefreshTokenHash(tokenHash: string): DeviceRecord | null {
    for (const device of Object.values(this.data.devices)) {
      if (device.refreshTokenHash === tokenHash) {
        return device;
      }
    }
    return null;
  }

  upsertJob(job: JobRecord) {
    this.data.jobs[job.jobId] = job;
    this.data.meetingJobs[job.meetingId] = job.jobId;
    this.persist();
  }

  getJob(jobId: string): JobRecord | null {
    return this.data.jobs[jobId] ?? null;
  }

  getJobByMeeting(meetingId: string): JobRecord | null {
    const jobId = this.data.meetingJobs[meetingId];
    if (!jobId) {
      return null;
    }
    return this.data.jobs[jobId] ?? null;
  }
}
