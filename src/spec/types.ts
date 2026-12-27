/** All intervals are half-open on a microsecond clock. The key is local to a cut.
 * Only id is an editor's assertion of cross-cut dialogue identity. */
export interface Window {
  startUs: number;
  endUs: number;
}
export interface Source {
  uri: string;
  inUs: number;
  outUs: number;
}
export interface Cue extends Window {
  key: string;
  id?: string;
  source?: Source;
  text: string;
  speaker: string;
  semanticRevision?: number;
  fadeInUs?: number;
  fadeOutUs?: number;
}
export interface Master {
  version: string;
  fps?: number;
  aspectRatio?: string;
  media?: { path: string; sha256: string };
  durationUs: number;
  cues: Cue[];
}
export interface Wav {
  path: string;
  sha256: string;
  durationUs: number;
}
export interface Approval {
  textApproved: boolean;
  voiceApproved: boolean;
  timingApproved: boolean;
  lockedByHuman: boolean;
}
export interface Revision {
  revision: number;
  translation: string;
  reviewer: string;
}
export interface Asset extends Approval {
  baseKey: string;
  translation: string;
  revision: number;
  speaker: string;
  /** Absent only in an explicitly subtitle-only review. */
  wav?: Wav;
  history?: Revision[];
}
export interface Project {
  schema: 'revcut.project.v1';
  reviewMode?: 'subtitles';
  baseMaster: Master;
  revisedMaster: Master;
  localizedTracks: Record<string, Asset[]>;
}
export type Action =
  | 'AUTO_REMAP'
  | 'REVOKE_APPROVAL'
  | 'TIMING_CONFLICT'
  | 'AMBIGUOUS_CONFLICT'
  | 'ADD_REQUIRED'
  | 'ORPHAN_ARCHIVED';
export type Reason =
  | 'STABLE_ID'
  | 'SAME_SOURCE'
  | 'NO_MATCH'
  | 'MISSING_ASSET'
  | 'DELETED'
  | 'REPEATED_OR_UNCERTAIN'
  | 'NUMBER_OR_DATE_CHANGED'
  | 'NEGATION_CHANGED'
  | 'SPEAKER_CHANGED'
  | 'TEXT_CHANGED'
  | 'REVISION_CHANGED'
  | 'UNAPPROVED'
  | 'WINDOW_TOO_SHORT'
  | 'OVERLAP'
  | 'TIMING_UNAPPROVED';
export interface Candidate {
  cue: Cue;
  asset: Asset | null;
}
export interface Entry {
  lang: string;
  key: string;
  action: Action;
  reasonCode: Reason;
  evidence: {
    target: Cue | null;
    candidates: Candidate[];
    identity: 'id' | 'source' | 'uncertain' | 'none';
    overrunUs: number;
    overrunMs: number;
    overlapUs: number;
    options: string[];
  };
  approvals: Approval;
  window: Window | null;
}
export interface Summary {
  total: number;
  reusable: number;
  reuseRate: number;
  needsReview: number;
  archived: number;
}
export interface Decision {
  lang: string;
  key: string;
  baseKey?: string;
  replacement?: Asset;
  window?: Window;
  lockedByHuman: true;
}
export interface Plan {
  schema: 'revcut.plan.v1';
  reviewMode?: 'subtitles';
  baseMasterHash: string;
  revisedMasterHash: string;
  projectHash: string;
  entries: Entry[];
  summary: Summary;
  confirmation?: { reviewer: string; decisions: Decision[]; digest: string };
}
export interface Resolved extends Window {
  key: string;
  lang: string;
  asset: Asset;
  superseded?: Wav;
  reasonCode: Reason;
}
