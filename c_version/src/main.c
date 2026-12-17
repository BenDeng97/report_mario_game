/*
 * main.c - Super Pixel Bros: C/raylib port entry point.
 * Scenes, player physics, frame events, camera and the main loop.
 * Physics and constants mirror player.js / main.js of the JS original.
 */
#include "game.h"
#include <stdlib.h>
#include <string.h>
#include <math.h>

/* ---------------------------------------------------------------- */
/* game state                                                        */
/* ---------------------------------------------------------------- */
typedef struct {
    Scene scene;
    int   levelIndex;
    int   lives, score, coinCount;
    float time;               /* level timer, LEVEL_TIME .. 0 */
    Level lv;
    Player p;
    EntityManager em;
    float camX;
    int   hitStop;
    float deadT;
    int   paused;
    float animT;              /* global animation clock */
    TilePos flagPos;          /* cached flag tile position */
    int   hasFlag;
    /* per-frame defeat scoring via stable enemy ids */
    unsigned deadSeen[256];
    int   deadSeenCount;
} Game;

static Game G;

/* ---------------------------------------------------------------- */
/* player physics (player.js Player)                                 */
/* ---------------------------------------------------------------- */

/* horizontal tile push-out (player.js _resolveX) */
static void playerResolveX(Player *p, Level *lv)
{
    int minX = (int)floorf(p->x / TILE);
    int maxX = (int)floorf((p->x + p->w - 0.01f) / TILE);
    int minY = (int)floorf(p->y / TILE);
    int maxY = (int)floorf((p->y + p->h - 0.01f) / TILE);
    int tx, ty;
    for (ty = minY; ty <= maxY; ty++) {
        for (tx = minX; tx <= maxX; tx++) {
            float left, right;
            if (!LevelSolidAt(lv, tx, ty)) continue;
            left = tx * (float)TILE;
            right = left + TILE;
            if (p->vx > 0.0f && p->x + p->w > left && p->x < left) {
                p->x = left - p->w;
                p->vx = 0.0f;
            } else if (p->vx < 0.0f && p->x < right && p->x + p->w > right) {
                p->x = right;
                p->vx = 0.0f;
            }
        }
    }
}

/* vertical tile push-out; landing sets grounded (player.js _resolveY) */
static void playerResolveY(Player *p, Level *lv)
{
    int minX = (int)floorf(p->x / TILE);
    int maxX = (int)floorf((p->x + p->w - 0.01f) / TILE);
    int minY = (int)floorf(p->y / TILE);
    int maxY = (int)floorf((p->y + p->h - 0.01f) / TILE);
    int tx, ty;
    for (ty = minY; ty <= maxY; ty++) {
        for (tx = minX; tx <= maxX; tx++) {
            float top, bottom;
            if (!LevelSolidAt(lv, tx, ty)) continue;
            top = ty * (float)TILE;
            bottom = top + TILE;
            if (p->vy > 0.0f && p->y + p->h > top && p->y < top) {
                p->y = top - p->h;
                p->vy = 0.0f;
                p->grounded = 1;
                p->jumping = 0;
            } else if (p->vy < 0.0f && p->y < bottom && p->y + p->h > bottom) {
                p->y = bottom;
                p->vy = 0.0f;
            }
        }
    }
}

static int jumpHeldKey(void)
{
    return IsKeyDown(KEY_SPACE) || IsKeyDown(KEY_Z) ||
           IsKeyDown(KEY_UP) || IsKeyDown(KEY_W);
}

