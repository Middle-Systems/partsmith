// Shapes exchanged between the viewer's server and web app.
import type { Param, ParamValue } from './customizer.ts';

export type { Param, ParamValue };

export interface DesignSummary {
  name: string;
  folder: string; // printer folder from config/print-folders.conf ("misc" if unmapped)
  hasPreview: boolean;
  stale: boolean; // model.scad is newer than its STL
  updated: number; // newest mtime (ms) among the design's files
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

/** designs/<name>/out/print-request.json, written by `make request-print`, plus the decision. */
export interface PrintRequest {
  design: string;
  key: string; // identifies this request (design, file hash, time)
  file: string; // path on the printer
  local?: string; // the G-code file in out/
  sha256: string;
  reason?: string;
  requestedAt: string;
  decision?: 'approved' | 'denied';
  decidedAt?: string;
  ok?: boolean; // for approvals: did the print start
  result?: string;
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

export type ServerEvent =
  | { type: 'changed'; design: string }
  | { type: 'designs' }; // a design was added or removed
