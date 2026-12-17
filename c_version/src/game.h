/*
 * game.h - shared constants, types, and declarations for the C/raylib
 * port of the Mario-style platformer (JS original kept in ../).
 *
 * Core values mirror the shared.js, player.js and entities JS files of
 * JavaScript version so the feel stays identical.
 */
#ifndef GAME_H
#define GAME_H

#include "raylib.h"
#include "levels_data.h"

/* ---- shared.js ---- */
#define TILE          32
#define TS            TILE    /* alias used by entity physics code */
#define CANVAS_W      800
#define CANVAS_H      480
#define RESPAWN_MARGIN 150   /* px below level bottom before respawn */

/* ---- tile codes (loader.js TILE_CODES) ---- */
#define T_AIR          0
#define T_GROUND       1   /* solid in terrain grid */
#define T_QUESTION     2   /* solid in this port (simplified) */
#define T_ENEMY_SPAWN  3
#define T_FLAG         9
#define T_BOSS         13
#define T_AMBUSHER     14
#define T_SUMMONER     15
#define T_BEETLE       16
#define T_SPITTER      17

/* ---- player constants (player.js PLAYER_CFG) ---- */
#define P_W            22
#define P_H            30
#define P_MAX_HP       3
#define P_MOVE_ACCEL   1400.0f
#define P_AIR_ACCEL    900.0f
#define P_FRICTION     1600.0f
#define P_AIR_DRAG     400.0f
#define P_MAX_SPEED    230.0f
#define P_GRAVITY      2000.0f
#define P_JUMP_HOLD_G  900.0f
#define P_JUMP_VEL     700.0f
#define P_JUMP_CUT     0.45f
#define P_TERMINAL_VY  900.0f
#define P_COYOTE       0.10f
#define P_JUMP_BUFFER  0.12f
#define P_INVULN_T     2.0f     /* after taking damage */
#define P_HURT_KB_X    180.0f
#define P_HURT_KB_Y    300.0f
#define P_ATTACK_T     0.18f
#define P_ATTACK_CD    0.4f
#define P_ATTACK_REACH 30.0f
#define P_ATTACK_SIZE  30.0f
#define P_RESPAWN_INV  1.0f     /* invulnerability after respawn */

/* attack direction codes (locked at swing start, like JS attackDir) */
#define ATK_DIR_RIGHT 0
#define ATK_DIR_LEFT  1
#define ATK_DIR_UP    2
#define ATK_DIR_DOWN  3

/* ---- combat constants (entityManager.js) ---- */
#define STOMP_BOUNCE   -480.0f
#define POGO_BOUNCE    -720.0f
#define CONTACT_KB_X   360.0f
#define CONTACT_KB_Y   -360.0f

/* ---- enemy shared constants (enemy.js) ---- */
#define E_GRAVITY      1800.0f
#define E_MAX_FALL     840.0f
#define E_INVULN_T     0.4f
#define E_HITFLASH_T   0.15f
#define E_KB_DECAY     0.85f   /* applied as 0.85^(dt*60) */
#define E_SQUASH_T     0.35f   /* dead-squash display time */

/* enemy type codes used by the Level grid */
#define ET_NONE        0
#define ET_CRAWLER     3
#define ET_AMBUSHER    14
#define ET_SUMMONER    15
#define ET_BEETLE      16
#define ET_SPITTER     17
#define ET_BOSST       13   /* ShieldGuard */

/* ---- scoring (main.js / state.js) ---- */
#define SCORE_CLEAR    1000
#define SCORE_COIN     100
#define SCORE_ENEMY    100
#define SCORE_BOSS     1000
#define START_LIVES    3
#define LEVEL_TIME     400

/* ---- scenes ---- */
typedef enum {
    SCENE_TITLE = 0,
    SCENE_PLAYING,
    SCENE_LEVEL_CLEAR,
    SCENE_GAME_OVER,
    SCENE_WIN
} Scene;

/* ---------------------------------------------------------------- */
/* Level runtime                                                     */
/* ---------------------------------------------------------------- */
typedef struct {
    int w, h;            /* tiles */
    int pixelW, pixelH;
    int spawnX, spawnY;
    int theme;               /* 0 grass / 1 sky / 2 castle */
    int bossCol, bossRow;    /* boss tile position (-1 = none) */
    const char *name;
    /* grid: code per tile. '?' tiles keep their own used flag. */
    unsigned char *grid;
    unsigned char *used;  /* used question blocks (visual change) */
} Level;

void LevelLoad(Level *lv, int index);   /* parse embedded rows */
void LevelUnload(Level *lv);
int  LevelCodeAt(Level *lv, int col, int row);
int  LevelSolidAt(Level *lv, int col, int row);
int  LevelQuestionAt(Level *lv, int col, int row);
int  LevelUsedAt(Level *lv, int col, int row);
void LevelSetUsed(Level *lv, int col, int row);

