export type KpiCard = { label: string; value: string | number; trend?: string; icon?: string };

export type TimelineEvent = { type: string; description: string; timestamp: string };

export type OutreachCampaign = {
  campaign_id: string;
  target_company: string;
  target_role: string;
  channel: string;
  contacts: Array<{ name: string; title: string; notes: string }>;
  sequence: Array<{
    step: number;
    action: string;
    template: string;
    status: string;
    sent_at: string | null;
    notes: string;
  }>;
  status: string;
  created_at: string;
};

export type NetworkContact = {
  contact_id: string;
  name: string;
  company?: string;
  role?: string;
  platform?: string;
  relationship_strength?: string;
  notes?: string;
  referral_status?: string;
};

export type OfferItem = {
  offer_id: string;
  company: string;
  role: string;
  base: number;
  bonus: number;
  equity: number;
  location?: string;
  remote?: boolean;
  status?: string;
  notes?: string;
};