/* full player frame (player.js update) */
static void playerUpdate(Game *g, float dt)
{
    Player *p = &g->p;
    Level *lv = &g->lv;
    int dir;

    if (p->dead) return;

    /* timers: coyote, jump buffer, invulnerability */
    if (p->grounded) p->coyote = P_COYOTE;
    else p->coyote = fmaxf(0.0f, p->coyote - dt);
    p->jumpBuf = fmaxf(0.0f, p->jumpBuf - dt);
    if (p->invuln > 0.0f) p->invuln = fmaxf(0.0f, p->invuln - dt);

    /* horizontal: accelerate / friction */
    dir = (IsKeyDown(KEY_RIGHT) || IsKeyDown(KEY_D) ? 1 : 0)
        - (IsKeyDown(KEY_LEFT) || IsKeyDown(KEY_A) ? 1 : 0);
    if (dir != 0) {
        float accel = p->grounded ? P_MOVE_ACCEL : P_AIR_ACCEL;
        p->vx += dir * accel * dt;
        if (p->vx >  P_MAX_SPEED) p->vx =  P_MAX_SPEED;
        if (p->vx < -P_MAX_SPEED) p->vx = -P_MAX_SPEED;
        p->dir = dir;
    } else {
        float drop = (p->grounded ? P_FRICTION : P_AIR_DRAG) * dt;
        if (fabsf(p->vx) <= drop) p->vx = 0.0f;
        else p->vx -= (p->vx > 0.0f ? 1.0f : -1.0f) * drop;
    }

    /* jump: buffered input, coyote time, variable height */
    if (IsKeyPressed(KEY_SPACE) || IsKeyPressed(KEY_Z) ||
        IsKeyPressed(KEY_UP) || IsKeyPressed(KEY_W))
        p->jumpBuf = P_JUMP_BUFFER;

    if (p->jumpBuf > 0.0f && (p->grounded || p->coyote > 0.0f)) {
        p->vy = -P_JUMP_VEL;
        p->grounded = 0;
        p->coyote = 0.0f;
        p->jumpBuf = 0.0f;
        p->jumping = 1;
    }
    if (p->vy < 0.0f && p->jumping) {
        if (jumpHeldKey()) p->vy += P_JUMP_HOLD_G * dt;   /* hold = big jump */
        else { p->vy *= P_JUMP_CUT; p->jumping = 0; }     /* release = short  */
    } else {
        p->vy += P_GRAVITY * dt;
        if (p->vy >= 0.0f) p->jumping = 0;
    }
    if (p->vy > P_TERMINAL_VY) p->vy = P_TERMINAL_VY;

    /* attack: direction locked at swing start */
    if (p->attackT > 0.0f) p->attackT -= dt;
    if (p->attackCd > 0.0f) p->attackCd -= dt;
    if ((IsKeyPressed(KEY_J) || IsKeyPressed(KEY_X)) && p->attackCd <= 0.0f) {
        if (p->downAtk) p->attackDir = ATK_DIR_DOWN;
        else if (p->upAtk) p->attackDir = ATK_DIR_UP;
        else p->attackDir = (p->dir == 1) ? ATK_DIR_RIGHT : ATK_DIR_LEFT;
        p->attackT = P_ATTACK_T;
        p->attackCd = P_ATTACK_CD;
    }

    /* move + tile collision (X then Y, axis separated) */
    p->x += p->vx * dt;
    playerResolveX(p, lv);
    p->y += p->vy * dt;
    p->grounded = 0;
    playerResolveY(p, lv);
}

/* ---------------------------------------------------------------- */
/* question blocks (entityManager.js resolveInteractions + items.js) */
/* ---------------------------------------------------------------- */
static void questionTriggers(Game *g)
{
    Player *p = &g->p;
    Level *lv = &g->lv;
    Rectangle atk = PlayerAttackBox(p);
    int haveAtk = (atk.width > 0.0f) && !p->dead;
    int c0 = (int)floorf((p->x - P_ATTACK_REACH) / TILE);
    int c1 = (int)floorf((p->x + p->w + P_ATTACK_REACH) / TILE);
    int r0 = (int)floorf((p->y - P_ATTACK_REACH) / TILE);
    int r1 = (int)floorf((p->y + p->h + P_ATTACK_REACH) / TILE);
    int c, r;

    for (r = r0; r <= r1; r++) {
        for (c = c0; c <= c1; c++) {
            Rectangle it, pbox = { p->x, p->y, p->w, p->h };
            if (!LevelQuestionAt(lv, c, r) || LevelUsedAt(lv, c, r)) continue;
            it = (Rectangle){ c * (float)TILE, r * (float)TILE,
                              (float)TILE, (float)TILE };
            /* head bump while rising */
            if (p->vy < 0.0f && RectOverlap(pbox, it) &&
                (it.y + it.height) - p->y < p->h * 0.6f) {
                EMQuestionTrigger(&g->em, lv, p, c, r);
            /* collision already pushed the head back onto the block */
            } else if (p->vy <= 0.0f &&
                       fabsf(p->y - (it.y + it.height)) < 4.0f &&
                       p->x < it.x + it.width && p->x + p->w > it.x) {
                EMQuestionTrigger(&g->em, lv, p, c, r);
            /* slash */
            } else if (haveAtk && RectOverlap(atk, it)) {
                EMQuestionTrigger(&g->em, lv, p, c, r);
            }
        }
    }
}

