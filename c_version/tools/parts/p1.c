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
