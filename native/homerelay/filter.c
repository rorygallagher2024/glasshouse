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
  if (e->code == VOL_UP_KEY || e->code == VOL_DOWN_KEY) {
    /* A press goes one way to its end, whatever is asked for meanwhile: LG
     * never sees half of one. */
    int taken = f->vol_down == e->code;
    if (e->value == 1) {
      f->taps = 0;
      if (!f->take_vol) return PASS;
      f->vol_down = e->code;
    } else if (!taken) {
      return PASS;
    }
    if (e->value == 0) f->vol_down = 0;
    if (e->value == 0 || !f->take_vol) return DROP;
    return e->code == VOL_UP_KEY ? VOL_UP : VOL_DOWN;
  }
  if (e->code != HOME_KEY || (f->pass_home && !f->down)) {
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
