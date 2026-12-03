export const VOICE_DAILY_LIMIT = 'voice_fair_use_exceeded';

export class VoiceDailyLimitError extends Error {
  constructor() {
    super(VOICE_DAILY_LIMIT);
  }
}
