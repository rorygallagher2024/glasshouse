/*
 * Adapted from filter.c of Home Helper's relay (MIT, see LICENSE-HomeHelper).
 * Home Helper opens its app as Home goes down and drops the rest; here both
 * edges are reported, so Glasshouse can tell a short press from a held one,
 * as it does with the remote it only reads.
 */
#include "filter.h"

int filter_event(struct filter *f, const struct ev *e, uint64_t now) {
  /* The kernel dropped events: a key's release may be among them. */
  if (e->type == EV_SYN_TYPE && e->code == SYN_DROPPED_CODE) return RELEASE;
  if (e->type != EV_KEY_TYPE || e->code == CURSOR_SHOW) return PASS;
  if (f->volume) {
    if (e->code != VOL_UP_KEY && e->code != VOL_DOWN_KEY) return PASS;
    if (e->value == 0) return DROP;
    return e->code == VOL_UP_KEY ? VOL_UP : VOL_DOWN;
  }
  if (e->code != HOME_KEY) {
    if (e->value == 1) f->taps = 0;
    return PASS;
  }
  if (e->value == 2) return DROP;
  if (e->value == 1) {
    if (f->down) return DROP;
    f->down = 1;
    f->since = now;
    return HOME_DOWN;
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
  return HOME_UP;
}

int only_key_down(const unsigned char *keys, unsigned size, int code) {
  for (unsigned i = 0; i < size; i++) {
    unsigned char want = i == (unsigned)code / 8 ? 1 << (code % 8) : 0;
    if (keys[i] != want) return 0;
  }
  return 1;
}
