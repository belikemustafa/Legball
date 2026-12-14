export type TeamColorId = 'red' | 'blue' | 'green' | 'yellow' | 'white' | 'black';

export interface TeamDef {
  id: TeamColorId;
  name: string;
  short: string;
  jersey: string;
  shorts: string;
  socks: string;
  trim: string;
  gkJersey: string;
  gkShorts: string;
  accent: string;
  textOnPrimary: string;
  ratings: {
    att: number;
    mid: number;
    def: number;
  };
}

export const TEAMS: readonly TeamDef[] = [
  {
    id: 'red',
    name: 'Crimson United',
    short: 'RED',
    jersey: '#c91e2a',
    shorts: '#a81520',
    socks: '#c91e2a',
    trim: '#f8fafc',
    gkJersey: '#14a37f',
    gkShorts: '#0f6b53',
    accent: '#e11d48',
    textOnPrimary: '#ffffff',
    ratings: { att: 85, mid: 83, def: 82 },
  },
  {
    id: 'blue',
    name: 'Royal Blue FC',
    short: 'BLU',
    jersey: '#1a55d1',
    shorts: '#133d99',
    socks: '#1a55d1',
    trim: '#f8fafc',
    gkJersey: '#f2c21a',
    gkShorts: '#181c24',
    accent: '#2563eb',
    textOnPrimary: '#ffffff',
    ratings: { att: 84, mid: 85, def: 83 },
  },
  {
    id: 'green',
    name: 'Emerald Athletic',
    short: 'GRN',
    jersey: '#15803d',
    shorts: '#f1f5f9',
    socks: '#15803d',
    trim: '#dcfce7',
    gkJersey: '#ea580c',
    gkShorts: '#1f2937',
    accent: '#16a34a',
    textOnPrimary: '#ffffff',
    ratings: { att: 81, mid: 84, def: 85 },
  },
  {
    id: 'yellow',
    name: 'Solar Gold SC',
    short: 'YEL',
    jersey: '#eab308',
    shorts: '#161b26',
    socks: '#eab308',
    trim: '#111827',
    gkJersey: '#7c3aed',
    gkShorts: '#1e1b4b',
    accent: '#facc15',
    textOnPrimary: '#111827',
    ratings: { att: 86, mid: 82, def: 80 },
  },
  {
    id: 'white',
    name: 'Glacier Real',
    short: 'WHT',
    jersey: '#f1f5f9',
    shorts: '#e2e8f0',
    socks: '#f1f5f9',
    trim: '#1e293b',
    gkJersey: '#be123c',
    gkShorts: '#18181b',
    accent: '#e2e8f0',
    textOnPrimary: '#0f172a',
    ratings: { att: 86, mid: 85, def: 84 },
  },
  {
    id: 'black',
    name: 'Obsidian City',
    short: 'BLK',
    jersey: '#1b202b',
    shorts: '#11141c',
    socks: '#1b202b',
    trim: '#d4af37',
    gkJersey: '#0ea5e9',
    gkShorts: '#0c4a6e',
    accent: '#d4af37',
    textOnPrimary: '#f8fafc',
    ratings: { att: 84, mid: 83, def: 86 },
  },
];