/* ---------------------------------------------------------------- */
/* run / level management (main.js loadLevel, respawn, startRun)     */
/* ---------------------------------------------------------------- */
static void placePlayerAtSpawn(Game *g)
{
    Player *p = &g->p;
    p->x = g->lv.spawnX * (float)TILE + (TILE - P_W) * 0.5f;
    p->y = g->lv.spawnY * (float)TILE + (TILE - P_H);
    p->w = P_W;
    p->h = P_H;
    p->vx = p->vy = 0.0f;
    p->hp = p->maxHp = P_MAX_HP;
    p->dead = 0;
    p->grounded = 0;
    p->dir = 1;
    p->invuln = 0.0f;
    p->attackT = p->attackCd = 0.0f;
    p->coyote = p->jumpBuf = 0.0f;
    p->jumping = 0;
    p->downAtk = p->upAtk = 0;
    p->attackDir = ATK_DIR_RIGHT;
}

static void loadLevel(Game *g, int index)
{
    LevelScan scan;
    LevelUnload(&g->lv);
    LevelLoad(&g->lv, index);
    EMClear(&g->em);
    EMSpawnMap(&g->em, &g->lv);
    LevelScanMarkers(&g->lv, &scan);
    g->flagPos = scan.flag;
    g->hasFlag = scan.hasFlag;
    placePlayerAtSpawn(g);
    g->p.invuln = P_RESPAWN_INV;
    g->time = (float)LEVEL_TIME;
    g->camX = 0.0f;
    g->hitStop = 0;
    g->deadT = 0.0f;
    g->paused = 0;
    g->levelIndex = index;
}

static void startRun(Game *g)
{
    g->lives = START_LIVES;
    g->score = 0;
    g->coinCount = 0;
    loadLevel(g, 0);
    g->scene = SCENE_PLAYING;
}

static void respawnPlayer(Game *g)
{
    placePlayerAtSpawn(g);
    g->p.invuln = P_RESPAWN_INV;
    g->time = (float)LEVEL_TIME;
    g->deadT = 0.0f;
}

/* ---------------------------------------------------------------- */
/* defeat scoring: newly-dead enemies since frame start (+100/monster, */
/* +1000 boss), tracked by stable id so compaction cannot confuse it  */
/* ---------------------------------------------------------------- */
static void markDeadIds(Game *g)
{
    int i;
    g->deadSeenCount = 0;
    for (i = 0; i < g->em.enemyCount && g->deadSeenCount < 256; i++)
        if (g->em.enemies[i].dead)
            g->deadSeen[g->deadSeenCount++] = g->em.enemies[i].id;
}

static int seenDead(Game *g, unsigned id)
{
    int i;
    for (i = 0; i < g->deadSeenCount; i++)
        if (g->deadSeen[i] == id) return 1;
    return 0;
}

static void scoreDefeats(Game *g)
{
    int i;
    for (i = 0; i < g->em.enemyCount; i++) {
        Entity *e = &g->em.enemies[i];
        if (e->dead && !seenDead(g, e->id)) {
            g->score += (e->type == ET_BOSST) ? SCORE_BOSS : SCORE_ENEMY;
            if (g->deadSeenCount < 256)
                g->deadSeen[g->deadSeenCount++] = e->id;
        }
    }
}

