/*
 * level.c - runtime parsing of embedded level rows into a tile grid.
 */
#include "game.h"
#include <stdlib.h>
#include <string.h>

#define ALL_LEVELS_GET(i) (ALL_LEVELS[(i)])

/* character -> tile code (loader.js CHAR_TO_CODE) */
static int CharToCode(char c)
{
    switch (c) {
    case '.': case '0': return T_AIR;
    case '1': return T_GROUND;
    case '2': return T_QUESTION;
    case '3': return T_ENEMY_SPAWN;
    case '9': return T_FLAG;
    case 'a': return T_AMBUSHER;
    case 'b': return T_SUMMONER;
    case 'c': return T_BEETLE;
    case 'd': return T_SPITTER;
    default:  return T_AIR;
    }
}

void LevelLoad(Level *lv, int index)
{
    const LevelDef *def = ALL_LEVELS[index];
    int r, c;

    lv->w = def->width;
    lv->h = def->height;
    lv->pixelW = lv->w * TILE;
    lv->pixelH = lv->h * TILE;
    lv->spawnX = def->spawnX;
    lv->spawnY = def->spawnY;
    lv->theme = def->theme;
    lv->bossCol = def->bossX;
    lv->bossRow = def->bossY;
    lv->name = def->name;
    lv->grid = malloc((size_t)lv->w * lv->h);
    lv->used = calloc((size_t)lv->w * lv->h, 1);

    for (r = 0; r < lv->h; r++) {
        const char *row = def->rows[r];
        for (c = 0; c < lv->w; c++) {
            char ch = (c < (int)strlen(row)) ? row[c] : '0';
            lv->grid[r * lv->w + c] = (unsigned char)CharToCode(ch);
        }
    }
}

void LevelUnload(Level *lv)
{
    free(lv->grid);
    free(lv->used);
    lv->grid = NULL;
    lv->used = NULL;
}

int LevelCodeAt(Level *lv, int col, int row)
{
    if (col < 0 || col >= lv->w || row < 0 || row >= lv->h) return T_AIR;
    return lv->grid[row * lv->w + col];
}

int LevelSolidAt(Level *lv, int col, int row)
{
    int code = LevelCodeAt(lv, col, row);
    return code == T_GROUND || code == T_QUESTION; /* question blocks solid in this port */
}

int LevelQuestionAt(Level *lv, int col, int row)
{
    return LevelCodeAt(lv, col, row) == T_QUESTION;
}

int LevelUsedAt(Level *lv, int col, int row)
{
    if (col < 0 || col >= lv->w || row < 0 || row >= lv->h) return 0;
    return lv->used[row * lv->w + col];
}

void LevelSetUsed(Level *lv, int col, int row)
{
    if (col < 0 || col >= lv->w || row < 0 || row >= lv->h) return;
    lv->used[row * lv->w + col] = 1;
}

void LevelScanMarkers(Level *lv, LevelScan *out)
{
    int r, c;
    memset(out, 0, sizeof(*out));
    for (r = 0; r < lv->h; r++) {
        for (c = 0; c < lv->w; c++) {
            switch (LevelCodeAt(lv, c, r)) {
            case T_ENEMY_SPAWN:
                /* boss tile is also code 3; it is spawned separately */
                if (c == lv->bossCol && r == lv->bossRow) break;
                if (out->enemyCount < 64) {
                    out->enemies[out->enemyCount].col = c;
                    out->enemies[out->enemyCount].row = r;
                    out->enemyCount++;
                }
                break;
            case T_AMBUSHER:
                if (out->enemyCount < 64) {
                    out->enemies[out->enemyCount].col = c;
                    out->enemies[out->enemyCount].row = r;
                    out->enemyCount++;
                }
                break;
            case T_SUMMONER:
                if (out->enemyCount < 64) {
                    out->enemies[out->enemyCount].col = c;
                    out->enemies[out->enemyCount].row = r;
                    out->enemyCount++;
                }
                break;
            case T_BEETLE:
                if (out->enemyCount < 64) {
                    out->enemies[out->enemyCount].col = c;
                    out->enemies[out->enemyCount].row = r;
                    out->enemyCount++;
                }
                break;
            case T_SPITTER:
                if (out->enemyCount < 64) {
                    out->enemies[out->enemyCount].col = c;
                    out->enemies[out->enemyCount].row = r;
                    out->enemyCount++;
                }
                break;
            case T_BOSS:
                out->boss.col = c;
                out->boss.row = r;
                out->hasBoss = 1;
                break;
            case T_FLAG:
                out->flag.col = c;
                out->flag.row = r;
                out->hasFlag = 1;
                break;
            default:
                break;
            }
        }
    }
    /* boss tile is code 3 in the grid; take position from level metadata */
    if (lv->bossCol >= 0 && lv->bossRow >= 0) {
        out->boss.col = lv->bossCol;
        out->boss.row = lv->bossRow;
        out->hasBoss = 1;
    }
}
