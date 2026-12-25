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
};

enum action {
  PASS,       /* write it on into the sibling device */
  HOME_DOWN,  /* report Home going down; LG never sees it */
  HOME_UP,    /* report Home coming up */
  DROP,       /* a held button's repeats */
  KEY_DOWN,   /* report a held-back button going down; LG never sees it */
  KEY_UP,     /* report it coming up */
  RELEASE     /* three quick taps, or events lost: give the remote back */
};

/* Adds a button to a set to hold back. 0 for one that always goes on to LG. */
int filter_hold(unsigned char *set, int code);
int filter_event(struct filter *f, const struct ev *e, uint64_t now_ms);

#endif