/* ---------------------------------------------------------------- */
/* one playing frame (main.js update)                                */
/* ---------------------------------------------------------------- */
static void updatePlaying(Game *g)
{
    Player *p = &g->p;
    FrameEvents fe;
    float dt = GetFrameTime();
    if (dt > 0.05f) dt = 0.05f;   /* main.js dt clamp */

    /* HUD timer; zero -> player dies */
    g->time -= dt;
    if (g->time <= 0.0f) {
        g->time = 0.0f;
        if (!p->dead) p->hp = 0;
    }

    /* hit-stop freeze frames (input edges are consumed by raylib anyway) */
    if (g->hitStop > 0) { g->hitStop--; return; }

    /* player physics */
    p->downAtk = IsKeyDown(KEY_DOWN) || IsKeyDown(KEY_S);
    p->upAtk   = IsKeyDown(KEY_UP) || IsKeyDown(KEY_W);
    playerUpdate(g, dt);

    /* entities, combat, question blocks */
    FrameEventsReset(&fe);
    markDeadIds(g);
    EMUpdate(&g->em, p, &g->lv, dt, &fe);
    EMResolveCombat(&g->em, p, &g->lv, &fe);
    questionTriggers(g);

    /* apply frame events, same order as main.js tick */
    if (fe.damage > 0) { p->hp -= fe.damage; p->invuln = 1.2f; }
    if (fe.bounceVy != 0.0f) { p->vy = fe.bounceVy; p->grounded = 0; }
    if (g->em.healed > 0) {
        p->hp += g->em.healed;
        if (p->hp > p->maxHp) p->hp = p->maxHp;
    }
    if (g->em.coinsGained > 0) {
        g->coinCount += g->em.coinsGained;
        g->score += g->em.coinsGained * SCORE_COIN;
    }
    scoreDefeats(g);
    if (fe.hitStop > g->hitStop) g->hitStop = fe.hitStop;
    if (fe.knockback) { p->vx = fe.kbVx; p->vy = fe.kbVy; }  /* last, may override vy */

    /* fell into the abyss -> same death path as hp 0 */
    if (p->y > CANVAS_H + 100.0f && !p->dead) p->hp = 0;

    /* death -> lives -> respawn or game over */
    if (p->hp <= 0 && !p->dead) {
        p->hp = 0;
        p->dead = 1;
        g->deadT = 1.5f;
    }
    if (p->dead) {
        g->deadT -= dt;
        if (g->deadT <= 0.0f) {
            g->lives--;
            if (g->lives <= 0) {
                g->lives = 0;
                g->scene = SCENE_GAME_OVER;
                return;
            }
            respawnPlayer(g);
        }
    }

    /* flag overlap -> level clear (main.js flag check) */
    if (!p->dead && g->hasFlag) {
        float fx = g->flagPos.col * (float)TILE;
        float fy = g->flagPos.row * (float)TILE;
        if (p->x + p->w > fx && p->x < fx + TILE &&
            p->y + p->h > fy - 8.0f && p->y < fy + TILE * 2.0f) {
            g->score += SCORE_CLEAR;
            g->scene = (g->levelIndex >= LEVEL_COUNT - 1)
                     ? SCENE_WIN : SCENE_LEVEL_CLEAR;
            return;
        }
    }

    /* camera follow, clamped to level bounds */
    {
        float pc = p->x + p->w * 0.5f;
        float maxCam = (float)(g->lv.pixelW - CANVAS_W);
        if (maxCam < 0.0f) maxCam = 0.0f;
        g->camX = fminf(fmaxf(pc - CANVAS_W * 0.5f, 0.0f), maxCam);
    }
}
/* ---------------------------------------------------------------- */
/* rendering                                                          */
/* ---------------------------------------------------------------- */

/* theme palettes: 0 grass / 1 sky / 2 castle */
static Color themeSky(int theme)
{
    if (theme == 1) return (Color){ 135, 195, 235, 255 };
    if (theme == 2) return (Color){ 40, 30, 45, 255 };
    return (Color){ 100, 170, 240, 255 };
}
static Color themeSolid(int theme)
{
    if (theme == 1) return (Color){ 235, 235, 245, 255 };
    if (theme == 2) return (Color){ 110, 95, 110, 255 };
    return (Color){ 150, 100, 60, 255 };
}
static Color themeSolidTop(int theme)
{
    if (theme == 1) return (Color){ 120, 200, 120, 255 };
    if (theme == 2) return (Color){ 85, 70, 90, 255 };
    return (Color){ 90, 170, 70, 255 };
}

