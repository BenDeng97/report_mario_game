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