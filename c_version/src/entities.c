/*
 * entities.c - enemy / item / projectile logic.
 * Ported from entities/enemy.js, entities/items.js, entities/entityManager.js.
 */
#include "game.h"
#include <math.h>
#include <string.h>
#include <stdlib.h>

#define AI_PAUSE_DIST 850.0f   /* enemies this far from player pause their AI */

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

static int ov(float ax, float ay, float aw, float ah,
              float bx, float by, float bw, float bh)
{
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/* exponential approach used by all moving monsters (enemy.js approach) */
static float approach(float cur, float target, float rate, float dt)
{
    float next = cur + (target - cur) * (1.0f - expf(-rate * dt));
    return fabsf(next - target) < 2.0f ? target : next;
}

/* only tile code 1 is solid for enemy physics (question blocks handled
 * by the player physics in main.c; enemies treat them as solid too via
 * LevelSolidAt which includes code 2 - matches JS where totems are solid) */
static int solidOverlap(Level *lv, float x, float y, float w, float h)
{
    int c0 = (int)floorf(x / TS);
    int c1 = (int)floorf((x + w - 0.01f) / TS);
    int r0 = (int)floorf(y / TS);
    int r1 = (int)floorf((y + h - 0.01f) / TS);
    int r, c;
    for (r = r0; r <= r1; r++)
        for (c = c0; c <= c1; c++)
            if (LevelSolidAt(lv, c, r)) return 1;
    return 0;
}

/* move horizontally; returns 1 if a wall was hit (position reverted) */
static int moveX(Entity *e, float dx, Level *lv)
{
    e->x += dx;
    if (solidOverlap(lv, e->x, e->y, e->w, e->h)) {
        e->x -= dx;
        return 1;
    }
    return 0;
}

/* move vertically; snaps to tile edge on collision */
static void moveY(Entity *e, float dy, Level *lv)
{
    e->y += dy;
    if (solidOverlap(lv, e->x, e->y, e->w, e->h)) {
        e->y -= dy;
        if (dy > 0) {
            int r = (int)floorf((e->y + e->h - 0.01f) / TS);
            e->y = r * TS - e->h;
            e->grounded = 1;
            e->vy = 0;
        } else {
            int r = (int)floorf(e->y / TS);
            e->y = (r + 1) * TS;
            e->vy = 0;
        }
    } else {
        e->grounded = 0;
    }
}

/* solid probe ahead of facing direction (edge detection) */
static int groundAhead(Entity *e, Level *lv)
{
    float px = e->dir > 0 ? e->x + e->w + 2.0f : e->x - 2.0f;
    float py = e->y + e->h + 4.0f;
    return LevelSolidAt(lv, (int)floorf(px / TS), (int)floorf(py / TS));
}

/* per-frame timers shared by all enemies (enemy.js tickTimers):
 * decay flash/invuln and apply residual knockback velocity */
static void tickTimers(Entity *e, float dt, Level *lv)
{
    if (e->hitFlash > 0) e->hitFlash -= dt;
    if (e->invuln > 0) e->invuln -= dt;
    if (e->kbVx == 0 && e->kbVy == 0) return;
    if (e->kbVx != 0) {
        moveX(e, e->kbVx * dt, lv);   /* wall-aware */
        e->kbVx *= powf(E_KB_DECAY, dt * 60.0f);
        if (fabsf(e->kbVx) < 3.0f) e->kbVx = 0;
    }
    if (e->kbVy != 0) {
        e->y += e->kbVy * dt;
        e->kbVy *= powf(E_KB_DECAY, dt * 60.0f);
        if (fabsf(e->kbVy) < 3.0f) e->kbVy = 0;
    }
}

/* apply gravity + clamp + integrate Y (shared by walking enemies) */
static void gravityStep(Entity *e, float dt, Level *lv)
{
    e->vy += E_GRAVITY * dt;
    if (e->vy > E_MAX_FALL) e->vy = E_MAX_FALL;
    moveY(e, e->vy * dt, lv);
}

/* enemy center */
static float ecx(Entity *e) { return e->x + e->w * 0.5f; }
static float ecy(Entity *e) { return e->y + e->h * 0.5f; }

/* damage an enemy (enemy.js hurt): knockback away from attacker, death
 * starts the squash countdown. Returns 1 if damage applied. */
static int entHurt(Entity *e, int dmg, float fromX, int stomp)
{
    if (e->invuln > 0 || e->dead) return 0;
    e->hp -= dmg;
    e->hitFlash = E_HITFLASH_T;
    e->invuln = E_INVULN_T;
    {
        float dir = ecx(e) < fromX ? -1.0f : 1.0f;
        e->kbVx = dir * (stomp ? 120.0f : 270.0f);
        if (!stomp) e->kbVy = -150.0f;
    }
    if (e->hp <= 0) {
        e->dead = 1;
        e->squashT = E_SQUASH_T;
        e->vx = 0;
    }
    return 1;
}

/* dead-enemy squash countdown (enemy.js tickDeath, non-EXPLOSIVE path) */
static void tickDeath(Entity *e, float dt)
{
    e->squashT -= dt;
    /* removal handled by EMUpdate when squashT <= 0 */
}

/* ------------------------------------------------------------------ */
/* manager lifecycle                                                   */
/* ------------------------------------------------------------------ */

void EMInit(EntityManager *em)
{
    memset(em, 0, sizeof(*em));
}

void EMFree(EntityManager *em)
{
    free(em->enemies);
    free(em->projs);
    free(em->coins);
    free(em->orbs);
    memset(em, 0, sizeof(*em));
}

void EMClear(EntityManager *em)
{
    em->enemyCount = 0;
    em->projCount = 0;
    em->coinCount = 0;
    em->orbCount = 0;
}

static Entity *EMAddEnemy(EntityManager *em, int type)
{
    if (em->enemyCount >= em->enemyCap) {
        int cap = em->enemyCap ? em->enemyCap * 2 : 16;
        Entity *arr = realloc(em->enemies, sizeof(Entity) * cap);
        if (!arr) return NULL;
        em->enemies = arr;
        em->enemyCap = cap;
    }
    Entity *e = &em->enemies[em->enemyCount++];
    memset(e, 0, sizeof(*e));
    e->type = type;
    e->id = ++em->nextId;
    return e;
}

/* spawn one enemy of given type anchored at tile (col,row) */
static void SpawnEnemyAt(EntityManager *em, int type, int col, int row)
{
    Entity *e = EMAddEnemy(em, type);
    if (!e) return;
    float tx = col * TS, ty = row * TS;
    switch (type) {
    case ET_CRAWLER:   /* PatrolCrawler 28x24 */
        e->w = 28; e->h = 24;
        e->x = tx + (TS - 28) / 2.0f; e->y = ty + TS - 24;
        e->hp = 2;
        e->col = (Color){ 120, 82, 45, 255 };
        e->col2 = (Color){ 70, 48, 26, 255 };
        e->dir = -1;
        break;
    case ET_BOSST:     /* ShieldGuard 38x42 */
        e->w = 38; e->h = 42;
        e->x = tx + (TS - 38) / 2.0f; e->y = ty + TS - 42;
        e->hp = 3;
        e->col = (Color){ 90, 96, 110, 255 };
        e->col2 = (Color){ 58, 63, 74, 255 };
        e->dir = -1;
        e->st = 0;          /* state timer */
        e->st2 = 0;
        e->stFlag = 0;      /* 0 PATROL 1 BLOCKED 2 STAGGERED 3 TELEGRAPH 4 CHARGE 5 COOLDOWN */
        break;
    case ET_SPITTER:   /* SpitterFlyer 30x24 */
        e->w = 30; e->h = 24;
        e->x = tx + (TS - 30) / 2.0f; e->y = ty + 4;
        e->hp = 2;
        e->col = (Color){ 90, 160, 70, 255 };
        e->col2 = (Color){ 50, 100, 40, 255 };
        e->dir = -1;
        break;
    case ET_AMBUSHER:  /* CeilingAmbusher 26x22 */
        e->w = 26; e->h = 22;
        e->x = tx + (TS - 26) / 2.0f; e->y = ty + 6;
        e->hp = 2;
        e->col = (Color){ 130, 60, 140, 255 };
        e->col2 = (Color){ 80, 36, 90, 255 };
        e->dir = -1;
        e->stFlag = 0;      /* 0 idle 1 lunge 2 return */
        break;
    case ET_SUMMONER:  /* SoulSummoner 28x30 */
        e->w = 28; e->h = 30;
        e->x = tx + (TS - 28) / 2.0f; e->y = ty + 4;
        e->hp = 4;
        e->col = (Color){ 70, 90, 170, 255 };
        e->col2 = (Color){ 40, 52, 110, 255 };
        e->stFlag = 0;      /* 0 idle 1 windup */
        e->st = 0;          /* summon cooldown */
        break;
    case ET_BEETLE:    /* SpringBeetle 30x26 */
        e->w = 30; e->h = 26;
        e->x = tx + (TS - 30) / 2.0f; e->y = ty + TS - 26;
        e->hp = 3;
        e->col = (Color){ 180, 120, 40, 255 };
        e->col2 = (Color){ 110, 70, 24, 255 };
        e->dir = -1;
        e->st = 0;          /* compress timer after stomp */
        break;
    default:
        break;
    }
    /* JS: homeY = centerY (floaters), hangX/hangY = centerX/centerY */
    e->homeY = e->y + e->h * 0.5f;
    e->homeX = e->x + e->w * 0.5f;
    e->phase = (float)(rand() % 628) / 100.0f;   /* 0..2PI */
}

void EMSpawnMap(EntityManager *em, Level *lv)
{
    LevelScan scan;
    int i;
    EMClear(em);
    LevelScanMarkers(lv, &scan);
    for (i = 0; i < scan.enemyCount; i++) {
        int code = LevelCodeAt(lv, scan.enemies[i].col, scan.enemies[i].row);
        int type = ET_CRAWLER;
        switch (code) {
        case T_AMBUSHER: type = ET_AMBUSHER; break;
        case T_SUMMONER: type = ET_SUMMONER; break;
        case T_BEETLE:   type = ET_BEETLE;   break;
        case T_SPITTER:  type = ET_SPITTER;  break;
        default:         type = ET_CRAWLER;  break;
        }
        SpawnEnemyAt(em, type, scan.enemies[i].col, scan.enemies[i].row);
    }
    if (scan.hasBoss)
        SpawnEnemyAt(em, ET_BOSST, scan.boss.col, scan.boss.row);
}

/* ------------------------------------------------------------------ */
/* PatrolCrawler (enemy.js: 28x24, hp2, speed 90)                      */
/* ------------------------------------------------------------------ */

#define CRAWLER_SPEED 90.0f

static void UpdateCrawler(Entity *e, float dt, Level *lv)
{
    tickTimers(e, dt, lv);
    /* patrol unless knocked back / recently hurt */
    if (e->kbVx == 0 && e->invuln <= 0.25f)
        e->vx = approach(e->vx, e->dir * CRAWLER_SPEED, 10, dt);
    else
        e->vx = approach(e->vx, 0, 12, dt);

    if (moveX(e, e->vx * dt, lv)) {
        if (e->st2 > 0) e->st2 -= dt;         /* st2 = turn cooldown */
        else { e->dir *= -1; e->st2 = 0.2f; }
    } else if (e->st2 > 0) {
        e->st2 -= dt;
    } else if (e->grounded && !groundAhead(e, lv)) {
        e->dir *= -1;                          /* cliff turn */
        e->st2 = 0.2f;
    }
    gravityStep(e, dt, lv);
}

/* ------------------------------------------------------------------ */
/* ShieldGuard boss (enemy.js: 38x42, hp3, speed 90, charge 360)       */
/* states: 0 PATROL 1 BLOCKED 2 STAGGERED 3 TELEGRAPH 4 CHARGE 5 COOLDOWN */
/* ------------------------------------------------------------------ */

#define SG_TELEGRAPH_T 0.6f
#define SG_CHARGE_T    0.5f
#define SG_COOLDOWN_T  1.0f
#define SG_BLOCKED_T   0.5f
#define SG_STAGGER_T   1.2f
#define SG_DETECT      240.0f

static void bossSetState(Entity *e, int s)
{
    e->stFlag = s;
    switch (s) {
    case 3: e->st = SG_TELEGRAPH_T; break;
    case 4: e->st = SG_CHARGE_T;    break;
    case 5: e->st = SG_COOLDOWN_T;  break;
    case 1: e->st = SG_BLOCKED_T;   break;
    case 2: e->st = SG_STAGGER_T;   break;
    default: e->st = 0; break;
    }
}

static void UpdateShieldGuard(Entity *e, Player *p, float dt, Level *lv,
                              FrameEvents *fe)
{
    tickTimers(e, dt, lv);
    (void)fe;   /* shield-block events are raised in EMResolveCombat (p5) */
    e->st -= dt;

    switch (e->stFlag) {
    case 0: /* PATROL */
    {
        e->vx = approach(e->vx, e->dir * 90.0f, 10, dt);
        int wall = moveX(e, e->vx * dt, lv);
        if (e->st2 > 0) {
            e->st2 -= dt;
        } else if (wall) {
            e->dir *= -1; e->st2 = 0.2f;
        } else if (e->grounded && !groundAhead(e, lv)) {
            e->dir *= -1; e->st2 = 0.2f;
        }
        /* detect player */
        if (!p->dead && e->kbVx == 0) {
            float dx = fabsf((p->x + p->w * 0.5f) - ecx(e));
            float dy = fabsf((p->y + p->h * 0.5f) - ecy(e));
            if (dx < SG_DETECT && dy < 85.0f) {
                e->dir = (p->x + p->w * 0.5f) > ecx(e) ? 1 : -1;
                bossSetState(e, 3);   /* TELEGRAPH */
            }
        }
        break;
    }
    case 1: /* BLOCKED: slide to stop */
        e->vx = approach(e->vx, 0, 14, dt);
        moveX(e, e->vx * dt, lv);
        if (e->st <= 0) bossSetState(e, 0);
        break;
    case 2: /* STAGGERED: slow slide */
        e->vx = approach(e->vx, 0, 10, dt);
        moveX(e, e->vx * dt, lv);
        if (e->st <= 0) bossSetState(e, 0);
        break;
    case 3: /* TELEGRAPH: stand still, flash */
        e->vx = 0;
        if (e->hitFlash < 0.05f) e->hitFlash = 0.05f;
        if (e->st <= 0) bossSetState(e, 4);   /* CHARGE */
        break;
    case 4: /* CHARGE: accelerate toward locked direction (kept in dir) */
        e->vx = approach(e->vx, e->dir * 360.0f, 12, dt);
        if (moveX(e, e->vx * dt, lv)) {
            bossSetState(e, 5);              /* wall crash: longer stun */
            e->st = SG_COOLDOWN_T * 1.3f;
        } else if (e->st <= 0) {
            bossSetState(e, 5);
        }
        break;
    case 5: /* COOLDOWN */
        e->vx = approach(e->vx, 0, 10, dt);
        moveX(e, e->vx * dt, lv);
        if (e->st <= 0) bossSetState(e, 0);
        break;
    default:
        break;
    }
    gravityStep(e, dt, lv);
}
/* ------------------------------------------------------------------ */
/* SpitterFlyer (enemy.js: 30x24, hp2; acid spit)                      */
/* states: stFlag 0 IDLE / 1 AIM / 2 COOLDOWN, st = state timer        */
/* ------------------------------------------------------------------ */

#define SF_RANGE     300.0f
#define SF_AIM_T     0.5f
#define SF_COOLDOWN_T 1.6f
#define SF_SPIT_SPEED 260.0f

/* forward: defined in the projectile section (p4) */
static void EMSpawnProj(EntityManager *em, int kind, float x, float y,
                        float vx, float vy, Entity *src);

static void UpdateSpitter(Entity *e, Player *p, EntityManager *em,
                          float dt, Level *lv)
{
    tickTimers(e, dt, lv);
    e->phase += dt * 2.6f;
    /* hover bob around homeY */
    e->y = e->homeY + sinf(e->phase) * 10.0f - e->h * 0.5f;
    if (!p->dead)
        e->dir = (p->x + p->w * 0.5f) >= ecx(e) ? 1 : -1;

    switch (e->stFlag) {
    case 0: /* IDLE */
        if (!p->dead) {
            float dx = (p->x + p->w * 0.5f) - ecx(e);
            float dy = (p->y + p->h * 0.5f) - ecy(e);
            if (sqrtf(dx * dx + dy * dy) < SF_RANGE) {
                e->stFlag = 1;
                e->st = SF_AIM_T;
            }
        }
        break;
    case 1: /* AIM */
        e->st -= dt;
        if (e->st <= 0) {
            if (!p->dead) {
                float sx = ecx(e) + e->dir * 10.0f;
                float sy = ecy(e) + 5.0f;
                float dx = (p->x + p->w * 0.5f) - sx;
                float dy = (p->y + p->h * 0.5f) - sy;
                float d = sqrtf(dx * dx + dy * dy);
                if (d < 1.0f) d = 1.0f;
                EMSpawnProj(em, 0, sx, sy,
                            dx / d * SF_SPIT_SPEED, dy / d * SF_SPIT_SPEED, e);
            }
            e->stFlag = 2;
            e->st = SF_COOLDOWN_T;
        }
        break;
    case 2: /* COOLDOWN */
        e->st -= dt;
        if (e->st <= 0) e->stFlag = 0;
        break;
    default:
        break;
    }
}

/* ------------------------------------------------------------------ */
/* CeilingAmbusher (enemy.js: 26x22, hp2; hang / dive / stun / return) */
/* states: stFlag 0 HANG / 1 DROP / 2 STUNNED / 3 RETURN               */
/* ------------------------------------------------------------------ */

#define CA_TRIGGER_X 90.0f
#define CA_TRIGGER_Y 220.0f
#define CA_LUNCH_VX  160.0f
#define CA_STUN_T    1.2f
#define CA_RETURN_SP 130.0f

static void UpdateAmbusher(Entity *e, Player *p, float dt, Level *lv)
{
    tickTimers(e, dt, lv);
    e->phase += dt * 1.8f;

    switch (e->stFlag) {
    case 0: /* HANG: sway on thread */
        e->x = e->homeX - e->w * 0.5f + sinf(e->phase) * 7.0f;
        e->y = e->homeY - e->h * 0.5f + cosf(e->phase * 0.7f) * 2.0f;
        if (!p->dead) {
            float dx = fabsf((p->x + p->w * 0.5f) - ecx(e));
            float dy = (p->y + p->h * 0.5f) - ecy(e);
            if (dx < CA_TRIGGER_X && dy > 0 && dy < CA_TRIGGER_Y) {
                e->stFlag = 1;              /* DROP */
                e->vy = 60.0f;
                e->vx = ((p->x + p->w * 0.5f) > ecx(e) ? 1.0f : -1.0f)
                        * CA_LUNCH_VX;
            }
        }
        break;
    case 1: /* DROP: gravity dive */
        e->vy += E_GRAVITY * dt;
        if (e->vy > E_MAX_FALL) e->vy = E_MAX_FALL;
        moveX(e, e->vx * dt, lv);
        moveY(e, e->vy * dt, lv);
        e->dir = e->vx >= 0 ? 1 : -1;
        if (e->grounded) {
            e->stFlag = 2;                  /* STUNNED */
            e->st = CA_STUN_T;
            e->vx = 0; e->vy = 0;
        }
        if (e->y > lv->pixelH + 64.0f) e->remove = 1;
        break;
    case 2: /* STUNNED */
        e->st -= dt;
        if (e->st <= 0) e->stFlag = 3;
        break;
    case 3: /* RETURN: fly back to hang point */
    {
        float dx = e->homeX - ecx(e);
        float dy = e->homeY - ecy(e);
        float d = sqrtf(dx * dx + dy * dy);
        if (d < 6.0f) {
            e->stFlag = 0;
            e->x = e->homeX - e->w * 0.5f;
            e->y = e->homeY - e->h * 0.5f;
        } else {
            e->x += dx / d * CA_RETURN_SP * dt;
            e->y += dy / d * CA_RETURN_SP * dt;
            e->dir = dx >= 0 ? 1 : -1;
        }
        break;
    }
    default:
        break;
    }
}

/* ------------------------------------------------------------------ */
/* SoulSummoner (enemy.js: 28x30, hp4; slow homing souls)              */
/* states: stFlag 0 IDLE / 1 WINDUP / 2 COOLDOWN                       */
/* ------------------------------------------------------------------ */

#define SS_RANGE      260.0f
#define SS_SUMMON_T   3.0f
#define SS_WINDUP_T   0.6f
#define SS_SOUL_SPEED 90.0f

static void UpdateSummoner(Entity *e, Player *p, EntityManager *em,
                           float dt, Level *lv)
{
    tickTimers(e, dt, lv);
    e->phase += dt * 2.0f;
    e->y = e->homeY + sinf(e->phase) * 8.0f - e->h * 0.5f;
    if (!p->dead)
        e->dir = (p->x + p->w * 0.5f) >= ecx(e) ? 1 : -1;

    switch (e->stFlag) {
    case 0: /* IDLE */
        if (!p->dead) {
            float dx = (p->x + p->w * 0.5f) - ecx(e);
            float dy = (p->y + p->h * 0.5f) - ecy(e);
            if (sqrtf(dx * dx + dy * dy) < SS_RANGE) {
                e->stFlag = 1;
                e->st = SS_WINDUP_T;
            }
        }
        break;
    case 1: /* WINDUP */
        e->st -= dt;
        if (e->st <= 0) {
            if (!p->dead) {
                int n = 1 + (rand() % 2);   /* 1-2 souls */
                int i;
                for (i = 0; i < n; i++) {
                    float sx = ecx(e) + (i - (n - 1) * 0.5f) * 10.0f;
                    float sy = ecy(e);
                    float dx = (p->x + p->w * 0.5f) - sx;
                    float dy = (p->y + p->h * 0.5f) - sy;
                    float d = sqrtf(dx * dx + dy * dy);
                    if (d < 1.0f) d = 1.0f;
                    EMSpawnProj(em, 1, sx, sy,
                                dx / d * SS_SOUL_SPEED, dy / d * SS_SOUL_SPEED, e);
                }
            }
            e->stFlag = 2;
            e->st = SS_SUMMON_T;
        }
        break;
    case 2: /* COOLDOWN */
        e->st -= dt;
        if (e->st <= 0) e->stFlag = 0;
        break;
    default:
        break;
    }
}

/* ------------------------------------------------------------------ */
/* SpringBeetle (enemy.js: 30x26, hp3; stomp launches player)          */
/* st = compress timer, st2 = turn cooldown                            */
/* (special stomp handling lives in EMResolveCombat)                   */
/* ------------------------------------------------------------------ */

#define SB_SPEED 60.0f

static void UpdateBeetle(Entity *e, float dt, Level *lv)
{
    tickTimers(e, dt, lv);
    if (e->st > 0) e->st -= dt;    /* compressT */

    if (e->kbVx == 0 && e->invuln <= 0.15f && e->st <= 0)
        e->vx = approach(e->vx, e->dir * SB_SPEED, 10, dt);
    else
        e->vx = approach(e->vx, 0, 12, dt);

    if (moveX(e, e->vx * dt, lv)) {
        if (e->st2 > 0) e->st2 -= dt;
        else { e->dir *= -1; e->st2 = 0.2f; }
    } else if (e->st2 > 0) {
        e->st2 -= dt;
    } else if (e->grounded && !groundAhead(e, lv)) {
        e->dir *= -1;
        e->st2 = 0.2f;
    }
    gravityStep(e, dt, lv);
}
/* ------------------------------------------------------------------ */
/* projectiles (entityManager.js spawnProjectile / updateProjectiles)  */
/* kind 0 = acid  (r5 dmg1 life4)                                     */
/* kind 1 = soul  (r6 dmg1 life6, homing turn 2.2 rad/s, speed 90)    */
/* ------------------------------------------------------------------ */

#define SOUL_TURN 2.2f
#define SOUL_SPEED 90.0f

static void EMSpawnProj(EntityManager *em, int kind, float x, float y,
                        float vx, float vy, Entity *src)
{
    Projectile *pr;
    if (em->projCount >= em->projCap) {
        int cap = em->projCap ? em->projCap * 2 : 8;
        Projectile *arr = realloc(em->projs, sizeof(Projectile) * cap);
        if (!arr) return;
        em->projs = arr;
        em->projCap = cap;
    }
    pr = &em->projs[em->projCount++];
    memset(pr, 0, sizeof(*pr));
    pr->kind = kind;
    pr->x = x; pr->y = y;
    pr->vx = vx; pr->vy = vy;
    pr->sourceId = src ? (int)src->id : 0;
    if (kind == 0) { pr->r = 5; pr->dmg = 1; pr->life = 4; pr->homing = 0; }
    else           { pr->r = 6; pr->dmg = 1; pr->life = 6; pr->homing = 1; }
}

/* stable-id lookup (projectile source tracking across array compaction) */
static Entity *FindEnemyById(EntityManager *em, int id)
{
    int i;
    if (id <= 0) return NULL;
    for (i = 0; i < em->enemyCount; i++)
        if (em->enemies[i].id == (unsigned)id) return &em->enemies[i];
    return NULL;
}
/* updateProjectiles: life tick, homing, tile collision, acid reflect,
 * player hit. Mirrors entityManager.js updateProjectiles (lines 344-419). */

static void UpdateProjectiles(EntityManager *em, Player *p, Level *lv,
                              float dt, FrameEvents *fe)
{
    int i;
    Rectangle atk = PlayerAttackBox(p);
    int haveAtk = (atk.width > 0.0f) && !p->dead;
    Rectangle reflBox = { 0, 0, 0, 0 };
    Rectangle pbox = { p->x, p->y, p->w, p->h };
    float pcx = p->x + p->w * 0.5f;
    float pcy = p->y + p->h * 0.5f;

    if (haveAtk) reflBox = ScaleBox(atk, 1.15f);

    for (i = 0; i < em->projCount; i++) {
        Projectile *pr = &em->projs[i];
        Entity *src = FindEnemyById(em, pr->sourceId);
        int j;
        Rectangle box;

        /* source dead or gone -> remove its projectiles
         * (rebounded acid is exempt: it may still hit other monsters) */
        if (pr->sourceId && !pr->rebound &&
            (!src || src->dead)) {
            pr->dead = 1;
            continue;
        }

        pr->life -= dt;
        if (pr->life <= 0.0f) { pr->dead = 1; continue; }

        /* homing: slowly steer velocity toward the player at fixed speed */
        if (pr->homing && p && !p->dead) {
            float dx = pcx - pr->x;
            float dy = pcy - pr->y;
            float cur = atan2f(pr->vy, pr->vx);
            float want = atan2f(dy, dx);
            float diff = want - cur;
            float maxTurn = SOUL_TURN * dt;
            float na, sp;
            while (diff > 3.14159265f) diff -= 6.28318531f;
            while (diff < -3.14159265f) diff += 6.28318531f;
            if (diff > maxTurn) diff = maxTurn;
            if (diff < -maxTurn) diff = -maxTurn;
            na = cur + diff;
            sp = SOUL_SPEED;
            pr->vx = cosf(na) * sp;
            pr->vy = sinf(na) * sp;
        }

        /* move */
        pr->x += pr->vx * dt;
        pr->y += pr->vy * dt;

        /* solid tile at center -> remove */
        if (LevelSolidAt(lv, (int)floorf(pr->x / TS),
                              (int)floorf(pr->y / TS))) {
            pr->dead = 1;
            continue;
        }

        box = (Rectangle){ pr->x - pr->r, pr->y - pr->r,
                           pr->r * 2.0f, pr->r * 2.0f };

        /* already reflected: hurts monsters only (2 dmg), never the player */
        if (pr->rebound) {
            for (j = 0; j < em->enemyCount; j++) {
                Entity *e = &em->enemies[j];
                if (e->dead) continue;
                if (RectOverlap(box, (Rectangle){ e->x, e->y, e->w, e->h })) {
                    entHurt(e, 2, pr->x, 0);
                    pr->dead = 1;
                    break;
                }
            }
            continue;
        }

        /* player slash reflect (acid only): reverse + 2 dmg to source */
        if (pr->kind == 0 && haveAtk && RectOverlap(reflBox, box)) {
            pr->rebound = 1;
            pr->vx = -pr->vx;
            pr->vy = -pr->vy;
            if (pr->life < 2.0f) pr->life = 2.0f;
            if (src && !src->dead) entHurt(src, 2, pr->x, 0);
            continue;
        }

        /* hit player: damage + knockback (no double count with contact) */
        if (p && !p->dead && p->invuln <= 0.0f && fe->damage == 0 &&
            RectOverlap(box, pbox)) {
            float dir = pcx < pr->x ? -1.0f : 1.0f;
            fe->damage = (int)pr->dmg;
            fe->hurtPlayer = 1;
            fe->knockback = 1;
            fe->kbVx = dir * 240.0f;
            fe->kbVy = -240.0f;
            if (fe->hitStop < 6) fe->hitStop = 6;
            pr->dead = 1;
        }
    }
}
/* ------------------------------------------------------------------ */
/* coins + energy orbs (items.js PhysicsCoin / EnergyOrb)              */
/* physics uses frame units: f = dt * 60, velocities are px/frame      */
/* ------------------------------------------------------------------ */

#define COIN_W        14.0f
#define COIN_H        14.0f
#define COIN_LIFE     15.0f
#define COIN_GRAVITY  0.35f
#define COIN_MAGNET   130.0f
#define COIN_MAXSP    9.0f
#define ORB_W         14.0f
#define ORB_H         14.0f
#define ORB_HOME_T    0.4f    /* homing starts after this many seconds */
#define ORB_LIFE      8.0f    /* disappears after this many seconds */

void EMSpawnCoin(EntityManager *em, float x, float y, float vx, float vy)
{
    Coin *c;
    if (em->coinCount >= em->coinCap) {
        int cap = em->coinCap ? em->coinCap * 2 : 16;
        Coin *arr = realloc(em->coins, sizeof(Coin) * cap);
        if (!arr) return;
        em->coins = arr;
        em->coinCap = cap;
    }
    c = &em->coins[em->coinCount++];
    memset(c, 0, sizeof(*c));
    c->x = x; c->y = y;
    c->vx = vx; c->vy = vy;
    c->life = COIN_LIFE;
}

void EMSpawnOrb(EntityManager *em, float x, float y)
{
    Orb *o;
    if (em->orbCount >= em->orbCap) {
        int cap = em->orbCap ? em->orbCap * 2 : 8;
        Orb *arr = realloc(em->orbs, sizeof(Orb) * cap);
        if (!arr) return;
        em->orbs = arr;
        em->orbCap = cap;
    }
    o = &em->orbs[em->orbCount++];
    memset(o, 0, sizeof(*o));
    o->x = x; o->y = y;
    o->vx = ((float)rand() / (float)RAND_MAX - 0.5f) * 2.0f;
    o->vy = -4.0f;
    o->life = 0.0f;      /* elapsed time t */
    o->delay = 0;        /* homing flag: 0 until t > 0.4 */
}

static void UpdateCoins(EntityManager *em, Player *p, Level *lv, float dt)
{
    int i;
    float f = dt * 60.0f;

    for (i = 0; i < em->coinCount; i++) {
        Coin *c = &em->coins[i];
        int magnet = 0;

        c->life -= dt;
        if (c->life <= 0.0f) { c->dead = 1; continue; }

        /* magnet pull toward player (ignores gravity, passes terrain) */
        if (p && !p->dead) {
            float dx = (p->x + p->w * 0.5f) - (c->x + COIN_W * 0.5f);
            float dy = (p->y + p->h * 0.5f) - (c->y + COIN_H * 0.5f);
            float dist = sqrtf(dx * dx + dy * dy);
            if (dist < COIN_MAGNET && dist > 1.0f) {
                float pull = 0.7f * f;
                float sp;
                magnet = 1;
                c->vx += (dx / dist) * pull;
                c->vy += (dy / dist) * pull;
                sp = sqrtf(c->vx * c->vx + c->vy * c->vy);
                if (sp > COIN_MAXSP) {
                    c->vx = c->vx / sp * COIN_MAXSP;
                    c->vy = c->vy / sp * COIN_MAXSP;
                }
            }
        }

        if (!magnet) {
            /* gravity + ground bounce */
            c->vy += COIN_GRAVITY * f;
            if (c->vy > 10.0f) c->vy = 10.0f;

            /* vertical */
            c->y += c->vy * f;
            c->grounded = 0;
            if (solidOverlap(lv, c->x, c->y, COIN_W, COIN_H)) {
                if (c->vy > 0.0f) {
                    int r = (int)floorf((c->y + COIN_H - 0.01f) / TS);
                    c->y = r * TS - COIN_H;
                    c->vy = -c->vy * 0.55f;          /* damped bounce */
                    if (fabsf(c->vy) < 1.0f) c->vy = 0;
                    c->vx *= 0.85f;                  /* ground friction */
                    c->grounded = 1;
                } else {
                    int r = (int)floorf(c->y / TS);
                    c->y = (r + 1) * TS;
                    c->vy = 0;
                }
            }
            /* horizontal */
            {
                float oldX = c->x;
                c->x += c->vx * f;
                if (solidOverlap(lv, c->x, c->y, COIN_W, COIN_H)) {
                    c->x = oldX;
                    c->vx = -c->vx * 0.6f;
                }
            }
        } else {
            /* magnetic flight: passes straight through terrain */
            c->x += c->vx * f;
            c->y += c->vy * f;
        }

        /* pickup */
        if (p && !p->dead &&
            ov(c->x, c->y, COIN_W, COIN_H, p->x, p->y, p->w, p->h)) {
            c->dead = 1;
            em->coinsGained += 1;
        }
    }
}

static void UpdateOrbs(EntityManager *em, Player *p, float dt)
{
    int i;
    float f = dt * 60.0f;

    for (i = 0; i < em->orbCount; i++) {
        Orb *o = &em->orbs[i];

        o->life += dt;                       /* elapsed time t */
        if (!o->delay && o->life > ORB_HOME_T) o->delay = 1;

        if (o->delay && p && !p->dead) {
            float dx = (p->x + p->w * 0.5f) - (o->x + ORB_W * 0.5f);
            float dy = (p->y + p->h * 0.5f) - (o->y + ORB_H * 0.5f);
            float dist = sqrtf(dx * dx + dy * dy);
            float sp;
            if (dist < 1.0f) dist = 1.0f;
            o->vx += (dx / dist) * 0.8f * f;
            o->vy += (dy / dist) * 0.8f * f;
            sp = sqrtf(o->vx * o->vx + o->vy * o->vy);
            if (sp > 8.0f) {
                o->vx = o->vx / sp * 8.0f;
                o->vy = o->vy / sp * 8.0f;
            }
        } else {
            o->vy += 0.15f * f;              /* gentle float gravity */
        }
        o->x += o->vx * f;
        o->y += o->vy * f;

        /* pickup: heals only when below max HP (game applies the cap) */
        if (p && !p->dead &&
            ov(o->x, o->y, ORB_W, ORB_H, p->x, p->y, p->w, p->h)) {
            if (p->hp < p->maxHp) em->healed += 1;
            o->dead = 1;
            continue;
        }
        if (o->life > ORB_LIFE) o->dead = 1;
    }
}
/* ------------------------------------------------------------------ */
/* EMUpdate: enemy AI dispatch + projectile/item updates + cleanup.    */
/* Mirrors entityManager.js update() phase order:                      */
/*   1) enemies (AI paused >850px away; dead ones still tick)          */
/*   2) projectiles, coins, orbs                                       */
/*   3) remove-flagged cleanup                                         */
/* ------------------------------------------------------------------ */

void EMUpdate(EntityManager *em, Player *p, Level *lv, float dt,
              FrameEvents *fe)
{
    int i, w;
    float pcx = p ? p->x + p->w * 0.5f : 0.0f;

    em->coinsGained = 0;
    em->healed = 0;

    /* 1) enemies */
    for (i = 0; i < em->enemyCount; i++) {
        Entity *e = &em->enemies[i];

        if (e->dead) {
            /* dead entities keep ticking so the squash plays out */
            tickDeath(e, dt);
            if (e->squashT <= 0.0f) e->remove = 1;
            continue;
        }
        /* far-from-player monsters pause their AI (pre-glitched pre-triggers) */
        if (p && fabsf(ecx(e) - pcx) > AI_PAUSE_DIST) continue;

        switch (e->type) {
        case ET_CRAWLER:  UpdateCrawler(e, dt, lv); break;
        case ET_BOSST:    UpdateShieldGuard(e, p, dt, lv, fe); break;
        case ET_SPITTER:  UpdateSpitter(e, p, em, dt, lv); break;
        case ET_AMBUSHER: UpdateAmbusher(e, p, dt, lv); break;
        case ET_SUMMONER: UpdateSummoner(e, p, em, dt, lv); break;
        case ET_BEETLE:   UpdateBeetle(e, dt, lv); break;
        default: break;
        }
        /* JS update() ends with tickDeath (no-op unless died this frame) */
        if (e->dead) {
            tickDeath(e, dt);
            if (e->squashT <= 0.0f) e->remove = 1;
        }
    }

    /* 2) projectiles, coins, orbs */
    UpdateProjectiles(em, p, lv, dt, fe);
    UpdateCoins(em, p, lv, dt);
    UpdateOrbs(em, p, dt);

    /* 3) cleanup (coins also recycled when they fall past y > 1200) */
    w = 0;
    for (i = 0; i < em->enemyCount; i++)
        if (!em->enemies[i].remove) em->enemies[w++] = em->enemies[i];
    em->enemyCount = w;

    w = 0;
    for (i = 0; i < em->projCount; i++)
        if (!em->projs[i].dead) em->projs[w++] = em->projs[i];
    em->projCount = w;

    w = 0;
    for (i = 0; i < em->coinCount; i++) {
        Coin *c = &em->coins[i];
        if (!c->dead && c->y <= 1200.0f) em->coins[w++] = *c;
    }
    em->coinCount = w;

    w = 0;
    for (i = 0; i < em->orbCount; i++)
        if (!em->orbs[i].dead) em->orbs[w++] = em->orbs[i];
    em->orbCount = w;
}
/* ------------------------------------------------------------------ */
/* combat resolution + utilities (entityManager.js resolveCombat,      */
/* items.js QuestionTotem.trigger, shared overlap/scaleBox helpers)    */
/* ------------------------------------------------------------------ */

/* attack methods used by the boss shield logic */
#define M_SLASH      0
#define M_DOWN_SLASH 1
#define M_STOMP      2

int RectOverlap(Rectangle a, Rectangle b)
{
    return a.x < b.x + b.width && a.x + a.width > b.x &&
           a.y < b.y + b.height && a.y + a.height > b.y;
}

/* center-anchored box scaling (entityManager.js scaleBox) */
Rectangle ScaleBox(Rectangle r, float f)
{
    Rectangle s;
    float w = r.width * f, h = r.height * f;
    s.width = w; s.height = h;
    s.x = r.x + r.width * 0.5f - w * 0.5f;
    s.y = r.y + r.height * 0.5f - h * 0.5f;
    return s;
}

void FrameEventsReset(FrameEvents *fe)
{
    memset(fe, 0, sizeof(*fe));
}

/* world-space attack box; empty rect when no swing is active */
Rectangle PlayerAttackBox(const Player *p)
{
    Rectangle r = { 0, 0, 0, 0 };
    if (!p || p->dead || p->attackT <= 0.0f) return r;
    switch (p->attackDir) {
    case ATK_DIR_DOWN:
        r = (Rectangle){ p->x + p->w * 0.5f - P_ATTACK_SIZE * 0.5f,
                         p->y + p->h, P_ATTACK_SIZE, P_ATTACK_REACH };
        break;
    case ATK_DIR_UP:
        r = (Rectangle){ p->x + p->w * 0.5f - P_ATTACK_SIZE * 0.5f,
                         p->y - P_ATTACK_REACH, P_ATTACK_SIZE, P_ATTACK_REACH };
        break;
    case ATK_DIR_LEFT:
        r = (Rectangle){ p->x - P_ATTACK_REACH,
                         p->y + p->h * 0.5f - P_ATTACK_SIZE * 0.5f,
                         P_ATTACK_REACH, P_ATTACK_SIZE };
        break;
    default: /* ATK_DIR_RIGHT */
        r = (Rectangle){ p->x + p->w,
                         p->y + p->h * 0.5f - P_ATTACK_SIZE * 0.5f,
                         P_ATTACK_REACH, P_ATTACK_SIZE };
        break;
    }
    return r;
}

/* ------------------------------------------------------------------ */
/* question block trigger (items.js QuestionTotem.trigger)             */
/* spawns 2 coins + 1 energy orb (gun drop skipped in this port)       */
/* ------------------------------------------------------------------ */

void EMQuestionTrigger(EntityManager *em, Level *lv, Player *p, int col, int row)
{
    float tx, ty;
    (void)p;
    if (LevelUsedAt(lv, col, row)) return;
    LevelSetUsed(lv, col, row);
    tx = col * (float)TS;
    ty = row * (float)TS;
    EMSpawnCoin(em, tx + TS * 0.3f, ty - 6.0f,
                -1.5f - (float)rand() / (float)RAND_MAX, -7.0f);
    EMSpawnCoin(em, tx + TS * 0.7f, ty - 6.0f,
                 1.5f + (float)rand() / (float)RAND_MAX, -7.5f);
    EMSpawnOrb(em, tx + TS * 0.5f - 7.0f, ty - 10.0f);
}

/* ------------------------------------------------------------------ */
/* enemy damage entry with the ShieldGuard override                    */
/* (enemy.js ShieldGuard.hurt: frontal horizontal slash during         */
/*  PATROL/TELEGRAPH is blocked; rear slash / downslash / stomp        */
/*  deals damage + STAGGERED)                                          */
/* ------------------------------------------------------------------ */

static int entHurtBoss(Entity *e, int dmg, float fromX, int method,
                       int attackDir, FrameEvents *fe)
{
    if (e->dead || e->invuln > 0.0f) return 0;

    if (e->type == ET_BOSST) {
        float frontal = (fromX - ecx(e)) * (float)e->dir > 0.0f;
        int horizontal = (attackDir == ATK_DIR_RIGHT ||
                          attackDir == ATK_DIR_LEFT);
        if (method == M_SLASH && horizontal && frontal &&
            (e->stFlag == 0 /* PATROL */ || e->stFlag == 3 /* TELEGRAPH */)) {
            /* ---- shield block: 0 damage, player knocked back ---- */
            e->stFlag = 1;               /* BLOCKED */
            e->st = SG_BLOCKED_T;
            e->invuln = 0.35f;
            e->hitFlash = 0.0f;
            {
                float dir = fromX > ecx(e) ? 1.0f : -1.0f;
                fe->knockback = 1;
                fe->kbVx = dir * 360.0f;
                fe->kbVy = -360.0f;
            }
            if (fe->hitStop < 4) fe->hitStop = 4;
            return 1;
        }
        {
            int staggered = (method == M_SLASH && horizontal && !frontal) ||
                            method == M_DOWN_SLASH || method == M_STOMP;
            int hit = entHurt(e, dmg, fromX, method == M_STOMP);
            if (hit && staggered && !e->dead) {
                e->stFlag = 2;           /* STAGGERED */
                e->st = SG_STAGGER_T;
            }
            return hit;
        }
    }
    return entHurt(e, dmg, fromX, method == M_STOMP);
}

/* ------------------------------------------------------------------ */
/* resolveCombat (entityManager.js lines 519-591)                       */
/* (1) stomp  (2) slash / downslash (pogo) (3) contact damage          */
/* ------------------------------------------------------------------ */

void EMResolveCombat(EntityManager *em, Player *p, Level *lv, FrameEvents *fe)
{
    int i;
    Rectangle attackBox = PlayerAttackBox(p);
    int haveAtk = (attackBox.width > 0.0f) && !p->dead;
    Rectangle playerHitBox = haveAtk ? ScaleBox(attackBox, 1.15f)
                                     : (Rectangle){ 0, 0, 0, 0 };
    Rectangle stompBox = ScaleBox((Rectangle){ p->x, p->y, p->w, p->h },
                                  1.15f);
    Rectangle pbox = { p->x, p->y, p->w, p->h };
    float pcx = p->x + p->w * 0.5f;
    int method;

    (void)lv;

    for (i = 0; i < em->enemyCount; i++) {
        Entity *e = &em->enemies[i];
        Rectangle ebox = { e->x, e->y, e->w, e->h };
        Rectangle hurtBox;

        if (e->dead) continue;
        hurtBox = ScaleBox(ebox, 0.8f);

        /* (1) Mario-style stomp: falling + feet in upper part of enemy */
        if (p->vy > 0.0f && RectOverlap(stompBox, ebox) &&
            (p->y + p->h) - e->y < e->h * 0.6f) {
            int hit = entHurtBoss(e, 1, pcx, M_STOMP, 0, fe);
            if (hit) {
                fe->bounceVy = STOMP_BOUNCE;
                if (fe->hitStop < 4) fe->hitStop = 4;
                continue;   /* no contact damage this frame */
            }
        }

        /* (2) slash / downslash (pogo bounce) */
        if (haveAtk && RectOverlap(playerHitBox, ebox)) {
            method = (p->attackDir == ATK_DIR_DOWN) ? M_DOWN_SLASH : M_SLASH;
            {
                int hit = entHurtBoss(e, 1, pcx, method, p->attackDir, fe);
                if (hit) {
                    if (method == M_DOWN_SLASH) {
                        fe->bounceVy = POGO_BOUNCE;
                        if (fe->hitStop < 6) fe->hitStop = 6;
                    } else {
                        if (fe->hitStop < 3) fe->hitStop = 3;
                    }
                    continue;
                }
            }
        }

        /* (3) contact damage: player not invulnerable, not falling,
         *     enemy not invulnerable; fe.damage guard prevents
         *     double-counting when several monsters touch at once */
        if (p->invuln <= 0.0f && fe->damage == 0 &&
            RectOverlap(pbox, hurtBox) && e->invuln <= 0.0f &&
            p->vy <= 0.0f) {
            float dir = pcx < ecx(e) ? -1.0f : 1.0f;
            fe->damage = 1;
            fe->hurtPlayer = 1;
            fe->knockback = 1;
            fe->kbVx = dir * CONTACT_KB_X;
            fe->kbVy = CONTACT_KB_Y;
            if (fe->hitStop < 8) fe->hitStop = 8;
        }
    }
}
