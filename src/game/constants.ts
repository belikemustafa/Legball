export const PITCH_LENGTH = 84;
export const PITCH_WIDTH = 52;
export const HALF_PITCH_L = PITCH_LENGTH / 2; // 42
export const HALF_PITCH_W = PITCH_WIDTH / 2;  // 26

export const GOAL_WIDTH = 7.32;
export const HALF_GOAL_W = GOAL_WIDTH / 2;    // 3.66
export const GOAL_HEIGHT = 2.44;
export const GOAL_DEPTH = 2.2;

export const BALL_RADIUS = 0.22;
export const GRAVITY = 22.0;

export const MATCH_DURATION_SECONDS = 180; // 3-minute fast arcade match

export type TeamId = 'home' | 'away';

export const TEAM_COLORS = {
  home: {
    jersey: 0xc91e2a,
    shorts: 0xb21622,
    socks: 0xc91e2a,
    trim: 0xf5f5f5,
    gkJersey: 0x19a87a,
    gkShorts: 0x127858,
  },
  away: {
    jersey: 0x1855d1,
    shorts: 0x1242a8,
    socks: 0x1855d1,
    trim: 0x9ec5ff,
    gkJersey: 0xf2c21a,
    gkShorts: 0x181c24,
  },
} as const;
