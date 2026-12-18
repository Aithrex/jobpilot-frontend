export function publicJobLink(raw: string): string;
export const shareMessages: Record<'added' | 'already_listed' | 'checking' | 'pending' | 'unsupported' | 'unavailable', string>;
export type JobShareResult = { status: keyof typeof shareMessages };