static void drawWorld(Game *g)
{
    Level *lv = &g->lv;
    int cam = (int)g->camX;
    int c0 = cam / TILE;
    int c1 = (cam + CANVAS_W) / TILE + 1;
    int c, r;

    ClearBackground(themeSky(lv->theme));

    for (r = 0; r < lv->h; r++) {
        for (c = c0; c <= c1; c++) {
            int code = LevelCodeAt(lv, c, r);
            float x = (float)(c * TILE - cam);
            float y = (float)(r * TILE);
            if (code == T_GROUND || code == T_QUESTION) {
                Rectangle box = { x, y, (float)TILE, (float)TILE };
                Color body = themeSolid(lv->theme);
                if (code == T_QUESTION && !LevelUsedAt(lv, c, r)) {
                    /* unused question block: golden with rivets */
                    body = (Color){ 235, 180, 40, 255 };
                    DrawRectangleRec(box, body);
                    DrawRectangle((int)x + 3, (int)y + 3,
                                  TILE - 6, TILE - 6,
                                  (Color){ 200, 140, 20, 255 });
                    DrawText("?", (int)x + 11, (int)y + 6, 20,
                             (Color){ 255, 250, 220, 255 });
                } else if (code == T_QUESTION) {
                    body = (Color){ 130, 100, 60, 255 };   /* used block */
                    DrawRectangleRec(box, body);
                } else {
                    DrawRectangleRec(box, body);
                    /* grass / snow cap on exposed top tiles */
                    if (r == 0 || LevelCodeAt(lv, c, r - 1) == T_AIR)
                        DrawRectangle((int)x, (int)y, TILE, 6,
                                      themeSolidTop(lv->theme));
                }
            } else if (code == T_FLAG) {
                /* flag pole (visual only; trigger handled by geometry) */
                DrawRectangle((int)x + 14, (int)y - TILE, 4, TILE * 2,
                              (Color){ 200, 200, 210, 255 });
                DrawTriangle((Vector2){ x + 18, y - TILE + 2 },
                            (Vector2){ x + 18, y - TILE + 18 },
                            (Vector2){ x + 34, y - TILE + 10 },
                            (Color){ 60, 200, 90, 255 });
            }
        }
    }

    /* far clouds for depth */
    for (c = 0; c < lv->w; c += 12) {
        float x = (float)(c * TILE - cam * 0.4f);
        float y = 60.0f + (float)((c * 37) % 60);
        DrawEllipse((int)x, (int)y, 42, 16,
                    (Color){ 255, 255, 255, lv->theme == 2 ? 30 : 90 });
    }
}

static void drawPlayer(Game *g)
{
    Player *p = &g->p;
    Rectangle box = { p->x - g->camX, p->y, p->w, p->h };

    /* blink while invulnerable */
    if (p->invuln > 0.0f && ((int)(g->animT * 20)) % 2 == 0) return;

    DrawRectangleRec(box, (Color){ 220, 60, 50, 255 });          /* body   */
    DrawRectangle((int)box.x + 2, (int)box.y + 2,
                  (int)p->w - 4, 10, (Color){ 60, 120, 220, 255 }); /* cap */
    /* eye faces the movement direction */
    {
        int ex = p->dir >= 0 ? (int)box.x + (int)p->w - 8
                             : (int)box.x + 4;
        DrawRectangle(ex, (int)box.y + 14, 4, 4,
                      (Color){ 20, 20, 20, 255 });
    }
    /* feet */
    DrawRectangle((int)box.x + 2, (int)box.y + (int)p->h - 5,
                  8, 5, (Color){ 90, 50, 20, 255 });
    DrawRectangle((int)box.x + (int)p->w - 10, (int)box.y + (int)p->h - 5,
                  8, 5, (Color){ 90, 50, 20, 255 });

    /* attack slash */
    if (p->attackT > 0.0f && !p->dead) {
        Rectangle a = PlayerAttackBox(p);
        a.x -= g->camX;
        DrawRectangleRec(a, (Color){ 255, 240, 150, 160 });
        DrawRectangleLines((int)a.x, (int)a.y, (int)a.width, (int)a.height,
                           (Color){ 255, 200, 60, 220 });
    }
}

