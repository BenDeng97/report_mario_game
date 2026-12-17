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