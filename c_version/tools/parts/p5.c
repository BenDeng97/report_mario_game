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