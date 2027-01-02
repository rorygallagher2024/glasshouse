/*
 * The Home button filter of homerelay: what happens to each event read from
 * the grabbed Magic Remote. Kept apart from relay.c so the host tests can run
 * it without a TV.
 */
#ifndef HOMERELAY_FILTER_H
#define HOMERELAY_FILTER_H
#include <stdint.h>

/* struct input_event on 32-bit ARM: a 32-bit timeval, then type, code, value. */
struct ev { uint32_t sec, usec; uint16_t type, code; int32_t value; };

#define EV_SYN_TYPE 0
#define EV_KEY_TYPE 1
#define SYN_DROPPED_CODE 3
/* IR_KEY_HOME (781 in /usr/share/X11/xkb/keycodes/lg) less the 8 xkb adds. */
#define HOME_KEY 773
#define MUTE_KEY 113
#define VOL_UP_KEY 115
#define VOL_DOWN_KEY 114
#define POWER_KEY 116
/* LG's cursor-show notification, not a button. */
#define CURSOR_SHOW 1198
#define KEY_CODES 2048

struct filter {
  int down;           /* Home is down */
  uint64_t since;     /* when it went down */
  int taps;           /* short Home taps in a row */
  uint64_t taps_at[3];
  int pass_home;      /* Home goes on to LG: only other buttons are wanted */
  int passing;        /* the Home now down went on to LG */
  unsigned char hold[KEY_CODES / 8];  /* the other buttons to hold back */
  unsigned char held[KEY_CODES / 8];  /* those now down that were held back */
  int repeat_key;
  uint64_t next_repeat; /* earliest receiver volume repeat, in ms */
  int mute;           /* take Mute only for a receiver that can set it */
  int volume;         /* 1 to take the volume keys and leave Home alone (webOS 11) */
};

enum action {
  PASS,       /* write it on into the sibling device */
  HOME_DOWN,  /* report Home going down; LG never sees it */
  HOME_UP,    /* report Home coming up */
  DROP,       /* a held button's repeats, or a volume key's release */
  KEY_DOWN,   /* report a held-back button going down; LG never sees it */
  KEY_UP,     /* report it coming up */
  RELEASE,    /* three quick taps, or events lost: give the remote back */
  VOL_MUTE,   /* one per press, never on repeat */
  VOL_UP,     /* report a press or repeat of Volume Up; LG never sees it */
  VOL_DOWN    /* the same for Volume Down */
};

/* Adds a button to a set to hold back. 0 for one that always goes on to LG. */
int filter_hold(unsigned char *set, int code);
int filter_event(struct filter *f, const struct ev *e, uint64_t now_ms);

/* Whether code is down in an EVIOCGKEY bitmap and nothing else is. */
int only_key_down(const unsigned char *keys, unsigned size, int code);

#endif