/* scan helper: fills arrays of tile positions for spawn markers */
typedef struct { int col, row; } TilePos;
typedef struct {
    TilePos enemies[64];
    int     enemyCount;
    TilePos boss;
    int     hasBoss;
    TilePos flag;
    int     hasFlag;
} LevelScan;

void LevelScanMarkers(Level *lv, LevelScan *out);

/* ---------------------------------------------------------------- */
/* Entities                                                          */
/* ---------------------------------------------------------------- */
typedef struct Entity Entity;
struct Entity {
    int   type;          /* ET_* */
    unsigned id;         /* stable id (projectile source tracking) */
    float x, y, w, h;
    float vx, vy;
    int   hp;
    int   dead;          /* killed flag (starts squash countdown) */
    int   remove;        /* removal flag (squash done / fell off map) */
    float invuln;
    float hitFlash;
    float kbVx;
    float kbVy;
    float squashT;       /* dead squash timer */
    int   grounded;
    int   dir;           /* facing (-1 left / 1 right) */
    /* per-type state */
    float st;            /* generic state timer */
    float st2;           /* generic state timer 2 */
    int   stFlag;        /* generic state flag */
    float homeX, homeY;  /* anchor point (floaters / ceiling hangers) */
    float phase;         /* animation phase (float bob / sway) */
    Color col;           /* main color */
    Color col2;          /* accent color */
};

typedef struct Projectile Projectile;
struct Projectile {
    int   kind;          /* 0 = acid, 1 = soul */
    float x, y, r, dmg;
    float life;
    float vx, vy;
    int   homing;
    int   rebound;       /* bounced off player attack -> hurts enemies */
    int   dead;
    int   sourceId;      /* owning enemy id (0 = none) */
};

typedef struct Coin Coin;
struct Coin {
    float x, y, vx, vy;
    float life;
    int   grounded;
    int   dead;
};

typedef struct Orb Orb;
struct Orb {
    float x, y, vx, vy;
    float life;
    int   dead;
    float delay;         /* homing delay */
};

typedef struct {
    Entity   *enemies;
    int      enemyCount, enemyCap;
    Projectile *projs;
    int      projCount, projCap;
    Coin     *coins;
    int      coinCount, coinCap;
    Orb      *orbs;
    int      orbCount, orbCap;
    int      coinsGained;    /* per-frame events, consumed by main */
    int      healed;         /* per-frame events */
    unsigned nextId;         /* enemy id counter */
} EntityManager;

void EMInit(EntityManager *em);
void EMFree(EntityManager *em);
void EMClear(EntityManager *em);
void EMSpawnMap(EntityManager *em, Level *lv);   /* from tile markers */
void EMSpawnCoin(EntityManager *em, float x, float y, float vx, float vy);
void EMSpawnOrb(EntityManager *em, float x, float y);

/* ---------------------------------------------------------------- */
/* Player                                                            */
/* ---------------------------------------------------------------- */
typedef struct {
    float x, y, w, h;
    float vx, vy;
    int   hp, maxHp;
    int   grounded;
    int   dir;            /* -1 left, 1 right */
    float invuln;
    float attackT;        /* >0 while swing active */
    float attackCd;
    float coyote;
    float jumpBuf;
    int   jumping;        /* variable-height jump still active */
    int   downAtk;        /* holding down  -> down kick */
    int   upAtk;          /* holding up    -> up swing */
    int   attackDir;      /* ATK_DIR_* locked at swing start */
    int   dead;
    float deadT;
} Player;

/* attack box in world coords; valid while attackT > 0 */
Rectangle PlayerAttackBox(const Player *p);

/* ---------------------------------------------------------------- */
/* Frame events collected from combat, applied at end of frame       */
/* ---------------------------------------------------------------- */
typedef struct {
    int   damage;        /* damage points the player should take this frame */
    float bounceVy;      /* stomp/pogo bounce for player vy (0 = none) */
    int   healed;
    int   coinsGained;
    int   hitStop;       /* frames of hit-stop */
    int   hurtPlayer;    /* player was hurt this frame (game sets invuln) */
    int   knockback;     /* knockback requested */
    float kbVx, kbVy;    /* knockback velocity px/s (applied last, may
                           override bounceVy) */
} FrameEvents;

void FrameEventsReset(FrameEvents *fe);

/* combat resolution: stomps, slashes, contact damage */
void EMResolveCombat(EntityManager *em, Player *p, Level *lv, FrameEvents *fe);
/* question block trigger (called by main after player physics / attack) */
void EMQuestionTrigger(EntityManager *em, Level *lv, Player *p, int col, int row);

/* enemy / projectile / item update (resets em->coinsGained & em->healed;
 * writes damage/knockback/hitStop into fe; p must be valid) */
void EMUpdate(EntityManager *em, Player *p, Level *lv, float dt, FrameEvents *fe);

/* ---------------------------------------------------------------- */
/* Utility                                                           */
/* ---------------------------------------------------------------- */
int RectOverlap(Rectangle a, Rectangle b);
Rectangle ScaleBox(Rectangle r, float f);

#endif /* GAME_H */