export function hexToNum(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

export function getTeamById(id: TeamColorId): TeamDef {
  return TEAMS.find((t) => t.id === id) ?? TEAMS[0];
}

export type PlayerRole = 'gk' | 'def' | 'mid' | 'fwd';
export type FormationId = '4-3-3' | '4-4-2' | '4-2-3-1' | '3-5-2' | '5-3-2';

export interface FormationSlot {
  label: string;
  number: number;
  role: PlayerRole;
  /** Normalized X in Home half [-0.47 .. -0.04], mirrored for Away */
  nx: number;
  /** Normalized Z across width [-0.42 .. +0.42] */
  nz: number;
}

export const FORMATIONS: Record<FormationId, readonly FormationSlot[]> = {
  '4-3-3': [
    { label: 'GK', number: 1, role: 'gk', nx: -0.465, nz: 0.0 },
    { label: 'LB', number: 3, role: 'def', nx: -0.34, nz: -0.34 },
    { label: 'LCB', number: 4, role: 'def', nx: -0.36, nz: -0.13 },
    { label: 'RCB', number: 5, role: 'def', nx: -0.36, nz: 0.13 },
    { label: 'RB', number: 2, role: 'def', nx: -0.34, nz: 0.34 },
    { label: 'CDM', number: 6, role: 'mid', nx: -0.22, nz: 0.0 },
    { label: 'LCM', number: 8, role: 'mid', nx: -0.16, nz: -0.22 },
    { label: 'RCM', number: 10, role: 'mid', nx: -0.16, nz: 0.22 },
    { label: 'LW', number: 11, role: 'fwd', nx: -0.06, nz: -0.32 },
    { label: 'RW', number: 7, role: 'fwd', nx: -0.06, nz: 0.32 },
    { label: 'ST', number: 9, role: 'fwd', nx: -0.03, nz: 0.0 },
  ],
  '4-4-2': [
    { label: 'GK', number: 1, role: 'gk', nx: -0.465, nz: 0.0 },
    { label: 'LB', number: 3, role: 'def', nx: -0.35, nz: -0.34 },
    { label: 'LCB', number: 4, role: 'def', nx: -0.365, nz: -0.13 },
    { label: 'RCB', number: 5, role: 'def', nx: -0.365, nz: 0.13 },
    { label: 'RB', number: 2, role: 'def', nx: -0.35, nz: 0.34 },
    { label: 'LM', number: 11, role: 'mid', nx: -0.18, nz: -0.35 },
    { label: 'LCM', number: 6, role: 'mid', nx: -0.20, nz: -0.12 },
    { label: 'RCM', number: 8, role: 'mid', nx: -0.20, nz: 0.12 },
    { label: 'RM', number: 7, role: 'mid', nx: -0.18, nz: 0.35 },
    { label: 'LST', number: 10, role: 'fwd', nx: -0.04, nz: -0.14 },
    { label: 'RST', number: 9, role: 'fwd', nx: -0.03, nz: 0.12 },
  ],
  '4-2-3-1': [
    { label: 'GK', number: 1, role: 'gk', nx: -0.465, nz: 0.0 },
    { label: 'LB', number: 3, role: 'def', nx: -0.35, nz: -0.34 },
    { label: 'LCB', number: 4, role: 'def', nx: -0.37, nz: -0.13 },
    { label: 'RCB', number: 5, role: 'def', nx: -0.37, nz: 0.13 },
    { label: 'RB', number: 2, role: 'def', nx: -0.35, nz: 0.34 },
    { label: 'LDM', number: 6, role: 'mid', nx: -0.25, nz: -0.14 },
    { label: 'RDM', number: 8, role: 'mid', nx: -0.25, nz: 0.14 },
    { label: 'LAM', number: 11, role: 'mid', nx: -0.11, nz: -0.30 },
    { label: 'CAM', number: 10, role: 'mid', nx: -0.11, nz: 0.0 },
    { label: 'RAM', number: 7, role: 'mid', nx: -0.11, nz: 0.30 },
    { label: 'ST', number: 9, role: 'fwd', nx: -0.03, nz: 0.0 },
  ],
  '3-5-2': [
    { label: 'GK', number: 1, role: 'gk', nx: -0.465, nz: 0.0 },
    { label: 'LCB', number: 4, role: 'def', nx: -0.36, nz: -0.22 },
    { label: 'CB', number: 5, role: 'def', nx: -0.375, nz: 0.0 },
    { label: 'RCB', number: 2, role: 'def', nx: -0.36, nz: 0.22 },
    { label: 'LWB', number: 3, role: 'mid', nx: -0.22, nz: -0.37 },
    { label: 'CDM', number: 6, role: 'mid', nx: -0.24, nz: 0.0 },
    { label: 'LCM', number: 8, role: 'mid', nx: -0.15, nz: -0.17 },
    { label: 'RCM', number: 14, role: 'mid', nx: -0.15, nz: 0.17 },
    { label: 'RWB', number: 7, role: 'mid', nx: -0.22, nz: 0.37 },
    { label: 'LST', number: 10, role: 'fwd', nx: -0.04, nz: -0.14 },
    { label: 'RST', number: 9, role: 'fwd', nx: -0.03, nz: 0.12 },
  ],
  '5-3-2': [
    { label: 'GK', number: 1, role: 'gk', nx: -0.465, nz: 0.0 },
    { label: 'LWB', number: 3, role: 'def', nx: -0.31, nz: -0.37 },
    { label: 'LCB', number: 4, role: 'def', nx: -0.37, nz: -0.20 },
    { label: 'CB', number: 5, role: 'def', nx: -0.385, nz: 0.0 },
    { label: 'RCB', number: 6, role: 'def', nx: -0.37, nz: 0.20 },
    { label: 'RWB', number: 2, role: 'def', nx: -0.31, nz: 0.37 },
    { label: 'LCM', number: 8, role: 'mid', nx: -0.20, nz: -0.22 },
    { label: 'CM', number: 10, role: 'mid', nx: -0.21, nz: 0.0 },
    { label: 'RCM', number: 7, role: 'mid', nx: -0.20, nz: 0.22 },
    { label: 'LST', number: 11, role: 'fwd', nx: -0.04, nz: -0.14 },
    { label: 'RST', number: 9, role: 'fwd', nx: -0.03, nz: 0.12 },
  ],
};

export type TacticalStyleId = 'park_bus' | 'counter' | 'balanced' | 'possession' | 'high_press';

export interface TacticalStyleDef {
  id: TacticalStyleId;
  hotkey: string;
  label: string;
  defLine: number;
  width: number;
  press: number;
  attackPush: number;
  passBias: number;
  counterBurst: number;
  description: string;
}

export const TACTICAL_STYLES: readonly TacticalStyleDef[] = [
  {
    id: 'park_bus',
    hotkey: '1',
    label: 'Park the Bus',
    defLine: 24,
    width: 36,
    press: 24,
    attackPush: 0.32,
    passBias: 0.35,
    counterBurst: 0.45,
    description: 'Deep compact low block. Absorb pressure and clear long.',
  },
  {
    id: 'counter',
    hotkey: '2',
    label: 'Counter Attack',
    defLine: 38,
    width: 60,
    press: 46,
    attackPush: 0.68,
    passBias: 0.45,
    counterBurst: 1.0,
    description: 'Sit mid-deep, then spring fast vertical breaks on turnover.',
  },
  {
    id: 'balanced',
    hotkey: '3',
    label: 'Balanced',
    defLine: 55,
    width: 55,
    press: 55,
    attackPush: 0.65,
    passBias: 0.6,
    counterBurst: 0.6,
    description: 'Disciplined shape with balanced support in attack and defense.',
  },
  {
    id: 'possession',
    hotkey: '4',
    label: 'Possession',
    defLine: 68,
    width: 68,
    press: 64,
    attackPush: 0.78,
    passBias: 0.9,
    counterBurst: 0.45,
    description: 'Patient build-up with close midfield triangles and short passes.',
  },
  {
    id: 'high_press',
    hotkey: '5',
    label: 'High Press',
    defLine: 82,
    width: 62,
    press: 90,
    attackPush: 0.92,
    passBias: 0.65,
    counterBurst: 0.85,
    description: 'Push high upfield and swarm the ball carrier with dual pressing.',
  },
];

export function getTacticalStyle(id: TacticalStyleId): TacticalStyleDef {
  return TACTICAL_STYLES.find((s) => s.id === id) ?? TACTICAL_STYLES[2];
}

export interface TacticsConfig {
  formation: FormationId;
  style: TacticalStyleId;
  depth: number; // 0..100
  width: number; // 0..100
  press: number; // 0..100
}

export type DifficultyId = 'amateur' | 'pro' | 'world_class';
export type CameraMode = 'broadcast' | 'broadcast_wide' | 'follow';
export type ControlScheme = 'auto' | 'keyboard' | 'mouse_keyboard' | 'gamepad' | 'touch';

export interface MatchConfig {
  homeTeam: TeamColorId;
  awayTeam: TeamColorId;
  homeTactics: TacticsConfig;
  awayTactics: TacticsConfig;
  durationSeconds: number;
  difficulty: DifficultyId;
  cameraMode: CameraMode;
  controlScheme: ControlScheme;
}

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  homeTeam: 'red',
  awayTeam: 'blue',
  homeTactics: {
    formation: '4-3-3',
    style: 'balanced',
    depth: 55,
    width: 55,
    press: 55,
  },
  awayTactics: {
    formation: '4-4-2',
    style: 'balanced',
    depth: 52,
    width: 54,
    press: 52,
  },
  durationSeconds: 180,
  difficulty: 'pro',
  cameraMode: 'broadcast',
  controlScheme: 'auto',
};
