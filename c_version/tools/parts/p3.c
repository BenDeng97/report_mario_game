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