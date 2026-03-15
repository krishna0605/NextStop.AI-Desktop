export interface CaptureRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface CaptureWindowNode {
  hwnd: string;
  title: string;
  className: string;
  visible: boolean;
  style: number;
  exStyle: number;
  affinity?: number | null;
  rect: CaptureRect;
  children: CaptureWindowNode[];
}

export interface CaptureProcessInfo {
  processId: number;
  parentProcessId: number;
  commandLine?: string | null;
}

export interface CaptureDiagnosticsSummary {
  mainWindowAffinity?: number | null;
  d3dChildDetected: boolean;
  gpuProcessPresent: boolean;
  disableGpuFlagObserved: boolean;
  disableDirectCompositionFlagObserved: boolean;
  rendererUsesGpuMemoryBuffer: boolean;
  likelyRootCause: string;
}

export interface CaptureDiagnosticsReport {
  platform: string;
  appPid: number;
  appExecutable: string;
  requestedBrowserArgs?: string | null;
  mainWindow?: CaptureWindowNode | null;
  appWindows: CaptureWindowNode[];
  webviewProcesses: CaptureProcessInfo[];
  summary: CaptureDiagnosticsSummary;
  observations: string[];
}
