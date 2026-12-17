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