static void drawEnemies(Game *g)
{
    int i;
    float cam = g->camX;
    for (i = 0; i < g->em.enemyCount; i++) {
        Entity *e = &g->em.enemies[i];
        float x = e->x - cam, y = e->y, w = e->w, h = e->h;
        Color body = e->col, accent = e->col2;

        /* death squash: shrink height, fade alpha */
        if (e->dead) {
            float t = e->squashT / E_SQUASH_T;
            if (t < 0.0f) t = 0.0f;
            h *= t;
            y += e->h - h;
        }
        if (e->hitFlash > 0.0f) body = WHITE;
        if (e->invuln > 0.0f && !e->dead &&
            ((int)(g->animT * 20)) % 2 == 0) continue;

        switch (e->type) {
        case ET_BOSST:   /* ShieldGuard: big body + shield plate */
            DrawRectangle((int)x, (int)y, (int)w, (int)h, body);
            DrawRectangle(e->dir >= 0 ? (int)(x + w - 8) : (int)x,
                          (int)y + 6, 8, (int)h - 12, accent);
            DrawRectangle((int)x + 6, (int)y + 10, 6, 6, BLACK);
            DrawRectangle((int)x + (int)w - 12, (int)y + 10, 6, 6, BLACK);
            break;
        case ET_BEETLE:  /* round dome beetle */
            DrawRectangle((int)x + 2, (int)y + 6, (int)w - 4, (int)h - 6, body);
            DrawRectangle((int)x + 4, (int)y, (int)w - 8, 10, accent);
            break;
        case ET_SPITTER: /* body + mouth snout in facing dir */
            DrawRectangle((int)x, (int)y, (int)w, (int)h, body);
            DrawRectangle(e->dir >= 0 ? (int)(x + w) : (int)x - 6,
                          (int)y + (int)h / 2 - 3, 6, 6, accent);
            break;
        case ET_AMBUSHER: /* tall thin lurker */
            DrawRectangle((int)x + (int)w / 4, (int)y,
                          (int)w / 2, (int)h, body);
            DrawRectangle((int)x + (int)w / 2 - 2, (int)y + 4, 4, 4, accent);
            break;
        default:         /* crawler & summoner: squat box */
            DrawRectangle((int)x, (int)y, (int)w, (int)h, body);
            DrawRectangle((int)x + 4, (int)y + 4, (int)w - 8, 6, accent);
            break;
        }
        /* eyes for every type */
        if (!(e->hitFlash > 0.0f)) {
            int ex = e->dir >= 0 ? (int)(x + w - 9) : (int)(x + 4);
            DrawRectangle(ex, (int)y + 6, 5, 5, WHITE);
            DrawRectangle(ex + 1, (int)y + 7, 3, 3, BLACK);
        }
    }
}

static void drawItems(Game *g)
{
    int i;
    float cam = g->camX;
    for (i = 0; i < g->em.projCount; i++) {
        Projectile *pr = &g->em.projs[i];
        Color c = pr->kind == 1 ? (Color){ 190, 90, 255, 255 }   /* soul  */
                                : (Color){ 120, 220, 80, 255 };  /* acid  */
        if (pr->rebound) c = (Color){ 255, 220, 90, 255 };
        DrawCircle((int)(pr->x - cam), (int)pr->y, pr->r, c);
    }
    for (i = 0; i < g->em.coinCount; i++) {
        Coin *cn = &g->em.coins[i];
        DrawCircle((int)(cn->x - cam), (int)cn->y, 7,
                   (Color){ 255, 210, 60, 255 });
        DrawCircleLines((int)(cn->x - cam), (int)cn->y, 7,
                        (Color){ 190, 140, 20, 255 });
    }
    for (i = 0; i < g->em.orbCount; i++) {
        Orb *ob = &g->em.orbs[i];
        DrawCircle((int)(ob->x - cam), (int)ob->y, 8,
                   (Color){ 120, 255, 160, 120 });
        DrawCircle((int)(ob->x - cam), (int)ob->y, 4,
                   (Color){ 220, 255, 230, 255 });
    }
}

static void drawHUD(Game *g)
{
    int i;
    DrawRectangle(0, 0, CANVAS_W, 34, (Color){ 0, 0, 0, 110 });
    DrawText(TextFormat("SCORE %06d", g->score), 12, 8, 16, RAYWHITE);
    DrawText(TextFormat("COIN %02d", g->coinCount), 190, 8, 16,
             (Color){ 255, 210, 60, 255 });
    DrawText(TextFormat("TIME %03d", (int)g->time), 340, 8, 16,
             g->time < 60.0f ? RED : RAYWHITE);
    DrawText(TextFormat("LIVES %d", g->lives), 490, 8, 16, RAYWHITE);
    for (i = 0; i < g->p.maxHp; i++) {
        Color hc = i < g->p.hp ? (Color){ 230, 60, 60, 255 }
                               : (Color){ 90, 90, 90, 255 };
        DrawRectangle(600 + i * 24, 10, 16, 14, hc);
    }
    DrawText(TextFormat("LEVEL %d-%d", g->levelIndex + 1, 1), 700, 8, 16,
             RAYWHITE);
}

