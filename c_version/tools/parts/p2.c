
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
