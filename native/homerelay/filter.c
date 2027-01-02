/*
 * Adapted from filter.c of Home Helper's relay (MIT, see LICENSE-HomeHelper).
 * Home Helper opens its app as Home goes down and drops the rest; here both
 * edges are reported, so Glasshouse can tell a short press from a held one,
 * as it does with the remote it only reads.
 */
#include "filter.h"

static int in_set(const unsigned char *set, int code) {
  return code >= 0 && code < KEY_CODES && ((set[code / 8] >> (code % 8)) & 1);
}

/*
 * What the TV cannot be used without is never held back, whatever is asked:
 * OK, the arrows, volume, mute, power, Back and Exit, and the pointer's own
 * codes. Home has its own rule.
 */
int filter_hold(unsigned char *set, int code) {
  if (code < 1 || code >= KEY_CODES || code == HOME_KEY) return 0;
  if (code == 28 || code == 103 || code == 105 || code == 106 || code == 108) return 0;
  if (code >= 113 && code <= 116) return 0;
  if (code == 1 || code == 158 || code == 174 || code == 352 || code == 353 || code == 412) return 0;
  if ((code >= 272 && code <= 279) || code >= 1185) return 0;
  set[code / 8] |= (unsigned char)(1 << (code % 8));
  return 1;
}

static int other_key(struct filter *f, const struct ev *e) {
  if (e->value == 1) {
    f->taps = 0;
    if (!in_set(f->hold, e->code)) return PASS;
    if (in_set(f->held, e->code)) return DROP;
    f->held[e->code / 8] |= (unsigned char)(1 << (e->code % 8));
    return KEY_DOWN;
  }
  /* Its repeats and its release go where the press went, whatever is set since. */
  if (!in_set(f->held, e->code)) return PASS;
  if (e->value == 2) return DROP;
  f->held[e->code / 8] &= (unsigned char)~(1 << (e->code % 8));
  return KEY_UP;
}

int filter_event(struct filter *f, const struct ev *e, uint64_t now) {
  /* The kernel dropped events: a key's release may be among them. */
  if (e->type == EV_SYN_TYPE && e->code == SYN_DROPPED_CODE) return RELEASE;
  if (e->type != EV_KEY_TYPE || e->code == CURSOR_SHOW) return PASS;
  if (f->volume) {
    if (f->mute && e->code == MUTE_KEY) return e->value == 1 ? VOL_MUTE : DROP;
    if (e->code != VOL_UP_KEY && e->code != VOL_DOWN_KEY) return PASS;
    if (e->value == 0) return DROP;
    /* The Magic Remote can fill the receiver's command queue seconds ahead
     * of release. Pace only repeats, never a new press or a paired soundbar. */
    if (f->mute) {
      if (e->value == 2 && e->code == f->repeat_key && now < f->next_repeat) return DROP;
      f->repeat_key = e->code;
      f->next_repeat = e->value == 2 ? now + 160 : 0;
    }
    return e->code == VOL_UP_KEY ? VOL_UP : VOL_DOWN;
  }
  if (e->code != HOME_KEY) return other_key(f, e);
  if (e->value == 2) return f->down && f->passing ? PASS : DROP;
  if (e->value == 1) {
    if (f->down) return DROP;
    f->down = 1;
    f->since = now;
    f->passing = f->pass_home;
    return f->passing ? PASS : HOME_DOWN;
  }
  if (!f->down) return DROP;
  f->down = 0;
  /* Three short taps within two seconds hand the remote back to LG. */
  if (now - f->since >= 40 && now - f->since <= 500) {
    int kept = 0;
    for (int i = 0; i < f->taps; i++)
      if (now - f->taps_at[i] <= 2000) f->taps_at[kept++] = f->taps_at[i];
    f->taps_at[kept++] = f->since;
    f->taps = kept;
    if (kept == 3) {
      f->taps = 0;
      return RELEASE;
    }
  } else {
    f->taps = 0;
  }
  return f->passing ? PASS : HOME_UP;
}

int only_key_down(const unsigned char *keys, unsigned size, int code) {
  for (unsigned i = 0; i < size; i++) {
    unsigned char want = i == (unsigned)code / 8 ? 1 << (code % 8) : 0;
    if (keys[i] != want) return 0;
  }
  return 1;
}
