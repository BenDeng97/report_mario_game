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