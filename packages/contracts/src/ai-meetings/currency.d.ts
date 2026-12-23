export type MeetingRate = { version: string; fenPerUnit: number; microsPerUnit: number };
export const meetingRate: MeetingRate;
export function yuan(micros: number | string, rate: MeetingRate): string;
export function capMicros(fen: number, rate: MeetingRate): number;
