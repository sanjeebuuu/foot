export const SIM_HZ = 60;
export const FIXED_DT = 1 / SIM_HZ;
export const SNAPSHOT_HZ = 40;
export const SNAPSHOT_INTERVAL_MS = 1000 / SNAPSHOT_HZ;
export const INTERP_BUFFER_MS = 50;

// Pitch dimensions (meters)
// X is pitch length: Blue defends -X, Red defends +X
export const PITCH_HALF_LENGTH = 26;
export const PITCH_HALF_WIDTH = 16;
export const WALL_HEIGHT = 3.5;
export const WALL_THICKNESS = 1.0;

export const GOAL_HALF_WIDTH = 3.7;
export const GOAL_HEIGHT = 2.6;
export const GOAL_DEPTH = 2.4;
export const GOAL_POST_RADIUS = 0.1;

export const CENTER_CIRCLE_RADIUS = 5.5;
export const KEEPER_BOX_LENGTH = 8.5;
export const KEEPER_BOX_HALF_WIDTH = 6.8;

// Ball physics
export const BALL_RADIUS = 0.36;
export const BALL_MASS = 0.45;
export const BALL_RESTITUTION = 0.72;
export const BALL_FRICTION = 0.45;
export const BALL_LINEAR_DAMPING = 0.28;
export const BALL_ANGULAR_DAMPING = 0.35;
export const GRAVITY = -19.6; // Slightly snappier arcade gravity

// Player dimensions & movement
export const PLAYER_RADIUS = 0.45;
export const PLAYER_HEIGHT = 1.75;
export const PLAYER_ACCEL = 48;
export const PLAYER_DECEL = 36;
export const WALK_SPEED = 8.2;
export const SPRINT_SPEED = 11.8;
export const PRESS_SPEED = 12.6;
export const TURN_RATE_WALK = 14.0;
export const TURN_RATE_SPRINT = 7.2;

// Stamina
export const MAX_STAMINA = 100;
export const STAMINA_DRAIN_SPRINT = 22;
export const STAMINA_DRAIN_PRESS = 34;
export const STAMINA_REGEN_RATE = 18;
export const STAMINA_MIN_SPRINT = 10;

// Dribbling & Possession
export const DRIBBLE_PICKUP_DIST = 1.35;
export const DRIBBLE_PICKUP_MAX_BALL_HEIGHT = 1.15;
export const DRIBBLE_PICKUP_MAX_BALL_SPEED = 16.0;
export const DRIBBLE_OFFSET_DIST = 0.85;
export const DRIBBLE_SPRING_FORCE = 28.0;
export const DRIBBLE_DROP_SHARP_TURN_RAD = 1.85; // ~106 deg/s turn while sprinting risks losing control
export const DRIBBLE_REGRAB_COOLDOWN = 0.28;

// Passing & Shooting
export const PASS_CHARGE_TIME = 0.65;
export const PASS_MIN_POWER = 10.5;
export const PASS_MAX_POWER = 22.0;
export const PASS_ASSIST_CONE_RAD = 0.42; // ~24 deg half-angle
export const PASS_ASSIST_MAX_DIST = 26.0;

export const SHOOT_CHARGE_TIME = 0.85;
export const SHOOT_MIN_POWER = 14.0;
export const SHOOT_MAX_POWER = 31.0;
export const SHOOT_DEFAULT_LIFT = 2.6;
export const SHOOT_LOFTED_LIFT = 8.8;
export const FINESSE_CURVE_STRENGTH = 14.5;

// Tackle & Press
export const TACKLE_COOLDOWN = 1.6;
export const TACKLE_LUNGE_DURATION = 0.26;
export const TACKLE_LUNGE_SPEED = 16.5;
export const TACKLE_REACH = 1.65;
export const TACKLE_RECOVERY_HIT = 0.25;
export const TACKLE_RECOVERY_MISS = 0.55;
export const TACKLE_RECOVERY_BEHIND = 0.85;
export const TACKLE_STUN_VICTIM = 0.45;
export const PRESS_MAX_DIST = 12.0;

// Skill move (dash / rainbow flick) & One-touch volley
export const SKILL_COOLDOWN = 2.2;
export const SKILL_DASH_DURATION = 0.22;
export const SKILL_DASH_SPEED = 14.8;
export const VOLLEY_REACH = 1.9;
export const VOLLEY_POWER = 26.5;

// Goalkeeper
export const GK_DIVE_COOLDOWN = 1.1;
export const GK_DIVE_DURATION = 0.44;
export const GK_DIVE_SPEED = 14.5;
export const GK_DIVE_UP_VY = 6.8;
export const GK_GETUP_DURATION = 0.38;
export const GK_CATCH_RADIUS = 1.85;
export const GK_HOLD_MAX_TIME = 4.0;
export const GK_PUNT_POWER = 27.0;
export const GK_PUNT_LIFT = 9.5;
export const GK_THROW_POWER = 15.5;

// Match rules
export const MATCH_DURATION_SECONDS = 300; // 5 minutes
export const GOAL_CELEBRATION_SECONDS = 5.0; // 2s large celebration + 3s instant replay
export const RECONNECT_GRACE_SECONDS = 30.0;
export const KICKOFF_FREEZE_SECONDS = 0.8;
