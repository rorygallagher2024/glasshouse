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
#define VOL_UP_KEY 115
#define VOL_DOWN_KEY 114
/* LG's cursor-show notification, not a button. */
#define CURSOR_SHOW 1198

struct filter {
  int down;           /* Home is down */
  uint64_t since;     /* when it went down */
  int taps;           /* short Home taps in a row */
  uint64_t taps_at[3];
  int pass_home;      /* 1 to leave Home alone (volume-only mode on webOS 11+) */
  int take_vol;       /* 1 to intercept Volume Up/Down */
  uint16_t vol_down;  /* volume key code currently held */
};

enum action {
  PASS,       /* write it on into the sibling device */
  HOME_DOWN,  /* report Home going down; LG never sees it */
  HOME_UP,    /* report Home coming up */
  DROP,       /* a held Home's repeats, or intercepted volume release */
  RELEASE,    /* three quick taps, or events lost: give the remote back */
  VOL_UP,     /* report Volume Up press/repeat; LG never sees it */
  VOL_DOWN    /* report Volume Down press/repeat; LG never sees it */
};

int filter_event(struct filter *f, const struct ev *e, uint64_t now_ms);

#endif