/* centered menu panel over the frozen world */
static void drawPanel(const char *title, const char *hint, Color tcol)
{
    DrawRectangle(0, 0, CANVAS_W, CANVAS_H, (Color){ 0, 0, 0, 150 });
    int tw = MeasureText(title, 40);
    DrawText(title, (CANVAS_W - tw) / 2, 150, 40, tcol);
    tw = MeasureText(hint, 18);
    DrawText(hint, (CANVAS_W - tw) / 2, 240, 18, RAYWHITE);
}

/* ---------------------------------------------------------------- */
/* scene handling                                                     */
/* ---------------------------------------------------------------- */
static void updateScene(Game *g)
{
    switch (g->scene) {
    case SCENE_TITLE:
        if (IsKeyPressed(KEY_ENTER) || IsKeyPressed(KEY_SPACE))
            startRun(g);
        break;
    case SCENE_PLAYING:
        if (IsKeyPressed(KEY_ESCAPE)) { g->paused = !g->paused; break; }
        if (g->paused) break;
        updatePlaying(g);
        break;
    case SCENE_LEVEL_CLEAR:
        if (IsKeyPressed(KEY_ENTER)) {
            loadLevel(g, g->levelIndex + 1);
            g->scene = SCENE_PLAYING;
        }
        break;
    case SCENE_GAME_OVER:
    case SCENE_WIN:
        if (IsKeyPressed(KEY_ENTER)) g->scene = SCENE_TITLE;
        break;
    default: break;
    }
}

static void drawScene(Game *g)
{
    switch (g->scene) {
    case SCENE_TITLE:
        ClearBackground((Color){ 20, 24, 40, 255 });
        drawPanel("SUPER PIXEL BROS",
                  "ENTER: Start   Arrows/AD: Move   Space/Z: Jump   J/X: Attack",
                  (Color){ 255, 210, 60, 255 });
        break;
    case SCENE_PLAYING:
        drawWorld(g);
        drawItems(g);
        drawEnemies(g);
        drawPlayer(g);
        drawHUD(g);
        if (g->paused)
            drawPanel("PAUSED", "ESC: Resume", RAYWHITE);
        break;
    case SCENE_LEVEL_CLEAR:
        drawWorld(g);
        drawPanel("LEVEL CLEAR!",
                  "ENTER: Next level", (Color){ 120, 230, 120, 255 });
        break;
    case SCENE_GAME_OVER:
        ClearBackground((Color){ 20, 24, 40, 255 });
        drawPanel("GAME OVER",
                  "ENTER: Title screen", (Color){ 230, 70, 70, 255 });
        break;
    case SCENE_WIN:
        ClearBackground((Color){ 20, 24, 40, 255 });
        drawPanel("YOU WIN!",
                  TextFormat("Final score %d   ENTER: Title", g->score),
                  (Color){ 255, 210, 60, 255 });
        break;
    default: break;
    }
}

/* ---------------------------------------------------------------- */
/* entry point                                                        */
/* ---------------------------------------------------------------- */
int main(void)
{
    InitWindow(CANVAS_W, CANVAS_H, "Super Pixel Bros (C/raylib)");
    InitAudioDevice();   /* audio disabled in this port, keep API happy */
    SetTargetFPS(60);
    SetExitKey(KEY_NULL);  /* quit only via window close or ESC handling */

    memset(&G, 0, sizeof(G));
    EMInit(&G.em);
    G.scene = SCENE_TITLE;

    while (!WindowShouldClose()) {
        G.animT += GetFrameTime();
        updateScene(&G);
        BeginDrawing();
        drawScene(&G);
        EndDrawing();
    }

    EMFree(&G.em);
    LevelUnload(&G.lv);
    CloseAudioDevice();
    CloseWindow();
    return 0;
}
