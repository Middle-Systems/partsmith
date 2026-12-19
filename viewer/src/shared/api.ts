// Shapes exchanged between the viewer's server and web app.
import type { Param, ParamValue } from './customizer.ts';

export type { Param, ParamValue };

/** The printer as the viewer's API reports it (the server fills it from Moonraker). */
export interface PrinterStatus {
  klippy: string; // ready | startup | shutdown | error | disconnected
  job: string; // standby | printing | paused | complete | cancelled | error
  file?: string;
  progress: number; // 0..1, position in the file
  printSeconds: number;
  extruder: { temp: number; target: number };
  bed: { temp: number; target: number };
  message?: string;
}

export interface DesignSummary {
  name: string;
  calibration: boolean; // a calibration print (calibration/<name>), not one of the user's designs
  folder: string; // printer folder from config/print-folders.conf ("misc" if unmapped)
  hasPreview: boolean;
  stale: boolean; // model.scad is newer than its STL
  updated: number; // newest mtime (ms) among the design's files
  slice?: Pick<GcodeInfo, 'printTime' | 'filamentG' | 'filamentType'>; // from out/<name>.gcode
}

export interface OutFile {
  name: string; // file name inside designs/<name>/out/
  size: number;
  mtime: number;
}

export interface GcodeInfo extends OutFile {
  printTime?: string;
  filamentG?: number;
  filamentMm?: number;
  layers?: number;
  filamentType?: string;
  layerHeight?: number;
  nozzleC?: number;
  bedC?: number;
  thumbnail?: string; // URL of the largest embedded thumbnail
}

export interface Design extends DesignSummary {
  readme?: string; // design.md
  params: Param[];
  stls: OutFile[];
  gcodes: GcodeInfo[];
  modelMtime?: number;
}

export interface Bed {
  x: number;
  y: number;
  maxZ?: number;
}

export type RenderQuality = 'draft' | 'full';

export interface RendererInfo {
  version: string; // OpenSCAD version
  backend: string; // geometry backend passed as --backend, or "default"
}

export interface ViewerInfo extends RendererInfo {
  printer: boolean; // a printer is configured: print requests can be approved here
}

export type QueueStatus = 'requested' | 'queued' | 'started' | 'dismissed';

/** A print request (designs/<name>/out/print-request.json, from `make request-print`) in the queue. */
export interface PrintRequest {
  design: string;
  key: string; // identifies this request (design, file hash, time)
  status: QueueStatus;
  file: string; // path on the printer
  local?: string; // the G-code file in out/
  sha256: string;
  reason?: string;
  requestedAt: string;
  order?: number; // position in the queue
  updatedAt?: string;
  source?: 'agent' | 'user'; // who put it there: the agent's request, or the user's "Add to queue"
  ok?: boolean; // last start attempt
  result?: string; // what happened on the last start attempt
}

export interface Queue {
  requested: PrintRequest[]; // waiting for the user to accept or dismiss
  queued: PrintRequest[]; // accepted, in order
  recent: PrintRequest[]; // started or dismissed, newest first
}

export interface ActivePrint {
  configured: boolean;
  status?: PrinterStatus;
  waiting?: string; // what a temperature wait is holding Klipper on ("…the bed to reach 70 °C")
  request?: PrintRequest; // the queue entry the current file was started from, if any
}

export interface RenderRequest {
  params: Record<string, ParamValue>;
  quality?: RenderQuality; // default full
}

export interface RenderResult {
  ok: boolean;
  quality: RenderQuality;
  stl?: string; // URL of the rendered STL
  seconds: number;
  cached: boolean;
  messages: string[]; // ECHO / WARNING / ERROR lines from OpenSCAD
  cancelled?: boolean;
}

/** The agent's questions and design proposals (from the app server), and the user's notes to it. */
export interface Ask {
  id: string;
  kind: 'question' | 'proposal';
  design?: string;
  text: string; // the question, or the proposal's summary — plain text from the agent
  options?: string[];
  allowText: boolean;
  params?: Record<string, ParamValue>; // proposal
  askedAt: string;
  status: 'open' | 'answered' | 'cancelled';
  answer?: AskAnswer & { at: string };
  cancelReason?: string;
  closedAt?: string;
}

export interface AskAnswer {
  choice?: string;
  text?: string;
  approved?: boolean; // proposal
  params?: Record<string, ParamValue>; // proposal: the user's own values instead
}

export interface AgentNote {
  id: string;
  design?: string;
  text?: string;
  params?: Record<string, ParamValue>;
  at: string;
}

/** Something the agent told the user without asking (its side of a project's conversation). */
export interface AgentMessage {
  id: string;
  design?: string;
  text: string; // plain text from the agent
  at: string;
}

export interface AsksState {
  configured: boolean; // an app server is connected (APP_SERVER_URL)
  reachable?: boolean;
  asks: Ask[];
  notes: AgentNote[];
  messages: AgentMessage[];
  listening?: boolean; // the agent is waiting on its inbox (make wait-user): a note wakes it now
  lastSeen?: string; // when the agent last waited on its inbox
}

export type ServerEvent =
  | { type: 'asks' } // a question, proposal or answer changed (app server)
  | { type: 'queue' } // the queue changed (a decision, or a new request file)
  | { type: 'changed'; design: string }
  | { type: 'designs' }; // a design was added or removed
