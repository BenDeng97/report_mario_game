# Super Pixel Bros - C/raylib port
# Build:  mingw32-make        (run inside c_version/)
# Clean:  mingw32-make clean
# Requires gcc + mingw32-make on PATH, and raylib under vendor/ (see tools/get_raylib.ps1)

CC      := gcc
ifeq ($(OS),Windows_NT)
  SHELL := cmd.exe   # keep `del` available regardless of PATH sh
endif
CFLAGS  := -Wall -Wextra -std=c11 -O2 -Isrc -Ivendor/raylib-5.5_win64_mingw-w64/include
LDFLAGS := -Lvendor/raylib-5.5_win64_mingw-w64/lib -lraylib -lopengl32 -lgdi32 -lwinmm -lm

SRC := src/main.c src/level.c src/entities.c
OBJ := $(SRC:.c=.o)
APP := super_pixel_bros.exe

all: $(APP)

$(APP): $(OBJ)
	$(CC) $(OBJ) -o $@ $(LDFLAGS)

%.o: %.c src/game.h src/levels_data.h
	$(CC) $(CFLAGS) -c $< -o $@

run: $(APP)
	./$(APP)

clean:
	del /Q $(subst /,\,$(OBJ)) $(subst /,\,$(APP)) 2>NUL || exit 0

.PHONY: all run clean