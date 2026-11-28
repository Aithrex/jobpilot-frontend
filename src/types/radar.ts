// GET /api/admin/ops/browser-radar (backend docs/specs/browser-radar.md).

export interface RadarOpsRow {
  email: string;
  mode: string;
  day: string;
  batches: number;
  sent: number;
  boards: number;
  unknown_boards: number;
  last_at: string | null;
  created: number;
  updated: number;
  touched: number;
  reopened: number;
  held: number;
  aged_out: number;
  rejected: number;
  recorded: number;
}

export interface RadarOpsUnknownBoard {
  tenant: string;
  site: string;
  wd_host: string;
  domain: string;
  sightings: number;
  postings: number;
  reporters: number;
  last_seen_at: string | null;
}

/** A stored measurement. `available: false` means unknown, never zero. */
export interface RadarOpsCoverage {
  available: boolean;
  measured_at?: string;
  age_hours?: number;
  stale?: boolean;
  window_hours?: number;
  tenants_total?: number;
  tenants_refreshed?: number;
  by_browser?: number;
  by_crawler?: number;
  detail?: string;
}

export interface RadarOps {
  available: boolean;
  generated_at?: string;
  days?: number;
  contributor_scope?: string;
  ingest_mode?: string;
  enabled?: boolean;
  accounts?: number;
  rows?: RadarOpsRow[];
  unknown_boards?: RadarOpsUnknownBoard[];
  coverage?: RadarOpsCoverage;
  fleet?: { paused?: boolean; paused_until?: string | null; leased_now?: number; parked?: number };
}
